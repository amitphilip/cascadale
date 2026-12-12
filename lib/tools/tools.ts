import "server-only"

import { addDays, differenceInHours, format, parseISO } from "date-fns"
import { z } from "zod"

import {
  categorizeMerchant,
  deleteAsset,
  linkOneOffTransactions,
  moveTransaction,
  reconcileAccount,
  runAutoCategorize,
  saveAsset,
  saveOneOff,
  setAccountInterestRate,
  setCategoryBudgets,
  setTransactionCategory,
  syncAkahu,
  unlinkOneOffTransaction,
  takeInCorrectionsNow,
  type ActionResult,
} from "@/app/actions"
import { getAkahuOverview, type AkahuOverview } from "@/lib/akahu"
import { budgetPeriod, freshCategories } from "@/lib/budget-percent"
import { monthOf, trackBudgets, weekOf, type Range } from "@/lib/budget-tracking"
import { getCorrections } from "@/lib/corrections"
import { loadDataHealth } from "@/lib/data-health"
import { COLUMNS, getDb, getUserId, must } from "@/lib/db"
import {
  ASSET_KINDS,
  BUDGET_PERIODS,
  GOAL_HORIZONS,
  GOAL_KINDS,
  GROCERY_SECTIONS,
  ONE_OFF_FREQUENCIES,
  ONE_OFF_OUT_MODES,
  RECURRING_EVERY,
  type Goal,
  type Note,
  type OneOff,
} from "@/lib/db/schema"
import { closeGoal, listGoals, saveGoal } from "@/lib/goals"
import { photoData, PHOTOS_PER_READ, removeReceiptPhoto, waitingPhotos } from "@/lib/receipt-photos"
import {
  addSection,
  addShoppingItems,
  clearTicked,
  deleteReceipt,
  loadGroceryReport,
  loadShopping,
  markUsed,
  moveShoppingItems,
  removeShoppingItems,
  saveReceipt,
  tickShoppingItems,
} from "@/lib/groceries-data"
import { BUCKET_INFO, BUCKET_LIMIT, CONTEXT_BUCKETS, ENTRY_MAX } from "@/lib/household/buckets"
import { getContext, retireContextEntry, saveContextEntry } from "@/lib/household/context"
import { closeByRef } from "@/lib/household/messages"
import { expectedFrom } from "@/lib/income"
import { CLASSIFICATIONS, INCOME_CADENCES, SOURCE_KINDS } from "@/lib/income-sources"
import { classifyIncomeTransaction, endIncomeSource, loadIncomeSources, setIncomeSource } from "@/lib/income-sources-data"
import { loadMonthFigures } from "@/lib/month"
import { buildNetWorth } from "@/lib/net-worth"
import { planOneOff } from "@/lib/one-offs"
import { oneOffFigure } from "@/lib/plan-figures"
import { loadPlanInputs } from "@/lib/plan-inputs"
import { usualSplit } from "@/lib/usual-split"
import { loadAllocationHistory } from "@/lib/planning/allocations"
import { loadCheckIn } from "@/lib/planning/checkin"
import {
  cycleBudgets,
  cycleModel,
  getMembers,
  loadCardPositions,
  loadMemberPosition,
  loadPlanVsActual,
  loadRecurringPayments,
  resolveMember,
} from "@/lib/planning/data"
import { buildSystemGuide } from "@/lib/planning/guide"
import { PlanItemFields, changeLog, listPending, logChange, planHistory, proposeRemove, proposeUpsert } from "@/lib/planning/plan-edit"
import { commitPurchase, runWhatIf } from "@/lib/planning/purchase"
import { currentShortTerm, setShortTerm } from "@/lib/planning/short-term"
import {
  getAccountHolders,
  getAccountsWithBalances,
  getAssets,
  getAverageWindow,
  getCategoriesWithUsage,
  getCategorizationStats,
  getCategorySpend,
  getCategorySpendBetween,
  getCategorySpendFor,
  getIncomeStatement,
  getLatestMonth,
  getMonthlyCashflow,
  getMyPrefs,
  getOneOffs,
  getPeople,
  getRuleReview,
  getSettings,
  getTransactions,
  getUncategorizedMerchants,
  PAGE_SIZE,
} from "@/lib/queries"
import { QUESTION_KINDS, QUESTION_REFS, answerQuestion, askQuestion, listQuestions, withdrawQuestion } from "@/lib/questions"
import { endRecurringPayment, listRecurringPayments, saveRecurringPayment } from "@/lib/recurring-payments"
import { CHANGES_DATA, isoDate, tool, ToolContent, type ContentBlock, type Tool } from "@/lib/tools/tool"
import { todayLocal } from "@/supabase/functions/_shared/akahu"

export type { Tool }

// Every tool Claude has over the household's money, defined once and built on the seven
// concepts: categorisation, budgets, recurring payments, one-off payments, short- and
// long-term goals, and each member's pay allocations, plus questions to Amit, Mary or both;
// and, beside the money, the household's shopping list and grocery receipts.
// Cascadale's MCP server (lib/mcp.ts) offers them to Claude, which asks the member before
// any that changes data.

// ── Shared inputs ──

const yearMonth = z.string().regex(/^\d{4}-\d{2}$/, "Use yyyy-MM")

const memberId = z
  .string()
  .trim()
  .min(1)
  .optional()
  .describe("The household member, by id or name; defaults to the signed-in person")

const months = z.number().int().min(1).max(12).optional().describe("How many months back to look (default 3)")

const reason = z.string().trim().min(1, "Give a reason").max(500).describe("Why, in the household's words where they gave one")

const whose = z
  .enum(["everyone", "mine"])
  .optional()
  .describe('"mine" counts only the accounts marked as yours (Home\'s My view); default "everyone"')

/** A line of a pay's allocation, as the tools take it. */
const ALLOCATION_LINE = {
  planItemId: z.number().int().positive().nullable().describe("The usual-split line this sets for this pay (amount 0 skips it); null for a line of this pay's own"),
  title: z.string().trim().min(1).max(60),
  fromAccountId: z.number().int().positive().describe("One of the member's accounts"),
  toAccountId: z.number().int().positive().nullable().describe("A household account; null when it leaves the household (then give match)"),
  match: z.string().trim().min(1).nullable().optional().describe("For money leaving the household: the merchant key its transactions carry"),
  amount: z.number().nonnegative(),
  dueDate: isoDate.nullable().optional().describe("When it should have gone by; null for straight away"),
  reason: z.string().trim().min(1).max(200),
}

function toLine(l: {
  planItemId: number | null
  title: string
  fromAccountId: number
  toAccountId: number | null
  match?: string | null
  amount: number
  dueDate?: string | null
  reason: string
}) {
  return { ...l, match: l.match ?? null, dueDate: l.dueDate ?? null }
}

// ── Helpers ──

/** Hours after which a linked account that hasn't synced is worth mentioning (it runs hourly). */
const STALE_HOURS = 26
/** Failed sync runs older than this aren't listed. */
const FAILURE_DAYS = 7

const round2 = (n: number) => Math.round(n * 100) / 100

/** The month asked for, or the latest month with transactions. */
async function monthOrLatest(m?: string) {
  const latest = m ?? (await getLatestMonth())
  if (!latest) throw new Error("There are no transactions yet.")
  return latest
}

/** Unwrap a server action's result, so a failure reaches the caller as a tool error. */
async function act<T extends object>(result: Promise<ActionResult<T>>) {
  const res = await result
  if (!res.ok) throw new Error(res.error)
  return res
}

/** The member who asked: the signed-in person unless another is named. */
async function asker(id?: string) {
  return (await resolveMember(id)).id
}

/** A member by id or name; null stays null (the family, or shared) and undefined stays undefined. */
async function memberOrNull(id: string | null | undefined) {
  if (id === undefined || id === null) return id
  return (await resolveMember(id)).id
}

/** Bank feed health: each Akahu account, where it syncs, and whether that's working. */
async function syncStatus(overview?: AkahuOverview) {
  overview ??= await getAkahuOverview()
  if (!overview.connected) return { connected: false as const }
  const now = new Date()
  const accounts = overview.accounts.map((a) => {
    const hoursSinceSync = a.lastSync ? differenceInHours(now, parseISO(a.lastSync.at)) : null
    const linked = a.linkedTo !== null
    return {
      ...a,
      hoursSinceSync,
      problem: !a.active
        ? "Akahu has lost access to this account; reconnect it at my.akahu.nz"
        : a.lastSync?.error
          ? `The last sync failed: ${a.lastSync.error}`
          : linked && (hoursSinceSync === null || hoursSinceSync > STALE_HOURS)
            ? "Hasn't synced in over a day"
            : !linked && !a.ignored
              ? "Not linked yet; the next sync will add an account for it"
              : null,
    }
  })
  const recentFailures = await must<{ accountId: number; startedAt: string; runBy: string; error: string }[]>(
    (await getDb())
      .from("akahu_syncs")
      .select("accountId:account_id, startedAt:started_at, runBy:run_by, error")
      .not("error", "is", null)
      // older failures have been fixed or superseded; the latest sync per account is in lastSync
      .gte("started_at", addDays(now, -FAILURE_DAYS).toISOString())
      .order("id", { ascending: false })
      .limit(10)
  )
  return { connected: true as const, error: overview.error, accounts, recentFailures }
}

async function openNotes(includeResolved = false) {
  let query = (await getDb()).from("notes").select(COLUMNS.notes).order("id", { ascending: false }).limit(100)
  if (!includeResolved) query = query.is("resolved_at", null)
  return must<Note[]>(query)
}

/** Whose each account is, as on Home's My and Family views. */
async function household() {
  const userId = await getUserId()
  const [people, holders, prefs] = await Promise.all([getPeople(), getAccountHolders(), getMyPrefs(userId)])
  const nameOf = new Map(people.map((p) => [p.id, p.name]))
  const you = prefs.name ?? nameOf.get(userId) ?? "Me"
  nameOf.set(userId, you)
  return {
    you,
    people: people.map((p) => (p.id === userId ? { ...p, name: you, isYou: true } : { ...p, isYou: false })),
    holderOf: (accountId: number) => {
      const h = holders.get(accountId) ?? null
      return h === null ? null : (nameOf.get(h) ?? null)
    },
    mine: [...holders].filter(([, h]) => h === userId).map(([id]) => id),
  }
}

/** What the one-off fields mean, for the tools that return them. */
const ONE_OFF_FIELDS =
  "total is the whole amount; paidIn what's gone into its account for it (setAside plus linked money in); paidOut linked money paid out; held = paidIn − paidOut; remaining = total − paidOut; toPutIn what still has to go in; monthlyNeed toPutIn over the months left; needNow what's needed before the next contribution to make a payment; status on_track, catch_up, overdue or paid. Only transactions linked to it count, and only ones in its own account."

/** Every one-off payment with where it stands, from the transactions linked to it. */
async function oneOffPayments(detail: boolean) {
  const today = todayLocal()
  const [{ oneOffs, unlinked }, accounts, { members }] = await Promise.all([getOneOffs(), getAccountsWithBalances(), getMembers()])
  const account = new Map(accounts.map((a) => [a.id, a]))
  return oneOffs.map((o) => {
    const plan = planOneOff(o, o.linked, today)
    const figure = oneOffFigure(o, plan, today)
    return {
      oneOffId: o.id,
      name: o.name,
      account: account.get(o.accountId)?.name ?? null,
      accountId: o.accountId,
      accountBalance: account.get(o.accountId)?.balance ?? null,
      payer: o.payerMemberId ? (members.find((m) => m.id === o.payerMemberId)?.name ?? null) : "Both",
      total: o.total,
      startDate: o.startDate,
      finishDate: o.finishDate,
      paidOutHow: o.outMode === "spread" ? `in parts every ${o.outEvery}, the last on finishDate` : "in one go on finishDate",
      putInEvery: o.inEvery,
      setAside: o.setAside,
      note: o.note,
      status: plan.status,
      paidIn: plan.paidIn,
      paidOut: plan.paidOut,
      held: plan.held,
      remaining: plan.remaining,
      surplus: plan.surplus,
      toPutIn: plan.toPutIn,
      monthlyNeed: figure.monthly,
      needNow: figure.needNow,
      nextMoves: plan.moves.slice(0, detail ? 12 : 3),
      ...(detail && {
        linkedTransactions: o.linked,
        linkable: unlinked
          .filter((t) => t.accountId === o.accountId && t.date >= o.startDate)
          .slice(0, 30)
          .map(({ id, date, description, amount }) => ({ id, date, description, amount })),
      }),
    }
  })
}

const lastDay = (r: Range) => format(addDays(parseISO(r.end), -1), "yyyy-MM-dd")

/** Each budget against its own period, with percentage budgets brought in step with projected income. */
async function budgetProgress() {
  const today = todayLocal()
  const week = weekOf(today)
  const month = monthOf(today)
  const [{ categories, income }, monthSpend, weekSpend] = await Promise.all([
    freshCategories(),
    getCategorySpendBetween(month.start, month.end),
    getCategorySpendBetween(week.start, week.end),
  ])
  const byId = (rows: { id: number | null; spent: number }[]) =>
    new Map(rows.flatMap((r) => (r.id === null ? [] : [[r.id, r.spent] as const])))
  const budgets = trackBudgets(categories, { month: byId(monthSpend), week: byId(weekSpend) }, today)
  const budgeted = new Set(budgets.map((b) => b.id))
  return {
    today,
    week: { from: week.start, to: lastDay(week) },
    month: { from: month.start, to: lastDay(month) },
    projectedMonthlyIncome: income === null ? null : round2(income),
    budgets: budgets.map((b) => ({
      categoryId: b.id,
      name: b.name,
      period: b.period,
      budget: round2(b.budget),
      percentOfIncome: b.percent,
      spent: round2(b.spent),
      left: round2(b.left),
      expectedByNow: round2(b.expected),
      pace: b.pace,
    })),
    unbudgetedThisMonth: monthSpend
      .filter((r) => r.spent > 0 && (r.id === null || !budgeted.has(r.id)))
      .map((r) => ({ categoryId: r.id, name: r.name, spent: round2(r.spent) })),
  }
}

/** Each budget's share for this cycle against what's been spent from the member's and joint accounts. */
async function budgetsThisCycle(p: Awaited<ReturnType<typeof loadMemberPosition>>) {
  const model = await cycleModel(p)
  return (await cycleBudgets(p, model)).map((b) => ({
    categoryId: b.categoryId,
    name: b.name,
    cycleBudget: b.cycleBudget,
    spentThisCycle: b.spentThisCycle,
    remainingThisCycle: b.remainingThisCycle,
  }))
}

const bucketList = CONTEXT_BUCKETS.map((b) => `${b} (${BUCKET_INFO[b].holds})`).join("; ")

export const TOOLS: Tool[] = [
  // ── Start here ──

  tool({
    name: "get_checkin",
    title: "Pay check-in",
    access: "memory",
    description:
      "Start here: the pay check-in in one call, for when a pay lands, the start of a money conversation, or how things stand. In a fixed order: cashflow (this month, so far and by month end), spare (left by month end after everything planned), savings, pay (what landed, the next one), allocation (this pay's lines, whether it's agreed, what it leaves, anything uncovered, suggestedLines), suggestion (one recommendation), forPartner (what only the other member can decide, with where each stands). spoken is the brief to read out as it is. Also forYou (questions waiting on this member: answer_question with the id), coaching (wins, at most one nudge, the household's goals with progress, trends), context (preferences), openItems and data_health; receiptPhotosWaiting when receipts snapped in the app wait for you to read (get_receipt_photos). It asks the partner forPartner's questions (each once) and keeps the check-in so the next can say what changed; notifyPartner false only looks.",
    input: {
      memberId,
      notifyPartner: z.boolean().optional().describe("Ask the partner their questions (default true; only for your own check-in)"),
    },
    run: async ({ memberId: id, notifyPartner }) => {
      const [checkIn, photos] = await Promise.all([
        loadCheckIn({ memberId: id ?? null, notifyPartner }),
        waitingPhotos(),
      ])
      return photos.length > 0 ? { ...checkIn, receiptPhotosWaiting: photos.length } : checkIn
    },
  }),

  tool({
    name: "get_overview",
    title: "Accounts and the month",
    access: "read",
    description:
      "Every account with its balance (cards and loans negative when owed), whose it is (holder by name, null for joint), purpose, pending transactions and balanceWithPending; net worth (accounts plus assets valued by hand, with each asset's id); this month as Home shows it (in so far and expected, out so far, planned and projected, net, left to spend, and the pays still due); the household's people; and data_health (stale feeds, drift from the bank's balance). Check data_health before relying on the numbers. bankFeeds true adds each Akahu feed's sync status and recent failures.",
    input: { bankFeeds: z.boolean().optional() },
    run: async ({ bankFeeds }) => {
      const overview = await getAkahuOverview().catch(
        (err: Error): AkahuOverview => ({ connected: true, error: err.message, accounts: [] })
      )
      const [settings, accounts, assets, health, people, inputs] = await Promise.all([
        getSettings(),
        getAccountsWithBalances(),
        getAssets(),
        loadDataHealth(overview),
        household(),
        loadPlanInputs(),
      ])
      const [home, purposes, feeds] = await Promise.all([
        loadMonthFigures({ inputs }),
        must<{ id: number; purpose: string | null; spendable: boolean | null }[]>(
          (await getDb()).from("accounts").select("id, purpose, spendable")
        ),
        bankFeeds ? syncStatus(overview).catch((err: Error) => ({ error: err.message })) : null,
      ])
      const byId = new Map(health.accounts.map((a) => [a.accountId, a]))
      const purpose = new Map(purposes.map((p) => [p.id, p]))
      const worth = buildNetWorth(accounts, assets)
      const due = inputs?.paysDue ?? []
      return {
        ...settings,
        today: todayLocal(),
        you: people.you,
        people: people.people,
        accounts: accounts.map((a) => ({
          ...a,
          holder: people.holderOf(a.id),
          purpose: purpose.get(a.id)?.purpose ?? null,
          spendable: purpose.get(a.id)?.spendable ?? null,
          pending: health.pendingTransactions.filter((p) => p.accountId === a.id),
          balanceWithPending: byId.get(a.id)?.balanceWithPending ?? a.balance,
          bankBalance: byId.get(a.id)?.bankBalance ?? null,
        })),
        netWorth: { netWorth: worth.netWorth, owned: worth.owned, owed: worth.totals.debts, totals: worth.totals, assets: worth.assets },
        thisMonth: {
          inSoFar: home.in.soFar,
          inExpected: home.in.expected,
          outSoFar: home.out.soFar,
          outPlanned: home.out.planned,
          outProjected: home.out.projected,
          netByMonthEnd: home.net,
          leftToSpend: home.leftToSpend,
          paysStillDue: due,
          stillExpected: expectedFrom(due),
        },
        ...(feeds && { bankFeeds: feeds }),
        data_health: health,
      }
    },
  }),

  tool({
    name: "get_context",
    title: "Household context",
    access: "read",
    description: `The household's lasting context, in small buckets of one-line entries for the family or one member: ${bucketList}. Pass buckets to read only those a task needs. Goals aren't here: get_goals. Each entry has who it's about, who added it, when (review: old enough to check it still holds). waitingToConfirm are entries about a member they haven't confirmed yet: don't rely on them. notes true adds the open items (to-dos and observations).`,
    input: {
      buckets: z.array(z.enum(CONTEXT_BUCKETS)).optional(),
      includeRetired: z.boolean().optional(),
      notes: z.boolean().optional(),
    },
    run: async ({ buckets, includeRetired, notes }) => ({
      ...(await getContext({ buckets, includeRetired })),
      ...(notes && { openItems: await openNotes() }),
    }),
  }),

  tool({
    name: "save_context_entry",
    title: "Save to the household context",
    access: "memory",
    description: `Save something lasting once they agree: a standing rule, a preference (how someone likes things handled, coached or asked), a key date. Pass id to change an entry, or id and retire (a reason) to retire one that no longer holds. One line of at most ${ENTRY_MAX} characters, about the family (aboutMemberId null) or one member; at most ${BUCKET_LIMIT} per person per bucket. A standing rule about who pays takes subject and payerMemberId; the usual split is checked against it. Anything about the other member is saved as proposed and asked of them to confirm. Goals go to save_goal, to-dos to save_note.`,
    input: {
      id: z.number().int().positive().optional().describe("The entry to change or retire; omit to add one"),
      retire: z.string().trim().min(1).max(300).optional().describe("Retire the entry, with this reason"),
      bucket: z.enum(CONTEXT_BUCKETS).optional().describe("Needed when adding"),
      aboutMemberId: z.string().trim().min(1).nullable().optional().describe("The member it's about, by id or name; null for the whole family (the default when adding)"),
      content: z.string().trim().min(1).max(ENTRY_MAX).optional().describe("Needed when adding"),
      subject: z.string().trim().min(2).max(80).nullable().optional().describe("For a standing rule about who pays: what it's about"),
      payerMemberId: z.string().trim().min(1).nullable().optional().describe("For a standing rule about who pays: the member who pays"),
    },
    run: async ({ id, retire, aboutMemberId, payerMemberId, ...rest }) => {
      if (retire) {
        if (!id) throw new Error("Give the id of the entry to retire")
        return retireContextEntry(id, retire)
      }
      // left out: a change keeps who it's about, a new entry is the family's
      const about = aboutMemberId === undefined ? (id ? undefined : null) : await memberOrNull(aboutMemberId)
      const payer = await memberOrNull(payerMemberId)
      return saveContextEntry({
        id,
        ...rest,
        ...(about !== undefined && { aboutMemberId: about }),
        ...(payer !== undefined && { payerMemberId: payer }),
      })
    },
  }),

  tool({
    name: "get_system_guide",
    title: "System guide",
    access: "read",
    description:
      "Read before planning: a markdown guide to this household's Cascadale. The members and their pay schedules, every account with its id, owner and purpose, the standing rules, what the seven concepts mean (categorisation, budgets, recurring payments, one-offs, short- and long-term goals, pay allocations) and questions, how pay cycles work, the order of planning, and the rules to keep.",
    run: buildSystemGuide,
  }),

  // ── Questions to Amit, Mary or both ──

  tool({
    name: "get_questions",
    title: "Questions",
    access: "read",
    description:
      "The household's questions, as they stand for a member (the signed-in person by default): forYou are open and waiting on them, waitingOnOthers are open and waiting on someone else, answered are settled (with all). Each has who it's to (a name or Both), who asked (Claude, Cascadale or a member), its kind (yes_no, choice, amount, date, text, task, approval), options, what it's about (refType, refId), each member's answer, and waitingOn. Approvals of usual-split and income changes are questions too.",
    input: { memberId, all: z.boolean().optional() },
    run: async ({ memberId: id, all }) => listQuestions({ memberId: id ? await asker(id) : undefined, all }),
  }),

  tool({
    name: "ask_question",
    title: "Ask a question",
    access: "memory",
    description:
      "Ask Amit, Mary or both something only they can answer or decide, rather than leaving it in this conversation: it shows on Home with the right buttons, in their check-in, and as a notification. to is a member's name or id, or both. kind: yes_no, choice (give options), amount, date, text, or task (something to do, ticked off when done). Approvals aren't asked here: proposing a usual-split change asks for its approval itself. Point it at what it's about with refType and refId (e.g. transaction and its id; allocation and the pay cycle's start date) so a question still open about the same thing is updated, not asked twice. Keep question to one line (300 characters) and put anything they need in detail. Read the preferences bucket of get_context for how each likes to be asked.",
    input: {
      to: z.string().trim().min(1).describe('A member by name or id, or "both"'),
      kind: z.enum(QUESTION_KINDS.filter((k) => k !== "approval") as [string, ...string[]]),
      question: z.string().trim().min(1).max(300),
      detail: z.string().trim().max(1000).optional(),
      options: z.array(z.string().trim().min(1).max(80)).max(8).optional().describe("For a choice: two or more"),
      refType: z.enum(QUESTION_REFS).optional(),
      refId: z.union([z.string().trim().min(1), z.number().int()]).optional(),
      dueDate: isoDate.optional(),
    },
    run: async ({ to, kind, ...q }) => {
      const toMemberId = to.toLowerCase() === "both" ? null : await asker(to)
      return askQuestion({ ...q, kind: kind as (typeof QUESTION_KINDS)[number], toMemberId }, { askedVia: "claude" })
    },
  }),

  tool({
    name: "answer_question",
    title: "Answer a question",
    access: "action",
    description: `${CHANGES_DATA} Answer a question waiting on the signed-in person, once they've said so in this conversation: value is true/false (yes_no), one of the options (choice), a number (amount), yyyy-MM-dd (date), their words (text), true (task done), or approve/reject (approval: this approves or rejects the change it points at, which then applies). A question to both stays open for the other member unless forBoth (only when they say they're answering for both). Or withdraw (a reason) a question that's no longer needed. Never answer for the other member.`,
    input: {
      id: z.number().int().positive(),
      value: z.union([z.boolean(), z.number(), z.string()]).optional(),
      note: z.string().trim().max(1000).optional().describe("Anything they added, or why they rejected it"),
      forBoth: z.boolean().optional(),
      withdraw: z.string().trim().min(1).max(300).optional().describe("Withdraw it, with this reason"),
    },
    run: async ({ id, value, note, forBoth, withdraw }) => {
      if (withdraw) return { question: await withdrawQuestion(id, withdraw) }
      if (value === undefined) throw new Error("Give the answer (value), or withdraw with a reason")
      return answerQuestion(id, { value, note, forBoth }, { madeBy: "claude" })
    },
  }),

  // ── Categorisation ──

  tool({
    name: "get_categorisation",
    title: "Categorisation",
    access: "read",
    description:
      "Everything about categorising: stats, uncategorized transactions grouped by merchant key (biggest first), low-confidence rules worth checking, the corrections the household made on Home (waiting to be taken in, and recently taken in: their word on how they see their spending), and every category with its kind, budget, period and number of transactions (the ids categorize takes).",
    run: async () => {
      await freshCategories()
      const [merchants, lowRules, stats, corrections, categories] = await Promise.all([
        getUncategorizedMerchants(),
        getRuleReview("low"),
        getCategorizationStats(),
        getCorrections(),
        getCategoriesWithUsage(),
      ])
      return {
        stats,
        uncategorizedMerchants: merchants.slice(0, 50),
        lowConfidenceRules: lowRules.slice(0, 50),
        corrections: { waiting: corrections.waiting, recentlyTakenIn: corrections.recentlyTakenIn.slice(0, 20) },
        categories: categories.map((c) => ({ ...c, budgetPeriod: c.monthlyBudget === null ? null : budgetPeriod(c) })),
      }
    },
  }),

  tool({
    name: "categorize",
    title: "Categorize",
    access: "action",
    description: `${CHANGES_DATA} One of: merchantKey and categoryId (every uncategorized transaction of that merchant, remembered as its rule); transactionId and categoryId (that transaction, learning a rule for its merchant and moving its others; onlyThis true for a one-time exception instead; null clears it); transactionId and oneOffId (count it towards a one-off payment, in the one-off's account); auto true (run every rule over the uncategorized transactions); takeInCorrections true (take in the household's corrections from Home now rather than with the morning sync).`,
    input: {
      merchantKey: z.string().trim().min(1).optional(),
      transactionId: z.number().int().positive().optional(),
      categoryId: z.number().int().positive().nullable().optional(),
      onlyThis: z.boolean().optional(),
      oneOffId: z.number().int().positive().optional(),
      auto: z.boolean().optional(),
      takeInCorrections: z.boolean().optional(),
    },
    run: ({ merchantKey, transactionId, categoryId, onlyThis, oneOffId, auto, takeInCorrections }) => {
      if (auto) return act(runAutoCategorize())
      if (takeInCorrections) return act(takeInCorrectionsNow())
      if (merchantKey) {
        if (!categoryId) throw new Error("Give the categoryId for the merchant")
        return act(categorizeMerchant(merchantKey, categoryId))
      }
      if (!transactionId) throw new Error("Give merchantKey, transactionId, auto or takeInCorrections")
      if (oneOffId !== undefined) return act(moveTransaction(transactionId, { oneOffId }, false))
      if (categoryId === undefined) throw new Error("Give categoryId (or null to clear it) or oneOffId")
      return onlyThis
        ? act(moveTransaction(transactionId, { categoryId }, false))
        : act(setTransactionCategory(transactionId, categoryId))
    },
  }),

  tool({
    name: "search_transactions",
    title: "Search transactions",
    access: "read",
    description: `Transactions newest first, ${PAGE_SIZE} per page, with the total count and money in/out across every match. Amounts are signed: negative is money out.`,
    input: {
      accountId: z.number().int().positive().optional(),
      categoryId: z.number().int().positive().optional(),
      uncategorized: z.boolean().optional().describe("Only transactions with no category"),
      month: yearMonth.optional().describe("Only this month, as yyyy-MM"),
      query: z.string().optional().describe("Text the description contains"),
      page: z.number().int().positive().optional(),
    },
    run: ({ accountId, categoryId, uncategorized, month, query, page }) =>
      getTransactions({ account: accountId, category: uncategorized ? "none" : categoryId, month, q: query, page }),
  }),

  // ── Budgets ──

  tool({
    name: "get_budgets",
    title: "Budgets",
    access: "read",
    description:
      "Each budget against its own period (a weekly one this week, Monday to Sunday; a monthly one this calendar month): budget, spent (net of refunds), left, expectedByNow at an even pace, pace (over, ahead or on_pace), percentOfIncome when it's a percent of projected income; projected monthly income; this month's spending in categories with no budget. With month (yyyy-MM), also every expense category's spending that month against its monthly budget (whose \"mine\" for only your accounts).",
    input: { month: yearMonth.optional(), whose },
    run: async ({ month, whose: who }) => {
      const progress = await budgetProgress()
      if (!month) return progress
      if (who !== "mine") return { ...progress, spending: { month, whose: "everyone", categories: await getCategorySpend(month) } }
      const { mine } = await household()
      return { ...progress, spending: { month, whose: "mine", categories: await getCategorySpendFor(month, mine) } }
    },
  }),

  tool({
    name: "set_budgets",
    title: "Set budgets",
    access: "action",
    description: `${CHANGES_DATA} Set the budget of one or more expense categories, weekly (Monday to Sunday) or monthly (the default): a fixed amount, or a percent of projected monthly income. An amount of 0 clears it.`,
    input: {
      budgets: z
        .array(
          z.object({
            categoryId: z.number().int().positive(),
            amount: z.number().nonnegative().optional().describe("A fixed amount for the period; omit when giving percent"),
            percent: z.number().positive().max(100).optional().describe("A percent of projected monthly income; omit when giving amount"),
            period: z.enum(BUDGET_PERIODS).optional(),
          })
        )
        .min(1),
    },
    run: ({ budgets }) => act(setCategoryBudgets(budgets)),
  }),

  // ── Recurring payments ──

  tool({
    name: "get_recurring_payments",
    title: "Recurring payments",
    access: "read",
    description:
      "The household's bills that repeat. saved: the recurring payments the household keeps (name, amount, every, monthly, nextDate, accountId it's paid from, payer, categoryId, matchKeys, savedInAccountId where money is held for it, notes). detected: what the transactions show going out on a schedule (by paying account and merchant, or \"to:<id>\" for a transfer into a household account), each with cadence, typical/last/min/max amount, next expected date, owner, confidence and savedAs (the saved payment it matches, null when it isn't saved yet). A transfer whose description changes each month can be missed by detection: save it by hand. cards: what each credit card owes and when it's usually paid. all includes ended ones.",
    input: { months, all: z.boolean().optional() },
    run: async ({ months: m, all }) => {
      const [saved, { payments }, cards, { members }] = await Promise.all([
        listRecurringPayments({ all }),
        loadRecurringPayments(m ?? 3),
        loadCardPositions(m ?? 3),
        getMembers(),
      ])
      const payer = (id: string | null) => (id === null ? "Both" : (members.find((x) => x.id === id)?.name ?? null))
      return {
        today: todayLocal(),
        saved: saved.map((r) => ({ ...r, payer: payer(r.payerMemberId) })),
        detected: payments.map((p) => ({
          ...p,
          savedAs:
            saved.find(
              (r) => r.matchKeys.includes(p.matchKey.toLowerCase()) && (r.accountId === null || r.accountId === p.fromAccountId)
            )?.id ?? null,
        })),
        cards,
      }
    },
  }),

  tool({
    name: "save_recurring_payment",
    title: "Save a recurring payment",
    access: "action",
    description: `${CHANGES_DATA} Add a recurring payment (a bill that repeats: the mortgage, insurance, a subscription, a regular transfer) or change one (id; fields left out keep their value), or end one (id and end, the last date: cancelled or paid off; kept as history). amount is what goes out each time, every is ${RECURRING_EVERY.join(", ")}. accountId is the account it's paid from; payerMemberId whose pay covers it (null when it's shared); matchKeys the merchant keys (or "to:<accountId>") its payments carry, from get_recurring_payments' detected; savedInAccountId the account money is held in for it, if any. Fund it on a usual-split line with recurringPaymentId (change_usual_split).`,
    input: {
      id: z.number().int().positive().optional(),
      end: isoDate.optional().describe("End it from this date"),
      name: z.string().trim().min(1).max(80).optional().describe("Needed when adding"),
      amount: z.number().positive().optional().describe("Needed when adding"),
      every: z.enum(RECURRING_EVERY).optional().describe("Needed when adding"),
      nextDate: isoDate.nullable().optional(),
      accountId: z.number().int().positive().nullable().optional(),
      payerMemberId: z.string().trim().min(1).nullable().optional().describe("By id or name; null when shared"),
      categoryId: z.number().int().positive().nullable().optional(),
      matchKeys: z.array(z.string().trim().min(1)).max(20).optional(),
      savedInAccountId: z.number().int().positive().nullable().optional(),
      notes: z.string().trim().max(500).nullable().optional(),
    },
    run: async ({ id, end, payerMemberId, ...fields }) => {
      if (end) {
        if (!id) throw new Error("Give the id of the payment to end")
        return endRecurringPayment(id, end)
      }
      const current = id ? (await listRecurringPayments({ all: true })).find((r) => r.id === id) : undefined
      if (id && !current) throw new Error("Recurring payment not found")
      const payer = await memberOrNull(payerMemberId)
      const name = fields.name ?? current?.name
      const amount = fields.amount ?? current?.amount
      const every = fields.every ?? current?.every
      if (!name || !amount || !every) throw new Error("A new recurring payment needs name, amount and every")
      return saveRecurringPayment({
        id,
        name,
        amount,
        every,
        nextDate: fields.nextDate !== undefined ? fields.nextDate : current?.nextDate,
        accountId: fields.accountId !== undefined ? fields.accountId : current?.accountId,
        payerMemberId: payer !== undefined ? payer : current?.payerMemberId,
        categoryId: fields.categoryId !== undefined ? fields.categoryId : current?.categoryId,
        matchKeys: fields.matchKeys ?? current?.matchKeys,
        savedInAccountId: fields.savedInAccountId !== undefined ? fields.savedInAccountId : current?.savedInAccountId,
        notes: fields.notes !== undefined ? fields.notes : current?.notes,
      })
    },
  }),

  // ── One-off payments ──

  tool({
    name: "get_one_offs",
    title: "One-off payments",
    access: "read",
    description: `Every one-off payment: a known cost coming once (a trip, rates, a fee, a purchase), gathered in an account and paid out by a finish date, in one go or in parts. Each has its payer (a member, or Both), where it stands, what it still needs, the next planned moves, the linked transactions, and linkable: transactions in its account since it started that no one-off counts yet. ${ONE_OFF_FIELDS}`,
    run: () => oneOffPayments(true),
  }),

  tool({
    name: "save_one_off",
    title: "Save a one-off payment",
    access: "action",
    description: `${CHANGES_DATA} Add a one-off payment or change one (oneOffId; fields left out stay as they are). link counts transactions towards it (money in for it, or a payment out of it, in its account; from get_one_offs' linkable): a linked payment comes out of its category's spending. unlink stops counting one. Moving it to another account unlinks the transactions in the old one. payerMemberId is whose pay funds it (null for both). Fund it from a pay on a usual-split line (oneOffId) or as a line of one pay's allocation.`,
    input: {
      oneOffId: z.number().int().positive().optional().describe("The one-off to change; omit to add one"),
      name: z.string().trim().min(1).optional().describe("Needed when adding"),
      total: z.number().positive().optional().describe("The whole amount; needed when adding"),
      accountId: z.number().int().positive().optional().describe("Where the money is gathered and paid from; needed when adding"),
      finishDate: isoDate.optional().describe("When it's paid, or the last part is; needed when adding"),
      startDate: isoDate.optional().describe("When putting money in starts. Defaults to today when adding."),
      outMode: z.enum(ONE_OFF_OUT_MODES).optional().describe("single (the default) or spread: in parts every outEvery"),
      outEvery: z.enum(ONE_OFF_FREQUENCIES).optional(),
      inEvery: z.enum(ONE_OFF_FREQUENCIES).optional().describe("How often money goes in for it. Defaults to month."),
      setAside: z.number().nonnegative().optional().describe("Already in the account for it, not from a linked transaction"),
      payerMemberId: z.string().trim().min(1).nullable().optional().describe("By id or name; null for both"),
      note: z.string().optional(),
      link: z.array(z.number().int().positive()).optional().describe("Transaction ids to count towards it"),
      unlink: z.number().int().positive().optional().describe("A transaction id to stop counting"),
    },
    run: async ({ oneOffId, link, unlink, payerMemberId, ...changes }) => {
      const onlyLinks = Object.values(changes).every((v) => v === undefined) && payerMemberId === undefined
      let id = oneOffId
      if (!(onlyLinks && id)) {
        const current = id
          ? await must<OneOff | null>((await getDb()).from("one_offs").select(COLUMNS.oneOffs).eq("id", id).maybeSingle())
          : null
        if (id && !current) throw new Error("One-off payment not found")
        const o = {
          name: changes.name ?? current?.name,
          total: changes.total ?? current?.total,
          accountId: changes.accountId ?? current?.accountId,
          startDate: changes.startDate ?? current?.startDate ?? todayLocal(),
          finishDate: changes.finishDate ?? current?.finishDate,
          outMode: changes.outMode ?? current?.outMode ?? "single",
          outEvery: changes.outEvery ?? current?.outEvery ?? null,
          inEvery: changes.inEvery ?? current?.inEvery ?? "month",
          setAside: changes.setAside ?? current?.setAside ?? 0,
          note: changes.note ?? current?.note ?? null,
        }
        const form = new FormData()
        if (id) form.set("id", String(id))
        for (const [key, value] of Object.entries(o)) {
          if (value !== undefined && value !== null) form.set(key, String(value))
        }
        id = (await act(saveOneOff(form))).id
        const payer = await memberOrNull(payerMemberId)
        if (payer !== undefined) {
          await must((await getDb()).from("one_offs").update({ payer_member_id: payer }).eq("id", id))
        }
      }
      if (unlink) await act(unlinkOneOffTransaction(unlink))
      if (link?.length) await act(linkOneOffTransactions(id!, link))
      return (await oneOffPayments(false)).find((o) => o.oneOffId === id) ?? { oneOffId: id }
    },
  }),

  // ── Goals ──

  tool({
    name: "get_goals",
    title: "Goals",
    access: "read",
    description:
      "The household's goals: what they choose to save for or pay down, short term (within a year) or long term. Each has kind (save or pay_down), target, targetDate, the account it's held in, owner (null for the family), forWhom, and progress from that account: current (saved, or still owed for pay_down), toGo, share, monthsLeft and perMonth (toGo over the months left). all includes achieved and ended ones.",
    input: { all: z.boolean().optional() },
    run: async ({ all }) => {
      const [goals, { members }] = await Promise.all([listGoals({ all }), getMembers()])
      return goals.map((g) => ({ ...g, owner: g.ownerMemberId ? (members.find((m) => m.id === g.ownerMemberId)?.name ?? null) : "Family" }))
    },
  }),

  tool({
    name: "save_goal",
    title: "Save a goal",
    access: "action",
    description: `${CHANGES_DATA} Add a goal or change one (id; fields left out keep their value), or close one (id and close: achieved, or ended when it's no longer wanted). horizon short (within about a year, e.g. a Christmas trip) or long (e.g. an emergency fund, flights in 2028); kind save, or pay_down for a debt (its account is the debt's, target what's left owed at the end, usually 0). accountId is where it's held, so progress follows the balance. ownerMemberId for one member's goal (null for the family); forWhom when it's for someone else (e.g. Daniel). Fund it on a usual-split line with goalId (change_usual_split), or as a line of one pay.`,
    input: {
      id: z.number().int().positive().optional(),
      close: z.enum(["achieved", "ended"]).optional(),
      name: z.string().trim().min(1).max(80).optional().describe("Needed when adding"),
      horizon: z.enum(GOAL_HORIZONS).optional().describe("Needed when adding"),
      kind: z.enum(GOAL_KINDS).optional(),
      target: z.number().nonnegative().nullable().optional(),
      targetDate: isoDate.nullable().optional(),
      accountId: z.number().int().positive().nullable().optional(),
      ownerMemberId: z.string().trim().min(1).nullable().optional().describe("By id or name; null for the family"),
      forWhom: z.string().trim().max(80).nullable().optional(),
      notes: z.string().trim().max(500).nullable().optional(),
    },
    run: async ({ id, close, ownerMemberId, ...fields }) => {
      if (close) {
        if (!id) throw new Error("Give the id of the goal to close")
        return closeGoal(id, close)
      }
      const current = id
        ? await must<Goal | null>((await getDb()).from("goals").select(COLUMNS.goals).eq("id", id).maybeSingle())
        : null
      if (id && !current) throw new Error("Goal not found")
      const owner = await memberOrNull(ownerMemberId)
      const name = fields.name ?? current?.name
      const horizon = fields.horizon ?? current?.horizon
      if (!name || !horizon) throw new Error("A new goal needs name and horizon")
      const keep = <K extends keyof typeof fields & keyof Goal>(k: K) => (fields[k] !== undefined ? fields[k] : (current?.[k] ?? null))
      return saveGoal({
        id,
        name,
        horizon,
        kind: fields.kind ?? current?.kind,
        target: keep("target") as number | null,
        targetDate: keep("targetDate") as string | null,
        accountId: keep("accountId") as number | null,
        ownerMemberId: owner !== undefined ? owner : (current?.ownerMemberId ?? null),
        forWhom: keep("forWhom") as string | null,
        notes: keep("notes") as string | null,
      })
    },
  }),

  // ── Pay allocations ──

  tool({
    name: "get_usual_split",
    title: "Usual split",
    access: "read",
    description:
      "How each member's pay usually splits (the long-term plan): its lines grouped by whose pay they come from (or Shared), each with amount, every (week, fortnight, month, once), monthly, the accounts it leaves and goes into, and what it funds (a recurring payment, a goal, a one-off, or a budget's category); unfunded lists the recurring payments and goals no line funds yet; today has the household's monthly figures. memberId shows only theirs and the shared lines. check true adds each line against what actually goes out and who pays (amounts more than 5% apart, the wrong payer, a standing rule broken) and the recurring payments no line covers. Every pay's allocation starts from this split.",
    input: { memberId, check: z.boolean().optional(), months },
    run: async ({ memberId: id, check, months: m }) => {
      const split = await usualSplit(id)
      if (!check) return split
      const out = await loadPlanVsActual(m ?? 3)
      return { ...split, check: { months: m ?? 3, items: out.items, unplanned: out.unplanned, standingRules: out.rules } }
    },
  }),

  tool({
    name: "change_usual_split",
    title: "Propose a usual-split change",
    access: "action",
    description: `${CHANGES_DATA} Propose adding a line to the usual split (no id), changing one (id; fields left out keep their value), or removing one (id and remove true). Nothing moves until it's approved: an approval question goes to whoever can approve (either member for a shared line, its owner for a personal one), answered with answer_question. purpose: recurring (funds a recurring payment: recurringPaymentId), goal (goalId), one_off (oneOffId), spending (a budget's category: categoryId). Rejected when it breaks a standing rule about who pays, unless override (only when the household has changed its mind; then update the rule).`,
    input: {
      id: z.number().int().positive().optional().describe("The line to change or remove; omit to add one"),
      remove: z.boolean().optional(),
      ...PlanItemFields.partial().omit({ fromMemberId: true }).shape,
      fromMemberId: z.string().trim().min(1).nullable().optional().describe("Whose pay it comes from, by id or name; omit to take it from fromAccountId's holder; null for shared"),
      reason,
      override: z.boolean().optional(),
    },
    run: async ({ id, remove, reason: why, override, fromMemberId, ...fields }) => {
      const who = { askedBy: await asker(), madeBy: "claude" as const, reason: why }
      if (remove) {
        if (!id) throw new Error("Give the id of the line to remove")
        return proposeRemove(id, who)
      }
      const from = await memberOrNull(fromMemberId)
      return proposeUpsert({ id, ...fields, ...(from !== undefined && { fromMemberId: from }) }, who, { override })
    },
  }),

  tool({
    name: "get_allocation",
    title: "This pay's allocation",
    access: "read",
    description:
      "A member's allocation for this pay (the signed-in person's by default) and where they stand in the pay cycle (payday to the next). lines: this pay's own; one with planItemId sets that usual-split line for this pay (0 skips it), one without is a move of this pay's own (toAccountId, or match for money leaving the household). agreedBy and agreedAt (null: nothing's agreed yet, so the usual split applies); stale: a sync has brought in a pay or a move since, so look again. moves: every move from their pay this cycle with planned, done and status; otherMoves: transfers out nothing covers. position: pay received and due, bills due before the next payday, leftInPayAccount, uncovered; budgets: each budget's share this cycle. accounts: the ids to use.",
    input: { memberId },
    run: async ({ memberId: id }) => {
      const member = await resolveMember(id)
      const [current, p, { members }] = await Promise.all([currentShortTerm(member.id), loadMemberPosition(member.id), getMembers()])
      if (!current) return { member: member.name, allocation: null, reason: "No plan yet, or no accounts are marked as theirs." }
      const { basis, saved, allocation, stale } = current
      const mine = new Set(basis.args.mine)
      return {
        member: member.name,
        memberId: member.id,
        today: p.today,
        cycle: allocation.cycle,
        pay: allocation.pay,
        summary: saved?.summary ?? null,
        madeBy: saved?.madeBy ?? null,
        agreedBy: saved?.agreedBy ? (members.find((m) => m.id === saved.agreedBy)?.name ?? null) : null,
        agreedAt: saved?.agreedAt ?? null,
        stale,
        lines: saved?.lines ?? [],
        moves: allocation.moves,
        otherMoves: allocation.otherMoves,
        movesSoFar: basis.moves,
        position: p.position,
        budgets: await budgetsThisCycle(p),
        accounts: basis.inputs.accounts.map((a) => ({ id: a.id, name: a.name, type: a.type, balance: a.balance, yours: mine.has(a.id) })),
      }
    },
  }),

  tool({
    name: "preview_allocation",
    title: "Preview this pay's allocation",
    access: "read",
    description:
      "Try lines for a member's allocation for this pay without saving them: what's left in the pay account after the bills and moves still to come, and any bill or move left uncovered, against the allocation as it is. Lines are as agree_allocation takes them.",
    input: { memberId, lines: z.array(z.object(ALLOCATION_LINE)).describe("Every line of this pay's own") },
    run: async ({ memberId: id, lines }) => {
      const [now, next] = await Promise.all([loadMemberPosition(id), loadMemberPosition(id, { lines: lines.map(toLine) })])
      const brief = (x: typeof now.position) => ({
        leftInPayAccount: x.leftInPayAccount,
        leftInYourAccounts: x.leftInYourAccounts,
        movesLeft: x.movesLeft,
        uncovered: x.uncovered,
      })
      return {
        member: next.member.name,
        payAccount: next.position.payAccount,
        nextPayday: next.position.cycle.end,
        current: brief(now.position),
        withTheseLines: brief(next.position),
        moves: next.position.moves,
        billsDue: next.position.billsDue,
        saved: false,
      }
    },
  }),

  tool({
    name: "agree_allocation",
    title: "Agree this pay's allocation",
    access: "action",
    description: `${CHANGES_DATA} Save the signed-in member's allocation for this pay once they've agreed it: the usual split with this pay's own lines on top, replacing the lines there were (pass every line to keep, or none to follow the usual split). A line with planItemId sets that line for this pay (0 skips it, e.g. no Sharesies this pay); one without is a move of this pay's own (toAccountId, or toAccountId null and match for money leaving the household), e.g. $1,800 to a short-term goal's account. fromAccountId must be one of theirs. Each line needs its reason; summary is this pay in a sentence; reason is why, in their words. Saved against this pay with who agreed it. Only for the signed-in member: ask the other member (ask_question, refType allocation) for theirs. Try lines first with preview_allocation.`,
    input: {
      lines: z.array(z.object(ALLOCATION_LINE)).describe("Every line of this pay's own"),
      summary: z.string().trim().max(400).optional().describe("A one-line summary of this pay; omit to keep the current one"),
      reason,
    },
    run: async ({ lines, summary, reason: why }) => {
      const you = await resolveMember()
      const { before, shortTerm } = await setShortTerm(lines.map(toLine), summary, { memberId: you.id, by: "claude", agreedBy: you.id })
      await logChange({
        entity: "short_term",
        entityId: shortTerm.id,
        action: "set",
        who: { askedBy: you.id, madeBy: "claude", reason: why },
        before: before ? { lines: before.lines, summary: before.summary } : null,
        after: { lines: shortTerm.lines, summary: shortTerm.summary },
      })
      // a question asking them to set it has done its job
      await closeByRef("allocation", shortTerm.cycleStart, "done", you.id).catch(() => {})
      return { member: you.name, ...shortTerm, stale: false }
    },
  }),

  tool({
    name: "get_allocation_history",
    title: "Allocations pay by pay",
    access: "read",
    description:
      "A member's allocations pay by pay, newest first: each pay's status (agreed; not_agreed: it passed with nothing agreed, so the usual split applied; open: this pay; legacy), who agreed it, the summary, each line against the usual split (diff), and the moves' progress. trends lists lines that have gone the same way 3 or more pays running, each with the usual-split change worth proposing.",
    input: { memberId, pays: z.number().int().min(1).max(26).optional().describe("How many pays back (default 12)") },
    run: ({ memberId: id, pays }) => loadAllocationHistory(id ?? null, pays ?? 12),
  }),

  tool({
    name: "get_changes",
    title: "Changes",
    access: "read",
    description:
      "What's changed and what's waiting. log: every change to the usual split, pay allocations, purchases, income sources and classifications since a date (default the last 30 days), newest first, with who asked, who made it, why, and before and after. pending: changes waiting for approval (or with status, those approved or rejected), with who can approve each. planItemId adds that usual-split line's whole history.",
    input: {
      since: isoDate.optional(),
      status: z.enum(["pending", "approved", "rejected", "all"]).optional(),
      planItemId: z.number().int().positive().optional(),
    },
    run: async ({ since, status, planItemId }) => {
      const [log, pending, history] = await Promise.all([
        changeLog(since),
        listPending(status ?? "pending"),
        planItemId ? planHistory(planItemId) : null,
      ])
      return { log, pending, ...(history && { history }) }
    },
  }),

  // ── Reports and purchases ──

  tool({
    name: "get_report",
    title: "Report",
    access: "read",
    description:
      "cashflow: income, spending and net per month, ending at month (transfers excluded; uncategorized money counts). category_spending: net spending per expense category for month, with each one's monthly budget (whose \"mine\" for only your accounts). income_statement: income and expense lines per category for month, with each line's total over the averaging window. month defaults to the latest with transactions.",
    input: {
      kind: z.enum(["cashflow", "category_spending", "income_statement"]),
      month: yearMonth.optional(),
      months: z.number().int().min(1).max(60).optional().describe("For cashflow: how many months (default 12)"),
      whose,
    },
    run: async ({ kind, month, months: n, whose: who }) => {
      const m = await monthOrLatest(month)
      if (kind === "cashflow") return { kind, months: await getMonthlyCashflow(m, n) }
      if (kind === "income_statement") {
        const window = await getAverageWindow()
        return { kind, month: m, window, ...(await getIncomeStatement(m, window)) }
      }
      await freshCategories()
      if (who !== "mine") return { kind, month: m, whose: "everyone", categories: await getCategorySpend(m) }
      const { mine } = await household()
      return { kind, month: m, whose: "mine", categories: await getCategorySpendFor(m, mine) }
    },
  }),

  tool({
    name: "what_if",
    title: "What if we buy this?",
    access: "read",
    description:
      "Weigh a purchase against a member's real numbers, saving nothing: a verdict (affordable, affordable_with_changes, not_affordable) with a headline; the effect on this pay cycle and the next three; how many weeks each goal slips; bills left uncovered; every option weighed (pay now, card, wait for the next pay, spread over pays, use a buffer, hold back a goal) with its knock-on effects; and the assumptions. Pass its whatIfId to commit_purchase once they say yes.",
    input: {
      memberId,
      amount: z.number().positive(),
      date: isoDate.optional().describe("When they'd buy it; defaults to today"),
      accountId: z.number().int().positive().optional().describe("The account it would come from (a card puts it on the card); defaults to their pay account"),
      description: z.string().trim().min(1).max(120),
      spreadOver: z.number().int().min(2).max(12).optional(),
    },
    run: ({ memberId: id, amount, date, accountId, description, spreadOver }) =>
      runWhatIf({ memberId: id, amount, date: date ?? todayLocal(), accountId: accountId ?? null, description, spreadOver: spreadOver ?? null }),
  }),

  tool({
    name: "commit_purchase",
    title: "Go ahead with a purchase",
    access: "action",
    description: `${CHANGES_DATA} Once they've said yes to a what_if option: record the purchase as a one-off and apply the option with today's numbers. An option for this pay only updates their allocation; one that changes the usual split (spread_over_N) is proposed for approval.`,
    input: {
      whatIfId: z.string().trim().min(4),
      option: z.string().trim().min(1).describe("An option id from what_if, e.g. pay_now, wait_until_next_pay, spread_over_3, pause_goal"),
      reason,
    },
    run: ({ whatIfId, option, reason: why }) => commitPurchase(whatIfId, option, why),
  }),

  // ── Income ──

  tool({
    name: "get_income_sources",
    title: "Income sources",
    access: "read",
    description:
      "Every income source by member: each regular pay with cadence, expected amount, last and next date, status (due, late, ended), isMainPay (the pay their cycle runs on), origin (detected, or confirmed by a person, which detection never overrides), effectiveFrom/To and extras (off-schedule payments under the same description); irregular income; ignored sources. id is set on stored sources; matchKey is what save_income_source takes. warnings says what to ask about before planning on a pay.",
    input: { memberId },
    run: async ({ memberId: id }) => loadIncomeSources(id ? await asker(id) : null),
  }),

  tool({
    name: "save_income_source",
    title: "Confirm, change or end an income source",
    access: "action",
    description: `${CHANGES_DATA} Confirm a member's income source or change one (id, or the same account and matchKey; fields left out keep their value), saved as confirmed. kind regular_pay (projected income and the pay cycle run on it), irregular, or ignored. For a regular pay give cadence and nextDate (any coming payday) or, monthly, anchorDay; the amount fixed, or amountMode latest or average_3. isMainPay makes it the pay their cycle runs on. To end one (a job ending, unpaid leave): id, end true and effectiveTo, the last day. A member's own changes straight away; the other member's waits for their approval (an approval question). Returns projected income and the pay cycle before and after.`,
    input: {
      id: z.number().int().positive().optional(),
      end: z.boolean().optional().describe("End it from effectiveTo"),
      memberId: z.string().trim().min(1).optional().describe("Whose income it is, by id or name; needed unless ending"),
      accountId: z.number().int().positive().optional().describe("The account it lands in; needed unless ending"),
      matchKey: z.string().trim().min(1).max(120).optional().describe('What its transactions carry, e.g. "Fph Ltd Nzd"; needed unless ending'),
      kind: z.enum(SOURCE_KINDS).optional(),
      cadence: z.enum(INCOME_CADENCES).nullable().optional(),
      amount: z.number().nonnegative().nullable().optional(),
      amountMode: z.enum(["latest", "average_3"]).nullable().optional(),
      nextDate: isoDate.nullable().optional(),
      anchorDay: z.number().int().min(1).max(31).nullable().optional(),
      isMainPay: z.boolean().optional(),
      effectiveFrom: isoDate.nullable().optional(),
      effectiveTo: isoDate.nullable().optional(),
      reason,
    },
    run: async ({ id, end, reason: why, amount, amountMode, memberId: whose, accountId, matchKey, ...fields }) => {
      const who = { askedBy: await asker(), madeBy: "claude" as const, reason: why }
      if (end) {
        if (!id || !fields.effectiveTo) throw new Error("Give id and effectiveTo to end an income source")
        return endIncomeSource(id, fields.effectiveTo, who)
      }
      if (!whose || !accountId || !matchKey) throw new Error("Give memberId, accountId and matchKey")
      if (amount != null && amountMode) throw new Error("Give amount or amountMode, not both")
      return setIncomeSource({ id, memberId: whose, accountId, matchKey, ...fields, amount, amountMode }, who)
    },
  }),

  tool({
    name: "classify_income_transaction",
    title: "Classify an income transaction",
    access: "action",
    description: `${CHANGES_DATA} Mark one income transaction: one_off (a bonus, refund or gift: money in for its month, never a pay), regular (part of its pay's schedule), or not_income (e.g. a transfer between the household's own accounts). Applied straight away for the signed-in member's own and joint accounts; otherwise it waits for the other member's approval.`,
    input: { transactionId: z.number().int().positive(), as: z.enum(CLASSIFICATIONS), reason },
    run: async ({ transactionId, as, reason: why }) =>
      classifyIncomeTransaction(transactionId, as, { askedBy: await asker(), madeBy: "claude", reason: why }),
  }),

  // ── Accounts and assets ──

  tool({
    name: "update_account",
    title: "Update an account",
    access: "action",
    description: `${CHANGES_DATA} Change what Cascadale knows about an account, any of: purpose (what it's for, e.g. "Groceries and shopping, held so it isn't spent"; null clears it) and spendable (whether its money is free to spend; null to judge from its type); interestRatePercent (what a loan, overdraft or card costs, or savings earn, e.g. 8.95; null clears it); reconcile (the bank's balance, signed like get_overview, and asOf if it's older than the latest transactions: sets the opening balance so the account matches the bank).`,
    input: {
      accountId: z.number().int().positive(),
      purpose: z.string().trim().max(200).nullable().optional(),
      spendable: z.boolean().nullable().optional(),
      interestRatePercent: z.number().min(0).max(100).nullable().optional(),
      reconcile: z.object({ balance: z.number(), asOf: isoDate.optional() }).optional(),
    },
    run: async ({ accountId, purpose, spendable, interestRatePercent, reconcile }) => {
      const out: Record<string, unknown> = { accountId }
      if (purpose !== undefined || spendable !== undefined) {
        const [row] = await must<{ id: number; name: string; purpose: string | null; spendable: boolean | null }[]>(
          (await getDb())
            .from("accounts")
            .update({ ...(purpose !== undefined && { purpose: purpose || null }), ...(spendable !== undefined && { spendable }) })
            .eq("id", accountId)
            .select("id, name, purpose, spendable")
        )
        if (!row) throw new Error("Account not found")
        out.account = row
      }
      if (interestRatePercent !== undefined) out.interestRate = await act(setAccountInterestRate(accountId, interestRatePercent))
      if (reconcile) out.reconciled = await act(reconcileAccount(accountId, reconcile.balance, reconcile.asOf))
      if (Object.keys(out).length === 1) throw new Error("Give purpose, spendable, interestRatePercent or reconcile")
      return out
    },
  }),

  tool({
    name: "save_asset",
    title: "Save an asset",
    access: "action",
    description: `${CHANGES_DATA} Add something owned that no bank feed values (a house, a car), update one (assetId from get_overview's netWorth.assets), or remove one (assetId and remove true). Its value counts towards net worth.`,
    input: {
      assetId: z.number().int().positive().optional(),
      remove: z.boolean().optional(),
      name: z.string().trim().min(1).optional(),
      kind: z.enum(ASSET_KINDS).optional(),
      value: z.number().nonnegative().optional().describe("What it's worth, positive"),
      valuedOn: isoDate.optional().describe("The date of that value. Defaults to today."),
      note: z.string().optional(),
    },
    run: async ({ assetId, remove, name, kind, value, valuedOn, note }) => {
      if (remove) {
        if (!assetId) throw new Error("Give the assetId to remove")
        return act(deleteAsset(assetId))
      }
      const current = assetId ? (await getAssets()).find((a) => a.id === assetId) : undefined
      if (assetId && !current) throw new Error("Asset not found")
      const form = new FormData()
      if (assetId) form.set("id", String(assetId))
      const n = name ?? current?.name
      const k = kind ?? current?.kind
      const v = value ?? current?.value
      if (!n || !k || v === undefined) throw new Error("A new asset needs name, kind and value")
      form.set("name", n)
      form.set("kind", k)
      form.set("value", String(v))
      form.set("valuedOn", valuedOn ?? todayLocal())
      if (note !== undefined) form.set("note", note)
      return act(saveAsset(form))
    },
  }),

  tool({
    name: "sync_bank_feeds",
    title: "Sync bank feeds now",
    access: "action",
    description:
      "Pull new transactions from Akahu into every linked account now (it also runs hourly) and categorize them with the rules. A sync that brings in a pay or a move marks that member's allocation stale.",
    run: () => act(syncAkahu()),
  }),

  // ── Open items ──

  tool({
    name: "save_note",
    title: "Save an open item",
    access: "memory",
    description:
      "Add an open item (a to-do with a due date if it has one, or an observation worth following up), change one (noteId), or close one (noteId and resolve, a short reason; kept as history). One short line, one thing per item. Get them with get_context's notes. Something only a member can answer is a question (ask_question); something lasting goes in the context.",
    input: {
      noteId: z.number().int().positive().optional(),
      resolve: z.string().trim().min(1).max(500).optional(),
      kind: z.enum(["todo", "observation"]).optional().describe("Needed when adding"),
      content: z.string().trim().min(1).max(1000).optional().describe("Needed when adding"),
      dueDate: isoDate.nullable().optional(),
    },
    run: async ({ noteId, resolve, kind, content, dueDate }) => {
      const db = await getDb()
      if (resolve) {
        if (!noteId) throw new Error("Give the noteId to close")
        const [note] = await must<Note[]>(
          db.from("notes").update({ resolved_at: new Date().toISOString(), resolution: resolve }).eq("id", noteId).select(COLUMNS.notes)
        )
        if (!note) throw new Error("Open item not found")
        return note
      }
      const row = {
        ...(kind && { kind }),
        ...(content && { content }),
        ...(dueDate !== undefined && { due_date: dueDate }),
      }
      if (noteId) {
        const [note] = await must<Note[]>(db.from("notes").update(row).eq("id", noteId).select(COLUMNS.notes))
        if (!note) throw new Error("Open item not found")
        return note
      }
      if (!kind || !content) throw new Error("A new item needs kind and content")
      return must<Note>(db.from("notes").insert(row).select(COLUMNS.notes).single())
    },
  }),

  // ── Groceries and shopping ──

  tool({
    name: "get_shopping_list",
    title: "Shopping list",
    access: "read",
    description:
      "The household's shared shopping list: sections (every aisle's key and name, in the order of a shop: the built-in ones, then any the household added), toGet by aisle section (each item's id, name, quantity, note), ticked (bought, not yet cleared), suggestions (products the receipts show they rebuy, due again by their usual gap: offer to add them), useSoon (perishables within Claude's estimated shelf life, soonest first, each with an approximate useBy: always say it's approximate, per useByNote), and groceriesBudget (what's left in the groceries budget this week or month, when there is one). Receipts are optional: with none, suggestions and useSoon are empty.",
    run: () => loadShopping(),
  }),

  tool({
    name: "update_shopping_list",
    title: "Change the shopping list",
    access: "list",
    description:
      "Change the shared shopping list, as a member asks: add things (one item per thing, quantity like \"2\" or \"1kg\"; give the aisle section's key from get_shopping_list's sections, or leave it and it's placed from where it went before or the name; something already on the list isn't added twice), tick or untick by id, remove by id, move items to another aisle by id, newSections to add aisles the household asks for (by name; they come after the built-in ones, before Other; added before add and move run, so those can use them), clearTicked to clear everything ticked, and usedUp (useSoon ids from get_shopping_list) when they've used or thrown out a perishable. No confirmation needed: it's an everyday list.",
    input: {
      add: z
        .array(
          z.object({
            name: z.string().trim().min(1).max(80),
            quantity: z.string().trim().max(30).nullable().optional(),
            section: z.string().trim().min(1).max(40).nullable().optional().describe(`An aisle key: ${GROCERY_SECTIONS.join(", ")}, or one the household added (sections)`),
            note: z.string().trim().max(200).nullable().optional(),
          })
        )
        .max(50)
        .optional(),
      tick: z.array(z.number().int().positive()).max(100).optional(),
      untick: z.array(z.number().int().positive()).max(100).optional(),
      remove: z.array(z.number().int().positive()).max(100).optional(),
      move: z
        .array(z.object({ id: z.number().int().positive(), section: z.string().trim().min(1).max(40).describe("An aisle key") }))
        .max(100)
        .optional(),
      newSections: z.array(z.string().trim().min(1).max(40)).max(10).optional().describe("Names of aisles to add: \"Kitchen\""),
      clearTicked: z.boolean().optional(),
      usedUp: z.array(z.number().int().positive()).max(100).optional().describe("useSoon ids: used or thrown out"),
    },
    run: async ({ add, tick, untick, remove, move, newSections, clearTicked: clear, usedUp }) => {
      const out: Record<string, unknown> = {}
      if (newSections?.length) {
        out.sectionsAdded = []
        for (const label of newSections) (out.sectionsAdded as unknown[]).push(await addSection(label))
      }
      if (add?.length) out.added = await addShoppingItems(add, "claude")
      if (tick?.length) out.ticked = (await tickShoppingItems(tick, true)).map((i) => i.id)
      if (untick?.length) out.unticked = (await tickShoppingItems(untick, false)).map((i) => i.id)
      if (remove?.length) out.removed = (await removeShoppingItems(remove)).map((i) => i.id)
      if (move?.length) {
        out.moved = []
        for (const m of move) (out.moved as unknown[]).push(...(await moveShoppingItems([m.id], m.section)).map((i) => ({ id: i.id, section: i.section })))
      }
      if (clear) out.cleared = (await clearTicked()).length
      if (usedUp?.length) out.usedUp = (await Promise.all(usedUp.map((id) => markUsed(id, true)))).flat().map((i) => i.id)
      const { toGet, count, sections } = await loadShopping()
      return { ...out, list: { toGet, count }, sections }
    },
  }),

  tool({
    name: "save_receipt",
    title: "Save a receipt",
    access: "list",
    description:
      "Save a shop's receipt from a photo the member shares: read every line yourself and save it (no need to confirm or ask them anything). For each line: name as printed (tidied), product as the plain thing, the same every time (\"milk\", \"bananas\", \"toilet paper\"), quantity, price (the line's total after any discount on it), and section. For food that goes off, set perishable and shelfLifeDays: your own estimate of a typical shelf life from purchase, unopened and stored as usual (spinach 5, milk 7, bread 5, chicken 2, hard cheese 30); frozen, tinned and dry goods aren't perishable. Never ask the member for these. It finds the bank transaction that paid (exact total, within a few days) unless you give transactionId, and takes what it bought off the shopping list. Then say in a sentence or two what it shows, and that use-by dates are only approximate. With id, it replaces a receipt saved before. With photoId (from get_receipt_photos), the photo it was read from is removed once saved.",
    input: {
      id: z.number().int().positive().optional().describe("A receipt saved before, to replace"),
      photoId: z.number().int().positive().optional().describe("The waiting photo this was read from (get_receipt_photos)"),
      store: z.string().trim().min(1).max(80).describe("\"Woolworths Ponsonby\", \"Pak'nSave\""),
      purchasedOn: isoDate,
      total: z.number().nonnegative().describe("What was paid, as on the receipt"),
      transactionId: z.number().int().positive().nullable().optional(),
      note: z.string().trim().max(300).nullable().optional(),
      items: z
        .array(
          z.object({
            name: z.string().trim().min(1).max(120),
            product: z.string().trim().min(1).max(60),
            quantity: z.number().positive().optional(),
            price: z.number(),
            section: z.string().trim().min(1).max(40).describe(`An aisle key: ${GROCERY_SECTIONS.join(", ")}, or one the household added (get_shopping_list's sections)`),
            perishable: z.boolean().optional(),
            shelfLifeDays: z.number().int().min(1).max(60).nullable().optional(),
          })
        )
        .min(1)
        .max(300),
    },
    run: async ({ photoId, ...input }) => {
      const saved = await saveReceipt(input)
      return photoId ? { ...saved, photoRemoved: await removeReceiptPhoto(photoId) } : saved
    },
  }),

  tool({
    name: "get_grocery_report",
    title: "Groceries from the receipts",
    access: "read",
    description:
      "What the saved receipts show over the last few months: how much and how many receipts, spend by aisle section, the products that cost the most, prices that have moved 10% or more (price each, first to last; discounts skew it, so it's a guide), and each receipt with its lines and the bank transaction that paid. Only as complete as the receipts saved: say so when there are few.",
    input: { months },
    run: ({ months: m }) => loadGroceryReport(m ?? 3),
  }),

  tool({
    name: "delete_receipt",
    title: "Delete a receipt",
    access: "list",
    description: "Delete a receipt saved by mistake or twice, with its lines. What it took off the shopping list stays off.",
    input: { id: z.number().int().positive() },
    run: async ({ id }) => {
      const gone = await deleteReceipt(id)
      if (gone.length === 0) throw new Error("Receipt not found")
      return { deleted: id }
    },
  }),

  tool({
    name: "get_receipt_photos",
    title: "Receipt photos waiting",
    access: "list",
    description: `Receipt photos a member snapped in the app, waiting for you to read (get_checkin's receiptPhotosWaiting says how many). Returns the oldest ${PHOTOS_PER_READ} as images, with each one's photoId, who snapped it and when, and how many more wait. Read every line of each and save_receipt with its photoId, which removes the photo; then call again for the rest. If a photo isn't a receipt or can't be read, say so and discard_receipt_photo it.`,
    input: {},
    run: async () => {
      const [photos, people] = await Promise.all([waitingPhotos(), getPeople()])
      const nameOf = new Map(people.map((p) => [p.id, p.name]))
      const batch = photos.slice(0, PHOTOS_PER_READ)
      const images = await Promise.all(batch.map(photoData))
      const summary = {
        waiting: photos.length,
        moreAfterThese: photos.length - batch.length,
        photos: batch.map((p) => ({ photoId: p.id, snappedBy: p.addedBy ? (nameOf.get(p.addedBy) ?? null) : null, snappedAt: p.createdAt })),
        ...(photos.length === 0 ? { note: "No receipt photos are waiting." } : {}),
      }
      const blocks: ContentBlock[] = [{ type: "text", text: JSON.stringify(summary) }]
      batch.forEach((p, i) => {
        blocks.push({ type: "text", text: `photoId ${p.id}:` }, { type: "image", data: images[i], mimeType: p.mimeType })
      })
      return new ToolContent(blocks)
    },
  }),

  tool({
    name: "discard_receipt_photo",
    title: "Discard a receipt photo",
    access: "list",
    description: "Remove a waiting receipt photo that isn't a receipt, can't be read, or was already saved. save_receipt with photoId removes the photo itself, so this is only for those.",
    input: { photoId: z.number().int().positive() },
    run: async ({ photoId }) => {
      if (!(await removeReceiptPhoto(photoId))) throw new Error("No waiting photo with that id")
      return { discarded: photoId }
    },
  }),
]

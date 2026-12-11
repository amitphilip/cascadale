import "server-only"

import { getDb, getUserId, must } from "@/lib/db"
import {
  INCOME_CADENCES,
  incomeSourceViews,
  incomeWarnings,
  keyOf,
  overlaySources,
  prepareIncomeTxs,
  type AmountMode,
  type Classification,
  type ClassificationRow,
  type IncomeCadence,
  type IncomeSourceRow,
  type SourceKind,
} from "@/lib/income-sources"
import { payCycle } from "@/lib/my-allocation"
import { getAccountHolders, getAccountsWithBalances, getAverageWindow, getPeople, getRecurringInputs, type AverageWindow } from "@/lib/queries"
import { counterpartyKey } from "@/lib/recurring"
import { todayLocal } from "@/supabase/functions/_shared/akahu"

// Income sources and classifications from the database, the income model everything that
// runs on income reads (lib/plan-inputs.ts, lib/budget-percent.ts), and the writes behind
// the MCP tools: save_income_source, classify_income_transaction.
//
// Who can change what: a member's own income changes straight away; the other member's waits
// as a pending change for them to approve (an approval question), as plan items do. A one-off
// classification of a payment that isn't anyone's regular pay is applied straight away, since
// it can't take a pay away. Every change is logged in plan_changes with who asked, why, and
// the values before and after.

const round2 = (n: number) => Math.round(n * 100) / 100 + 0

const SOURCE_COLUMNS =
  "id, memberId:member_id, accountId:account_id, matchKey:match_key, kind, cadence, amount, amountMode:amount_mode, anchorDay:anchor_day, anchorDate:anchor_date, isMainPay:is_main_pay, origin, effectiveFrom:effective_from, effectiveTo:effective_to, reason, updatedAt:updated_at"
const CLASSIFICATION_COLUMNS =
  "transactionId:transaction_id, classifiedAs:classified_as, reason, classifiedBy:classified_by, createdAt:created_at"

/** The stored sources and classifications; none before the migration that adds them. */
export async function getIncomeRows() {
  const db = await getDb()
  const [sources, classifications] = await Promise.all([
    db.from("income_sources").select(SOURCE_COLUMNS).order("id"),
    db.from("income_classifications").select(CLASSIFICATION_COLUMNS),
  ])
  return {
    sources: ((sources.error ? [] : sources.data) as IncomeSourceRow[]).map((r) => ({
      ...r,
      amount: r.amount === null ? null : Number(r.amount),
    })),
    classifications: (classifications.error ? [] : classifications.data) as ClassificationRow[],
  }
}

/**
 * The income model over the averaging window: the transactions income counts (those the
 * household says aren't income left out), and the recurring series with the household's
 * sources and classifications applied. Null before there are any transactions.
 */
export async function loadIncomeModel(window?: AverageWindow | null) {
  const w = window === undefined ? await getAverageWindow() : window
  if (!w) return null
  const [{ txs, overrides, projections }, rows] = await Promise.all([getRecurringInputs(w), getIncomeRows()])
  const today = todayLocal()
  const { counted, forDetection } = prepareIncomeTxs(txs, rows.classifications, rows.sources)
  const series = overlaySources({ txs: forDetection, sources: rows.sources, today, dataEnd: w.last })
  return { window: w, today, txs: counted, series, overrides, projections, ...rows }
}

/** Every income source by member, with the warnings to raise about them. */
export async function loadIncomeSources(memberId?: string | null) {
  const [model, holders, people, accounts] = await Promise.all([
    loadIncomeModel(),
    getAccountHolders(),
    getPeople(),
    getAccountsWithBalances(),
  ])
  if (!model) return { today: todayLocal(), sources: [], warnings: [], classifications: [] }
  const name = new Map(people.map((p) => [p.id, p.name]))
  const accountName = new Map(accounts.map((a) => [a.id, a.name]))
  const views = incomeSourceViews({
    series: model.series,
    txs: model.txs,
    sources: model.sources,
    classifications: model.classifications,
    holderOf: (id) => holders.get(id) ?? null,
    memberName: (id) => (id === null ? "Joint" : (name.get(id) ?? "Someone")),
    accountName: (id) => accountName.get(id) ?? null,
    today: model.today,
  })
  const warnings = incomeWarnings({ series: model.series, views, today: model.today })
  const mine = (v: { memberId: string | null }) => !memberId || v.memberId === memberId
  return {
    today: model.today,
    sources: views.filter(mine),
    warnings,
    classifications: model.classifications.map((c) => ({ ...c, classifiedByName: c.classifiedBy === null ? null : (name.get(c.classifiedBy) ?? "Someone") })),
  }
}

/** Income warnings for data health; none when they can't be worked out. */
export async function incomeHealthWarnings() {
  try {
    return (await loadIncomeSources()).warnings
  } catch {
    return []
  }
}

// ── Writes ──────────────────────────────────────────────────────────────────

/** A source's fields as a change sets them and the log records them. */
export type SourceValues = {
  memberId: string | null
  accountId: number
  matchKey: string
  kind: SourceKind
  cadence: IncomeCadence | null
  amount: number | null
  amountMode: AmountMode | null
  anchorDay: number | null
  anchorDate: string | null
  isMainPay: boolean
  effectiveFrom: string | null
  effectiveTo: string | null
}

export type SetIncomeInput = {
  id?: number | null
  memberId: string
  accountId: number
  matchKey: string
  kind?: SourceKind
  cadence?: IncomeCadence | null
  amount?: number | null
  amountMode?: AmountMode | null
  nextDate?: string | null
  anchorDay?: number | null
  isMainPay?: boolean
  effectiveFrom?: string | null
  effectiveTo?: string | null
}

export type IncomeWho = { askedBy: string | null; madeBy: "claude" | "you"; reason: string }

const values = (r: IncomeSourceRow): SourceValues => ({
  memberId: r.memberId,
  accountId: r.accountId,
  matchKey: r.matchKey,
  kind: r.kind,
  cadence: r.cadence,
  amount: r.amount === null ? null : Number(r.amount),
  amountMode: r.amountMode,
  anchorDay: r.anchorDay,
  anchorDate: r.anchorDate,
  isMainPay: r.isMainPay,
  effectiveFrom: r.effectiveFrom,
  effectiveTo: r.effectiveTo,
})

function needReason(reason: string | undefined | null) {
  const r = reason?.trim()
  if (!r) throw new Error("Give a reason: every income change records why it was made.")
  return r
}

async function sourceRow(id: number) {
  const [row] = await must<IncomeSourceRow[]>((await getDb()).from("income_sources").select(SOURCE_COLUMNS).eq("id", id))
  if (!row) throw new Error(`Income source ${id} not found`)
  return { ...row, amount: row.amount === null ? null : Number(row.amount) }
}

/** A member by id or name. */
async function member(idOrName: string) {
  const people = await getPeople()
  const want = idOrName.trim().toLowerCase()
  const m = people.find((p) => p.id === idOrName.trim() || p.name.toLowerCase() === want)
  if (!m) throw new Error(`No household member "${idOrName}". Members: ${people.map((p) => `${p.name} (${p.id})`).join(", ")}`)
  return m
}

const nameOf = async (id: string | null) => (id === null ? "Joint" : ((await getPeople()).find((p) => p.id === id)?.name ?? "Someone"))

/** A change straight away when it's the signed-in member's own (or a joint account's) income; else it waits for its member. */
async function applies(target: string | null) {
  const you = await getUserId()
  return target === null || target === you
}

/** The member's figures that income drives, to show what a change moved. */
export async function incomeSnapshot(memberId: string | null) {
  const { loadPlanInputs } = await import("@/lib/plan-inputs")
  const [inputs, holders] = await Promise.all([loadPlanInputs(), getAccountHolders()])
  if (!inputs) return null
  const mine = [...holders].filter(([, h]) => h === memberId).map(([id]) => id)
  const mineSet = new Set(mine)
  const every: Record<string, "week" | "fortnight" | "month"> = { Weekly: "week", Fortnightly: "fortnight", Monthly: "month" }
  const cycle = mine.length
    ? payCycle({ today: inputs.today, mine, sources: inputs.incomeSources.map((s) => ({ ...s, every: every[s.cadence] ?? null })) })
    : null
  const due = inputs.paysDue.filter((p) => mineSet.has(p.accountId))
  return {
    projectedMonthlyIncome: round2(inputs.figures.income),
    paysStillDueThisMonth: due.map((p) => ({ name: p.name, date: p.date, amount: p.amount, status: p.status })),
    payCycle: cycle && { start: cycle.start, end: cycle.end, mainPay: cycle.pay?.name ?? null },
  }
}

/** Checks a source against the household, filling in what a change leaves out. */
async function checkSource(input: SetIncomeInput, was: SourceValues | null): Promise<SourceValues> {
  const m = await member(input.memberId)
  const holders = await getAccountHolders()
  if (!holders.has(input.accountId)) throw new Error(`Account ${input.accountId} isn't one of the household's accounts`)
  const holder = holders.get(input.accountId) ?? null
  if (holder !== null && holder !== m.id) {
    throw new Error(`Account ${input.accountId} is ${await nameOf(holder)}'s, not ${m.name}'s: income into it is ${await nameOf(holder)}'s`)
  }
  const matchKey = input.matchKey.trim()
  if (!keyOf(matchKey)) throw new Error("matchKey needs the words its transactions carry, e.g. \"Fph Ltd Nzd\"")
  const kind = input.kind ?? was?.kind ?? "regular_pay"
  let cadence = input.cadence !== undefined ? input.cadence : (was?.cadence ?? null)
  if (kind === "regular_pay" && !cadence) {
    // take it from the pay detection found under this key, if there is one
    const model = await loadIncomeModel()
    const found = model?.series.find((s) => s.direction > 0 && s.accountId === input.accountId && s.counterparty === keyOf(matchKey))
    const map = { weekly: "week", fortnightly: "fortnight", monthly: "month" } as const
    cadence = found && found.cadence in map ? map[found.cadence as keyof typeof map] : null
    if (!cadence) throw new Error(`A regular pay needs a cadence: ${INCOME_CADENCES.join(", ")}`)
  }
  const nextDate = input.nextDate ?? null
  const anchorDate = nextDate ?? (input.anchorDay !== undefined || input.nextDate !== undefined ? null : (was?.anchorDate ?? null))
  const anchorDay =
    input.anchorDay !== undefined && input.anchorDay !== null
      ? input.anchorDay
      : cadence === "month" && nextDate
        ? Number(nextDate.slice(8, 10))
        : input.anchorDay === null || input.nextDate !== undefined
          ? null
          : (was?.anchorDay ?? null)
  if (anchorDay !== null && cadence !== "month") throw new Error("anchorDay is for a monthly pay; give a weekly or fortnightly pay's nextDate instead")
  const effectiveFrom = input.effectiveFrom !== undefined ? input.effectiveFrom : (was?.effectiveFrom ?? null)
  const effectiveTo = input.effectiveTo !== undefined ? input.effectiveTo : (was?.effectiveTo ?? null)
  if (effectiveFrom && effectiveTo && effectiveTo < effectiveFrom) throw new Error("effectiveTo is before effectiveFrom")
  const isMainPay = input.isMainPay ?? was?.isMainPay ?? false
  if (isMainPay && kind !== "regular_pay") throw new Error("Only a regular pay can be a member's main pay")
  return {
    memberId: m.id,
    accountId: input.accountId,
    matchKey,
    kind,
    cadence: kind === "regular_pay" ? cadence : (cadence ?? null),
    amount: input.amount !== undefined ? (input.amount === null ? null : round2(input.amount)) : (was?.amount ?? null),
    amountMode: input.amountMode !== undefined ? input.amountMode : input.amount !== undefined && input.amount !== null ? null : (was?.amountMode ?? null),
    anchorDay,
    anchorDate,
    isMainPay,
    effectiveFrom,
    effectiveTo,
  }
}

async function logIncome(row: {
  entity: "income_source" | "income_classification" | "pending"
  entityId: number | null
  action: "create" | "update" | "end" | "classify" | "propose"
  who: IncomeWho
  before?: unknown
  after?: unknown
}) {
  const { logChange } = await import("@/lib/planning/plan-edit")
  return logChange(row)
}

/** Save a source as it's been confirmed (a new one, or a change to `id`). */
async function applySet(v: SourceValues, id: number | null, who: IncomeWho) {
  const db = await getDb()
  const now = new Date().toISOString()
  const before = id ? values(await sourceRow(id)) : null
  if (v.isMainPay && v.memberId) {
    // one main pay per member: this one takes over
    const others = await must<{ id: number }[]>(
      db.from("income_sources").select("id").eq("member_id", v.memberId).eq("is_main_pay", true)
    )
    for (const o of others.filter((o) => o.id !== id)) {
      await must(db.from("income_sources").update({ is_main_pay: false, updated_at: now }).eq("id", o.id))
    }
  }
  const fields = {
    member_id: v.memberId,
    account_id: v.accountId,
    match_key: v.matchKey,
    kind: v.kind,
    cadence: v.cadence,
    amount: v.amount,
    amount_mode: v.amountMode,
    anchor_day: v.anchorDay,
    anchor_date: v.anchorDate,
    is_main_pay: v.isMainPay,
    origin: "confirmed",
    effective_from: v.effectiveFrom,
    effective_to: v.effectiveTo,
    reason: who.reason,
    updated_at: now,
  }
  const saved = id
    ? await must<IncomeSourceRow>(db.from("income_sources").update(fields).eq("id", id).select(SOURCE_COLUMNS).single())
    : await must<IncomeSourceRow>(db.from("income_sources").insert(fields).select(SOURCE_COLUMNS).single())
  await logIncome({ entity: "income_source", entityId: saved.id, action: id ? "update" : "create", who, before, after: v })
  return saved
}

async function applyEnd(id: number, effectiveTo: string, who: IncomeWho) {
  const was = await sourceRow(id)
  const saved = await must<IncomeSourceRow>(
    (await getDb())
      .from("income_sources")
      .update({ effective_to: effectiveTo, is_main_pay: false, reason: who.reason, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select(SOURCE_COLUMNS)
      .single()
  )
  await logIncome({ entity: "income_source", entityId: id, action: "end", who, before: values(was), after: { ...values(was), effectiveTo, isMainPay: false } })
  return saved
}

async function applyClassify(transactionId: number, as: Classification, who: IncomeWho) {
  const db = await getDb()
  const [was] = await must<ClassificationRow[]>(
    db.from("income_classifications").select(CLASSIFICATION_COLUMNS).eq("transaction_id", transactionId)
  )
  if (was) await must(db.from("income_classifications").delete().eq("transaction_id", transactionId))
  const saved = await must<ClassificationRow>(
    db
      .from("income_classifications")
      .insert({ transaction_id: transactionId, classified_as: as, reason: who.reason, classified_by: who.askedBy })
      .select(CLASSIFICATION_COLUMNS)
      .single()
  )
  await logIncome({
    entity: "income_classification",
    entityId: transactionId,
    action: "classify",
    who,
    before: was ? { classifiedAs: was.classifiedAs, reason: was.reason } : null,
    after: { classifiedAs: as, reason: who.reason },
  })
  return saved
}

/** Wait for `memberId` to approve it, as a pending change beside the plan's. */
async function propose(
  kind: "income_set" | "income_end" | "income_classify",
  payload: unknown,
  before: unknown,
  incomeSourceId: number | null,
  memberId: string,
  who: IncomeWho
) {
  const { askApproval, describePendingChange } = await import("@/lib/planning/plan-edit")
  const row = await must<{ id: number }>(
    (await getDb())
      .from("pending_plan_changes")
      .insert({
        kind,
        plan_item_id: null,
        income_source_id: incomeSourceId,
        payload,
        before,
        reason: who.reason,
        asked_by: who.askedBy,
        made_by: who.madeBy,
        shared: false,
        approver_id: memberId,
      })
      .select("id")
      .single()
  )
  await logIncome({ entity: "pending", entityId: row.id, action: "propose", who, before, after: payload })
  const pending = await describePendingChange(row.id)
  const what = { income_set: "a change to your income", income_end: "ending one of your income sources", income_classify: "how one of your payments is classified" }[kind]
  const question = await askApproval(pending, what, { askedBy: who.askedBy, madeBy: who.madeBy, reason: who.reason })
  return { ...pending, question }
}

/** What changes to say after a change applies. */
async function applied<T>(memberId: string | null, before: Awaited<ReturnType<typeof incomeSnapshot>>, saved: T) {
  const after = await incomeSnapshot(memberId)
  return {
    applied: true as const,
    saved,
    member: await nameOf(memberId),
    before,
    after,
    shortTermStale: before?.payCycle?.start !== after?.payCycle?.start || before?.payCycle?.mainPay !== after?.payCycle?.mainPay,
    note: "Projected income, the pays still due, Home's month, the pay cycle, percentage budgets and what_if now run on this. Look at the member's pay allocation again (get_allocation) if their pay or cycle moved.",
  }
}

/** save_income_source: confirm a source, or change one. */
export async function setIncomeSource(input: SetIncomeInput, who: IncomeWho) {
  needReason(who.reason)
  let id = input.id ?? null
  let was: SourceValues | null = null
  if (id) {
    was = values(await sourceRow(id))
  } else {
    // the same member, account and description is the same source
    const { sources } = await getIncomeRows()
    const same = sources.find(
      (s) => s.accountId === input.accountId && keyOf(s.matchKey) === keyOf(input.matchKey) && s.effectiveTo === null
    )
    if (same) {
      id = same.id
      was = values(same)
    }
  }
  const v = await checkSource(input, was)
  const reason = who.reason.trim()
  if (!(await applies(v.memberId))) {
    const pending = await propose("income_set", { ...v, id }, was, id, v.memberId!, { ...who, reason })
    return { applied: false as const, pending, note: `${await nameOf(v.memberId)}'s income changes only once ${await nameOf(v.memberId)} approves it (an approval question, answered in their own session).` }
  }
  const before = await incomeSnapshot(v.memberId)
  return applied(v.memberId, before, await applySet(v, id, { ...who, reason }))
}

/** save_income_source with end: a source stops from a date; it's kept as history. */
export async function endIncomeSource(id: number, effectiveTo: string, who: IncomeWho) {
  needReason(who.reason)
  const was = await sourceRow(id)
  if (was.effectiveFrom && effectiveTo < was.effectiveFrom) throw new Error("effectiveTo is before the source started")
  const reason = who.reason.trim()
  if (!(await applies(was.memberId))) {
    const pending = await propose("income_end", { id, effectiveTo }, values(was), id, was.memberId!, { ...who, reason })
    return { applied: false as const, pending, note: `${await nameOf(was.memberId)} approves it (an approval question, answered in their own session).` }
  }
  const before = await incomeSnapshot(was.memberId)
  return applied(was.memberId, before, await applyEnd(id, effectiveTo, { ...who, reason }))
}

/** classify_income_transaction: one income transaction is a one-off, a regular pay, or not income. */
export async function classifyIncomeTransaction(transactionId: number, as: Classification, who: IncomeWho) {
  needReason(who.reason)
  const [tx] = await must<{ id: number; accountId: number; date: string; description: string; amount: number }[]>(
    (await getDb()).from("transactions").select("id, accountId:account_id, date, description, amount").eq("id", transactionId)
  )
  if (!tx) throw new Error(`Transaction ${transactionId} not found`)
  if (Number(tx.amount) <= 0) throw new Error(`Transaction ${transactionId} is money out, not income`)
  const holders = await getAccountHolders()
  const target = holders.get(tx.accountId) ?? null
  const reason = who.reason.trim()
  let direct = await applies(target)
  if (!direct && as === "one_off") {
    // a one-off that isn't anyone's regular pay can't take a pay away
    const model = await loadIncomeModel()
    direct = !model?.series.some((s) => s.direction > 0 && (s.scheduleIds ?? []).includes(transactionId))
  }
  const description = { transactionId, date: tx.date, description: tx.description, amount: Number(tx.amount), accountId: tx.accountId }
  if (!direct) {
    const pending = await propose("income_classify", { ...description, classifiedAs: as }, null, null, target!, { ...who, reason })
    return {
      applied: false as const,
      pending,
      note: `It's one of ${await nameOf(target)}'s regular pays as things stand, so ${await nameOf(target)} approves it (an approval question, answered in their own session).`,
    }
  }
  const before = await incomeSnapshot(target)
  const saved = await applyClassify(transactionId, as, { ...who, reason })
  return applied(target, before, { ...saved, transaction: description, key: counterpartyKey(tx.description) })
}

/** Apply an approved pending income change (approving its question calls this). */
export async function applyPendingIncome(row: {
  kind: string
  payload: unknown
  reason: string
  askedBy: string | null
  madeBy: "claude" | "you"
}) {
  const who: IncomeWho = { askedBy: row.askedBy, madeBy: row.madeBy, reason: row.reason }
  if (row.kind === "income_set") {
    const { id, ...v } = row.payload as SourceValues & { id: number | null }
    // checked again: the account's holder or the member's sources may have moved since
    const checked = await checkSource({ ...v, memberId: v.memberId!, nextDate: undefined, anchorDay: v.anchorDay }, null)
    const saved = await applySet({ ...checked, anchorDate: v.anchorDate, anchorDay: v.anchorDay }, id, who)
    return { incomeSourceId: saved.id, after: v }
  }
  if (row.kind === "income_end") {
    const { id, effectiveTo } = row.payload as { id: number; effectiveTo: string }
    await applyEnd(id, effectiveTo, who)
    return { incomeSourceId: id, after: row.payload }
  }
  const { transactionId, classifiedAs } = row.payload as { transactionId: number; classifiedAs: Classification }
  await applyClassify(transactionId, classifiedAs, who)
  return { incomeSourceId: null, after: row.payload }
}

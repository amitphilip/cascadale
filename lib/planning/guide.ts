import "server-only"

import { getDb, must } from "@/lib/db"
import { getPeople } from "@/lib/queries"
import { loadPlanInputs } from "@/lib/plan-inputs"
import { listGoals } from "@/lib/goals"
import { householdAccounts, openNotes, standingRules } from "@/lib/planning/data"
import { listRecurringPayments } from "@/lib/recurring-payments"

// The system guide: a markdown document that explains Cascadale to Claude. The household's
// facts (members, pay schedules, accounts, standing rules) are read live each time; the rest
// (what the concepts mean, how cycles work, the order of planning, the rules Claude keeps)
// is kept in settings under GUIDE_SETTING and falls back to DEFAULT_GUIDE.

export const GUIDE_SETTING = "systemGuide"

export const DEFAULT_GUIDE = `## The seven concepts

- **Categorisation**: every transaction gets a category, automatically, from merchant rules. Each sync applies the rules; what's left is in get_categorisation, categorized with categorize (a merchant's rule, one transaction, or a one-time exception). Corrections the household makes on Home are their word on how they see their spending: weigh them, and take them in (categorize takeInCorrections, or the morning sync).
- **Budgets**: a category's spending limit, weekly (Monday to Sunday) or monthly, as an amount or a percent of projected monthly income (get_budgets, set_budgets). Money held aside for spending (e.g. a groceries holding account) counts towards its category's budget.
- **Recurring payments**: bills that repeat (the mortgage, insurance, daycare, subscriptions, a regular transfer), each saved with its amount, how often, the account it's paid from and whose pay covers it (payer; none when shared), and the matchKeys its payments carry (get_recurring_payments, save_recurring_payment). detected shows what the transactions say repeats and which of it isn't saved yet; a transfer whose description changes each month can be missed, so save it by hand.
- **One-off payments**: known costs coming once (a trip, rates, a fee, a purchase): a total gathered in an account and paid by a finish date, in one go or in parts, with a payer (get_one_offs, save_one_off). Only linked transactions count towards it.
- **Short-term goals** (within about a year, e.g. a Christmas trip) and **long-term goals** (an emergency fund, flights in 2028, savings for someone, clearing a debt): what the household chooses to save for or pay down (get_goals, save_goal). A goal held in an account follows its balance; perMonth is what's needed to reach it on time. A goal differs from a one-off: a one-off is a cost that comes regardless.
- **Pay allocations**: each member's pay has a usual split (the long-term plan, get_usual_split): lines that each fund something (a recurring payment, a goal, a one-off, or a budget's category), from whose pay and which account, into which account. Every pay then gets its own allocation, agreed with the member when it lands: the usual split plus that pay's own lines (get_allocation, preview_allocation, agree_allocation). A line with planItemId sets that usual-split line for this pay only (0 skips it); a line without is a move of this pay's own, e.g. an amount to a short-term goal's account in place of an investment that pay. A pay that passes with nothing agreed follows the usual split and is flagged; trends in get_allocation_history show when the usual split itself should change.

**Questions** carry anything only Amit, Mary or both can answer: yes/no, a choice, an amount, a date, text, a task, or an approval (ask_question, get_questions, answer_question). They show on Home with the right buttons, in the check-in, and as notifications. A question to both stays open until each has answered, unless one answers for both.

## The usual split and approvals

The usual split is shared by the household and changes only through change_usual_split: a proposed change sends an approval question to whoever can approve it (either member for a shared line, its owner for a personal one). Nothing moves until it's approved with answer_question, by that member in their own session. Removed lines are kept as history (get_changes). A line that breaks a standing rule about who pays is rejected unless override is passed. Income changes to the other member's sources wait for their approval the same way.

## Household context

Small buckets of one-line entries for the family or one member (get_context, save_context_entry): standing rules (who pays for what, and other lasting decisions), preferences (how each person likes things handled, coached and asked), key dates. Goals have their own place (save_goal) and to-dos are open items (save_note). Anything about one member that someone else adds waits for them to confirm it.

## Income sources

Where each member's money comes from (get_income_sources). A regular pay has a cadence, an expected amount and a next payday; projected income, the pays still due, percentage budgets and the pay cycle all run on them. Confirmed sources (save_income_source) are never overridden by detection. A transaction classified one_off (classify_income_transaction) is money in for its month but never a pay.

## How pay cycles work

Each member's cycle runs from the day their main pay lands to the day before the next one is due. It moves on by itself each payday; while a pay is late the cycle stays open. Without a regular pay it's the calendar month. Usual-split lines on the pay's own cadence are due in full from payday; others are spread over the cycle. get_allocation shows where a member is: pay in, moves done and still to make, bills due before the next payday, and what's left in the pay account.

## The pay check-in

1. get_checkin: the brief in its fixed order (cash flow, spare, savings, pay, allocation, suggestion, for the partner). Read its spoken text as it is when talking. Say plainly when data_health shows stale feeds or drift.
2. Agree this pay's allocation: start from the usual split and the suggestedLines, weigh the goals and one-offs due, try changes with preview_allocation, then agree_allocation with a reason once they say yes.
3. Answer the questions waiting on them (forYou) with answer_question, once they've said so.
4. Coach: the wins, at most one nudge with one next step, tailored to their preferences. Honest about real risks.
5. Anything lasting: propose it for the context and save it once agreed. Anything to do: save_note. Anything only the other member can answer: ask_question.

## Order of operations for planning

1. Check the data (data_health in get_checkin or get_overview). Stale feeds or drift mean the numbers can't be trusted yet: say so and change nothing.
2. Read this guide and the standing rules. Follow them.
3. Check each member's pay with get_income_sources; fix anything wrong (after asking) before planning.
4. Recurring payments: get_recurring_payments; save what's detected but not saved, with its payer.
5. Goals and one-offs: get_goals, get_one_offs; what each needs per month and by when.
6. The usual split: get_usual_split with check true: lines against what really goes out and who pays, and the recurring payments and goals nothing funds.
7. Propose fixes with change_usual_split, each with a reason. Never approve them yourself.

## Rules for Claude

- Answer affordability questions with what_if's numbers: the verdict (yes, yes if, or no), what's left, what slips and by how much, then the options. commit_purchase once they choose.
- Only the member agrees their own pay's allocation; ask the other member for theirs.
- Never approve or answer for the other member, and never approve in a scheduled run.
- Don't bring in the other person's spending unless the question needs it. Shared costs (joint accounts, the mortgage, daycare) are fair to mention.
- Every usual-split and allocation write needs a reason, in the household's words where they gave one.
- Check the numbers with the tools before stating them; say when an answer rests on stale data or an assumption.
- Cascadale plans and records transfers. People make them in their banking app: say what to move, from where, to where.`

/** The editable part of the guide: what's saved, else the default. */
export async function getGuideText() {
  const [row] = await must<{ value: string }[]>((await getDb()).from("settings").select("value").eq("key", GUIDE_SETTING))
  return { text: row?.value?.trim() || DEFAULT_GUIDE, customised: Boolean(row?.value?.trim()) }
}

const money = (n: number) => n.toLocaleString("en-NZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** The whole guide: the household's facts, read live, then the editable part. */
export async function buildSystemGuide() {
  const [{ text, customised }, people, accounts, inputs, rules, notes] = await Promise.all([
    getGuideText(),
    getPeople(),
    householdAccounts(),
    loadPlanInputs(),
    standingRules(),
    openNotes(),
  ])
  const { standingRuleEntries } = await import("@/lib/household/context")
  const [standing, goals, recurring] = await Promise.all([standingRuleEntries(), listGoals(), listRecurringPayments()])
  const nameOfMember = new Map(people.map((p) => [p.id, p.name]))
  const holder = new Map(accounts.map((a) => [a.id, a.holderId]))
  const pays = (inputs?.incomeSources ?? []).filter((s) => s.cadence !== "Irregular" && s.amount >= 100)

  const members = people.map((p) => {
    const theirs = pays.filter((s) => s.accountId !== null && holder.get(s.accountId) === p.id)
    const lines = theirs.length
      ? theirs.map(
          (s) =>
            `  - ${s.name}: ${money(s.amount)} ${s.cadence.toLowerCase()}, into ${s.account} (account ${s.accountId}); last ${s.lastDate}, next ${s.nextDate}; ${s.origin}${s.isMainPay ? ", main pay" : ""}${s.sourceId !== null ? ` (income source ${s.sourceId})` : ""}`
        )
      : ["  - No regular pay found into their accounts"]
    return [`- **${p.name}** (memberId ${p.id})${p.isOwner ? ", the household's owner" : ""}`, ...lines].join("\n")
  })
  const otherPays = pays.filter((s) => s.accountId === null || holder.get(s.accountId) == null)

  const accountRows = accounts
    .filter((a) => !a.archived)
    .map((a) => `| ${a.id} | ${a.name} | ${a.type} | ${a.owner} | ${a.purpose ?? "_not set_"} | ${money(a.balance)} |`)

  const goalLines = goals.map(
    (g) =>
      `- **${g.name}** (goal ${g.id}, ${g.horizon} term${g.kind === "pay_down" ? ", pay down" : ""})${g.target !== null ? `: ${money(g.target)}` : ""}${g.targetDate ? ` by ${g.targetDate}` : ""}${g.account ? `, in ${g.account}` : ""}${g.current !== null ? ` (now ${money(g.current)})` : ""}; ${g.ownerMemberId ? `${nameOfMember.get(g.ownerMemberId) ?? "a member"}'s` : "the family's"}${g.forWhom ? `, for ${g.forWhom}` : ""}`
  )
  const recurringLines = recurring.map(
    (r) =>
      `- **${r.name}** (recurring ${r.id}): ${money(r.amount)} every ${r.every}${r.accountId !== null ? ` from ${accounts.find((a) => a.id === r.accountId)?.name ?? `account ${r.accountId}`}` : ""}, paid by ${r.payerMemberId ? (nameOfMember.get(r.payerMemberId) ?? "a member") : "both"}`
  )

  const ruleLines = rules.map((r) => `- **${r.payer} pays ${r.subject}** (rule ${r.ruleId}): ${r.content}`)
  const otherRules = standing.filter((e) => !rules.some((r) => r.ruleId === e.id)).map((e) => `- (rule ${e.id}) ${e.content}`)

  const markdown = `# Cascadale: a guide for Claude

Cascadale is this household's budgeting app: bank accounts synced hourly from Akahu, transactions, categories and budgets, recurring payments, one-off payments, goals, each member's usual split and pay allocations, questions, the household context and open items. Cascadale keeps the data, the rules and the figures; Claude makes the judgement calls through these tools. Amounts are in ${inputs?.currency ?? "the household's currency"}.

## Household members and their pay

Each pay says whether it was detected from the transactions or confirmed by a person (save_income_source); get_income_sources has the detail.

${members.join("\n")}
${otherPays.length ? `\nRegular income into joint accounts: ${otherPays.map((s) => `${s.name} ${money(s.amount)} ${s.cadence.toLowerCase()} into ${s.account ?? "an unknown account"}`).join("; ")}.\n` : ""}
## Accounts

| id | name | type | owner | purpose | balance |
|---|---|---|---|---|---|
${accountRows.join("\n")}

An account's purpose is set with update_account. Joint accounts belong to both members.

## Standing rules

From the household context's standing rules bucket (get_context; change them with save_context_entry).

${ruleLines.length ? ruleLines.join("\n") : "- None about who pays for what yet."}
${otherRules.length ? `\nOther standing rules:\n${otherRules.join("\n")}` : ""}
## Goals

${goalLines.length ? goalLines.join("\n") : "- None saved yet (save_goal)."}

## Recurring payments

${recurringLines.length ? recurringLines.join("\n") : "- None saved yet (save_recurring_payment)."}
${notes.length ? `\nOpen items: ${notes.length} (get_context with notes).` : ""}

${text}
`
  return { markdown, customised, editable: text }
}

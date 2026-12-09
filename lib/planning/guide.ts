import "server-only"

import { getDb, must } from "@/lib/db"
import { getPeople } from "@/lib/queries"
import { loadPlanInputs } from "@/lib/plan-inputs"
import { householdAccounts, openNotes, standingRules } from "@/lib/planning/data"

// The system guide: a markdown document that explains Cascadale to Claude. The household's
// facts (members, pay schedules, accounts, standing rules) are read live each time; the rest
// (what the concepts mean, how cycles work, the order of planning, the rules Claude keeps)
// is kept in settings under GUIDE_SETTING so it can be edited with update_system_guide, and
// falls back to DEFAULT_GUIDE.

export const GUIDE_SETTING = "systemGuide"

export const DEFAULT_GUIDE = `## What things mean

- **Plan item** (a plan move): one line of the household's long-term plan. It says how much (amount), how often (every: week, fortnight, month, or once), from whose pay (fromMemberId) and which account (fromAccountId), into which account (toAccountId, or none when the money leaves the household), and what it's for (purpose: bills, budget, one_off, savings, goal, buffer or debt). A move is a plan item that leaves a member's account by hand on payday. Items can start and end (startDate, endDate), carry a target (savings, debt, one-off), and name what pays them (matchKeys: merchant keys, or "to:<accountId>" for a transfer) so plan_vs_actual can check them.
- **The plan** is shared by the household. It changes only through pending changes that a member approves. Removed items are kept as history (get_plan_history).
- **Allocation for a pay**: every pay has one saved allocation, agreed with the member when it lands and kept as a history. It's the plan's moves (the long-term plan) plus this pay's own lines (short-term changes for this pay only, which change nothing in the plan). A line with planItemId sets that plan move's amount for this pay (0 skips it); a free line is a move the plan doesn't name, to a household account (toAccountId) or out of the household (match: the merchant key its transactions carry). Each records who agreed it, when, the reason for each line and the summary, with the plan as it stood. Each move shows planned, done and left through the cycle. A pay that passes with nothing agreed follows the plan's moves and is flagged. It goes stale when a sync brings in a new pay or move; agree_allocation clears that.
- **One-off**: a known cost coming up (a trip, rates, a fee, a purchase): a total gathered in an account and paid out by a finish date, in one go or in parts. Only linked transactions count towards it.
- **Budget**: a category's spending limit, weekly (Monday to Sunday) or monthly, as an amount or a percent of projected monthly income. Budgets are the household's.
- **Open items** (notes): to-dos and observations, one list, closed when done (resolve_note).
- **Household context**: the lasting picture of the household, in small buckets of one-line entries for the family or one member (get_context): standing rules, pay allocations, profiles, goals, coaching style, partner messages, preferences, key dates. A standing rule about who pays for something (with subject and payerMemberId, or worded "<name> pays <subject>") is checked against the plan: plan items that break it are rejected unless override is passed. Anything about one member that someone else adds waits for them to confirm it.
- **Partner message**: what only the other member can decide (an approval, a confirmation, their allocation), passed to them through Cascadale and kept open until they act on it (send_partner_message, respond_to_message).
- **Income source**: where a member's money comes from (get_income_sources). A regular pay has a cadence, an expected amount and a next payday; projected income, the pays still due, Home's month, percentage budgets and the pay cycle (from the member's main pay) all run on them. Detected sources are found from the transactions; confirmed ones were set by a person (set_income_source) and detection never overrides them. A transaction classified one_off (classify_income_transaction) counts as money in for its month but never as a pay. A member changes their own income straight away; the other member's waits for them to approve.
- **Recurring payment**: money that goes out of an account on a weekly, fortnightly, monthly or quarterly cadence, found from the transactions (detect_recurring_payments). Transfers between household accounts count, keyed by the account they go into.

## How pay cycles work

Each member's cycle runs from the day their main pay (their largest regular income) lands to the day before the next one is due: fortnightly or monthly, whatever their pay is. It moves on by itself each payday; while a pay is late the cycle stays open. Without a regular pay it's the calendar month. Plan moves on the pay's own cadence are due in full from payday; others are spread over the cycle. cycle_position shows where a member is: pay in, moves done and still to make, bills due before the next payday, and what's left in the pay account.

## The pay check-in

Run it when a pay lands, and whenever asked:

1. get_context for the buckets the task needs (goals, coaching_style and the member's profile and preferences for a check-in; standing_rules and pay_allocations to plan a pay).
2. get_checkin: the brief in its fixed order (cash flow, spare, savings, pay, allocation, suggestion, for the partner). Read its spoken text as it is when talking, then answer questions. Say plainly when data_health shows stale feeds or drift.
3. Agree this pay's allocation: start from the plan's moves and the suggestedLines (a card payment, an Everyday top-up), try changes with preview_allocation, check nothing's left uncovered, then agree_allocation with a reason once they say yes.
4. Answer what's waiting on them (forYou) with respond_to_message, once they've said so.
5. Coach: call out the wins, give at most one nudge with one next step, tailored to their profile and the coaching style. Stay honest about real risks.
6. Anything lasting that came up: propose it for the right context bucket and save it once agreed. Anything to do: save_note.

## Order of operations for planning

1. Check the data: get_sync_status / get_briefing's data_health. Stale feeds or drift mean the numbers can't be trusted yet: say so and stop short of changing anything.
2. Read this guide (get_system_guide), the context's standing_rules and pay_allocations (get_context) and the open items (get_notes). Follow the standing rules.
3. Check each member's pay with get_income_sources. If a pay looks wrong (a one-off picked as pay, a missing or late series, an amount change over 25%), ask the member, then fix it with classify_income_transaction or set_income_source before planning.
4. detect_recurring_payments and plan_vs_actual: what really goes out, and where the plan disagrees (amounts over 5% apart, the wrong payer, a standing rule broken, recurring payments with no plan item).
5. get_allocation_history: the lines departing from the plan the same way pay after pay (trends). Recurring payday transfers that aren't in the plan (a card payment, an Everyday top-up) are added to the plan or kept as this pay's lines, not left as bills.
6. Propose long-term fixes: upsert_plan_item / remove_plan_item make pending changes with a reason. Don't approve them yourself; a change only the other member can approve goes to them as a partner message (the check-in raises these).

## Rules for Claude

- Answer affordability questions with the numbers: what's left, what slips and by how much. Use what_if, give its verdict (yes, yes if, or no) with the deciding number, then the options.
- This pay's allocation is saved once the member says yes (agree_allocation, or commit_purchase with an option that only touches this pay). Only the member agrees their own; the other member's goes to them as a partner message.
- Long-term changes always go through a pending change. A member approves it (approve_change, as themselves); never approve a change on your own, and never in a scheduled run.
- Don't bring in the other person's spending unless the question needs it. Shared costs (joint accounts, the mortgage, daycare) are fair to mention.
- Every plan and allocation write needs a reason, in the household's words where they gave one.
- Changes to a member's own items need that member's approval, and nothing about a member is saved as context until they've seen it.
- Check the numbers with the tools before stating them; never estimate what a tool can tell you. Say when an answer rests on stale data or a low-confidence assumption.
- Cascadale plans and records transfers. People make them in their banking app: say what to move, from where, to where.`

/** The editable part of the guide: what's saved, else the default. */
export async function getGuideText() {
  const [row] = await must<{ value: string }[]>((await getDb()).from("settings").select("value").eq("key", GUIDE_SETTING))
  return { text: row?.value?.trim() || DEFAULT_GUIDE, customised: Boolean(row?.value?.trim()) }
}

/** Save the editable part of the guide; null goes back to the default. */
export async function saveGuideText(text: string | null) {
  const db = await getDb()
  if (text === null || !text.trim()) {
    await must(db.from("settings").delete().eq("key", GUIDE_SETTING))
    return { customised: false }
  }
  await must(db.from("settings").upsert({ key: GUIDE_SETTING, value: text.trim() }, { onConflict: "user_id,key" }))
  return { customised: true }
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
  const standing = await standingRuleEntries()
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

  const ruleLines = rules.map((r) => `- **${r.payer} pays ${r.subject}** (rule ${r.ruleId}): ${r.content}`)
  const otherRules = standing.filter((e) => !rules.some((r) => r.ruleId === e.id)).map((e) => `- (rule ${e.id}) ${e.content}`)

  const markdown = `# Cascadale: a guide for Claude

Cascadale is this household's budgeting app: bank accounts synced hourly from Akahu, transactions, categories and budgets, recurring payments, one-offs, a shared plan, each pay's allocation, the household context, partner messages and open items. Cascadale keeps the data, the rules and the figures; Claude makes the judgement calls through these tools. Amounts are in ${inputs?.currency ?? "the household's currency"}.

## Household members and their pay

Each pay says whether it was detected from the transactions or confirmed by a person (set_income_source); get_income_sources has the detail.

${members.join("\n")}
${otherPays.length ? `\nRegular income into joint accounts: ${otherPays.map((s) => `${s.name} ${money(s.amount)} ${s.cadence.toLowerCase()} into ${s.account ?? "an unknown account"}`).join("; ")}.\n` : ""}
## Accounts

| id | name | type | owner | purpose | balance |
|---|---|---|---|---|---|
${accountRows.join("\n")}

An account's purpose is set with set_account_purpose. Joint accounts belong to both members.

## Standing rules

From the household context's standing rules bucket (get_context; change them with save_context_entry).

${ruleLines.length ? ruleLines.join("\n") : "- None about who pays for what yet."}
${otherRules.length ? `\nOther standing rules:\n${otherRules.join("\n")}` : ""}
${notes.length ? `\nOpen items: ${notes.length} (get_notes).` : ""}

${text}
`
  return { markdown, customised, editable: text }
}

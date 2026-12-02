import { beforeEach, describe, expect, test, vi } from "vitest"

import { AMIT_ACCOUNT, AMIT_TXS, BONUS_ID, MARY_ACCOUNT, MARY_TXS } from "./fixtures/mary-pay"
import { fakeDb } from "./support/fake-db"

// The income tools' writes, through the same services the website uses: a member's own income
// changes straight away, the other member's waits for them to approve, a one-off that isn't
// anyone's pay applies at once, and every change is logged with its reason, before and after.

const AMIT = "amit-id"
const MARY = "mary-id"
const people = [
  { id: AMIT, name: "Amit", isOwner: true },
  { id: MARY, name: "Mary", isOwner: false },
]
const accounts = [
  { id: AMIT_ACCOUNT, name: "Check Account - Amit", type: "checking", balance: 600, archived: false, institution: null, interestRate: null },
  { id: MARY_ACCOUNT, name: "Check Account - Mary", type: "checking", balance: 175.97, archived: false, institution: null, interestRate: null },
]
const state = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof import("./support/fake-db").fakeDb>, you: "amit-id" }))

vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  getDb: async () => state.db.client,
  getUserId: async () => state.you,
}))
vi.mock("@/supabase/functions/_shared/akahu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/supabase/functions/_shared/akahu")>()),
  todayLocal: () => "2026-12-02",
}))
vi.mock("@/lib/queries", async () => {
  const { MARY_TXS, AMIT_TXS, MARY_ACCOUNT, AMIT_ACCOUNT } = await import("./fixtures/mary-pay")
  return {
    getPeople: async () => people,
    getAccountHolders: async () =>
      new Map<number, string | null>([
        [AMIT_ACCOUNT, "amit-id"],
        [MARY_ACCOUNT, "mary-id"],
      ]),
    getAccountsWithBalances: async () => accounts,
    getAverageWindow: async () => ({ start: "2025-04-01", end: "2026-12-03", last: "2026-12-02", days: 611 }),
    getRecurringInputs: async () => ({ txs: [...MARY_TXS, ...AMIT_TXS], overrides: [], projections: [] }),
    getCategories: async () => [{ id: 1, name: "Salary", kind: "income", monthlyBudget: null, weeklyBudget: null, budgetPercent: null }],
    getOneOffs: async () => ({ oneOffs: [] }),
    getSettings: async () => ({ currency: "NZD", locale: "en-NZ" }),
  }
})

const { classifyIncomeTransaction, endIncomeSource, loadIncomeSources, setIncomeSource } = await import("@/lib/income-sources-data")
const { approveChange, rejectChange } = await import("@/lib/planning/plan-edit")
const { loadPlanInputs } = await import("@/lib/plan-inputs")

const by = (askedBy: string, reason: string) => ({ askedBy, madeBy: "claude" as const, reason })
const marysPay = {
  memberId: "Mary",
  accountId: MARY_ACCOUNT,
  matchKey: "Fph Ltd Nzd",
  kind: "regular_pay" as const,
  cadence: "month" as const,
  anchorDay: 19,
  isMainPay: true,
}
const tx = (t: { id?: number; accountId: number; date: string; description: string; amount: number }) => ({
  id: t.id,
  account_id: t.accountId,
  date: t.date,
  description: t.description,
  amount: t.amount,
})
const incomeWrites = () => state.db.writes.filter((w) => w.table === "income_sources" || w.table === "income_classifications")
const marysDue = async () => (await loadPlanInputs())!.paysDue.filter((p) => p.accountId === MARY_ACCOUNT)

beforeEach(() => {
  state.db = fakeDb({ transactions: [...MARY_TXS, ...AMIT_TXS].map(tx) })
  state.you = AMIT
})

describe("the 2 Dec 2026 case, as Amit and then Mary would do it", () => {
  test("Amit classifies the bonus (applied), proposes Mary's pay (pending), Mary approves it", async () => {
    // 2. the bonus isn't anyone's regular pay, so a one-off applies at once, even for Mary's account
    const classified = await classifyIncomeTransaction(BONUS_ID, "one_off", by(AMIT, "Bonus, confirmed by Amit 2 Dec"))
    expect(classified).toMatchObject({ applied: true, member: "Mary" })
    expect(state.db.rows("income_classifications")).toEqual([
      expect.objectContaining({ transaction_id: BONUS_ID, classified_as: "one_off", classified_by: AMIT, reason: "Bonus, confirmed by Amit 2 Dec" }),
    ])

    // 3. by Amit: a pending change for Mary, and nothing saved yet
    const proposed = await setIncomeSource(marysPay, by(AMIT, "Mary's pay is Fph Ltd Nzd, monthly around the 19th"))
    expect(proposed).toMatchObject({ applied: false, pending: { kind: "income_set", status: "pending", shared: false, approverId: MARY, approvableBy: ["Mary"] } })
    expect(state.db.rows("income_sources")).toEqual([])
    const pendingId = proposed.applied ? 0 : proposed.pending.id

    // Amit can't approve it, as himself or as Mary
    await expect(approveChange(pendingId, "Amit", "claude")).rejects.toThrow(/only Mary can decide it/)
    await expect(approveChange(pendingId, "Mary", "claude")).rejects.toThrow(/signed in as Amit/)

    // once Mary approves: confirmed, main pay, $6,070.44 due on 19 Dec and nothing on 27 Dec
    state.you = MARY
    const approved = await approveChange(pendingId, "Mary", "claude")
    expect(approved.incomeSourceId).toBeTruthy()
    expect(state.db.rows("income_sources")).toEqual([
      expect.objectContaining({ member_id: MARY, account_id: MARY_ACCOUNT, match_key: "Fph Ltd Nzd", cadence: "month", anchor_day: 19, is_main_pay: true, origin: "confirmed" }),
    ])
    expect(await marysDue()).toEqual([
      expect.objectContaining({ name: "Fph Ltd Nzd", date: "2026-12-19", amount: 6070.44, status: "due" }),
    ])

    // get_income_sources: confirmed, and the bonus on its own, classified
    const { sources, warnings } = await loadIncomeSources(MARY)
    expect(sources[0]).toMatchObject({ name: "Fph Ltd Nzd", origin: "confirmed", isMainPay: true, nextDate: "2026-12-19" })
    expect(sources.find((s) => s.name === "Fph Ltd Nzd Sal & Wages")).toMatchObject({ kind: "irregular", extras: [expect.objectContaining({ classified: "one_off" })] })
    expect(warnings).toEqual([])

    // the audit trail: reason, who asked, before and after
    expect(state.db.rows("plan_changes").map((c) => [c.entity, c.action, c.asked_by])).toEqual([
      ["income_classification", "classify", AMIT],
      ["pending", "propose", AMIT],
      ["income_source", "create", AMIT],
      ["pending", "approve", MARY],
    ])
    expect(state.db.rows("plan_changes")[2]).toMatchObject({
      reason: "Mary's pay is Fph Ltd Nzd, monthly around the 19th",
      before: null,
      after: expect.objectContaining({ matchKey: "Fph Ltd Nzd", anchorDay: 19, isMainPay: true }),
    })
  })

  test("Mary confirming her own pay applies straight away, and says what moved", async () => {
    state.you = MARY
    await classifyIncomeTransaction(BONUS_ID, "one_off", by(MARY, "My bonus"))
    const out = await setIncomeSource(marysPay, by(MARY, "My pay is Fph Ltd Nzd, around the 19th"))
    expect(out).toMatchObject({
      applied: true,
      member: "Mary",
      after: {
        paysStillDueThisMonth: [{ name: "Fph Ltd Nzd", date: "2026-12-19", amount: 6070.44, status: "due" }],
        payCycle: { start: "2026-11-19", end: "2026-12-19", mainPay: "Fph Ltd Nzd" },
      },
    })
  })
})

describe("who can change what", () => {
  test("classifying one of Mary's regular pays as a one-off waits for Mary", async () => {
    const out = await classifyIncomeTransaction(39091, "one_off", by(AMIT, "Looks like a bonus"))
    expect(out).toMatchObject({ applied: false, pending: { kind: "income_classify", approverId: MARY } })
    expect(incomeWrites()).toEqual([])
    state.you = MARY
    await rejectChange(out.applied ? 0 : out.pending.id, "Mary", "That's my salary", "claude")
    expect(incomeWrites()).toEqual([])
  })

  test("marking Mary's income not_income or regular waits for her too; Amit's own applies", async () => {
    expect(await classifyIncomeTransaction(BONUS_ID, "not_income", by(AMIT, "A transfer"))).toMatchObject({ applied: false })
    expect(await classifyIncomeTransaction(60019, "regular", by(AMIT, "My pay"))).toMatchObject({ applied: true })
  })

  test("a reason is required, and money out can't be classified as income", async () => {
    await expect(classifyIncomeTransaction(BONUS_ID, "one_off", by(AMIT, "  "))).rejects.toThrow(/Give a reason/)
    await expect(setIncomeSource(marysPay, by(AMIT, ""))).rejects.toThrow(/Give a reason/)
    state.db.rows("transactions").push(tx({ id: 99, accountId: MARY_ACCOUNT, date: "2026-11-30", description: "Countdown", amount: -50 }))
    await expect(classifyIncomeTransaction(99, "one_off", by(AMIT, "x"))).rejects.toThrow(/money out/)
    expect(state.db.writes).toEqual([])
  })

  test("income into one member's account can't be set as the other's", async () => {
    await expect(setIncomeSource({ ...marysPay, memberId: "Amit" }, by(AMIT, "Mine"))).rejects.toThrow(/is Mary's, not Amit's/)
  })
})

describe("main pay and ending a source", () => {
  test("a new main pay clears the member's other one; ending keeps it as history", async () => {
    state.you = MARY
    const first = await setIncomeSource(marysPay, by(MARY, "My pay"))
    const firstId = first.applied ? first.saved.id : 0
    const second = await setIncomeSource(
      { memberId: "Mary", accountId: MARY_ACCOUNT, matchKey: "New Job Ltd", cadence: "fortnight", nextDate: "2026-12-10", amount: 3200, isMainPay: true, effectiveFrom: "2026-12-10" },
      by(MARY, "New job from 10 Dec")
    )
    expect(second).toMatchObject({ applied: true })
    const rows = state.db.rows("income_sources")
    expect(rows.find((r) => r.id === firstId)!.is_main_pay).toBe(false)
    expect(rows.find((r) => r.match_key === "New Job Ltd")).toMatchObject({ is_main_pay: true, anchor_date: "2026-12-10", amount: 3200 })

    await endIncomeSource(firstId, "2026-12-09", by(MARY, "Left Fph on 9 Dec"))
    expect(state.db.rows("income_sources").find((r) => r.id === firstId)).toMatchObject({ effective_to: "2026-12-09" })
    expect(state.db.rows("plan_changes").at(-1)).toMatchObject({ entity: "income_source", action: "end", reason: "Left Fph on 9 Dec" })
    expect((await marysDue()).map((p) => [p.name, p.date, p.amount])).toEqual([
      ["New Job Ltd", "2026-12-10", 3200],
      ["New Job Ltd", "2026-12-24", 3200],
    ])
  })

  test("ending Mary's pay from Amit's session waits for her", async () => {
    state.you = MARY
    const set = await setIncomeSource(marysPay, by(MARY, "My pay"))
    state.you = AMIT
    const out = await endIncomeSource(set.applied ? set.saved.id : 0, "2026-12-31", by(AMIT, "Mary's on leave from January"))
    expect(out).toMatchObject({ applied: false, pending: { kind: "income_end", approverId: MARY } })
    expect(state.db.rows("income_sources")[0].effective_to ?? null).toBeNull()
  })
})

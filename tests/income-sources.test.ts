import { describe, expect, test } from "vitest"

import { analyzeIncome, expectedFrom, paysDue } from "@/lib/income"
import {
  incomeSourceViews,
  incomeWarnings,
  overlaySources,
  prepareIncomeTxs,
  type ClassificationRow,
  type IncomeSourceRow,
} from "@/lib/income-sources"
import { monthFigures } from "@/lib/month-figures"
import { payCycle } from "@/lib/my-allocation"
import { detectRecurring, type RecurringTx } from "@/lib/recurring"
import { AMIT_ACCOUNT, AMIT_TXS, BONUS_ID, MARY_ACCOUNT, MARY_TXS, TODAY, withDecemberBonus } from "./fixtures/mary-pay"

// Mary's pay on 2 Dec 2026 (the change request): her salary "Fph Ltd Nzd", about $6,070 a
// month around the 19th, and a one-off bonus "Fph Ltd Nzd Sal & Wages" of $1,266.51 on 27 Nov
// that detection took for her pay.

const AMIT = "amit-id"
const MARY = "mary-id"
const MONTH_END = "2026-12-31"
const holderOf = (id: number) => (id === MARY_ACCOUNT ? MARY : id === AMIT_ACCOUNT ? AMIT : null)
const memberName = (id: string | null) => (id === MARY ? "Mary" : id === AMIT ? "Amit" : "Joint")
const accountName = (id: number) => (id === MARY_ACCOUNT ? "Check Account - Mary" : "Check Account - Amit")

const source = (over: Partial<IncomeSourceRow> = {}): IncomeSourceRow => ({
  id: 1,
  memberId: MARY,
  accountId: MARY_ACCOUNT,
  matchKey: "Fph Ltd Nzd",
  kind: "regular_pay",
  cadence: "month",
  amount: null,
  amountMode: null,
  anchorDay: 19,
  anchorDate: null,
  isMainPay: true,
  origin: "confirmed",
  effectiveFrom: null,
  effectiveTo: null,
  reason: "Mary's pay is Fph Ltd Nzd, monthly around the 19th",
  updatedAt: null,
  ...over,
})
const oneOff = (transactionId: number): ClassificationRow => ({
  transactionId,
  classifiedAs: "one_off",
  reason: "Bonus, confirmed by Amit 2 Dec",
  classifiedBy: AMIT,
  createdAt: null,
})

function model(opts: { txs?: RecurringTx[]; sources?: IncomeSourceRow[]; classifications?: ClassificationRow[]; today?: string } = {}) {
  const today = opts.today ?? TODAY
  const sources = opts.sources ?? []
  const classifications = opts.classifications ?? []
  const { counted, forDetection } = prepareIncomeTxs(opts.txs ?? [...MARY_TXS, ...AMIT_TXS], classifications, sources)
  const series = overlaySources({ txs: forDetection, sources, today, dataEnd: today })
  const views = incomeSourceViews({ series, txs: counted, sources, classifications, holderOf, memberName, accountName, today })
  return { counted, series, views, warnings: incomeWarnings({ series, views, today }) }
}

const pays = (m: ReturnType<typeof model>) => m.series.filter((s) => s.direction > 0 && !s.ended)
const due = (m: ReturnType<typeof model>, account?: number) =>
  paysDue(pays(m), TODAY, MONTH_END).filter((p) => account === undefined || p.accountId === account)
const sourcesOf = (m: ReturnType<typeof model>) =>
  m.series
    .filter((s) => s.direction > 0)
    .map((s) => ({
      name: s.example,
      accountId: s.accountId,
      every: ({ weekly: "week", fortnightly: "fortnight", monthly: "month" } as const)[s.cadence as "weekly"] ?? null,
      amount: s.latest,
      monthly: s.latestMonthly,
      lastDate: s.lastDate,
      nextDate: s.nextDate,
      isMainPay: s.source?.isMainPay ?? false,
    }))

describe("detection: a one-off doesn't take over a pay", () => {
  test("Mary's pay stays Fph Ltd Nzd, $6,070.44 monthly, next on 19 Dec; the bonus is an extra", () => {
    const mary = detectRecurring(MARY_TXS, TODAY)
    expect(mary).toHaveLength(1)
    expect(mary[0]).toMatchObject({
      example: "Fph Ltd Nzd",
      cadence: "monthly",
      latest: 6070.44,
      lastDate: "2026-11-19",
      nextDate: "2026-12-19",
      ended: false,
    })
    expect(mary[0].extras.map((e) => [e.date, e.description, e.ids])).toContainEqual(["2026-11-27", "Fph Ltd Nzd Sal & Wages", [BONUS_ID]])
    // a payment ten days after payday under the pay's own description is an extra too
    expect(mary[0].extras.map((e) => e.date)).toContain("2026-05-29")
    expect(mary[0].scheduleIds).not.toContain(BONUS_ID)
  })

  test("a new description takes over only with 2 payments on the cadence after the old one stopped", () => {
    const old = MARY_TXS.filter((t) => t.date <= "2026-09-30")
    const renamed = (id: number, date: string): RecurringTx => ({ ...MARY_TXS[0], id, date, amount: 6100, description: "Fph Ltd Nzd Sal & Wages" })
    // one payment under the new name: still the old series, now late
    let [s] = detectRecurring([...old, renamed(1, "2026-10-19")], "2026-10-25")
    expect(s).toMatchObject({ example: "Fph Ltd Nzd", lastDate: "2026-09-18" })
    // two a month apart: it's the pay under its new name
    ;[s] = detectRecurring([...old, renamed(1, "2026-10-19"), renamed(2, "2026-11-19")], "2026-11-25")
    expect(s).toMatchObject({ example: "Fph Ltd Nzd Sal & Wages", lastDate: "2026-11-19", nextDate: "2026-12-19", latest: 6100 })
  })
})

describe("acceptance criteria (the 2 Dec 2026 case)", () => {
  test("1. get_income_sources lists Fph Ltd Nzd (regular, monthly, about $6,070, around the 19th) and the bonus separately", () => {
    const { views } = model()
    const mary = views.filter((v) => v.member === "Mary")
    expect(mary[0]).toMatchObject({
      name: "Fph Ltd Nzd",
      matchKey: "fph nzd",
      kind: "regular_pay",
      cadence: "month",
      amount: 6070.44,
      nextDate: "2026-12-19",
      isMainPay: true,
      origin: "detected",
      confidence: "high",
    })
    expect(mary.find((v) => v.name === "Fph Ltd Nzd Sal & Wages")).toMatchObject({
      kind: "irregular",
      matchKey: "fph nzd sal wages",
      lastAmount: 1266.51,
      occurrences: { count: 1, first: "2026-11-27", last: "2026-11-27" },
      extras: [expect.objectContaining({ transactionIds: [BONUS_ID], classified: null })],
    })
    expect(views.find((v) => v.member === "Amit")).toMatchObject({ kind: "regular_pay", cadence: "fortnight", isMainPay: true })
  })

  test("2. classified one_off, the $1,266.51 never counts as a pay, and stays in November's income", () => {
    const m = model({ classifications: [oneOff(BONUS_ID)] })
    const fph = m.series.find((s) => s.accountId === MARY_ACCOUNT)!
    expect(fph.occurrences.map((o) => o.date)).not.toContain("2026-11-27")
    expect(fph.latest).toBe(6070.44)
    expect(m.counted.find((t) => t.id === BONUS_ID)).toMatchObject({ date: "2026-11-27", amount: 1266.51 })
    expect(m.views.find((v) => v.name === "Fph Ltd Nzd Sal & Wages")!.extras[0].classified).toBe("one_off")

    // the Income page: November's regular pay is the salary, and the bonus a one-off on top
    const income = analyzeIncome({ txs: m.counted, series: m.series, overrides: new Map(), start: "2025-04-01", end: TODAY, from: "2026-11-01" })
    expect(income.months.find((r) => r.month === "2026-11")).toMatchObject({ oneOff: 1266.51 })
    expect(income.oneOffs).toContainEqual(expect.objectContaining({ date: "2026-11-27", amount: 1266.51, description: "Fph Ltd Nzd Sal & Wages" }))
  })

  test("3. confirmed as Mary's main pay, around the 19th: December has $6,070.44 due on 19 Dec and nothing on 27 Dec", () => {
    const m = model({ sources: [source()], classifications: [oneOff(BONUS_ID)] })
    expect(due(m, MARY_ACCOUNT)).toEqual([
      { name: "Fph Ltd Nzd", accountId: MARY_ACCOUNT, date: "2026-12-19", amount: 6070.44, status: "due" },
    ])
    const fph = m.views.find((v) => v.name === "Fph Ltd Nzd")!
    expect(fph).toMatchObject({ id: 1, origin: "confirmed", confidence: "confirmed", isMainPay: true })
    // one series for her pay, not the detected one and the confirmed one both
    expect(m.series.filter((s) => s.accountId === MARY_ACCOUNT && s.direction > 0)).toHaveLength(1)
  })

  test("4. Home's December: expected in goes from $11,511 to $16,315, so the net moves from about -$1,999 to +$2,805", () => {
    // as the app had it: the bonus taken for Mary's pay, next on 27 Dec
    const before = [
      ...paysDue(detectRecurring(AMIT_TXS, TODAY), TODAY, MONTH_END),
      ...paysDue([{ example: "Fph Ltd Nzd Sal & Wages", accountId: MARY_ACCOUNT, cadence: "monthly", nextDate: "2026-12-27", latest: 1266.51 }], TODAY, MONTH_END),
    ]
    const after = due(model({ sources: [source()], classifications: [oneOff(BONUS_ID)] }))
    expect(expectedFrom(before)).toBe(11511.23)
    expect(expectedFrom(after)).toBe(16315.16)

    const home = (paysDue: typeof after) =>
      monthFigures({ today: TODAY, txs: [], categories: [], projection: [], paysDue, billsDue: [], oneOffs: [], mine: null })
    const outProjected = 13511
    // the out side doesn't move: the net moves by what's expected in
    expect(home(after).net - home(before).net).toBeCloseTo(4803.93, 2)
    expect(Math.round(home(before).in.expected - outProjected)).toBe(-2000)
    expect(Math.round(home(after).in.expected - outProjected)).toBe(2804)
  })

  test("5. Mary's pay cycle runs from the 19th to the 18th", () => {
    const m = model({ sources: [source()], classifications: [oneOff(BONUS_ID)] })
    const cycle = payCycle({ today: TODAY, mine: [MARY_ACCOUNT], sources: sourcesOf(m) })
    expect(cycle).toMatchObject({ start: "2026-11-19", end: "2026-12-19", pay: { name: "Fph Ltd Nzd", amount: 6070.44, every: "month" } })
  })

  test("6. a one-off from the same payer next month doesn't change Mary's pay, confirmed or not", () => {
    const today = "2026-12-28"
    // detected, the next payday is a month on from the last; confirmed, it's on the 19th
    for (const [sources, next] of [[[], "2027-01-17"], [[source()], "2027-01-19"]] as const) {
      const m = model({ txs: [...withDecemberBonus(), ...AMIT_TXS], sources: [...sources], today })
      const fph = m.series.find((s) => s.accountId === MARY_ACCOUNT)!
      expect(fph).toMatchObject({ example: "Fph Ltd Nzd", latest: 6070.44, lastDate: "2026-12-18", nextDate: next })
      expect(fph.extras.map((e) => e.amount)).toContain(900)
    }
  })
})

describe("confirmed sources", () => {
  test("a confirmed pay isn't overridden by detection: renamed pays leave it late, and data health says so", () => {
    const old = MARY_TXS.filter((t) => t.date <= "2026-09-30")
    const renamed = (id: number, date: string): RecurringTx => ({ ...MARY_TXS[0], id, date, amount: 6100, description: "Fph Ltd Nzd Sal & Wages" })
    const txs = [...old, renamed(1, "2026-10-19"), renamed(2, "2026-11-19")]
    const m = model({ txs, sources: [source()], today: "2026-11-25" })
    const fph = m.series.find((s) => s.source?.id === 1)!
    expect(fph).toMatchObject({ example: "Fph Ltd Nzd", lastDate: "2026-09-18", nextDate: "2026-10-19" })
    expect(m.warnings.join("\n")).toMatch(/Mary's confirmed pay Fph Ltd Nzd of \$6,065\.92 is 37 days late/)
  })

  test("a fixed amount, a fortnightly schedule from nextDate, and the average of the last three", () => {
    const fixed = model({ sources: [source({ amount: 6100 })] }).series.find((s) => s.source)!
    expect(fixed.latest).toBe(6100)
    const avg = model({ sources: [source({ amountMode: "average_3" })] }).series.find((s) => s.source)!
    expect(avg.latest).toBe(Math.round(((6065.92 + 6070.44 + 6070.44) / 3) * 100) / 100)
    const wood = model({
      sources: [source({ id: 2, memberId: AMIT, accountId: AMIT_ACCOUNT, matchKey: "Wood Partners Consu", cadence: "fortnight", anchorDay: null, anchorDate: "2026-12-09" })],
    }).series.find((s) => s.source?.id === 2)!
    expect(wood).toMatchObject({ cadence: "fortnightly", nextDate: "2026-12-09", latest: 5122.36 })
  })

  test("a pay not landed yet still projects; an ended one stops", () => {
    const fresh = model({
      txs: [...MARY_TXS, ...AMIT_TXS],
      sources: [source({ id: 3, memberId: AMIT, accountId: AMIT_ACCOUNT, matchKey: "New Employer Ltd", amount: 4000, cadence: "month", anchorDay: 15, isMainPay: false, effectiveFrom: "2026-12-15" })],
    })
    expect(due(fresh, AMIT_ACCOUNT).map((p) => [p.name, p.date, p.amount])).toContainEqual(["New Employer Ltd", "2026-12-15", 4000])
    const ended = model({ sources: [source({ effectiveTo: "2026-11-30" })] })
    expect(due(ended, MARY_ACCOUNT)).toEqual([])
    expect(ended.views.find((v) => v.id === 1)).toMatchObject({ status: "ended", monthly: 0, isMainPay: false })
  })

  test("irregular and ignored sources, and not_income transactions, aren't pays", () => {
    const irregular = model({ sources: [source({ kind: "irregular", cadence: null, anchorDay: null, isMainPay: false })] })
    expect(irregular.series.some((s) => s.accountId === MARY_ACCOUNT)).toBe(false)
    expect(irregular.counted.filter((t) => t.accountId === MARY_ACCOUNT)).toHaveLength(MARY_TXS.length)
    const ignored = model({ sources: [source({ kind: "ignored", cadence: null, anchorDay: null, isMainPay: false })] })
    // only payments under its own description: the bonus's is another
    expect(ignored.counted.filter((t) => t.accountId === MARY_ACCOUNT).map((t) => t.id)).toEqual([BONUS_ID])
    const transfer = model({ classifications: [{ ...oneOff(BONUS_ID), classifiedAs: "not_income" }] })
    expect(transfer.counted.some((t) => t.id === BONUS_ID)).toBe(false)
  })

  test("the confirmed main pay sets the cycle even when another pay is larger", () => {
    const sources = [source({ id: 4, memberId: MARY, isMainPay: true })]
    const big: RecurringTx[] = Array.from({ length: 6 }, (_, k) => ({ ...MARY_TXS[0], id: 70000 + k, date: `2026-${String(6 + k).padStart(2, "0")}-05`, amount: 9000, description: "Rental Income", ruleId: 99 }))
    const m = model({ txs: [...MARY_TXS, ...big], sources })
    expect(payCycle({ today: TODAY, mine: [MARY_ACCOUNT], sources: sourcesOf(m) }).pay?.name).toBe("Fph Ltd Nzd")
    expect(payCycle({ today: TODAY, mine: [MARY_ACCOUNT], sources: sourcesOf(model({ txs: [...MARY_TXS, ...big] })) }).pay?.name).toBe("Rental Income")
  })
})

describe("data-health warnings about pay", () => {
  test("an unclassified payment from the pay's payer is raised, and stops once it's classified", () => {
    const raised = model().warnings.find((w) => w.includes("Sal & Wages"))
    expect(raised).toMatch(/Mary's account got "Fph Ltd Nzd Sal & Wages" \$1,266\.51 on 2026-11-27 .* transaction 51300/)
    expect(model({ classifications: [oneOff(BONUS_ID)] }).warnings.some((w) => w.includes("Sal & Wages"))).toBe(false)
    // a confirmed pay raises it too: detection only warns, it doesn't change the pay
    expect(model({ sources: [source()] }).warnings.some((w) => w.includes("transaction 51300"))).toBe(true)
  })

  test("a main pay that moves by more than 25% is raised", () => {
    const cut: RecurringTx = { ...MARY_TXS[0], id: 80000, date: "2026-12-18", amount: 3000 }
    const m = model({ txs: [...MARY_TXS, cut, ...AMIT_TXS], classifications: [oneOff(BONUS_ID)], today: "2026-12-20" })
    expect(m.warnings.join("\n")).toMatch(/Mary's pay Fph Ltd Nzd came in at \$3,000\.00, against \$6,070\.44 before/)
  })
})

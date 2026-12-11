import { describe, expect, it } from "vitest"

import {
  allocationHistory,
  allocationTrends,
  chartLines,
  lineKey,
  payAmounts,
  payLines,
  payWeek,
  type PayLine,
  type SavedAllocation,
} from "@/lib/allocation-history"
import type { ShortTermLine } from "@/lib/short-term"

const AMIT = "00000000-0000-4000-8000-000000000001"
const nameOf = (id: string) => (id === AMIT ? "Amit" : "Someone")

function line(over: Partial<ShortTermLine>): ShortTermLine {
  return {
    id: "l1",
    planItemId: null,
    title: "Line",
    fromAccountId: 1,
    toAccountId: null,
    match: null,
    amount: 0,
    dueDate: null,
    reason: "",
    by: "claude",
    ...over,
  }
}

function saved(start: string, end: string, over: Partial<SavedAllocation> = {}): SavedAllocation {
  return {
    id: Number(start.replaceAll("-", "")),
    cycleStart: start,
    cycleEnd: end,
    lines: [],
    summary: null,
    madeBy: "claude",
    agreedBy: AMIT,
    agreedAt: `${start}T09:00:00Z`,
    planMoves: [{ planItemId: 7, title: "Joint card paydown", planned: 500 }],
    pay: { name: "Salary", amount: 4000, soFar: 4000 },
    progress: null,
    ...over,
  }
}

/** The card paydown cut to 300 against the plan's 500. */
const cardCut = (start: string, end: string) =>
  saved(start, end, { lines: [line({ planItemId: 7, title: "Joint card paydown", amount: 300, reason: "Car rego this pay" })] })

describe("allocationHistory", () => {
  it("lists pays newest first, with who agreed and each line against the plan", () => {
    const h = allocationHistory({
      saved: [cardCut("2026-11-12", "2026-11-26"), cardCut("2026-11-26", "2026-12-10")],
      current: { start: "2026-11-26", end: "2026-12-10" },
      today: "2026-12-01",
      nameOf,
    })
    expect(h.map((p) => p.cycleStart)).toEqual(["2026-11-26", "2026-11-12"])
    expect(h[0]).toMatchObject({ status: "agreed", flagged: false, agreedBy: "Amit", planTotal: 500, allocationTotal: 300 })
    expect(h[0].lines[0]).toMatchObject({ plan: 500, thisPay: 300, diff: -200, reason: "Car rego this pay" })
  })

  it("flags a pay that passed with nothing agreed, so the plan applied", () => {
    const h = allocationHistory({
      saved: [saved("2026-10-29", "2026-11-12"), saved("2026-11-26", "2026-12-10")],
      current: null,
      today: "2026-12-01",
      nameOf,
    })
    const gap = h.find((p) => p.cycleStart === "2026-11-12")!
    expect(gap).toMatchObject({ status: "not_agreed", flagged: true, cycleEnd: "2026-11-26", lines: [] })
  })

  it("flags a saved allocation never agreed once its pay has passed", () => {
    const h = allocationHistory({
      saved: [saved("2026-11-12", "2026-11-26", { agreedAt: null, agreedBy: null })],
      current: null,
      today: "2026-12-01",
      nameOf,
    })
    expect(h[0]).toMatchObject({ status: "not_agreed", flagged: true })
  })

  it("shows this pay as open, not flagged, until it's agreed", () => {
    const h = allocationHistory({
      saved: [saved("2026-11-12", "2026-11-26")],
      current: { start: "2026-11-26", end: "2026-12-10" },
      today: "2026-11-27",
      nameOf,
    })
    expect(h[0]).toMatchObject({ cycleStart: "2026-11-26", status: "open", flagged: false })
  })

  it("keeps the retired agent's allocations as legacy", () => {
    const h = allocationHistory({
      saved: [saved("2026-11-12", "2026-11-26", { madeBy: "legacy", agreedAt: null, agreedBy: null, planMoves: [] })],
      current: null,
      today: "2026-12-01",
      nameOf,
    })
    expect(h[0]).toMatchObject({ status: "legacy", flagged: false, planTotal: null })
  })
})

describe("allocationTrends", () => {
  const pays = (n: number) =>
    Array.from({ length: n }, (_, i) => {
      const start = new Date(Date.UTC(2026, 9, 1 + 14 * i)).toISOString().slice(0, 10)
      const end = new Date(Date.UTC(2026, 9, 15 + 14 * i)).toISOString().slice(0, 10)
      return cardCut(start, end)
    })

  it("spots a plan move cut three pays running and proposes the plan change", () => {
    const h = allocationHistory({ saved: pays(3), current: null, today: "2026-12-31", nameOf })
    const [t] = allocationTrends(h)
    expect(t).toMatchObject({ key: "plan:7", kind: "below", pays: 3, amounts: [300, 300, 300], plan: 500 })
    expect(t.suggestion).toContain("propose lowering it in the plan")
  })

  it("needs three pays running", () => {
    const h = allocationHistory({ saved: pays(2), current: null, today: "2026-12-31", nameOf })
    expect(allocationTrends(h)).toEqual([])
  })

  it("a pay with nothing agreed breaks the run", () => {
    const [a, b, c] = pays(3)
    const h = allocationHistory({
      saved: [a, { ...b, lines: [], agreedAt: null, agreedBy: null }, c],
      current: null,
      today: "2026-12-31",
      nameOf,
    })
    expect(allocationTrends(h)).toEqual([])
  })

  it("spots a move the plan doesn't name, made every pay", () => {
    const topUp = (start: string, end: string) =>
      saved(start, end, { lines: [line({ title: "To Everyday", toAccountId: 3, amount: 200 })] })
    const h = allocationHistory({
      saved: [topUp("2026-10-01", "2026-10-15"), topUp("2026-10-15", "2026-10-29"), topUp("2026-10-29", "2026-11-12")],
      current: null,
      today: "2026-12-31",
      nameOf,
    })
    expect(allocationTrends(h)[0]).toMatchObject({ key: "to:3", kind: "outside", pays: 3, plan: null })
  })
})

describe("lineKey", () => {
  it("keys a line by its plan item, account or merchant", () => {
    expect(lineKey(line({ planItemId: 4 }))).toBe("plan:4")
    expect(lineKey(line({ toAccountId: 9 }))).toBe("to:9")
    expect(lineKey(line({ match: "ird" }))).toBe("match:ird")
    expect(lineKey(line({ title: " Gift " }))).toBe("title:gift")
  })
})

describe("payWeek", () => {
  it("is the ISO week the payday falls in", () => {
    expect(payWeek("2026-12-09")).toBe(50)
    expect(payWeek("2026-11-25")).toBe(48)
    // the year's first days can belong to the last week of the one before
    expect(payWeek("2027-01-01")).toBe(53)
  })
})

describe("payAmounts", () => {
  const history = (s: SavedAllocation) =>
    allocationHistory({ saved: [s], current: null, today: "2026-12-20", nameOf })[0]

  it("adds up every move and what has gone when the pay's moves were tracked", () => {
    const p = history(
      saved("2026-11-26", "2026-12-10", {
        progress: [
          { id: 7, title: "Joint card paydown", planned: 300, done: 300, left: 0, extra: false },
          { id: -1, title: "Car rego", planned: 120, done: null, left: 120, extra: true },
        ],
      })
    )
    expect(payAmounts(p)).toEqual({ allocated: 420, done: 300, basis: "moves" })
  })

  it("falls back to the usual split with the pay's lines", () => {
    expect(payAmounts(history(cardCut("2026-11-26", "2026-12-10")))).toEqual({ allocated: 300, done: null, basis: "plan" })
  })

  it("has only the pay's own lines when the usual split wasn't kept with it", () => {
    const p = history(
      saved("2026-11-26", "2026-12-10", {
        planMoves: [],
        lines: [line({ planItemId: 7, amount: 300 }), line({ id: "l2", toAccountId: 9, amount: 50.5 })],
      })
    )
    expect(payAmounts(p)).toEqual({ allocated: 350.5, done: null, basis: "lines" })
  })

  it("has nothing for a pay with nothing saved", () => {
    const p = allocationHistory({ saved: [], current: { start: "2026-12-10", end: "2026-12-24" }, today: "2026-12-12", nameOf })[0]
    expect(payAmounts(p)).toEqual({ allocated: null, done: null, basis: null })
  })
})

describe("payLines", () => {
  const h = allocationHistory({
    saved: [
      // saved with only its own lines
      saved("2026-11-12", "2026-11-26", {
        planMoves: [],
        lines: [
          line({ planItemId: 7, title: "Card paydown cut", amount: 300 }),
          line({ id: "l2", toAccountId: 9, title: "Rates", amount: 100 }),
          line({ id: "l3", toAccountId: 9, title: "Rates top-up", amount: 20 }),
        ],
      }),
      // saved with every move tracked
      saved("2026-11-26", "2026-12-10", {
        lines: [line({ toAccountId: 9, title: "Rates fund", amount: 137 })],
        progress: [
          { id: 7, title: "Joint card paydown", planned: 500, done: 500, left: 0, extra: false },
          { id: 8, title: "Buffer", planned: 90, done: 0, left: 90, extra: false },
          { id: -1, title: "Rates fund", planned: 137, done: 137, left: 0, extra: true },
        ],
      }),
    ],
    current: { start: "2026-11-26", end: "2026-12-10" },
    today: "2026-12-01",
    nameOf,
  })

  it("follows each line from pay to pay, oldest first, under its latest name", () => {
    const { pays, lines } = payLines(h)
    expect(pays.map((p) => p.cycleStart)).toEqual(["2026-11-12", "2026-11-26"])
    expect(lines).toEqual([
      { key: "plan:7", title: "Joint card paydown", amounts: [300, 500] },
      // two lines to the same account in one pay add up; this pay's own line keeps its key
      { key: "to:9", title: "Rates fund", amounts: [120, 137] },
      { key: "plan:8", title: "Buffer", amounts: [null, 90] },
    ])
  })
})

describe("chartLines", () => {
  const l = (key: string, ...amounts: (number | null)[]): PayLine => ({ key, title: key, amounts })

  it("draws every line when they fit", () => {
    const lines = [l("a", 1, 2), l("b", 3, 4)]
    expect(chartLines(lines, 2)).toEqual({ shown: lines, rest: null, folded: 0 })
  })

  it("keeps the largest by their latest amount, in their own order, and adds up the rest", () => {
    const lines = [l("a", 5, 10), l("b", 900, null), l("c", null, 40), l("d", 1, 2)]
    const out = chartLines(lines, 3)
    expect(out.shown.map((x) => x.key)).toEqual(["b", "c"])
    expect(out.rest).toEqual({ key: "rest", title: "Everything else (2 lines)", amounts: [6, 12] })
    expect(out.folded).toBe(2)
  })
})

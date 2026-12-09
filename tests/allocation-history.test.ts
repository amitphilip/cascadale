import { describe, expect, it } from "vitest"

import { allocationHistory, allocationTrends, lineKey, type SavedAllocation } from "@/lib/allocation-history"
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

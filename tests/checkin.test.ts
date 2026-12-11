import { describe, expect, it } from "vitest"

import { coaching, spokenBrief, suggestedLines, suggestion, tidy, tidyUp, type PaydayPayment } from "@/lib/checkin"
import { BUCKET_LIMIT, ENTRY_MAX, ageInDays, canSettle, checkRoom, entryStatus, oneLine } from "@/lib/household/buckets"

const money = (n: number) => `$${Math.round(n).toLocaleString("en-NZ")}`
const day = (iso: string) => iso

const AMIT = "00000000-0000-4000-8000-000000000001"
const MARY = "00000000-0000-4000-8000-000000000002"

describe("tidy", () => {
  it("rounds to whole dollars, and to $5 above $100", () => {
    expect(tidy(42.4)).toBe(42)
    expect(tidy(312)).toBe(310)
    expect(tidyUp(311)).toBe(315)
    expect(tidyUp(42.1)).toBe(43)
  })
})

describe("suggestedLines", () => {
  const card: PaydayPayment = {
    key: "card",
    name: "Visa payment",
    fromAccountId: 1,
    toAccountId: 5,
    toAccount: "Visa",
    matchKey: "visa",
    cadence: "fortnightly",
    typicalAmount: 612,
    datesThisCycle: ["2026-12-12"],
    confidence: "high",
  }

  it("offers a recurring payday transfer the plan doesn't cover as a line", () => {
    const [l] = suggestedLines({ payments: [card], covered: new Set(), mine: new Set([1]), lines: [] })
    expect(l).toMatchObject({ planItemId: null, title: "To Visa", fromAccountId: 1, toAccountId: 5, amount: 610, dueDate: "2026-12-12" })
    expect(l.reason).toContain("not in the plan")
  })

  it("leaves out ones the plan covers, the partner's, unsure ones and lines already there", () => {
    const run = (over: Partial<Parameters<typeof suggestedLines>[0]>) =>
      suggestedLines({ payments: [card], covered: new Set(), mine: new Set([1]), lines: [], ...over })
    expect(run({ covered: new Set(["card"]) })).toEqual([])
    expect(run({ mine: new Set([2]) })).toEqual([])
    expect(run({ payments: [{ ...card, confidence: "low" }] })).toEqual([])
    expect(run({ payments: [{ ...card, datesThisCycle: [] }] })).toEqual([])
    expect(run({ lines: [{ fromAccountId: 1, toAccountId: 5, match: null }] })).toEqual([])
  })
})

describe("suggestion", () => {
  const base = { flexible: [], agreed: true, leftInPayAccount: 0, trend: null, topGoal: null, money }

  it("covers a shortfall from what's most flexible, never bills", () => {
    const s = suggestion({
      ...base,
      shortfall: 180,
      flexible: [
        { title: "Savings top-up", ref: { planItemId: 2 }, amount: 400, left: 400, kind: "savings" },
        { title: "Everyday top-up", ref: { line: 0 }, amount: 300, left: 300, kind: "top_up" },
      ],
    })
    expect(s.shortfall).toBe(180)
    expect(s.options[0]).toMatchObject({ title: "Everyday top-up", change: "Everyday top-up from $300 to $120", covers: 180 })
    expect(s.headline).toContain("to avoid a $180 shortfall")
  })

  it("says so when nothing is flexible enough", () => {
    expect(suggestion({ ...base, shortfall: 50 }).headline).toContain("nothing this pay is flexible enough")
  })

  it("puts a pattern the plan should take in next, then agreeing the allocation", () => {
    expect(suggestion({ ...base, shortfall: 0, trend: { title: "Card", suggestion: "Lower it in the plan." } }).headline).toBe(
      "Lower it in the plan."
    )
    expect(suggestion({ ...base, shortfall: 0, agreed: false }).headline).toContain("Agree this pay's allocation")
  })

  it("points what's spare at the top goal", () => {
    expect(suggestion({ ...base, shortfall: 0, leftInPayAccount: 420, topGoal: { name: "Holiday fund" } }).headline).toContain(
      "towards Holiday fund"
    )
  })
})

describe("coaching", () => {
  const base = { lastPay: null, lastPayFlagged: false, savingsChange: null, debtChange: null, goals: [], money }

  it("calls out wins", () => {
    const c = coaching({
      ...base,
      lastPay: [{ planned: 500, done: 500, left: 0 }],
      savingsChange: 300,
      debtChange: -450,
      goals: [{ name: "Holiday fund", share: 0.55, previousShare: 0.4 }],
    })
    expect(c.wins).toEqual([
      "Last pay followed its allocation: every move went.",
      "Savings are up $300 since the last check-in.",
      "Debt is down $450 since the last check-in.",
      "Holiday fund is past 50% of its target.",
    ])
    expect(c.nudge).toBeNull()
  })

  it("gives one nudge with one next step after a slip", () => {
    const c = coaching({ ...base, lastPay: [{ planned: 500, done: 200, left: 300 }], lastPayFlagged: true, savingsChange: -200 })
    expect(c.nudge).toEqual({
      said: "Last pay left $300 of its moves undone.",
      nextStep: "Pick which of those to make up this pay, or let them go.",
    })
  })
})

describe("spokenBrief", () => {
  it("reads in the fixed order", () => {
    const text = spokenBrief({
      member: "Amit",
      monthName: "December",
      cashflow: { inExpected: 9000, outExpected: 8200 },
      spare: 800,
      savings: { total: 12000, change: 350 },
      pay: { landed: { amount: 4000, date: "2026-12-10" }, next: { amount: 4000, date: "2026-12-24" } },
      allocation: { planMoves: 2100, lines: [{ title: "Visa", amount: 610 }], leftInPayAccount: 640, agreed: false },
      suggestion: "Agree this pay's allocation.",
      partner: { name: "Mary", items: ["approve the daycare change"] },
      money,
      day,
    })
    const order = ["Cash flow:", "Spare:", "Savings:", "Pay:", "Allocation suggested:", "Suggestion:", "For Mary:"]
    const at = order.map((o) => text.indexOf(o))
    expect(at.every((i) => i >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(text).toContain("up $350 since the last check-in")
    // about 150 words a minute read aloud
    expect(text.split(/\s+/).length).toBeLessThan(150)
  })
})

describe("household context buckets", () => {
  it("holds what's about you or the family straight away; about your partner, it waits for them", () => {
    expect(entryStatus(null, AMIT)).toBe("active")
    expect(entryStatus(AMIT, AMIT)).toBe("active")
    expect(entryStatus(MARY, AMIT)).toBe("proposed")
  })

  it("lets each person settle only their own and the family's", () => {
    expect(canSettle(null, AMIT)).toBe(true)
    expect(canSettle(AMIT, AMIT)).toBe(true)
    expect(canSettle(MARY, AMIT)).toBe(false)
  })

  it("keeps buckets small and entries to one line", () => {
    expect(() => checkRoom(BUCKET_LIMIT - 1, "preferences", "Family")).not.toThrow()
    expect(() => checkRoom(BUCKET_LIMIT, "preferences", "Family")).toThrow(/already has/)
    expect(oneLine("  Plans   ahead\nand likes numbers ")).toBe("Plans ahead and likes numbers")
    expect(() => oneLine(" ")).toThrow()
    expect(() => oneLine("x".repeat(ENTRY_MAX + 1))).toThrow()
  })

  it("ages an entry in days", () => {
    expect(ageInDays("2026-06-01T10:00:00Z", "2026-12-09")).toBe(191)
  })
})

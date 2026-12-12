import { describe, expect, it } from "vitest"

import type { MonthFigures, TrackRow } from "@/lib/month-figures"
import { statusPoints } from "@/lib/status-points"

const say = { money: (n: number) => `$${Math.round(n)}`, day: (iso: string) => iso }

const row = (over: Partial<TrackRow>): TrackRow => ({
  key: "c:1",
  group: "everyday",
  categoryId: 1,
  oneOffId: null,
  name: "Groceries",
  period: "month",
  spent: 100,
  budget: 400,
  expected: 150,
  pace: "on_pace",
  due: 0,
  merchants: [],
  ...over,
})

const figures = (over: Partial<Pick<MonthFigures, "in" | "out" | "rows">> = {}) => ({
  in: { soFar: 5000, stillDue: [], expected: 5000 },
  out: { soFar: 2000, planned: 4000, projected: 4000, diff: 0 },
  rows: [row({})],
  ...over,
})

describe("statusPoints", () => {
  it("says so when everything is fine", () => {
    const points = statusPoints(figures(), [], say)
    expect(points.map((p) => p.key)).toEqual(["pace", "budgets", "all-in"])
    expect(points.every((p) => p.tone === "good")).toBe(true)
  })

  it("puts what's wrong first, then what to watch", () => {
    const points = statusPoints(
      figures({
        in: {
          soFar: 2000,
          expected: 5000,
          stillDue: [
            { name: "Salary", accountId: 1, date: "2026-12-23", amount: 3000, status: "due" },
            { name: "Rent in", accountId: 1, date: "2026-12-05", amount: 500, status: "late" },
          ],
        },
        out: { soFar: 2000, planned: 4000, projected: 4750, diff: 750 },
        rows: [
          row({ key: "c:1", name: "Subscriptions", spent: 460, pace: "over" }),
          row({ key: "c:2", name: "Transport", pace: "ahead" }),
          row({ key: "c:3", name: "Power", group: "bills", budget: null, pace: null, due: 180 }),
        ],
      }),
      [{ name: "Christmas getaway", amount: 1800, date: "2026-12-19", overdue: false }],
      say
    )
    expect(points.map((p) => [p.tone, p.key])).toEqual([
      ["bad", "over"],
      ["bad", "one-offs"],
      ["watch", "pace"],
      ["watch", "ahead"],
      ["watch", "late:Rent in:2026-12-05"],
      ["info", "next-in"],
      ["info", "bills"],
    ])
    expect(points[0].text).toBe("Subscriptions is $60 over its budget.")
    expect(points[0].href).toBe("/spending#track-row-c:1")
    expect(points[1].text).toBe("Christmas getaway ($1800), due 2026-12-19, needs money put in now.")
    expect(points[2].text).toBe("Spending is heading $750 over plan.")
    expect(points[6].text).toBe("$180 of bills still to go out this month.")
  })

  it("gathers several budgets or one-offs into one point each", () => {
    const points = statusPoints(
      figures({
        rows: [
          row({ key: "c:1", name: "Dining Out", spent: 430, pace: "over" }),
          row({ key: "c:2", name: "Subscriptions", spent: 460, pace: "over" }),
          row({ key: "c:3", name: "Shopping", spent: 410, pace: "over" }),
        ],
      }),
      [
        { name: "Rates", amount: 900, date: "2026-12-01", overdue: true },
        { name: "Car service", amount: 400, date: "2026-12-20", overdue: false },
      ],
      say
    )
    expect(points[0].text).toBe("3 budgets are over: Subscriptions ($60), Dining Out ($30) and 1 more.")
    expect(points[1].text).toBe("2 one-off payments need money now: Rates and Car service.")
  })

  it("doesn't count on a missed pay", () => {
    const points = statusPoints(
      figures({
        in: {
          soFar: 0,
          expected: 0,
          stillDue: [{ name: "Salary", accountId: 1, date: "2026-12-02", amount: 3000, status: "missed" }],
        },
      }),
      [],
      say
    )
    expect(points[0]).toMatchObject({ tone: "bad", text: "Salary ($3000), due 2026-12-02, hasn't landed and isn't counted." })
    expect(points.some((p) => p.key === "all-in" || p.key === "next-in")).toBe(false)
  })
})

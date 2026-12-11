import { describe, expect, it } from "vitest"

import { checkValue, waitingOn, type Question } from "@/lib/questions"

const AMIT = { id: "a", name: "Amit", isYou: true }
const MARY = { id: "m", name: "Mary", isYou: false }
const members = [AMIT, MARY]

function question(over: Partial<Question> = {}): Question {
  return {
    id: 1,
    toMemberId: null,
    askedVia: "claude",
    askedBy: "a",
    kind: "text",
    question: "What is it for?",
    detail: null,
    options: null,
    refType: null,
    refId: null,
    dueDate: null,
    status: "open",
    answers: {},
    answeredAt: null,
    withdrawnReason: null,
    pushedAt: null,
    createdAt: "2026-12-12T00:00:00Z",
    ...over,
  }
}

const at = "2026-12-12T01:00:00Z"

describe("waitingOn", () => {
  it("waits on the one member a question is for", () => {
    expect(waitingOn(question({ toMemberId: "m" }), members)).toEqual([MARY])
  })

  it("waits on both until each has answered", () => {
    const q = question({ answers: { a: { value: "Savings", note: null, at } } })
    expect(waitingOn(question(), members)).toEqual([AMIT, MARY])
    expect(waitingOn(q, members)).toEqual([MARY])
  })

  it("waits on no one once answered for both, or closed", () => {
    expect(waitingOn(question({ answers: { a: { value: "Savings", note: null, at, forBoth: true } } }), members)).toEqual([])
    expect(waitingOn(question({ status: "answered" }), members)).toEqual([])
  })
})

describe("checkValue", () => {
  it("takes yes or no", () => {
    expect(checkValue(question({ kind: "yes_no" }), true)).toBe(true)
    expect(checkValue(question({ kind: "yes_no" }), "no")).toBe(false)
    expect(() => checkValue(question({ kind: "yes_no" }), "maybe")).toThrow()
  })

  it("takes only one of a choice's options", () => {
    const q = question({ kind: "choice", options: ["Fam Joint Go", "The card"] })
    expect(checkValue(q, "The card")).toBe("The card")
    expect(() => checkValue(q, "Something else")).toThrow(/Fam Joint Go/)
  })

  it("reads an amount typed with a dollar sign and commas", () => {
    expect(checkValue(question({ kind: "amount" }), "$6,500")).toBe(6500)
    expect(() => checkValue(question({ kind: "amount" }), "lots")).toThrow()
  })

  it("takes a date as yyyy-MM-dd", () => {
    expect(checkValue(question({ kind: "date" }), "2028-01-15")).toBe("2028-01-15")
    expect(() => checkValue(question({ kind: "date" }), "Jan 2028")).toThrow()
  })

  it("takes approve or reject for an approval, and anything as done for a task", () => {
    expect(checkValue(question({ kind: "approval" }), "approve")).toBe("approve")
    expect(() => checkValue(question({ kind: "approval" }), true)).toThrow()
    expect(checkValue(question({ kind: "task" }), "whatever")).toBe(true)
  })

  it("needs some text for a text answer", () => {
    expect(checkValue(question(), "  General savings ")).toBe("General savings")
    expect(() => checkValue(question(), "   ")).toThrow()
  })
})

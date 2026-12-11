import { describe, expect, it } from "vitest"

import { roomOf } from "@/lib/account-room"

describe("roomOf", () => {
  it("uses the bank's available figure, which counts holds", () => {
    expect(
      roomOf({ balance: -701.02, creditLimit: 4000, bankAvailable: 3001.07 })
    ).toMatchObject({
      limit: 4000,
      left: 3001.07,
      tone: "primary",
    })
  })

  it("falls back to the limit less what's owed", () => {
    expect(
      roomOf({ balance: -22647.6, creditLimit: 30349, bankAvailable: null })
    ).toMatchObject({
      left: 7701.4,
      tone: "warning",
    })
  })

  it("leaves an account still in credit alone", () => {
    expect(
      roomOf({ balance: 966.82, creditLimit: 1000, bankAvailable: 1960.92 })
    ).toBeNull()
  })

  it("never shows more left than the limit, or less than nothing", () => {
    expect(
      roomOf({ balance: -10, creditLimit: 1000, bankAvailable: 1500 })?.left
    ).toBe(1000)
    expect(
      roomOf({ balance: -1200, creditLimit: 1000, bankAvailable: -200 })
    ).toMatchObject({ left: 0, tone: "destructive" })
  })

  it("needs a limit", () => {
    expect(
      roomOf({ balance: -50, creditLimit: null, bankAvailable: 10 })
    ).toBeNull()
  })
})

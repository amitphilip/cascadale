import type { MeterTone } from "@/components/meter"

/** Past these shares of a limit, its ring turns amber, then red. */
const LIMIT_WARN = 0.7
const LIMIT_HIGH = 0.9

const cents = (n: number) => Math.round(n * 100) / 100

/**
 * How much of a card's or overdraft's limit is used and what's left, when the bank gives a
 * limit and the account is into it. What's left is the bank's available figure when it has
 * one, as it counts holds; an account still in credit has its whole limit untouched, so it
 * gets nothing.
 */
export function roomOf(a: {
  balance: number
  creditLimit: number | null
  bankAvailable: number | null
}) {
  if (a.creditLimit === null || a.creditLimit <= 0 || a.balance >= 0)
    return null
  const limit = a.creditLimit
  const owed = -a.balance
  const left = cents(
    Math.min(limit, Math.max(0, a.bankAvailable ?? limit - owed))
  )
  const used = cents(limit - left)
  const share = used / limit
  const tone: MeterTone =
    share >= LIMIT_HIGH
      ? "destructive"
      : share >= LIMIT_WARN
        ? "warning"
        : "primary"
  return { limit, used, left, tone, share }
}

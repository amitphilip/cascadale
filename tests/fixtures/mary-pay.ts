import type { RecurringTx } from "@/lib/recurring"

// Mary's pay as it stood on 2 Dec 2026 (search_transactions "Fph"): her salary "Fph Ltd Nzd"
// around the 19th into Check Account - Mary (67), and on 27 Nov a one-off bonus "Fph Ltd Nzd
// Sal & Wages". One AI merchant rule ("fph nzd") categorizes all of them: the bonus's key
// "fph nzd sal wages" fuzzy-matches it, so they share a rule and fall into one series.
// Amit's fortnightly pay into his own account (1) is alongside.

export const TODAY = "2026-12-02"
export const MARY_ACCOUNT = 67
export const AMIT_ACCOUNT = 1
export const BONUS_ID = 51300
const SALARY = 1
const FPH_RULE = 7
const WOOD_RULE = 3

const fph = (id: number, date: string, amount: number, description = "Fph Ltd Nzd"): RecurringTx => ({
  id,
  date,
  accountId: MARY_ACCOUNT,
  description,
  amount,
  categoryId: SALARY,
  categoryKind: "income",
  ruleId: FPH_RULE,
  ruleNote: null,
})

export const MARY_TXS: RecurringTx[] = [
  fph(3815, "2025-04-17", 3718.7),
  fph(3786, "2025-05-19", 3718.7),
  fph(3774, "2025-05-30", 608.03),
  fph(3765, "2025-06-19", 3578.51),
  fph(3750, "2025-07-18", 3623.06),
  fph(3644, "2025-11-19", 1837.27),
  fph(3592, "2025-12-19", 626.36),
  fph(3579, "2026-01-19", 301.45),
  fph(3539, "2026-02-19", 5894.08),
  fph(3518, "2026-03-19", 5894.08),
  fph(2005, "2026-04-17", 6025.59),
  fph(1984, "2026-05-19", 6047.41),
  fph(1966, "2026-05-29", 376.94),
  fph(1951, "2026-06-19", 6047.41),
  fph(1941, "2026-07-17", 6047.41),
  fph(1916, "2026-08-19", 6047.41),
  fph(1896, "2026-09-18", 6065.92),
  fph(9679, "2026-10-19", 6070.44),
  fph(39091, "2026-11-19", 6070.44),
  fph(BONUS_ID, "2026-11-27", 1266.51, "Fph Ltd Nzd Sal & Wages"),
]

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/** Amit's pay, every second Wednesday back from 25 Nov 2026. */
export const AMIT_TXS: RecurringTx[] = Array.from({ length: 20 }, (_, k) => ({
  id: 60000 + k,
  date: addDays("2026-11-25", -14 * (19 - k)),
  accountId: AMIT_ACCOUNT,
  description: "Wood Partners Consu WoodiPayroll41494-0581",
  amount: 5122.36,
  categoryId: SALARY,
  categoryKind: "income" as const,
  ruleId: WOOD_RULE,
  ruleNote: null,
}))

/** Mary's pay with a second bonus under the same new description on 24 Dec. */
export const withDecemberBonus = (): RecurringTx[] => [
  ...MARY_TXS,
  fph(39200, "2026-12-18", 6070.44),
  fph(39250, "2026-12-24", 900, "Fph Ltd Nzd Sal & Wages"),
]

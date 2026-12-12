export type MoneyFormat = {
  currency: string
  locale: string
  /** Amounts print as dots: this device has values hidden. Only pages set it (getMoneyFormat). */
  hidden?: boolean
}

/** The cookie that keeps values hidden on one device. */
export const HIDE_VALUES_COOKIE = "hide-values"

const DIGIT_PARTS = new Set(["integer", "group", "decimal", "fraction", "compact"])

/** The household's currency and locale until Settings says otherwise: Akahu is New Zealand only. */
export const DEFAULT_MONEY: MoneyFormat = { currency: "NZD", locale: "en-NZ" }

export function formatMoney(
  amount: number,
  { currency, locale, hidden }: MoneyFormat,
  opts: { signed?: boolean; compact?: boolean; /** whole dollars, no cents */ whole?: boolean } = {}
) {
  const format = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    signDisplay: opts.signed ? "exceptZero" : "auto",
    notation: opts.compact ? "compact" : "standard",
    maximumFractionDigits: opts.whole ? 0 : opts.compact ? 1 : 2,
  })
  if (!hidden) return format.format(amount)
  // Hidden: the sign and currency symbol stay, every digit goes, so the size can't be read either.
  let masked = false
  return format
    .formatToParts(amount)
    .map((part) => {
      if (!DIGIT_PARTS.has(part.type)) return part.value
      if (masked) return ""
      masked = true
      return "•••"
    })
    .join("")
}

/**
 * A note someone wrote, as shown on a page: the dollar amounts in it masked while values are
 * hidden. Only "$1,500"-style amounts; other numbers (dates, counts) stay.
 */
export function noteText(text: string, { hidden }: MoneyFormat) {
  return hidden ? text.replace(/\$\s?\d[\d,]*(\.\d+)?[kKmM]?/g, "$•••") : text
}

export function formatDate(iso: string, locale: string) {
  const [y, m, d] = iso.split("-").map(Number)
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(y, m - 1, d))
}

/** "September 2026", or "Sep ’26" when short. */
export function formatMonth(ym: string, locale: string, short = false) {
  const [y, m] = ym.split("-").map(Number)
  const date = new Date(y, m - 1, 1)
  if (!short) {
    return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(date)
  }
  const month = new Intl.DateTimeFormat(locale, { month: "short" }).format(date)
  return `${month} ’${String(y).slice(2)}`
}

export const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  checking: "Checking",
  savings: "Savings",
  credit_card: "Credit card",
  credit_line: "Flexi / revolving credit",
  investment: "Investment",
  loan: "Loan",
  cash: "Cash",
  other: "Other",
}

export const ASSET_KIND_LABELS: Record<string, string> = {
  property: "Property",
  vehicle: "Vehicle",
  investment: "Investment",
  other: "Other",
}

export const CATEGORY_KIND_LABELS: Record<string, string> = {
  expense: "Expense",
  income: "Income",
  transfer: "Transfer",
}

export const PERIODS = ["week", "fortnight", "month", "year"] as const
export type Period = (typeof PERIODS)[number]

export const PERIOD_LABELS: Record<Period, string> = {
  week: "Weekly",
  fortnight: "Fortnightly",
  month: "Monthly",
  year: "Yearly",
}

export const PERIOD_SUFFIX: Record<Period, string> = {
  week: "/wk",
  fortnight: "/fn",
  month: "/mo",
  year: "/yr",
}

/** Multiplier that turns a monthly amount into an estimate for the given period. */
const PER_MONTH: Record<Period, number> = { week: 12 / 52, fortnight: 12 / 26, month: 1, year: 12 }

export function fromMonthly(amount: number, period: Period) {
  return amount * PER_MONTH[period]
}

const PERIOD_DAYS: Record<Period, number> = {
  week: 7,
  fortnight: 14,
  month: 365.25 / 12,
  year: 365.25,
}

/** Average per period of a total accumulated over `days` days. */
export function perPeriod(total: number, days: number, period: Period) {
  return (total / days) * PERIOD_DAYS[period]
}

export function parsePeriod(value: string | undefined): Period {
  return PERIODS.includes(value as Period) ? (value as Period) : "month"
}

/** Chart series colors in fixed order; keep each entity on the same slot. */
export const SERIES_COLORS = [1, 2, 3, 4, 5].map((n) => `var(--chart-${n})`)

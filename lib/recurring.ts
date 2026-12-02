import { merchantKey, similarity } from "@/lib/rules"

/**
 * Recurring-item detection and budget projection. Pure functions: the query layer feeds in
 * transactions, this groups them into series per category and merchant (by the rule that
 * categorized them), works out each series' cadence, and projects every category a month
 * forward on the basis you choose: per category, with optional per-merchant exceptions.
 */

export const RECURRING_BASES = [
  "latest",
  "average",
  "growth",
  "custom",
] as const
export type RecurringBasis = (typeof RECURRING_BASES)[number]
/** Bases that can be the page-wide default; custom needs an amount, so it is set per row. */
export type DefaultBasis = Exclude<RecurringBasis, "custom">

export function parseBasis(value: string | undefined): DefaultBasis {
  return value === "average" || value === "growth" ? value : "latest"
}

export const BASIS_LABELS: Record<RecurringBasis, string> = {
  latest: "Latest",
  average: "Average",
  growth: "Growth",
  custom: "Custom",
}

export const BASIS_DESCRIPTIONS: Record<RecurringBasis, string> = {
  latest:
    "Recurring items at their most recent amount, plus a typical recent month of everything else",
  average:
    "What it actually came to per month, including one-offs like bonuses or annual fees",
  growth:
    "The latest figure grown at its yearly trend, averaged over the next 12 months",
  custom: "A monthly amount you set",
}

export const CADENCES = [
  "weekly",
  "fortnightly",
  "monthly",
  "quarterly",
  "yearly",
] as const
export type Cadence = (typeof CADENCES)[number]

export const CADENCE_LABELS: Record<Cadence, string> = {
  weekly: "Weekly",
  fortnightly: "Fortnightly",
  monthly: "Monthly",
  quarterly: "Quarterly",
  yearly: "Yearly",
}

const DAYS_PER_MONTH = 365.25 / 12

/** Nominal length and the range of gaps (days) accepted for each cadence. */
export const CADENCE_DAYS: Record<
  Cadence,
  { days: number; min: number; max: number }
> = {
  weekly: { days: 7, min: 5, max: 9 },
  fortnightly: { days: 14, min: 12, max: 16 },
  monthly: { days: DAYS_PER_MONTH, min: 26, max: 35 },
  quarterly: { days: 365.25 / 4, min: 84, max: 98 },
  yearly: { days: 365.25, min: 350, max: 380 },
}

/** Share of gaps that must fall within the cadence's range to count as recurring. */
const REGULARITY = 0.6
/** Yearly trend is clamped to this range so a single step change can't run away. */
const MAX_GROWTH = 1
const MIN_GROWTH = -0.5

export type RecurringTx = {
  /** the transaction's id, when the query gives it (income classifications go by it) */
  id?: number
  date: string
  accountId: number
  description: string
  amount: number
  categoryId: number | null
  categoryKind: "income" | "expense" | null
  /** the rule that categorized it: transactions under one rule are one merchant */
  ruleId: number | null
  /** your note on that rule, e.g. what the merchant actually is */
  ruleNote: string | null
  /** classified as a regular pay: always on its series' schedule (income only) */
  regular?: boolean
}

/** Your choices for one merchant series. */
export type RecurringOverride = {
  key: string
  basis: RecurringBasis | null
  /** yearly growth as a fraction, e.g. 0.03 */
  growthRate: number | null
  /** monthly amount for the custom basis */
  amount: number | null
  excluded: boolean
}

/** Your choices for a whole category. */
export type CategoryProjection = {
  categoryId: number
  basis: RecurringBasis | null
  /** yearly growth applied to every item in the category without its own rate */
  growthRate: number | null
  /** monthly amount for the custom basis */
  amount: number | null
}

export type Occurrence = { date: string; amount: number }

export type RecurringSeries = {
  key: string
  categoryId: number | null
  /** the account most of its payments go through */
  accountId: number
  /** a real description, for display */
  example: string
  note: string | null
  /** +1 money in, −1 money out */
  direction: 1 | -1
  cadence: Cadence
  /** per-date totals, oldest first, as positive amounts: every payment, extras included */
  occurrences: Occurrence[]
  /**
   * The payments on the series' schedule, per date, oldest first. latest, lastDate, nextDate
   * and example come from these. For money out it's every occurrence; for money in, payments
   * well before the next payday and payments under a new description from the same payer
   * are left out (see splitSchedule) and listed in extras.
   */
  schedule: Occurrence[]
  /** money in only: payments in the series that aren't its regular pay (a bonus, back pay), each with its description */
  extras: (Occurrence & { description: string; accountId: number; ids: number[] })[]
  /** the ids of the transactions on the schedule, when the query gave them */
  scheduleIds?: number[]
  /** set when a stored income source (lib/income-sources.ts) made or confirmed this series */
  source?: { id: number; origin: "detected" | "confirmed"; isMainPay: boolean; memberId: string | null }
  firstDate: string
  lastDate: string
  /** expected date of the next occurrence */
  nextDate: string
  /** no occurrence for well over one cadence before the data ends */
  ended: boolean
  latest: number
  /** latest amount as a monthly figure */
  latestMonthly: number
  /** actual amount per month since the series started, one-offs included */
  averageMonthly: number
  /** detected yearly trend, as a fraction */
  trend: number
  /** total over the window, as a positive amount */
  total: number
  /** every seriesKeyOf key merged into this series (its own key first) */
  aliases: string[]
  /** the counterparty its descriptions normalise to */
  counterparty: string
}

export type ProjectedSeries = RecurringSeries & {
  basis: RecurringBasis
  /** set on the merchant itself rather than inherited from its category */
  overridden: boolean
  growthRate: number
  excluded: boolean
  /** projected monthly amount; 0 when excluded or ended */
  monthly: number
}

const DAY = 86_400_000
const toTime = (iso: string) => Date.parse(`${iso}T00:00:00Z`)
const daysBetween = (a: string, b: string) =>
  Math.round((toTime(b) - toTime(a)) / DAY)
const addDays = (iso: string, days: number) =>
  new Date(toTime(iso) + Math.round(days) * DAY).toISOString().slice(0, 10)

function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

const round2 = (n: number) => Math.round(n * 100) / 100
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)

/** The direction a category's regular payments go: income in, expenses out. */
function directionOf(tx: RecurringTx): 1 | -1 {
  if (tx.categoryKind === "income") return 1
  if (tx.categoryKind === "expense") return -1
  return tx.amount > 0 ? 1 : -1
}

const lineKey = (categoryId: number | null, direction: number) =>
  `${categoryId ?? "none"}:${direction > 0 ? "in" : "out"}`

/** The series a transaction would belong to, or null for refunds and reversals. */
export function seriesKeyOf(tx: RecurringTx) {
  const direction = directionOf(tx)
  if (Math.sign(tx.amount) !== direction) return null
  const merchant = tx.ruleId
    ? `r${tx.ruleId}`
    : `m:${merchantKey(tx.description)}`
  return `${lineKey(tx.categoryId, direction)}:${merchant}`
}

// Channel words banks put before the counterparty: "D/C FROM Wood Partners", "A/P TO Rent",
// "TFR TO Joint". Dropped from the front so both spellings of a payer agree.
const LEADING =
  /^(?:(?:d\/c|d\/d|a\/p|ap|dc|dd|tfr|trf|transfer|ft|bp|bill payment|automatic payment|direct credit|direct debit|online banking|internet banking|eftpos|visa purchase|debit card purchase|payment)\b[\s:#-]*)+(?:(?:from|to)\b\s*)?/i

/**
 * The counterparty a description names, normalised: channel prefixes and reference tokens
 * dropped. "D/C FROM Wood Partners Consu" and "Wood Partners Consu WoodiPayroll41494-0579"
 * both give "wood partners consu".
 */
export function counterpartyKey(description: string) {
  const stripped = description.trim().replace(LEADING, "").replace(/^(?:from|to)\s+/i, "")
  return merchantKey(stripped || description)
}

/** Amounts within this share of each other are the same payment. */
const AMOUNT_BAND = 0.2
/** Counterparty keys at least this similar are the same payer or payee. */
const COUNTERPARTY_SIMILARITY = 0.85

const withinBand = (a: number, b: number) =>
  Math.abs(a - b) <= AMOUNT_BAND * Math.max(Math.abs(a), Math.abs(b))

type RawGroup = {
  key: string
  line: string
  counterparty: string
  typical: number
  txs: RecurringTx[]
}

/**
 * Group transactions by seriesKeyOf, then merge groups in the same category and direction
 * that name the same counterparty (after normalising) at a similar amount. A payer whose
 * bank describes it two ways, or whose payments some rule categorizes and some not, is
 * still one series.
 */
function groupSeries(txs: RecurringTx[]): RawGroup[][] {
  const byKey = new Map<string, RecurringTx[]>()
  for (const tx of txs) {
    const key = seriesKeyOf(tx)
    if (key) byKey.set(key, [...(byKey.get(key) ?? []), tx])
  }
  const raw: RawGroup[] = [...byKey].map(([key, g]) => {
    const counts = Map.groupBy(g, (t) => counterpartyKey(t.description))
    const counterparty = [...counts].sort((a, b) => b[1].length - a[1].length)[0][0]
    return {
      key,
      line: key.split(":").slice(0, 2).join(":"),
      counterparty,
      typical: median(g.map((t) => Math.abs(t.amount))),
      txs: g,
    }
  })

  // union-find over groups that are the same counterparty at a similar amount
  const parent = raw.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  for (let i = 0; i < raw.length; i++)
    for (let j = i + 1; j < raw.length; j++) {
      const a = raw[i]
      const b = raw[j]
      if (a.line !== b.line || !withinBand(a.typical, b.typical)) continue
      if (similarity(a.counterparty, b.counterparty) < COUNTERPARTY_SIMILARITY) continue
      parent[find(j)] = find(i)
    }
  const merged = Map.groupBy(raw.map((g, i) => ({ g, i })), ({ i }) => find(i))
  // the biggest group names the series, so its key (and any override on it) stays put
  return [...merged.values()].map((m) =>
    m.map(({ g }) => g).sort((a, b) => b.txs.length - a.txs.length || a.key.localeCompare(b.key))
  )
}

/** Each alias key's series, for looking a transaction's series up by seriesKeyOf. */
export function seriesIndex(series: RecurringSeries[]) {
  const out = new Map<string, RecurringSeries>()
  for (const s of series) for (const k of s.aliases ?? [s.key]) out.set(k, s)
  return out
}

/** The series a transaction belongs to, if any. */
export function seriesOf(index: Map<string, RecurringSeries>, tx: RecurringTx) {
  return index.get(seriesKeyOf(tx) ?? "")
}

/**
 * Overrides keyed by each series' own key: one saved on a key that has since been merged
 * into another series (an alias) still applies.
 */
export function overridesByAlias(
  series: RecurringSeries[],
  overrides: Map<string, RecurringOverride>
) {
  const out = new Map(overrides)
  for (const s of series) {
    if (out.has(s.key)) continue
    const alias = (s.aliases ?? []).find((k) => overrides.has(k))
    if (alias) out.set(s.key, overrides.get(alias)!)
  }
  return out
}

function detectCadence(dates: string[]): Cadence | null {
  if (dates.length < 3) return null
  const gaps = dates.slice(1).map((d, i) => daysBetween(dates[i], d))
  const typical = median(gaps)
  for (const cadence of CADENCES) {
    const { min, max } = CADENCE_DAYS[cadence]
    if (typical < min || typical > max) continue
    const regular = gaps.filter((g) => g >= min && g <= max).length
    return regular / gaps.length >= REGULARITY ? cadence : null
  }
  return null
}

/**
 * Yearly trend from the typical early amount to the typical recent amount. Medians keep
 * one-off bonuses or annual charges from skewing it. Spans under a year count as a full
 * year, on the assumption that prices and pay change about once a year.
 */
function detectTrend(occ: Occurrence[]) {
  if (occ.length < 2) return 0
  const k = Math.max(1, Math.min(3, Math.floor(occ.length / 3)))
  const early = median(occ.slice(0, k).map((o) => o.amount))
  const late = median(occ.slice(-k).map((o) => o.amount))
  if (early <= 0 || late <= 0) return 0
  const years = Math.max(
    1,
    daysBetween(occ[k - 1].date, occ[occ.length - k].date) / 365.25
  )
  const rate = (late / early) ** (1 / years) - 1
  return Math.min(MAX_GROWTH, Math.max(MIN_GROWTH, rate))
}

/**
 * Yearly trend of monthly totals: the median of the slopes between every pair of months
 * (Theil–Sen), relative to the median month. A single unusually big month barely moves it.
 */
function robustTrend(monthly: number[]) {
  const n = monthly.length
  const level = median(monthly)
  if (n < 3 || level <= 0) return 0
  const slopes: number[] = []
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      slopes.push((monthly[j] - monthly[i]) / (j - i))
  // change across the observed months; spans under a year count as a year, as in detectTrend
  const rate = (median(slopes) * Math.min(12, n - 1)) / level
  return Math.min(MAX_GROWTH, Math.max(MIN_GROWTH, rate))
}

/** Average over the next 12 months of an amount compounding monthly at a yearly rate. */
export function growthFactor(rate: number) {
  let total = 0
  for (let m = 1; m <= 12; m++) total += (1 + rate) ** (m / 12)
  return total / 12
}

/** Same-day payments (e.g. several loan repayments) are one occurrence. */
function perDate(txs: RecurringTx[]): Occurrence[] {
  const byDate = new Map<string, number>()
  for (const t of txs) byDate.set(t.date, (byDate.get(t.date) ?? 0) + Math.abs(t.amount))
  return [...byDate]
    .map(([date, amount]) => ({ date, amount: round2(amount) }))
    .sort((a, b) => a.date.localeCompare(b.date))
}

const datesOf = (txs: RecurringTx[]) => [...new Set(txs.map((t) => t.date))].sort()

/**
 * Money in: which of a series' payments are its regular pay, and which are extras on top.
 *
 * - One payer can describe its payments more than one way ("Fph Ltd Nzd" for the salary,
 *   "Fph Ltd Nzd Sal & Wages" for a bonus) and a rule can catch both. The description with an
 *   established cadence of its own (3 or more payments) is the pay. Another description
 *   joins it only once it has 2 or more payments on the same cadence and started after the
 *   established one stopped: a pay that changed its name, not one landing alongside it.
 *   Until then its payments are extras, so one new payment never takes the series over.
 * - A payment well before the next payday (under half a cadence after the last) is a second
 *   payment in the same slot: the one nearer the usual amount is the pay, the other an extra.
 * - A transaction classified as a regular pay is always on the schedule.
 *
 * Returns null when what's left isn't regular.
 */
function splitSchedule(g: RecurringTx[]): { cadence: Cadence; schedule: RecurringTx[]; extras: RecurringTx[] } | null {
  const subs = [...Map.groupBy(g, (t) => counterpartyKey(t.description))].map(([key, txs]) => ({
    key,
    txs,
    dates: datesOf(txs),
  }))
  const established = subs.filter((s) => s.txs.some((t) => t.regular) || detectCadence(s.dates) !== null)
  let onSchedule = g
  if (subs.length > 1 && established.length) {
    const main = established.sort(
      (a, b) => b.dates.length - a.dates.length || b.dates.at(-1)!.localeCompare(a.dates.at(-1)!)
    )[0]
    const cad = detectCadence(main.dates)
    const { min, max } = CADENCE_DAYS[cad ?? "monthly"]
    const joins = (s: (typeof subs)[number]) => {
      if (s === main) return true
      if (s.dates.length < 2 || s.dates[0] <= main.dates.at(-1)!) return false
      const gaps = s.dates.slice(1).map((d, i) => daysBetween(s.dates[i], d))
      return gaps.every((x) => x >= min && x <= max)
    }
    const keys = new Set(subs.filter(joins).map((s) => s.key))
    onSchedule = g.filter((t) => t.regular || keys.has(counterpartyKey(t.description)))
  }

  const cadence = detectCadence(datesOf(onSchedule))
  if (!cadence) return null
  const { schedule, extras } = slotSchedule(onSchedule, cadence)
  const inSchedule = new Set(schedule)
  return {
    cadence: detectCadence(datesOf(schedule)) ?? cadence,
    schedule,
    extras: [...extras, ...g.filter((t) => !inSchedule.has(t) && !extras.includes(t))],
  }
}

/**
 * One payment per payday: a payment under half a cadence after the one before is a second
 * payment in the same slot, and the one nearer the usual amount is the pay (a transaction
 * classified regular always is). Returns the pays and the extras, oldest first.
 */
export function slotSchedule(txs: RecurringTx[], cadence: Cadence) {
  const half = CADENCE_DAYS[cadence].min / 2
  const usual = median(perDate(txs).map((o) => o.amount))
  const slots = [...Map.groupBy(txs, (t) => t.date)]
    .map(([date, ts]) => ({ date, txs: ts }))
    .sort((a, b) => a.date.localeCompare(b.date))
  const kept: typeof slots = []
  const extras: RecurringTx[] = []
  const total = (s: (typeof slots)[number]) => sum(s.txs.map((t) => Math.abs(t.amount)))
  const pinned = (s: (typeof slots)[number]) => s.txs.some((t) => t.regular)
  for (const slot of slots) {
    const prev = kept.at(-1)
    if (!prev || daysBetween(prev.date, slot.date) >= half) {
      kept.push(slot)
      continue
    }
    // two payments in one slot: keep the pinned one, else the one nearer the usual amount
    const keepNew =
      pinned(slot) !== pinned(prev)
        ? pinned(slot)
        : Math.abs(total(slot) - usual) < Math.abs(total(prev) - usual)
    if (keepNew) {
      extras.push(...prev.txs)
      kept[kept.length - 1] = slot
    } else extras.push(...slot.txs)
  }
  return { schedule: kept.flatMap((s) => s.txs), extras }
}

/** Extras of a series, one per date and description. */
export function extrasOf(txs: RecurringTx[]): RecurringSeries["extras"] {
  return [...Map.groupBy(txs, (t) => `${t.date}|${counterpartyKey(t.description)}`).values()]
    .map((ts) => ({
      date: ts[0].date,
      amount: round2(sum(ts.map((t) => Math.abs(t.amount)))),
      description: ts.at(-1)!.description,
      accountId: ts[0].accountId,
      ids: ts.flatMap((t) => (t.id === undefined ? [] : [t.id])),
    }))
    .sort((a, b) => a.date.localeCompare(b.date))
}

export { perDate }

/**
 * Group transactions by category, direction and merchant, and keep the groups that
 * repeat on a regular cadence. `dataEnd` is the last date with data, used to tell
 * whether a series has stopped.
 */
export function detectRecurring(
  txs: RecurringTx[],
  dataEnd: string
): RecurringSeries[] {
  const out: RecurringSeries[] = []
  for (const members of groupSeries(txs)) {
    const g = members
      .flatMap((m) => m.txs)
      .sort((a, b) => a.date.localeCompare(b.date))
    const occurrences = perDate(g)
    const direction = directionOf(g[0])
    let cadence: Cadence | null
    let scheduled = g
    let extraTxs: RecurringTx[] = []
    if (direction > 0) {
      const split = splitSchedule(g)
      if (!split) continue
      ;({ cadence, schedule: scheduled, extras: extraTxs } = split)
    } else {
      cadence = detectCadence(occurrences.map((o) => o.date))
    }
    if (!cadence) continue
    const schedule = direction > 0 ? perDate(scheduled) : occurrences
    const extras = extrasOf(extraTxs)

    const { days } = CADENCE_DAYS[cadence]
    const first = occurrences[0]
    const last = schedule[schedule.length - 1]
    const total = sum(occurrences.map((o) => o.amount))
    // each occurrence covers one cadence, so the span runs to a cadence after the last one,
    // capped at the end of the data
    const spanEnd = Math.min(
      daysBetween(first.date, dataEnd) + 1,
      daysBetween(first.date, occurrences[occurrences.length - 1].date) + days
    )
    const span = Math.max(spanEnd, days)

    const byAccount = Map.groupBy(scheduled, (t) => t.accountId)
    const accountId = [...byAccount].sort((a, b) => b[1].length - a[1].length)[0][0]

    out.push({
      key: members[0].key,
      categoryId: g[0].categoryId,
      accountId,
      example: scheduled[scheduled.length - 1].description,
      note: g.find((t) => t.ruleNote)?.ruleNote ?? null,
      direction,
      cadence,
      occurrences,
      schedule,
      scheduleIds: scheduled.flatMap((t) => (t.id === undefined ? [] : [t.id])),
      extras,
      firstDate: first.date,
      lastDate: last.date,
      nextDate: addDays(last.date, days),
      ended: daysBetween(last.date, dataEnd) > days * 1.5 + 7,
      latest: last.amount,
      latestMonthly: round2((last.amount * DAYS_PER_MONTH) / days),
      averageMonthly: round2((total / span) * DAYS_PER_MONTH),
      trend: detectTrend(schedule),
      total: round2(total),
      aliases: members.map((m) => m.key),
      counterparty: members[0].counterparty,
    })
  }
  return out.sort((a, b) => b.averageMonthly - a.averageMonthly)
}

/** A series that stopped and a new one that may have replaced it, for you to confirm. */
export type SeriesBreak = {
  ended: { key: string; example: string; lastDate: string; amount: number; cadence: Cadence }
  candidate: { key: string; example: string; firstDate: string; amount: number; count: number }
}

/**
 * Series that stopped while payments at a similar amount, on the same cadence and in the
 * same direction, started from a different counterparty: likely the same bill or pay under
 * a new name (a new employer code, a switched provider). Not merged automatically, since a
 * different counterparty may really be something else.
 */
export function findSeriesBreaks(
  txs: RecurringTx[],
  series: RecurringSeries[],
  dataEnd: string
): SeriesBreak[] {
  // candidates: series still running, and repeating payments too short to be a series yet
  const index = seriesIndex(series)
  const unmatched = new Map<string, RecurringTx[]>()
  for (const tx of txs) {
    const key = seriesKeyOf(tx)
    if (key && !index.has(key)) unmatched.set(key, [...(unmatched.get(key) ?? []), tx])
  }
  const candidates = [
    ...series
      .filter((x) => !x.ended)
      .map((x) => ({
        key: x.key,
        counterparty: x.counterparty,
        example: x.example,
        dates: x.schedule.map((o) => o.date),
        amount: x.latest,
      })),
    ...[...unmatched].map(([key, g]) => ({
      key,
      counterparty: counterpartyKey(g[0].description),
      example: g.at(-1)!.description,
      dates: [...new Set(g.map((t) => t.date))].sort(),
      amount: median(g.map((t) => Math.abs(t.amount))),
    })),
  ].filter((c) => c.dates.length >= 2)

  const out: SeriesBreak[] = []
  for (const s of series.filter((x) => x.ended)) {
    const { days, min, max } = CADENCE_DAYS[s.cadence]
    const line = s.key.split(":").slice(0, 2).join(":")
    for (const c of candidates) {
      if (!c.key.startsWith(line + ":") || c.counterparty === s.counterparty) continue
      if (!withinBand(c.amount, s.latest)) continue
      // starts around when the old one would next have been due, and repeats on its cadence
      const start = daysBetween(s.lastDate, c.dates[0])
      if (start < min / 2 || start > days * 3) continue
      const gaps = c.dates.slice(1).map((d, i) => daysBetween(c.dates[i], d))
      if (gaps.some((x) => x < min || x > max)) continue
      if (daysBetween(c.dates.at(-1)!, dataEnd) > days * 1.5 + 7) continue
      out.push({
        ended: { key: s.key, example: s.example, lastDate: s.lastDate, amount: s.latest, cadence: s.cadence },
        candidate: {
          key: c.key,
          example: c.example,
          firstDate: c.dates[0],
          amount: round2(c.amount),
          count: c.dates.length,
        },
      })
    }
  }
  return out
}

/**
 * Project one series. Its own override wins; otherwise it follows its category's basis
 * and growth rate, then its own detected trend.
 */
export function projectSeries(
  series: RecurringSeries,
  categoryBasis: DefaultBasis,
  categoryRate: number | null,
  override?: RecurringOverride
): ProjectedSeries {
  let basis: RecurringBasis = override?.basis ?? categoryBasis
  if (basis === "custom" && override?.amount == null) basis = categoryBasis
  const growthRate = override?.growthRate ?? categoryRate ?? series.trend
  const excluded = override?.excluded ?? false

  let monthly: number
  if (basis === "custom") monthly = override!.amount!
  else if (basis === "average") monthly = series.averageMonthly
  else if (basis === "growth")
    monthly = series.latestMonthly * growthFactor(growthRate)
  else monthly = series.latestMonthly

  return {
    ...series,
    basis,
    overridden: override?.basis != null,
    growthRate,
    excluded,
    monthly: excluded || series.ended ? 0 : round2(monthly),
  }
}

export type BudgetLine = {
  key: string
  categoryId: number | null
  direction: 1 | -1
  /** the basis in effect for the category */
  basis: RecurringBasis
  /** set on the category rather than inherited from the page */
  overridden: boolean
  /** your category-wide growth rate, if set */
  growthRate: number | null
  /** detected yearly trend: its items and other spending, weighted by size */
  trend: number
  series: ProjectedSeries[]
  /** projected monthly total of active recurring series */
  recurring: number
  /** everything outside recurring series, refunds netted off: monthly average, median of the last 3 full months, and projected */
  other: { average: number; recent: number; monthly: number }
  /** recurring + other, or your custom amount: the suggested monthly budget */
  projected: number
  /** what the category projects to on each basis, for comparison */
  previews: Record<DefaultBasis, number>
  /** actual net average per month over the window */
  actual: number
}

/** Calendar months (yyyy-MM) lying wholly inside [start, last]. */
function fullMonths(start: string, last: string) {
  const out: string[] = []
  let [y, m] = start.split("-").map(Number)
  if (!start.endsWith("-01")) m++
  for (; ; m++) {
    if (m > 12) {
      y++
      m = 1
    }
    const ym = `${y}-${String(m).padStart(2, "0")}`
    const lastDay = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
    if (lastDay > last) return out
    out.push(ym)
  }
}

/**
 * Per category: each recurring series projected on its basis, plus everything else in the
 * category. Spending on series that have ended is dropped (it won't recur); series you've
 * marked not recurring count as everything else.
 */
export function buildBudget({
  txs,
  series,
  window,
  defaultBasis,
  overrides,
  categories,
}: {
  txs: RecurringTx[]
  series: RecurringSeries[]
  window: { start: string; last: string; days: number }
  defaultBasis: DefaultBasis
  overrides: Map<string, RecurringOverride>
  categories: Map<number, CategoryProjection>
}): BudgetLine[] {
  const months = Math.max(window.days / DAYS_PER_MONTH, 1)
  const full = fullMonths(window.start, window.last)
  const recentMonths = full.slice(-3)

  overrides = overridesByAlias(series, overrides)
  const index = seriesIndex(series)
  const groups = new Map<
    string,
    {
      categoryId: number | null
      direction: 1 | -1
      total: number
      other: number
      byMonth: Map<string, { all: number; other: number }>
    }
  >()
  for (const tx of txs) {
    const direction = directionOf(tx)
    const key = lineKey(tx.categoryId, direction)
    const g = groups.get(key) ?? {
      categoryId: tx.categoryId,
      direction,
      total: 0,
      other: 0,
      byMonth: new Map(),
    }
    groups.set(key, g)
    const amount = tx.amount * direction
    const s = seriesOf(index, tx)
    const isOther = !s || (overrides.get(s.key)?.excluded && !s.ended)
    const isEnded = s?.ended && !overrides.get(s.key)?.excluded
    const month = tx.date.slice(0, 7)
    const m = g.byMonth.get(month) ?? { all: 0, other: 0 }
    g.byMonth.set(month, m)
    g.total += amount
    m.all += amount
    if (isOther && !isEnded) {
      g.other += amount
      m.other += amount
    }
  }

  // a series with no transactions in the window yet (a confirmed pay that hasn't landed)
  // still projects, on a line of its own
  for (const s of series) {
    const key = lineKey(s.categoryId, s.direction)
    if (!groups.has(key))
      groups.set(key, { categoryId: s.categoryId, direction: s.direction, total: 0, other: 0, byMonth: new Map() })
  }

  const seriesByLine = Map.groupBy(series, (s) =>
    lineKey(s.categoryId, s.direction)
  )

  return [...groups].map(([key, g]): BudgetLine => {
    const setting =
      g.categoryId !== null ? categories.get(g.categoryId) : undefined
    const rate = setting?.growthRate ?? null
    const average = Math.max(0, g.other / months)
    // occasional spending (most months empty) has no typical month, so use the average
    const activeMonths = full.filter((m) => g.byMonth.get(m)?.other).length
    const other = {
      average,
      // a typical recent month, so one big purchase doesn't set the budget
      recent:
        recentMonths.length && activeMonths * 2 >= full.length
          ? Math.max(
              0,
              median(recentMonths.map((m) => g.byMonth.get(m)?.other ?? 0))
            )
          : average,
    }
    const lineSeries = seriesByLine.get(key) ?? []
    const otherTrend = robustTrend(
      full.map((m) => g.byMonth.get(m)?.other ?? 0)
    )
    // calendar-month totals jump with the number of weekly or fortnightly payments in a
    // month, so the category trend is built from its parts, weighted by their size
    const parts = [
      ...lineSeries
        .filter((s) => !s.ended && !overrides.get(s.key)?.excluded)
        .map((s) => ({ weight: s.latestMonthly, trend: s.trend })),
      { weight: other.recent, trend: otherTrend },
    ]
    const weight = sum(parts.map((x) => x.weight))
    const trend =
      weight > 0 ? sum(parts.map((x) => x.weight * x.trend)) / weight : 0

    // what the whole category comes to on a basis, with merchant overrides still applied
    const projectOn = (basis: DefaultBasis) => {
      const projected = lineSeries.map((s) =>
        projectSeries(s, basis, rate, overrides.get(s.key))
      )
      const otherMonthly =
        basis === "average"
          ? other.average
          : basis === "growth"
            ? other.recent * growthFactor(rate ?? otherTrend)
            : other.recent
      const recurring = sum(projected.map((s) => s.monthly))
      return {
        projected,
        recurring,
        otherMonthly,
        total: recurring + otherMonthly,
      }
    }
    const previews = {
      latest: round2(projectOn("latest").total),
      average: round2(projectOn("average").total),
      growth: round2(projectOn("growth").total),
    }

    const custom = setting?.basis === "custom" && setting.amount != null
    const basis: RecurringBasis = custom
      ? "custom"
      : ((setting?.basis as DefaultBasis | null) ?? defaultBasis)
    // a custom total keeps the breakdown on the page default for reference
    const shown = projectOn(basis === "custom" ? defaultBasis : basis)

    return {
      key,
      categoryId: g.categoryId,
      direction: g.direction,
      basis,
      overridden: setting?.basis != null,
      growthRate: rate,
      trend,
      series: shown.projected,
      recurring: round2(shown.recurring),
      other: {
        average: round2(other.average),
        recent: round2(other.recent),
        monthly: round2(shown.otherMonthly),
      },
      projected: custom ? setting!.amount! : round2(shown.total),
      previews,
      actual: round2(g.total / months),
    }
  })
}

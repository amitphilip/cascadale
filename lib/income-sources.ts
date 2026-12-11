import {
  CADENCE_DAYS,
  counterpartyKey,
  detectRecurring,
  extrasOf,
  perDate,
  seriesIndex,
  seriesKeyOf,
  slotSchedule,
  type Cadence,
  type RecurringSeries,
  type RecurringTx,
} from "@/lib/recurring"

// Income sources: the pays and other money in Cascadale works from. Pure functions, so the
// app, the MCP tools and the tests agree.
//
// Detection (lib/recurring.ts) finds each regular pay from the transactions. On top of it:
// - classifications: one transaction marked one_off (money in that month, never a regular
//   pay), regular (always on its pay's schedule) or not_income (left out of income);
// - stored sources: a person confirms a pay (its payments, cadence, amount, next date, and
//   whether it's the member's main pay), marks payments irregular, or ignores them as not
//   income. A confirmed source replaces whatever detection made of its payments, so
//   detection never overrides it.
// Everything that runs on income (projected monthly income, the pays still due, Home's month,
// pay cycles, percentage budgets, what_if) reads the series this gives.

export const INCOME_CADENCES = ["week", "fortnight", "month"] as const
export type IncomeCadence = (typeof INCOME_CADENCES)[number]
export const SOURCE_KINDS = ["regular_pay", "irregular", "ignored"] as const
export type SourceKind = (typeof SOURCE_KINDS)[number]
export const CLASSIFICATIONS = ["one_off", "regular", "not_income"] as const
export type Classification = (typeof CLASSIFICATIONS)[number]
export type AmountMode = "latest" | "average_3"

export const CADENCE_OF: Record<IncomeCadence, Cadence> = { week: "weekly", fortnight: "fortnightly", month: "monthly" }
const EVERY_OF: Partial<Record<Cadence, IncomeCadence>> = { weekly: "week", fortnightly: "fortnight", monthly: "month" }

/** A stored income source, as income_sources keeps it. */
export type IncomeSourceRow = {
  id: number
  memberId: string | null
  accountId: number
  matchKey: string
  kind: SourceKind
  cadence: IncomeCadence | null
  amount: number | null
  amountMode: AmountMode | null
  /** a monthly pay's day of the month */
  anchorDay: number | null
  /** any one payday, for a weekly or fortnightly pay */
  anchorDate: string | null
  isMainPay: boolean
  origin: "detected" | "confirmed"
  effectiveFrom: string | null
  effectiveTo: string | null
  reason: string
  updatedAt: string | null
}

export type ClassificationRow = {
  transactionId: number
  classifiedAs: Classification
  reason: string
  classifiedBy: string | null
  createdAt: string | null
}

const DAY = 86_400_000
const toTime = (iso: string) => Date.parse(`${iso}T00:00:00Z`)
const daysBetween = (a: string, b: string) => Math.round((toTime(b) - toTime(a)) / DAY)
const addDays = (iso: string, days: number) => new Date(toTime(iso) + Math.round(days) * DAY).toISOString().slice(0, 10)
const round2 = (n: number) => Math.round(n * 100) / 100 + 0
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)
const DAYS_PER_MONTH = 365.25 / 12
/** A pay this many days past its payday is late; past PAUSE it's not counted on. */
const LATE_GRACE = 2
/** The main pay moving by more than this share is worth asking about. */
export const PAY_CHANGE = 0.25
/** Extras from a pay's payer this recent are raised for the household to confirm. */
const RECENT_EXTRA_DAYS = 31

/** What a source's transactions carry, normalised as detection compares descriptions. */
export const keyOf = (matchKey: string) => counterpartyKey(matchKey)

/** Whether a stored source applies on a day. */
export const activeOn = (s: Pick<IncomeSourceRow, "effectiveFrom" | "effectiveTo">, day: string) =>
  (s.effectiveFrom === null || s.effectiveFrom <= day) && (s.effectiveTo === null || s.effectiveTo >= day)

const isIncomeTx = (t: RecurringTx) => t.categoryKind === "income" || (t.categoryKind === null && t.amount > 0)

const matches = (s: Pick<IncomeSourceRow, "accountId" | "matchKey">, t: RecurringTx) =>
  t.accountId === s.accountId && counterpartyKey(t.description) === keyOf(s.matchKey)

/**
 * The transactions detection should see: income the household says isn't income (classified
 * not_income, or under an ignored source) left out, and those classified regular pinned to
 * their pay's schedule. One-offs are left out here too; they stay in the transactions the
 * month's figures and irregular income read.
 */
export function prepareIncomeTxs(
  txs: RecurringTx[],
  classifications: ClassificationRow[],
  sources: IncomeSourceRow[]
) {
  const cls = new Map(classifications.map((c) => [c.transactionId, c.classifiedAs]))
  const ignored = sources.filter((s) => s.kind === "ignored")
  const counted: RecurringTx[] = []
  const forDetection: RecurringTx[] = []
  for (const t of txs) {
    const as = t.id === undefined ? undefined : cls.get(t.id)
    if (isIncomeTx(t)) {
      if (as === "not_income") continue
      if (ignored.some((s) => matches(s, t) && activeOn(s, t.date))) continue
    }
    counted.push(t)
    if (as === "one_off") continue
    forDetection.push(as === "regular" ? { ...t, regular: true } : t)
  }
  return { counted, forDetection }
}

/** The paydays of a schedule after `after` (exclusive), the first of them. */
function nextOnSchedule(row: IncomeSourceRow, cadence: Cadence, after: string) {
  const { days } = CADENCE_DAYS[cadence]
  if (cadence === "monthly" && (row.anchorDay !== null || row.anchorDate !== null)) {
    const day = row.anchorDay ?? Number(row.anchorDate!.slice(8, 10))
    let [y, m] = after.split("-").map(Number)
    for (let k = 0; k < 24; k++) {
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
      const date = `${y}-${String(m).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`
      if (date > after) return date
      if (++m > 12) {
        y++
        m = 1
      }
    }
  }
  if (row.anchorDate !== null) {
    const k = Math.floor(daysBetween(row.anchorDate, after) / days) + 1
    let date = addDays(row.anchorDate, k * days)
    while (date <= after) date = addDays(date, days)
    return date
  }
  return null
}

/**
 * A confirmed regular pay as a series: its payments (by account and description, one per
 * payday), its cadence, amount and next payday as the household set them.
 */
function confirmedSeries(
  row: IncomeSourceRow,
  txs: RecurringTx[],
  claimed: RecurringSeries[],
  today: string,
  dataEnd: string
): RecurringSeries {
  const cadence = row.cadence ? CADENCE_OF[row.cadence] : (claimed[0]?.cadence ?? "monthly")
  const { days, min } = CADENCE_DAYS[cadence]
  const inRange = (t: RecurringTx) =>
    (row.effectiveFrom === null || t.date >= row.effectiveFrom) && (row.effectiveTo === null || t.date <= row.effectiveTo)
  const claimedIds = new Set(claimed.flatMap((s) => s.scheduleIds ?? []))
  const own = txs.filter(
    (t) => isIncomeTx(t) && t.amount > 0 && inRange(t) && (matches(row, t) || (t.regular && t.id !== undefined && claimedIds.has(t.id)))
  )
  const { schedule, extras } = slotSchedule(own, cadence)
  const paid = perDate(schedule)
  const last = paid.at(-1) ?? null
  const amount =
    row.amount ??
    (row.amountMode === "average_3" && paid.length
      ? round2(sum(paid.slice(-3).map((o) => o.amount)) / Math.min(3, paid.length))
      : (last?.amount ?? claimed[0]?.latest ?? 0))

  // the next payday: on the household's schedule when they gave one, else a cadence on
  const start = row.effectiveFrom && (!last || row.effectiveFrom > last.date) ? addDays(row.effectiveFrom, -1) : null
  const after = start ?? (last ? addDays(last.date, Math.floor(min / 2)) : addDays(today, -1))
  let nextDate = nextOnSchedule(row, cadence, after) ?? (last ? addDays(last.date, days) : null) ?? addDays(today, days)
  if (row.effectiveFrom && nextDate < row.effectiveFrom) nextDate = row.effectiveFrom
  const ended = row.effectiveTo !== null && nextDate > row.effectiveTo

  // what detection had in the series that isn't this pay's stays an extra of it, so a
  // payment from its payer under another description is still raised (incomeWarnings)
  const ownTxs = new Set(own)
  const carried = txs.filter(
    (t) => t.id !== undefined && !ownTxs.has(t) && claimed.some((s) => (s.scheduleIds ?? []).includes(t.id!) || s.extras.some((e) => e.ids.includes(t.id!)))
  )

  const occurrences = perDate(own)
  const keys = claimed.length ? claimed.flatMap((s) => s.aliases) : [...new Set(own.map((t) => seriesKeyOf(t) ?? ""))].filter(Boolean)
  const categoryId = claimed[0]?.categoryId ?? own.at(-1)?.categoryId ?? txs.find((t) => t.accountId === row.accountId && t.categoryKind === "income")?.categoryId ?? null
  const total = sum(occurrences.map((o) => o.amount))
  const latestMonthly = round2((amount * DAYS_PER_MONTH) / days)
  const first = occurrences[0]?.date ?? row.effectiveFrom ?? today
  const span = Math.max(days, Math.min(daysBetween(first, dataEnd) + 1, daysBetween(first, occurrences.at(-1)?.date ?? first) + days))
  return {
    key: claimed[0]?.key ?? `src${row.id}`,
    categoryId,
    accountId: row.accountId,
    example: own.findLast((t) => matches(row, t))?.description ?? row.matchKey,
    note: claimed[0]?.note ?? null,
    direction: 1,
    cadence,
    occurrences,
    schedule: paid,
    scheduleIds: schedule.flatMap((t) => (t.id === undefined ? [] : [t.id])),
    extras: extrasOf([...extras, ...carried]),
    firstDate: first,
    lastDate: last?.date ?? first,
    nextDate,
    ended,
    latest: amount,
    latestMonthly,
    averageMonthly: occurrences.length ? round2((total / span) * DAYS_PER_MONTH) : latestMonthly,
    trend: claimed[0]?.trend ?? 0,
    total: round2(total),
    aliases: keys.length ? keys : [`src${row.id}`],
    counterparty: keyOf(row.matchKey),
    source: { id: row.id, origin: row.origin, isMainPay: row.isMainPay, memberId: row.memberId },
  }
}

/**
 * The series everything runs on: detection over the prepared transactions, with each
 * confirmed regular pay in place of what detection made of its payments, irregular sources'
 * series dropped (their payments count as irregular income), and ended sources ended.
 */
export function overlaySources(input: {
  txs: RecurringTx[]
  sources: IncomeSourceRow[]
  today: string
  dataEnd: string
}): RecurringSeries[] {
  const { txs, sources, today, dataEnd } = input
  let series = detectRecurring(txs, dataEnd)
  const live = sources.filter((s) => s.kind !== "ignored" && (s.effectiveFrom === null || s.effectiveFrom <= addDays(today, 62)))
  const index = seriesIndex(series)
  const holds = (s: RecurringSeries, row: IncomeSourceRow) =>
    s.direction > 0 && txs.some((t) => matches(row, t) && seriesIndex([s]).has(seriesKeyOf(t) ?? "") && (s.scheduleIds ?? []).includes(t.id ?? -1))

  const confirmed: RecurringSeries[] = []
  const drop = new Set<RecurringSeries>()
  for (const row of live.filter((s) => s.kind === "regular_pay")) {
    const claimed = series.filter((s) => holds(s, row))
    claimed.forEach((s) => drop.add(s))
    confirmed.push(confirmedSeries(row, txs, claimed, today, dataEnd))
  }
  for (const row of live.filter((s) => s.kind === "irregular")) {
    // a series whose pays are this source's payments isn't a pay to plan on
    for (const s of series) {
      if (s.direction < 0 || drop.has(s)) continue
      const own = txs.filter((t) => matches(row, t) && index.get(seriesKeyOf(t) ?? "") === s && (s.scheduleIds ?? []).includes(t.id ?? -1))
      if (own.length * 2 > s.schedule.length) drop.add(s)
    }
  }
  series = series.filter((s) => !drop.has(s))
  // a confirmed pay's payments may have been the extras of another series: they're its now
  const taken = new Set(confirmed.flatMap((s) => [...(s.scheduleIds ?? []), ...s.extras.flatMap((e) => e.ids)]))
  series = series.map((s) => ({ ...s, extras: s.extras.filter((e) => !e.ids.some((id) => taken.has(id))) }))
  return [...series, ...confirmed].sort((a, b) => b.averageMonthly - a.averageMonthly)
}

// ── What get_income_sources shows ───────────────────────────────────────────

export type IncomeSourceView = {
  /** the stored source's id; null for one only detected */
  id: number | null
  memberId: string | null
  member: string
  accountId: number
  account: string | null
  /** what its transactions carry, normalised (save_income_source's matchKey) */
  matchKey: string
  /** a real description, for display */
  name: string
  kind: SourceKind
  cadence: IncomeCadence | null
  /** expected per payment */
  amount: number | null
  monthly: number
  lastAmount: number | null
  lastDate: string | null
  nextDate: string | null
  status: "due" | "late" | "ended" | null
  isMainPay: boolean
  origin: "detected" | "confirmed"
  occurrences: { count: number; first: string | null; last: string | null }
  confidence: "high" | "medium" | "low" | "confirmed"
  effectiveFrom: string | null
  effectiveTo: string | null
  reason: string | null
  /** payments off the schedule from the same payer under the same description (top-ups, back pay) */
  extras: { date: string; amount: number; description: string; transactionIds: number[]; classified: Classification | null }[]
}

function confidenceOf(s: RecurringSeries, today: string): IncomeSourceView["confidence"] {
  if (s.source?.origin === "confirmed") return "confirmed"
  const { max } = CADENCE_DAYS[s.cadence]
  const onTime = daysBetween(s.lastDate, today) <= max + 7
  const amounts = s.schedule.slice(-4).map((o) => o.amount)
  const steady = amounts.length > 1 && Math.max(...amounts) <= Math.min(...amounts) * (1 + PAY_CHANGE)
  if (s.schedule.length >= 6 && onTime && steady) return "high"
  return s.schedule.length >= 3 && onTime ? "medium" : "low"
}

/**
 * Every income source by member: the regular pays (detected or confirmed), other income
 * under its own description (a bonus under a new name, interest, refunds), and stored
 * sources that aren't paying now (ended, ignored, or not landed yet).
 */
export function incomeSourceViews(input: {
  series: RecurringSeries[]
  /** the counted income transactions over the window (prepareIncomeTxs' counted) */
  txs: RecurringTx[]
  sources: IncomeSourceRow[]
  classifications: ClassificationRow[]
  holderOf: (accountId: number) => string | null
  memberName: (id: string | null) => string
  accountName: (id: number) => string | null
  today: string
}): IncomeSourceView[] {
  const { today } = input
  const cls = new Map(input.classifications.map((c) => [c.transactionId, c.classifiedAs]))
  const views: IncomeSourceView[] = []
  const seen = new Set<string>()
  const pays = input.series.filter((s) => s.direction > 0)
  const shown = new Set<number>()

  for (const s of pays) {
    const memberId = s.source?.memberId ?? input.holderOf(s.accountId)
    const row = s.source ? input.sources.find((r) => r.id === s.source!.id) : undefined
    const last = s.schedule.at(-1) ?? null
    const status = s.ended ? "ended" : daysBetween(s.nextDate, today) > LATE_GRACE ? "late" : "due"
    ;(s.scheduleIds ?? []).forEach((id) => shown.add(id))
    const own = s.extras.filter((e) => counterpartyKey(e.description) === s.counterparty)
    own.forEach((e) => e.ids.forEach((id) => shown.add(id)))
    views.push({
      id: s.source?.id ?? null,
      memberId,
      member: input.memberName(memberId),
      accountId: s.accountId,
      account: input.accountName(s.accountId),
      matchKey: s.counterparty,
      name: s.example,
      kind: "regular_pay",
      cadence: EVERY_OF[s.cadence] ?? null,
      amount: round2(s.latest),
      monthly: s.ended ? 0 : s.latestMonthly,
      lastAmount: last?.amount ?? null,
      lastDate: last?.date ?? null,
      nextDate: s.ended ? null : s.nextDate,
      status,
      isMainPay: false,
      origin: s.source?.origin ?? "detected",
      occurrences: { count: s.schedule.length, first: s.schedule[0]?.date ?? null, last: last?.date ?? null },
      confidence: confidenceOf(s, today),
      effectiveFrom: row?.effectiveFrom ?? null,
      effectiveTo: row?.effectiveTo ?? null,
      reason: row?.reason ?? null,
      extras: own.slice(-6).map((e) => ({
        date: e.date,
        amount: e.amount,
        description: e.description,
        transactionIds: e.ids,
        classified: e.ids.map((id) => cls.get(id)).find(Boolean) ?? null,
      })),
    })
    seen.add(`${s.accountId}|${s.counterparty}`)
  }

  // the main pay: the one confirmed as it, else the member's largest regular pay that's still paying
  const byMember = Map.groupBy(views.filter((v) => v.memberId !== null), (v) => v.memberId!)
  for (const vs of byMember.values()) {
    const confirmedMain = vs.find((v) => v.id !== null && input.sources.find((r) => r.id === v.id)?.isMainPay && v.status !== "ended")
    const main = confirmedMain ?? vs.filter((v) => v.status === "due").sort((a, b) => b.monthly - a.monthly)[0]
    if (main) main.isMainPay = true
  }

  // other income: what isn't a regular pay, by account and description
  const other = input.txs.filter((t) => isIncomeTx(t) && t.amount > 0 && !(t.id !== undefined && shown.has(t.id)))
  for (const [k, ts] of Map.groupBy(other, (t) => `${t.accountId}|${counterpartyKey(t.description)}`)) {
    if (seen.has(k)) continue
    const accountId = ts[0].accountId
    const key = counterpartyKey(ts[0].description)
    const row = input.sources.find((r) => r.accountId === accountId && keyOf(r.matchKey) === key && r.kind !== "regular_pay")
    const memberId = row?.memberId ?? input.holderOf(accountId)
    const dates = [...new Set(ts.map((t) => t.date))].sort()
    const months = Math.max(1, daysBetween(dates[0], today) / DAYS_PER_MONTH)
    const lastTx = ts.at(-1)!
    seen.add(k)
    views.push({
      id: row?.id ?? null,
      memberId,
      member: input.memberName(memberId),
      accountId,
      account: input.accountName(accountId),
      matchKey: key,
      name: lastTx.description,
      kind: row?.kind ?? "irregular",
      cadence: null,
      amount: null,
      monthly: round2(sum(ts.map((t) => t.amount)) / months),
      lastAmount: round2(lastTx.amount),
      lastDate: lastTx.date,
      nextDate: null,
      status: null,
      isMainPay: false,
      origin: row?.origin ?? "detected",
      occurrences: { count: dates.length, first: dates[0], last: dates.at(-1)! },
      confidence: row?.origin === "confirmed" ? "confirmed" : "low",
      effectiveFrom: row?.effectiveFrom ?? null,
      effectiveTo: row?.effectiveTo ?? null,
      reason: row?.reason ?? null,
      extras: ts.slice(-6).map((t) => ({
        date: t.date,
        amount: round2(t.amount),
        description: t.description,
        transactionIds: t.id === undefined ? [] : [t.id],
        classified: t.id === undefined ? null : (cls.get(t.id) ?? null),
      })),
    })
  }

  // stored sources with nothing to show for them above: ignored, ended, or not landed yet
  for (const row of input.sources) {
    if (views.some((v) => v.id === row.id)) continue
    const memberId = row.memberId ?? input.holderOf(row.accountId)
    views.push({
      id: row.id,
      memberId,
      member: input.memberName(memberId),
      accountId: row.accountId,
      account: input.accountName(row.accountId),
      matchKey: keyOf(row.matchKey),
      name: row.matchKey,
      kind: row.kind,
      cadence: row.cadence,
      amount: row.amount,
      monthly: 0,
      lastAmount: null,
      lastDate: null,
      nextDate: null,
      status: row.effectiveTo !== null && row.effectiveTo < today ? "ended" : null,
      isMainPay: row.isMainPay,
      origin: row.origin,
      occurrences: { count: 0, first: null, last: null },
      confidence: row.origin === "confirmed" ? "confirmed" : "low",
      effectiveFrom: row.effectiveFrom,
      effectiveTo: row.effectiveTo,
      reason: row.reason,
      extras: [],
    })
  }

  const rank = { regular_pay: 0, irregular: 1, ignored: 2 }
  return views.sort(
    (a, b) =>
      a.member.localeCompare(b.member) || rank[a.kind] - rank[b.kind] || Number(b.isMainPay) - Number(a.isMainPay) || b.monthly - a.monthly
  )
}

// ── Data-health warnings ────────────────────────────────────────────────────

const money = (n: number) => `$${n.toLocaleString("en-NZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/**
 * What about each member's pay to ask them before planning on it: a confirmed pay that's
 * late, a main pay that moved by more than a quarter or now comes in under a new
 * description, and a payment from a pay's payer under another description that Cascadale is
 * treating as a one-off without anyone having said so.
 */
export function incomeWarnings(input: {
  series: RecurringSeries[]
  views: IncomeSourceView[]
  today: string
}): string[] {
  const { today } = input
  const out: string[] = []
  for (const v of input.views) {
    if (v.kind !== "regular_pay" || v.status === "ended") continue
    const who = v.member === "Joint" ? "The joint" : `${v.member}'s`
    const s = input.series.find((x) => x.direction > 0 && x.accountId === v.accountId && x.counterparty === v.matchKey && (x.source?.id ?? null) === v.id)
    if (v.origin === "confirmed" && v.nextDate && v.status === "late") {
      const late = daysBetween(v.nextDate, today)
      out.push(`${who} confirmed pay ${v.name} of ${money(v.amount ?? 0)} is ${late} days late (due ${v.nextDate})`)
    }
    if (!s || !v.isMainPay) continue
    const paid = s.schedule
    if (paid.length >= 4 && v.origin === "detected") {
      const last = paid.at(-1)!.amount
      const before = median(paid.slice(-4, -1).map((o) => o.amount))
      if (before > 0 && Math.abs(last / before - 1) > PAY_CHANGE)
        out.push(
          `${who} pay ${v.name} came in at ${money(last)}, against ${money(before)} before: more than ${PAY_CHANGE * 100}% different. Ask ${v.member} before planning on it, then confirm it with save_income_source`
        )
    }
    const names = new Set(s.schedule.length ? [counterpartyKey(s.example)] : [])
    if (v.origin === "detected" && s.counterparty && names.size && !names.has(s.counterparty))
      out.push(`${who} pay now comes in as "${s.example}" (it was ${s.counterparty}). Ask ${v.member} whether it's the same pay, then confirm it with save_income_source`)
    for (const e of s.extras) {
      if (counterpartyKey(e.description) === s.counterparty || daysBetween(e.date, today) > RECENT_EXTRA_DAYS) continue
      if (input.views.some((x) => x.extras.some((y) => y.transactionIds.some((id) => e.ids.includes(id)) && y.classified))) continue
      out.push(
        `${who} account got "${e.description}" ${money(e.amount)} on ${e.date} from the same payer as their pay (${v.name}). Cascadale is treating it as a one-off, not their pay: confirm with ${v.member} and classify it (classify_income_transaction, transaction ${e.ids.join(", ") || "unknown"})`
      )
    }
  }
  return out
}

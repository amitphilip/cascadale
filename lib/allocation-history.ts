// Each pay's allocation, pay by pay: what was agreed against what the plan had, the pays that
// passed with nothing agreed (the plan's moves applied by default, and the pay is flagged),
// and the lines that keep departing from the plan the same way. Pure, so the tools, the
// History page and the tests agree.

import type { ShortTermLine } from "@/lib/short-term"

const round2 = (n: number) => Math.round(n * 100) / 100 + 0
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)

/** One saved allocation, as the history reads it. */
export type SavedAllocation = {
  id: number
  cycleStart: string
  cycleEnd: string
  lines: ShortTermLine[]
  summary: string | null
  madeBy: "claude" | "you" | "legacy"
  agreedBy: string | null
  agreedAt: string | null
  planMoves: { planItemId: number; title: string; planned: number }[]
  pay: { name: string | null; amount: number | null; soFar: number } | null
  progress: { id: number; title: string; planned: number; done: number | null; left: number; extra: boolean }[] | null
}

/**
 * agreed: a member agreed it; legacy: the retired advisor agent set it; not_agreed: the pay passed
 * with nothing agreed, so the plan's moves applied; open: this pay, not agreed yet.
 */
export type PayStatus = "agreed" | "legacy" | "not_agreed" | "open"

export type HistoryLine = {
  /** a stable key for the same move across pays: the plan item, the account it goes to, or its merchant */
  key: string
  title: string
  planItemId: number | null
  /** what the plan had for it this pay; null for a line the plan doesn't name */
  plan: number | null
  thisPay: number
  /** thisPay less plan; null for a line the plan doesn't name */
  diff: number | null
  reason: string
  by: ShortTermLine["by"]
}

export type HistoryPay = {
  cycleStart: string
  cycleEnd: string
  status: PayStatus
  /** passed with nothing agreed: worth raising at the next check-in */
  flagged: boolean
  agreedBy: string | null
  agreedAt: string | null
  summary: string | null
  pay: SavedAllocation["pay"]
  lines: HistoryLine[]
  /** the plan's moves this pay, and what the allocation made them (with its own lines) */
  planTotal: number | null
  allocationTotal: number | null
  progress: SavedAllocation["progress"]
}

export type Trend = {
  key: string
  title: string
  /** below: a plan move reduced or skipped; above: raised; outside: a move the plan doesn't name */
  kind: "below" | "above" | "outside"
  /** how many pays running, most recent first */
  pays: number
  /** the amounts, most recent first */
  amounts: number[]
  plan: number | null
  /** what it suggests: keep an eye on it, or propose the plan change */
  suggestion: string
}

/** Three pays running the same way is a pattern worth putting in the plan. */
export const TREND_PAYS = 3

export function lineKey(l: Pick<ShortTermLine, "planItemId" | "toAccountId" | "match" | "title">) {
  if (l.planItemId !== null) return `plan:${l.planItemId}`
  if (l.toAccountId !== null) return `to:${l.toAccountId}`
  if (l.match) return `match:${l.match}`
  return `title:${l.title.trim().toLowerCase()}`
}

function historyLines(a: SavedAllocation): HistoryLine[] {
  const plan = new Map(a.planMoves.map((m) => [m.planItemId, m.planned]))
  return a.lines.map((l) => {
    const p = l.planItemId !== null ? (plan.get(l.planItemId) ?? null) : null
    return {
      key: lineKey(l),
      title: l.title,
      planItemId: l.planItemId,
      plan: p,
      thisPay: l.amount,
      diff: p === null ? null : round2(l.amount - p),
      reason: l.reason,
      by: l.by,
    }
  })
}

/** The allocation's moves in total: the plan's, with this pay's lines in place of the ones they set, plus its own. */
function totals(a: SavedAllocation) {
  if (a.planMoves.length === 0 && a.madeBy === "legacy") return { planTotal: null, allocationTotal: null }
  const planTotal = round2(sum(a.planMoves.map((m) => m.planned)))
  const set = new Map(a.lines.filter((l) => l.planItemId !== null).map((l) => [l.planItemId!, l.amount]))
  const allocationTotal = round2(
    sum(a.planMoves.map((m) => set.get(m.planItemId) ?? m.planned)) + sum(a.lines.filter((l) => l.planItemId === null).map((l) => l.amount))
  )
  return { planTotal, allocationTotal }
}

/**
 * The pays from the saved allocations, newest first, with the gaps between them (pays that
 * passed with nothing agreed) and this pay when nothing is saved for it yet.
 */
export function allocationHistory(input: {
  saved: SavedAllocation[]
  /** this pay cycle */
  current: { start: string; end: string } | null
  today: string
  /** member names by id, for agreedBy */
  nameOf: (id: string) => string
}): HistoryPay[] {
  const rows = [...input.saved].sort((a, b) => a.cycleStart.localeCompare(b.cycleStart))
  const out: HistoryPay[] = []
  const gap = (start: string, end: string): HistoryPay => ({
    cycleStart: start,
    cycleEnd: end,
    status: "not_agreed",
    flagged: true,
    agreedBy: null,
    agreedAt: null,
    summary: null,
    pay: null,
    lines: [],
    planTotal: null,
    allocationTotal: null,
    progress: null,
  })

  rows.forEach((r, i) => {
    const prev = rows[i - 1]
    if (prev && r.cycleStart > prev.cycleEnd) out.push(gap(prev.cycleEnd, r.cycleStart))
    const status: PayStatus = r.madeBy === "legacy" && !r.agreedAt ? "legacy" : r.agreedAt ? "agreed" : r.cycleEnd <= input.today ? "not_agreed" : "open"
    out.push({
      cycleStart: r.cycleStart,
      cycleEnd: r.cycleEnd,
      status,
      flagged: status === "not_agreed",
      agreedBy: r.agreedBy ? input.nameOf(r.agreedBy) : null,
      agreedAt: r.agreedAt,
      summary: r.summary,
      pay: r.pay,
      lines: historyLines(r),
      ...totals(r),
      progress: r.progress,
    })
  })

  const cur = input.current
  if (cur && !rows.some((r) => r.cycleStart === cur.start)) {
    const last = rows.at(-1)
    if (last && cur.start > last.cycleEnd) out.push(gap(last.cycleEnd, cur.start))
    out.push({ ...gap(cur.start, cur.end), status: "open", flagged: false })
  }
  return out.reverse()
}

/**
 * Lines that have gone the same way at least TREND_PAYS pays running (most recent first): a
 * plan move kept below or above the plan, or a move the plan doesn't name made every pay. Each
 * is a plan change worth proposing. Only pays with an allocation agreed count; a pay with
 * nothing agreed followed the plan, which breaks a run.
 */
export function allocationTrends(history: HistoryPay[], minPays = TREND_PAYS): Trend[] {
  const pays = history.filter((p) => p.status !== "open")
  const keys = new Map<string, string>()
  for (const p of pays) for (const l of p.lines) if (!keys.has(l.key)) keys.set(l.key, l.title)

  const out: Trend[] = []
  for (const [key, title] of keys) {
    let kind: Trend["kind"] | null = null
    const amounts: number[] = []
    let plan: number | null = null
    for (const p of pays) {
      const l = p.lines.find((x) => x.key === key)
      if (!l) break
      // a line at the plan's own amount isn't departing from it
      const k: Trend["kind"] | null =
        l.plan === null ? "outside" : l.thisPay < l.plan - 0.005 ? "below" : l.thisPay > l.plan + 0.005 ? "above" : null
      if (!k || (kind && k !== kind)) break
      kind = k
      amounts.push(l.thisPay)
      plan ??= l.plan
    }
    if (!kind || amounts.length < minPays) continue
    const n = amounts.length
    const usual = round2(sum(amounts) / n)
    out.push({
      key,
      title,
      kind,
      pays: n,
      amounts,
      plan,
      suggestion:
        kind === "outside"
          ? `Made ${n} pays running outside the plan (about ${usual} each): propose it as a plan item.`
          : kind === "below"
            ? `Below the plan's ${plan} ${n} pays running (about ${usual}): propose lowering it in the plan, or say what's holding it back.`
            : `Above the plan's ${plan} ${n} pays running (about ${usual}): propose raising it in the plan.`,
    })
  }
  return out.sort((a, b) => b.pays - a.pays)
}

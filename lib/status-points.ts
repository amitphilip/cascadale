import type { MonthFigures } from "@/lib/month-figures"

// The household's month in a few plain sentences, for the top of Home's Family view: what's
// wrong first, then what to watch, then the rest. Home shows the first few and folds the others
// away, so the order here is the order of what matters.

export type PointTone = "bad" | "watch" | "good" | "info"

export type StatusPoint = {
  key: string
  tone: PointTone
  text: string
  /** where to read more */
  href: string
}

/** A one-off payment that needs something done now. */
export type UrgentOneOff = { name: string; amount: number; date: string; overdue: boolean }

/** Spending within this of the plan, either way, is on plan: a few dollars, or 1%. */
export function onPlan(out: MonthFigures["out"]) {
  return Math.abs(out.diff) < Math.max(20, out.planned * 0.01)
}

const RANK: Record<PointTone, number> = { bad: 0, watch: 1, good: 2, info: 2 }

/** "A", "A and B", "A, B and 2 more". */
function listOf(names: string[], shown = 2) {
  if (names.length <= 1) return names.join("")
  if (names.length <= shown) return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
  return `${names.slice(0, shown).join(", ")} and ${names.length - shown} more`
}

export function statusPoints(
  figures: Pick<MonthFigures, "in" | "out" | "rows">,
  urgent: UrgentOneOff[],
  say: { money: (n: number) => string; day: (iso: string) => string }
): StatusPoint[] {
  const { money, day } = say
  const points: StatusPoint[] = []
  const { out } = figures

  // where spending is heading against the plan
  if (out.planned > 0) {
    points.push(
      onPlan(out)
        ? { key: "pace", tone: "good", text: `Spending is on plan, heading for ${money(out.projected)}.`, href: "/spending" }
        : out.diff > 0
          ? {
              key: "pace",
              tone: "watch",
              text: `Spending is heading ${money(out.diff)} over plan.`,
              href: "/spending",
            }
          : {
              key: "pace",
              tone: "good",
              text: `Spending is heading ${money(-out.diff)} under plan.`,
              href: "/spending",
            }
    )
  }

  // budgets that are over, or going faster than they allow
  const budgets = figures.rows.filter((r) => r.group === "everyday" && r.budget !== null && r.budget > 0)
  const over = budgets.filter((r) => r.pace === "over").sort((a, b) => b.spent - b.budget! - (a.spent - a.budget!))
  const ahead = budgets.filter((r) => r.pace === "ahead")
  if (over.length === 1) {
    const r = over[0]
    points.push({
      key: "over",
      tone: "bad",
      text: `${r.name} is ${money(r.spent - r.budget!)} over its budget.`,
      href: `/spending#track-row-${r.key}`,
    })
  } else if (over.length > 1) {
    points.push({
      key: "over",
      tone: "bad",
      text: `${over.length} budgets are over: ${listOf(over.map((r) => `${r.name} (${money(r.spent - r.budget!)})`))}.`,
      href: "/spending",
    })
  }
  if (ahead.length > 0) {
    points.push({
      key: "ahead",
      tone: "watch",
      text: `${listOf(ahead.map((r) => r.name))} ${ahead.length === 1 ? "is" : "are"} spending faster than budgeted.`,
      href: ahead.length === 1 ? `/spending#track-row-${ahead[0].key}` : "/spending",
    })
  }
  if (budgets.length > 0 && over.length === 0 && ahead.length === 0) {
    points.push({ key: "budgets", tone: "good", text: "Every budget is on pace.", href: "/spending" })
  }

  // one-off payments that need money now
  if (urgent.length === 1) {
    const o = urgent[0]
    points.push({
      key: "one-offs",
      tone: "bad",
      text: o.overdue
        ? `${o.name} (${money(o.amount)}) is overdue since ${day(o.date)}.`
        : `${o.name} (${money(o.amount)}), due ${day(o.date)}, needs money put in now.`,
      href: "/bills/one-offs",
    })
  } else if (urgent.length > 1) {
    points.push({
      key: "one-offs",
      tone: "bad",
      text: `${urgent.length} one-off payments need money now: ${listOf(urgent.map((o) => o.name))}.`,
      href: "/bills/one-offs",
    })
  }

  // income: what hasn't come, then what comes next
  const byDate = [...figures.in.stillDue].sort((a, b) => a.date.localeCompare(b.date))
  for (const p of byDate.filter((p) => p.status === "missed")) {
    points.push({
      key: `missed:${p.name}:${p.date}`,
      tone: "bad",
      text: `${p.name} (${money(p.amount)}), due ${day(p.date)}, hasn't landed and isn't counted.`,
      href: "/pays/income",
    })
  }
  for (const p of byDate.filter((p) => p.status === "late")) {
    points.push({
      key: `late:${p.name}:${p.date}`,
      tone: "watch",
      text: `${p.name} (${money(p.amount)}) is late: it was due ${day(p.date)}.`,
      href: "/pays/income",
    })
  }
  const next = byDate.find((p) => p.status === "due")
  if (next) {
    points.push({
      key: "next-in",
      tone: "info",
      text: `Next in: ${next.name}, ${money(next.amount)} on ${day(next.date)}.`,
      href: "/pays/income",
    })
  } else if (figures.in.expected > 0 && byDate.length === 0) {
    points.push({ key: "all-in", tone: "good", text: "All of this month's income is in.", href: "/pays/income" })
  }

  // bills still to go out
  const billsDue = figures.rows.filter((r) => r.group === "bills").reduce((s, r) => s + r.due, 0)
  if (billsDue > 0) {
    points.push({
      key: "bills",
      tone: "info",
      text: `${money(billsDue)} of bills still to go out this month.`,
      href: "/bills",
    })
  }

  // what's wrong, then what to watch, then the rest as written (the sort is stable)
  return points.sort((a, b) => RANK[a.tone] - RANK[b.tone])
}

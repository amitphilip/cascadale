// The pay check-in's pure parts: the lines to offer for this pay beyond the plan, the one
// suggestion (with any shortfall and the ways to cover it), the coaching (wins, and an
// encouraging nudge with one next step), and the brief read aloud in under a minute.
// lib/planning/checkin.ts loads the data; the tools and the tests share these.

const round2 = (n: number) => Math.round(n * 100) / 100 + 0
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)

/** Whole dollars, to the nearest $5 above $100, as transfers are made. */
export function tidy(n: number) {
  const r = Math.round(n)
  return r > 100 ? Math.round(r / 5) * 5 : r
}
/** The same, rounded up: a cut big enough to cover a shortfall. */
export function tidyUp(n: number) {
  const r = Math.ceil(n - 0.005)
  return r > 100 ? Math.ceil(r / 5) * 5 : r
}

/** A recurring payment, as the suggestions read it. */
export type PaydayPayment = {
  key: string
  name: string
  fromAccountId: number
  toAccountId: number | null
  toAccount: string | null
  matchKey: string
  cadence: string
  typicalAmount: number
  /** the next dates it's expected before the next payday */
  datesThisCycle: string[]
  confidence: string
}

export type SuggestedLine = {
  planItemId: null
  title: string
  fromAccountId: number
  toAccountId: number | null
  match: string | null
  amount: number
  dueDate: string | null
  reason: string
}

/**
 * Recurring payday transfers the plan doesn't cover (a credit card payment, an Everyday
 * top-up), offered as lines for this pay rather than left as bills: each one from the
 * member's accounts into a household account, expected before the next payday, and not
 * already one of this pay's lines.
 */
export function suggestedLines(input: {
  payments: PaydayPayment[]
  covered: Set<string>
  mine: Set<number>
  /** this pay's lines as they stand */
  lines: { fromAccountId: number; toAccountId: number | null; match: string | null }[]
}): SuggestedLine[] {
  return input.payments
    .filter(
      (p) =>
        input.mine.has(p.fromAccountId) &&
        p.toAccountId !== null &&
        !input.covered.has(p.key) &&
        p.datesThisCycle.length > 0 &&
        p.confidence !== "low" &&
        !input.lines.some((l) => l.fromAccountId === p.fromAccountId && l.toAccountId === p.toAccountId)
    )
    .map((p) => ({
      planItemId: null,
      title: p.toAccount ? `To ${p.toAccount}`.slice(0, 60) : p.name.slice(0, 60),
      fromAccountId: p.fromAccountId,
      toAccountId: p.toAccountId,
      match: null,
      amount: tidy(p.typicalAmount * p.datesThisCycle.length),
      dueDate: p.datesThisCycle[0],
      reason: `Usually ${tidy(p.typicalAmount)} ${p.cadence}; not in the plan`.slice(0, 200),
    }))
    .sort((a, b) => b.amount - a.amount)
}

export type Flexible = {
  /** how it's named in the options */
  title: string
  /** a line of this pay's (its index in the lines) or a plan move (its plan item id) */
  ref: { line: number } | { planItemId: number }
  /** what it's set to this pay, and what's still to go */
  amount: number
  left: number
  /** card, top_up, savings, goal, buffer, debt or extra */
  kind: string
}

export type Suggestion = {
  /** one recommendation in a sentence */
  headline: string
  /** what the pay account can't cover before the next payday, if anything */
  shortfall: number
  /** the ways to cover it, most sensible first; each says what it changes */
  options: { title: string; change: string; covers: number }[]
}

/**
 * The one recommendation: cover any shortfall first (trimming what's most flexible this pay:
 * lines of its own, then savings, goals and buffers, never bills), else act on a pattern the
 * plan should take in, else agree the allocation, else put what's spare to the top goal.
 */
export function suggestion(input: {
  shortfall: number
  flexible: Flexible[]
  agreed: boolean
  leftInPayAccount: number | null
  trend: { title: string; suggestion: string } | null
  topGoal: { name: string } | null
  money: (n: number) => string
}): Suggestion {
  const { money } = input
  const short = round2(Math.max(0, input.shortfall))
  if (short > 0) {
    const order = ["extra", "card", "top_up", "savings", "goal", "buffer", "debt"]
    const options = [...input.flexible]
      .filter((f) => f.left > 0)
      .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || b.left - a.left)
      .map((f) => {
        const cut = Math.min(f.left, tidyUp(short))
        const to = round2(f.amount - cut)
        return {
          title: f.title,
          change: to <= 0 ? `Skip ${f.title} this pay` : `${f.title} from ${money(f.amount)} to ${money(to)}`,
          covers: cut,
        }
      })
    const best = options.find((o) => o.covers >= short) ?? options[0]
    return {
      headline: best
        ? `${best.change}, to avoid a ${money(short)} shortfall before the next pay.`
        : `The pay account is ${money(short)} short before the next pay, and nothing this pay is flexible enough to cover it: move money in from savings or a buffer.`,
      shortfall: short,
      options,
    }
  }
  if (input.trend) return { headline: input.trend.suggestion, shortfall: 0, options: [] }
  if (!input.agreed) {
    return { headline: "Agree this pay's allocation: until it's agreed, the plan's moves apply as they are.", shortfall: 0, options: [] }
  }
  const spare = input.leftInPayAccount ?? 0
  if (spare >= 100 && input.topGoal) {
    return {
      headline: `About ${money(tidy(spare))} is left in the pay account after everything planned: worth putting some towards ${input.topGoal.name}.`,
      shortfall: 0,
      options: [],
    }
  }
  return { headline: "This pay is on plan: nothing to change.", shortfall: 0, options: [] }
}

export type Coaching = {
  /** what went well, to call out */
  wins: string[]
  /** at most one slip, framed constructively, with one clear next step */
  nudge: { said: string; nextStep: string } | null
}

/**
 * Wins and one nudge from what's changed since the last check-in: a pay that followed its
 * plan, savings up, debt down, a goal passing a milestone; a pay with nothing agreed, a
 * pay that left moves undone, savings down.
 */
export function coaching(input: {
  /** the last pay's moves, as last seen */
  lastPay: { planned: number; done: number | null; left: number }[] | null
  lastPayFlagged: boolean
  savingsChange: number | null
  debtChange: number | null
  /** goals with how far along they are, 0 to 1, and how far at the last check-in */
  goals: { name: string; share: number; previousShare: number | null }[]
  money: (n: number) => string
}): Coaching {
  const { money } = input
  const wins: string[] = []
  const slips: { said: string; nextStep: string }[] = []

  if (input.lastPay && input.lastPay.length > 0) {
    const left = round2(sum(input.lastPay.map((m) => m.left)))
    if (left <= 5) wins.push("Last pay followed its allocation: every move went.")
    else slips.push({ said: `Last pay left ${money(left)} of its moves undone.`, nextStep: "Pick which of those to make up this pay, or let them go." })
  }
  if (input.lastPayFlagged) {
    slips.push({ said: "Last pay passed without an allocation agreed, so the plan's moves applied.", nextStep: "Agree this pay's allocation in this check-in." })
  }
  if (input.savingsChange !== null) {
    if (input.savingsChange >= 50) wins.push(`Savings are up ${money(input.savingsChange)} since the last check-in.`)
    else if (input.savingsChange <= -50) {
      slips.push({ said: `Savings are down ${money(-input.savingsChange)} since the last check-in.`, nextStep: "Check whether that was planned; if not, set a small top-up this pay." })
    }
  }
  if (input.debtChange !== null && input.debtChange <= -50) wins.push(`Debt is down ${money(-input.debtChange)} since the last check-in.`)
  for (const g of input.goals) {
    const was = g.previousShare ?? 0
    const mark = [0.25, 0.5, 0.75, 1].find((m) => was < m && g.share >= m)
    if (mark) wins.push(mark === 1 ? `${g.name} has reached its target.` : `${g.name} is past ${Math.round(mark * 100)}% of its target.`)
  }
  return { wins, nudge: slips[0] ?? null }
}

/** The brief as it reads aloud: the fixed order, a sentence each, under a minute. */
export function spokenBrief(b: {
  member: string
  monthName: string
  cashflow: { inExpected: number; outExpected: number }
  spare: number
  savings: { total: number; change: number | null }
  pay: { landed: { amount: number; date: string } | null; next: { amount: number; date: string } | null }
  allocation: { planMoves: number; lines: { title: string; amount: number }[]; leftInPayAccount: number | null; agreed: boolean }
  suggestion: string
  partner: { name: string; items: string[] } | null
  money: (n: number) => string
  day: (iso: string) => string
}) {
  const { money, day } = b
  const about = (n: number) => money(tidy(n))
  const parts = [
    `Cash flow: about ${about(b.cashflow.inExpected)} in and ${about(b.cashflow.outExpected)} out in ${b.monthName}.`,
    b.spare >= 0 ? `Spare: about ${about(b.spare)} by month end.` : `Short: about ${about(-b.spare)} by month end.`,
    `Savings: about ${about(b.savings.total)} across the savings accounts${
      b.savings.change === null || Math.abs(b.savings.change) < 1
        ? ""
        : `, ${b.savings.change > 0 ? "up" : "down"} ${about(Math.abs(b.savings.change))} since the last check-in`
    }.`,
    `Pay: ${b.pay.landed ? `${money(b.pay.landed.amount)} landed on ${day(b.pay.landed.date)}` : "no pay has landed this cycle yet"}${
      b.pay.next ? `; next on ${day(b.pay.next.date)}` : ""
    }.`,
    `Allocation${b.allocation.agreed ? "" : " suggested"}: ${money(b.allocation.planMoves)} of plan moves${
      b.allocation.lines.length ? `, ${b.allocation.lines.map((l) => (l.amount === 0 ? `no ${l.title}` : `${money(l.amount)} ${l.title}`)).join(", ")}` : ""
    }${b.allocation.leftInPayAccount === null ? "" : `, leaving about ${about(b.allocation.leftInPayAccount)} until the next pay`}.`,
    `Suggestion: ${b.suggestion}`,
    b.partner && b.partner.items.length ? `For ${b.partner.name}: ${b.partner.items.join("; ")}.` : null,
  ]
  return parts.filter(Boolean).join(" ")
}

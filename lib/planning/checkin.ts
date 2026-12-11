import "server-only"

import { allocationHistory, allocationTrends } from "@/lib/allocation-history"
import { coaching, spokenBrief, suggestedLines, suggestion, type Flexible } from "@/lib/checkin"
import { loadDataHealth } from "@/lib/data-health"
import { getDb, getUserId } from "@/lib/db"
import { formatDate, formatMonth, formatMoney } from "@/lib/format"
import { listGoals } from "@/lib/goals"
import { getContext } from "@/lib/household/context"
import { listMessages, partnerOf, sendMessage } from "@/lib/household/messages"
import { loadMonthFigures } from "@/lib/month"
import { householdAccounts, loadMemberPosition, memberGoals, openNotes, type MemberPosition } from "@/lib/planning/data"
import { listPending } from "@/lib/planning/plan-edit"
import { datesBetween } from "@/lib/planning/recurring-payments"
import { currentShortTerm, progressOf } from "@/lib/planning/short-term"
import { getSettings } from "@/lib/queries"
import { listShortTerms, saveProgress } from "@/lib/short-term-data"

// The pay check-in: one call for the standing at a pay (or whenever asked), in a fixed order
// that reads aloud in under a minute: cash flow, spare, savings, pay, allocation, one
// suggestion, and what the partner needs to decide. It also raises those items for the
// partner as messages (once each), keeps the check-in so the next can say what changed, and
// coaches: the wins since last time, and at most one nudge with a next step.

const round2 = (n: number) => Math.round(n * 100) / 100 + 0
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)

const DEBT_TYPES = new Set(["credit_card", "credit_line", "loan"])

type Snapshot = { savingsTotal: number; debtTotal: number; goals: Record<string, number> }

async function lastCheckIn(memberId: string) {
  const { data, error } = await (await getDb())
    .from("check_ins")
    .select("stats, createdAt:created_at")
    .eq("member_id", memberId)
    .order("created_at", { ascending: false })
    .limit(1)
  // before the migration adds member_id, there's no last check-in
  if (error) return null
  const row = (data as { stats: Snapshot; createdAt: string }[])[0]
  return row ? { ...row.stats, at: row.createdAt } : null
}

/** Lines and plan moves that could give way this pay, for the suggestion. */
function flexibleParts(p: MemberPosition): Flexible[] {
  const type = new Map(p.accounts.map((a) => [a.id, a.type]))
  const purpose = new Map(p.basis.plan.allocations.map((a) => [a.id, a.purpose]))
  const lineFlex = p.lines.flatMap((l, i): Flexible[] => {
    if (l.planItemId !== null) return []
    const move = p.position.moves.find((m) => m.id === -(i + 1))
    const to = l.toAccountId === null ? null : type.get(l.toAccountId)
    return [
      {
        title: l.title,
        ref: { line: i },
        amount: l.amount,
        left: move?.left ?? l.amount,
        kind: to === "credit_card" ? "card" : to === "checking" ? "top_up" : "extra",
      },
    ]
  })
  const planFlex = p.position.moves.flatMap((m): Flexible[] => {
    const k = m.id > 0 ? purpose.get(m.id) : null
    if (!k || !["savings", "goal", "buffer", "debt"].includes(k)) return []
    return [{ title: m.title, ref: { planItemId: m.id }, amount: m.planned, left: m.left, kind: k }]
  })
  return [...lineFlex, ...planFlex]
}

/**
 * The check-in for a member (the signed-in person by default). With `notifyPartner` (the
 * default, and only for the signed-in person's own check-in) the items only the partner can
 * decide are sent to them as messages, each once.
 */
export async function loadCheckIn(opts: { memberId?: string | null; notifyPartner?: boolean } = {}) {
  const [p, fmt, you] = await Promise.all([loadMemberPosition(opts.memberId), getSettings(), getUserId()])
  const { member, today, position } = p
  const money = (n: number) => formatMoney(n, fmt)
  const day = (iso: string) => formatDate(iso, fmt.locale)
  const own = member.id === you

  const [month, accounts, last, history, pending, messages, context, items, partner, health, setGoals] = await Promise.all([
    loadMonthFigures({ inputs: p.basis.inputs }),
    householdAccounts(),
    lastCheckIn(member.id),
    listShortTerms(member.id, 6),
    listPending("pending"),
    listMessages({ memberId: member.id }),
    getContext({ buckets: ["preferences"] }),
    openNotes(),
    partnerOf(member.id).catch(() => null),
    loadDataHealth(),
    listGoals(),
  ])

  // ── Cash flow and spare: the household's month, as Home shows it ──
  const cashflow = {
    month: today.slice(0, 7),
    inSoFar: month.in.soFar,
    inExpected: month.in.expected,
    outSoFar: month.out.soFar,
    outExpected: month.out.projected,
    outPlanned: month.out.planned,
  }
  const spare = month.net

  // ── Savings and debts, against the last check-in ──
  const live = accounts.filter((a) => !a.archived)
  const savingsAccounts = live.filter((a) => a.type === "savings")
  const savingsTotal = round2(sum(savingsAccounts.map((a) => a.balance)))
  const debtTotal = round2(sum(live.filter((a) => DEBT_TYPES.has(a.type) && a.balance < 0).map((a) => -a.balance)))
  const savings = {
    total: savingsTotal,
    change: last ? round2(savingsTotal - last.savingsTotal) : null,
    since: last?.at.slice(0, 10) ?? null,
    accounts: savingsAccounts.map((a) => ({ id: a.id, name: a.name, owner: a.owner, balance: a.balance })),
  }

  // ── Pay ──
  const landed =
    position.pay.soFar > 0
      ? { amount: position.pay.soFar, date: position.cycle.start, name: position.cycle.pay?.name ?? null }
      : null
  const pay = {
    landed,
    stillDue: position.pay.stillDue,
    next: position.pay.next,
    late: position.cycle.late,
    cycle: { start: position.cycle.start, end: position.cycle.end, daysLeft: position.cycle.daysLeft },
  }

  // ── Allocation: the plan's moves, this pay's lines, and lines worth offering ──
  const saved = p.saved
  const agreed = Boolean(saved?.agreedAt)
  const lineMoves = position.moves.filter((m) => m.extra)
  const planMoves = round2(
    sum(position.moves.filter((m) => !m.extra).map((m) => m.planned))
  )
  const mine = p.mineSet
  const offered = suggestedLines({
    payments: p.payments.map((x) => ({
      key: x.key,
      name: x.name,
      fromAccountId: x.fromAccountId,
      toAccountId: x.toAccountId,
      toAccount: x.toAccount,
      matchKey: x.matchKey,
      cadence: x.cadence,
      typicalAmount: x.typicalAmount,
      datesThisCycle: datesBetween(x, today, position.cycle.end > today ? position.cycle.end : today),
      confidence: x.confidence,
    })),
    covered: p.covered,
    mine,
    lines: p.lines,
  })
  const allocation = {
    agreed,
    agreedBy: saved?.agreedBy ? (saved.agreedBy === member.id ? member.name : (partner?.name ?? "someone")) : null,
    agreedAt: saved?.agreedAt ?? null,
    stale: saved ? saved.fingerprint !== p.basis.fingerprint : false,
    summary: saved?.summary ?? null,
    planMoves,
    lines: p.lines.map((l) => ({ title: l.title, planItemId: l.planItemId, amount: l.amount, reason: l.reason })),
    moves: position.moves.map((m) => ({ id: m.id, title: m.title, planned: m.planned, done: m.done, left: m.left, extra: m.extra })),
    movesLeft: position.movesLeft,
    leftInPayAccount: position.leftInPayAccount,
    payAccount: position.payAccount,
    uncovered: position.uncovered,
    suggestedLines: offered,
  }
  // the moves through the cycle, kept with the allocation for its history
  if (own && saved) await saveProgress(saved.id, progressOf(p.allocation)).catch(() => {})

  // ── History, trends and coaching ──
  const pays = allocationHistory({
    saved: history,
    current: { start: position.cycle.start, end: position.cycle.end },
    today,
    nameOf: (id) => (id === member.id ? member.name : (partner?.name ?? "Someone")),
  })
  const trends = allocationTrends(pays)
  const lastPay = pays.find((x) => x.cycleEnd <= today && x.cycleStart < position.cycle.start) ?? null
  const goals = memberGoals(p)
    .filter((g) => g.target && g.target > 0)
    .map((g) => ({ name: g.name, target: g.target!, saved: g.saved, share: Math.min(1, g.saved / g.target!), finishDate: g.finishDate }))
  const coach = coaching({
    lastPay: lastPay?.progress ?? null,
    lastPayFlagged: lastPay?.flagged ?? false,
    savingsChange: savings.change,
    debtChange: last ? round2(debtTotal - last.debtTotal) : null,
    goals: goals.map((g) => ({ name: g.name, share: g.share, previousShare: last?.goals?.[g.name] ?? null })),
    money,
  })

  // ── The suggestion ──
  const shortfall = round2(sum(position.uncovered.map((u) => u.short)))
  const topGoal = goals.filter((g) => g.share < 1).sort((a, b) => (a.finishDate ?? "9").localeCompare(b.finishDate ?? "9"))[0] ?? null
  const suggest = suggestion({
    shortfall,
    flexible: flexibleParts(p),
    agreed,
    leftInPayAccount: position.leftInPayAccount,
    trend: trends[0] ? { title: trends[0].title, suggestion: `${trends[0].title}: ${trends[0].suggestion}` } : null,
    topGoal,
    money,
  })

  // ── For the partner, and for you ──
  const forPartner: { item: string; status: string; messageId: number | null; due: string | null }[] = []
  const sent: number[] = []
  if (partner) {
    const openTo = new Map(messages.fromYou.filter((m) => m.toMemberId === partner.id && m.refType).map((m) => [`${m.refType}:${m.refId}`, m]))
    const raise = async (key: string, m: Parameters<typeof sendMessage>[0]) => {
      const existing = openTo.get(key)
      if (existing) return existing.id
      if (!own || opts.notifyPartner === false) return null
      const s = await sendMessage(m, member.id)
      sent.push(s.id)
      return s.id
    }
    // changes only the partner can approve, that this member asked for or that are shared
    for (const c of pending) {
      const theirs = c.approverId === partner.id || (c.shared && c.askedBy !== partner.id)
      if (!theirs) continue
      const title = `Approve: ${c.reason}`.slice(0, 120)
      const id = await raise(`pending_change:${c.id}`, {
        toMemberId: partner.id,
        kind: "approval",
        title,
        body: `Waiting since ${day(c.createdAt.slice(0, 10))}. Approve or reject it in your next check-in.`,
        refType: "pending_change",
        refId: c.id,
      })
      forPartner.push({ item: title, status: "waiting", messageId: id, due: null })
    }
    // the partner's own pay, when it has landed and nothing's agreed for it
    const theirs = await currentShortTerm(partner.id).catch(() => null)
    if (theirs && theirs.allocation.cycle.pay && theirs.allocation.pay.soFar > 0 && !theirs.saved?.agreedAt) {
      const start = theirs.basis.args.cycle.start
      const title = `Set your allocation for your ${day(start)} pay`
      const id = await raise(`allocation:${start}`, {
        toMemberId: partner.id,
        kind: "allocation",
        title,
        body: "Until it's agreed, the plan's moves apply. Ask Claude for your pay check-in.",
        refType: "allocation",
        refId: start,
        dueDate: theirs.basis.args.cycle.end,
      })
      forPartner.push({ item: title, status: "waiting", messageId: id, due: theirs.basis.args.cycle.end })
    }
    // anything else already sent and still open, with where it stands
    for (const m of messages.fromYou) {
      if (m.toMemberId !== partner.id || forPartner.some((f) => f.messageId === m.id)) continue
      forPartner.push({ item: m.title, status: m.seenAt ? "seen, not answered yet" : "not seen yet", messageId: m.id, due: m.dueDate })
    }
  }
  const forYou = messages.toYou.map((m) => ({ id: m.id, from: m.from, kind: m.kind, title: m.title, body: m.body, due: m.dueDate, refType: m.refType, refId: m.refId }))

  // ── Keep this check-in, so the next can say what changed ──
  if (own) {
    await (await getDb())
      .from("check_ins")
      .insert({
        member_id: member.id,
        period_start: position.cycle.start,
        period_end: position.cycle.end,
        stats: { savingsTotal, debtTotal, goals: Object.fromEntries(goals.map((g) => [g.name, g.share])) } satisfies Snapshot,
        result: { spare, shortfall, agreed, planMoves, leftInPayAccount: position.leftInPayAccount },
      })
      .then(({ error }) => error && console.error("check-in", error.message))
  }

  const spoken = spokenBrief({
    member: member.name,
    monthName: formatMonth(today.slice(0, 7), fmt.locale),
    cashflow,
    spare,
    savings,
    pay: { landed, next: position.pay.next },
    allocation: {
      planMoves,
      lines: [...lineMoves.map((m) => ({ title: m.title, amount: m.planned })), ...p.lines.filter((l) => l.planItemId !== null && l.amount === 0).map((l) => ({ title: l.title, amount: 0 }))],
      leftInPayAccount: position.leftInPayAccount,
      agreed,
    },
    suggestion: suggest.headline,
    partner: partner && forPartner.length ? { name: partner.name, items: forPartner.map((f) => f.item) } : null,
    money,
    day,
  })

  const about = (id: string | null) => id === null || id === member.id
  return {
    member: member.name,
    memberId: member.id,
    today,
    spoken,
    cashflow,
    spare,
    savings,
    pay,
    allocation,
    suggestion: suggest,
    forPartner: partner ? { partner: partner.name, items: forPartner, sentNow: sent.length } : null,
    forYou,
    coaching: {
      ...coach,
      goals,
      // the goals the household has set, short and long term, with where each stands
      householdGoals: setGoals
        .filter((g) => g.ownerMemberId === null || g.ownerMemberId === member.id)
        .map((g) => ({
          name: g.name,
          horizon: g.horizon,
          kind: g.kind,
          forWhom: g.forWhom,
          target: g.target,
          targetDate: g.targetDate,
          current: g.current,
          toGo: g.toGo,
          perMonth: g.perMonth,
        })),
      trends,
      lastPay: lastPay && { cycleStart: lastPay.cycleStart, status: lastPay.status, flagged: lastPay.flagged },
    },
    context: context.buckets.map((b) => ({ bucket: b.bucket, entries: b.entries.filter((e) => about(e.aboutMemberId)).map((e) => e.content) })),
    openItems: { count: items.length, dueSoon: items.filter((n) => n.dueDate && n.dueDate <= position.cycle.end).map((n) => ({ id: n.id, content: n.content, dueDate: n.dueDate })) },
    data_health: health,
  }
}


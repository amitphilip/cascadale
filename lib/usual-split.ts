import "server-only"

import { listGoals } from "@/lib/goals"
import { getCurrentPlan } from "@/lib/plan-data"
import { loadPlanInputs } from "@/lib/plan-inputs"
import { getMembers, resolveMember } from "@/lib/planning/data"
import { getAccountsWithBalances, getCategories, getOneOffs } from "@/lib/queries"
import { listRecurringPayments } from "@/lib/recurring-payments"

// The usual split: each member's pay as the long-term plan divides it, line by line, with what
// each line funds (a recurring payment, a goal, a one-off or a budget). Every pay's allocation
// starts from it. Shared by the Pays page and Claude's tools.

const round2 = (n: number) => Math.round(n * 100) / 100

/** How many times a year a usual-split line comes round; once has no monthly figure. */
const SPLIT_PER_YEAR: Record<string, number> = { week: 52, fortnight: 26, month: 12 }

/** The usual split: the plan's lines by whose pay they come from, each with what it funds. */
export async function usualSplit(forMember?: string) {
  const [current, accounts, { members }, recurring, goals, categories, { oneOffs }, inputs] = await Promise.all([
    getCurrentPlan(),
    getAccountsWithBalances(),
    getMembers(),
    listRecurringPayments({ all: true }),
    listGoals({ all: true }),
    getCategories(),
    getOneOffs(),
    loadPlanInputs(),
  ])
  if (!current) return { split: null, reason: "No plan yet." }
  const name = <T extends { id: number; name: string }>(list: T[], id: number | null) =>
    id === null ? null : (list.find((x) => x.id === id)?.name ?? null)
  const accountName = (id: number | null) => name(accounts, id)
  const memberName = (id: string | null) => (id === null ? "Shared" : (members.find((m) => m.id === id)?.name ?? "Someone"))
  const lines = current.allocations.map((i) => {
    const perYear = i.every ? SPLIT_PER_YEAR[i.every] : undefined
    return {
      id: i.id,
      title: i.title,
      purpose: i.purpose,
      amount: i.amount,
      every: i.every,
      monthly: i.amount !== null && perYear ? round2((i.amount * perYear) / 12) : null,
      from: memberName(i.fromMemberId),
      fromMemberId: i.fromMemberId,
      fromAccountId: i.fromAccountId,
      fromAccount: accountName(i.fromAccountId),
      toAccountId: i.accountId,
      toAccount: accountName(i.accountId),
      funds: {
        recurringPaymentId: i.recurringPaymentId,
        recurringPayment: name(recurring, i.recurringPaymentId),
        goalId: i.goalId,
        goal: name(goals, i.goalId),
        oneOffId: i.oneOffId,
        oneOff: name(oneOffs, i.oneOffId),
        categoryId: i.categoryId,
        category: name(categories, i.categoryId),
      },
      startDate: i.startDate,
      endDate: i.endDate,
      target: i.target,
      matchKeys: i.matchKeys,
      notes: i.notes,
    }
  })
  const want = forMember ? await resolveMember(forMember) : null
  const groups = [...new Set(lines.map((l) => l.from))]
    .filter((g) => !want || g === want.name || g === "Shared")
    .map((from) => {
      const mine = lines.filter((l) => l.from === from)
      return { from, monthlyTotal: round2(mine.reduce((s, l) => s + (l.monthly ?? 0), 0)), lines: mine }
    })
  return {
    planId: current.plan.id,
    split: groups,
    unfunded: {
      recurringPayments: recurring
        .filter((r) => r.endedOn === null && !lines.some((l) => l.funds.recurringPaymentId === r.id))
        .map((r) => ({ id: r.id, name: r.name, monthly: r.monthly })),
      goals: goals
        .filter((g) => g.endedAt === null && g.achievedAt === null && !lines.some((l) => l.funds.goalId === g.id))
        .map((g) => ({ id: g.id, name: g.name, perMonth: g.perMonth })),
    },
    today: inputs && { figures: inputs.figures, paysDue: inputs.paysDue },
  }
}

export type UsualSplit = Awaited<ReturnType<typeof usualSplit>>

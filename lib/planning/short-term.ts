import "server-only"

import { getUserId } from "@/lib/db"
import { loadAllocationBasis, type AllocationBasis } from "@/lib/month"
import { myAllocation, type MyAllocation } from "@/lib/my-allocation"
import { getCurrentPlan } from "@/lib/plan-data"
import { loadPlanInputs } from "@/lib/plan-inputs"
import { getAccountHolders } from "@/lib/queries"
import { cleanLines, type ShortTermLine } from "@/lib/short-term"
import { getShortTerm, saveShortTerm } from "@/lib/short-term-data"

// Each pay's allocation: the plan's moves (the long-term allocation) plus this pay's own lines
// (the short-term allocation), agreed with the member in conversation and saved against that
// pay. The figures come from lib/my-allocation.ts and lib/short-term.ts; Claude proposes and
// the member agrees.

/** A household member (the signed-in person by default) and the accounts that are theirs. */
export async function myAccounts(memberId?: string) {
  const [id, holders] = await Promise.all([memberId ?? getUserId(), getAccountHolders()])
  return { memberId: id, mine: [...holders].filter(([, h]) => h === id).map(([a]) => a) }
}

/** The data's ids, so lines can't point anywhere else. */
export function knownIds(basis: AllocationBasis) {
  return {
    mine: new Set(basis.args.mine),
    accounts: new Set(basis.inputs.accounts.map((a) => a.id)),
    planItems: new Set(
      basis.plan.allocations.filter((a) => a.fromAccountId !== null && basis.args.mine.includes(a.fromAccountId)).map((a) => a.id)
    ),
  }
}

export async function loadBasis(mine: number[]) {
  const [plan, inputs] = await Promise.all([getCurrentPlan(), loadPlanInputs()])
  return loadAllocationBasis({ mine, plan, inputs })
}

/** A member's allocation for this pay as it stands, with how each move is going. */
export async function currentShortTerm(forMember?: string) {
  const { memberId, mine } = await myAccounts(forMember)
  const basis = await loadBasis(mine)
  if (!basis) return null
  const saved = await getShortTerm(memberId, basis.args.cycle.start)
  const allocation = myAllocation({ ...basis.args, shortTerm: saved?.lines ?? [] })
  return { memberId, basis, saved, allocation, stale: saved?.fingerprint !== basis.fingerprint }
}

/** Lines checked against the data: an account that isn't theirs or the household's, a plan move not leaving their accounts. */
export function checkLines(lines: Omit<ShortTermLine, "id" | "by">[], known: ReturnType<typeof knownIds>) {
  for (const l of lines) {
    if (!known.mine.has(l.fromAccountId)) throw new Error(`Account ${l.fromAccountId} isn't one of theirs to move from`)
    if (l.toAccountId !== null && !known.accounts.has(l.toAccountId)) throw new Error(`Account ${l.toAccountId} isn't the household's`)
    if (l.planItemId !== null && !known.planItems.has(l.planItemId)) {
      throw new Error(`Plan move ${l.planItemId} isn't one leaving their accounts`)
    }
    if (l.toAccountId === null && l.planItemId === null && !l.match) {
      throw new Error(`"${l.title}" needs a toAccountId or, for money leaving the household, a match`)
    }
  }
}

/** The plan's moves for this pay before any line of its own: what an allocation is measured against. */
export function planMovesOf(planOnly: MyAllocation) {
  return planOnly.moves.map((m) => ({ planItemId: m.id, title: m.title, planned: m.planned }))
}

/** The pay an allocation was agreed on, as it stood. */
export function payOf(a: MyAllocation) {
  return {
    name: a.cycle.pay?.name ?? null,
    amount: a.cycle.pay?.amount ?? null,
    soFar: a.pay.soFar,
    stillDue: a.pay.stillDue,
    next: a.pay.next,
  }
}

/** Each move through the cycle: planned, done and left. */
export function progressOf(a: MyAllocation) {
  return a.moves.map((m) => ({
    id: m.id,
    title: m.title,
    planned: m.planned,
    done: m.done,
    left: Math.max(0, Math.round((m.planned - (m.done ?? 0)) * 100) / 100),
    extra: m.extra,
  }))
}

/**
 * Save a member's allocation for this pay (the signed-in person's by default), replacing its
 * lines, once they have agreed it. `by` is who made the change: claude through the MCP
 * tools, you in the app. `agreedBy` is the member who agreed it (the signed-in person by
 * default). The plan's moves and the pay are kept with it, so the history shows how each pay
 * tracked against the plan as it then stood.
 */
export async function setShortTerm(
  /** a line keeps its own maker when it has one (agreeing as it stands), else takes `by` */
  lines: (Omit<ShortTermLine, "id" | "by"> & { by?: ShortTermLine["by"] })[],
  summary?: string | null,
  opts: { memberId?: string; by?: "claude" | "you"; agreedBy?: string } = {}
) {
  const by = opts.by ?? "claude"
  const { memberId, mine } = await myAccounts(opts.memberId)
  const basis = await loadBasis(mine)
  if (!basis) throw new Error("There's no plan, or no accounts marked as theirs, to allocate this pay from.")
  const { cycle } = basis.args
  const saved = await getShortTerm(memberId, cycle.start)
  const known = knownIds(basis)
  checkLines(lines, known)
  const cleaned = cleanLines(
    lines.map((l) => ({ ...l, by: l.by ?? by })),
    known
  )
  const planOnly = myAllocation(basis.args)
  const withLines = myAllocation({ ...basis.args, shortTerm: cleaned })
  const shortTerm = await saveShortTerm({
    memberId,
    cycleStart: cycle.start,
    cycleEnd: cycle.end,
    lines: cleaned,
    summary: summary === undefined ? (saved?.summary ?? null) : summary,
    fingerprint: basis.fingerprint,
    madeBy: by,
    agreedBy: opts.agreedBy ?? (await getUserId()),
    planMoves: planMovesOf(planOnly),
    pay: payOf(withLines),
    progress: progressOf(withLines),
  })
  return { before: saved, shortTerm }
}

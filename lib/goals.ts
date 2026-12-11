import "server-only"

import { differenceInCalendarMonths, parseISO } from "date-fns"

import { COLUMNS, getDb, must } from "@/lib/db"
import { GOAL_HORIZONS, GOAL_KINDS, type Goal, type GoalHorizon, type GoalKind } from "@/lib/db/schema"
import { getAccountsWithBalances } from "@/lib/queries"
import { todayLocal } from "@/supabase/functions/_shared/akahu"

// Goals (the goals table): what the household chooses to save for, short or long term, or a
// debt to pay down. A goal held in an account takes its progress from that account's
// balance; one-off payments, which are costs that come regardless, are apart (lib/one-offs.ts).

export type GoalProgress = Goal & {
  account: string | null
  /** save: what's in its account; pay_down: what's still owed on the debt */
  current: number | null
  /** save: what's still to put in; pay_down: what's still to pay off (to the target) */
  toGo: number | null
  /** 0 to 1, when there's a target and an account to measure it by */
  share: number | null
  /** months left to the target date, at least 1 */
  monthsLeft: number | null
  /** toGo spread over the months left */
  perMonth: number | null
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v))

function toGoal(r: Goal): Goal {
  return { ...r, target: num(r.target) }
}

/** The household's goals, with where each stands. Ended and achieved ones only with `all`. */
export async function listGoals(opts: { all?: boolean } = {}): Promise<GoalProgress[]> {
  let q = (await getDb()).from("goals").select(COLUMNS.goals).order("horizon").order("target_date", { nullsFirst: false })
  if (!opts.all) q = q.is("ended_at", null).is("achieved_at", null)
  const [rows, accounts] = await Promise.all([must<Goal[]>(q), getAccountsWithBalances()])
  const byId = new Map(accounts.map((a) => [a.id, a]))
  const today = todayLocal()
  return rows.map(toGoal).map((g) => {
    const a = g.accountId === null ? undefined : byId.get(g.accountId)
    const current = a ? (g.kind === "pay_down" ? Math.max(0, -a.balance) : a.balance) : null
    const toGo =
      current === null
        ? null
        : g.kind === "pay_down"
          ? Math.max(0, current - (g.target ?? 0))
          : g.target === null
            ? null
            : Math.max(0, g.target - current)
    const share =
      current === null || g.target === null
        ? null
        : g.kind === "pay_down"
          ? null
          : g.target === 0
            ? 1
            : Math.min(1, Math.max(0, current / g.target))
    const monthsLeft = g.targetDate ? Math.max(1, differenceInCalendarMonths(parseISO(g.targetDate), parseISO(today))) : null
    return {
      ...g,
      account: a?.name ?? null,
      current: current === null ? null : Math.round(current * 100) / 100,
      toGo: toGo === null ? null : Math.round(toGo * 100) / 100,
      share,
      monthsLeft,
      perMonth: toGo !== null && monthsLeft ? Math.round((toGo / monthsLeft) * 100) / 100 : null,
    }
  })
}

export type GoalInput = {
  id?: number
  name: string
  horizon: GoalHorizon
  kind?: GoalKind
  target?: number | null
  targetDate?: string | null
  accountId?: number | null
  ownerMemberId?: string | null
  forWhom?: string | null
  notes?: string | null
}

/** Add a goal, or change one (with id). */
export async function saveGoal(input: GoalInput) {
  const name = input.name.replace(/\s+/g, " ").trim()
  if (!name || name.length > 80) throw new Error("Give the goal a name of 80 characters or fewer")
  if (!GOAL_HORIZONS.includes(input.horizon)) throw new Error("horizon is short or long")
  const kind = input.kind ?? "save"
  if (!GOAL_KINDS.includes(kind)) throw new Error("kind is save or pay_down")
  if (input.target != null && input.target < 0) throw new Error("The target can't be negative")
  const row = {
    name,
    horizon: input.horizon,
    kind,
    target: input.target ?? null,
    target_date: input.targetDate ?? null,
    account_id: input.accountId ?? null,
    owner_member_id: input.ownerMemberId ?? null,
    for_whom: input.forWhom?.trim() || null,
    notes: input.notes?.trim() || null,
    updated_at: new Date().toISOString(),
  }
  const db = await getDb()
  const saved = input.id
    ? await must<Goal>(db.from("goals").update(row).eq("id", input.id).select(COLUMNS.goals).single())
    : await must<Goal>(db.from("goals").insert(row).select(COLUMNS.goals).single())
  return toGoal(saved)
}

/** Mark a goal achieved, or end it (no longer wanted). */
export async function closeGoal(id: number, how: "achieved" | "ended") {
  const now = new Date().toISOString()
  return toGoal(
    await must<Goal>(
      (await getDb())
        .from("goals")
        .update(how === "achieved" ? { achieved_at: now, updated_at: now } : { ended_at: now, updated_at: now })
        .eq("id", id)
        .select(COLUMNS.goals)
        .single()
    )
  )
}

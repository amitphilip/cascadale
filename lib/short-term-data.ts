import "server-only"

import { DbError, getDb, must } from "@/lib/db"
import type { ShortTermLine } from "@/lib/short-term"

// Reading and saving each pay's allocation (short_term_allocations), as the signed-in user:
// row level security keeps it to the household.

export type PlanMoveSnapshot = { planItemId: number; title: string; planned: number }
export type PaySnapshot = {
  name: string | null
  amount: number | null
  soFar: number
  stillDue: number
  next: { date: string; amount: number } | null
}
export type MoveProgress = { id: number; title: string; planned: number; done: number | null; left: number; extra: boolean }

/** Who made it: claude through the MCP tools, you in the app, legacy for the retired advisor agent's. */
export type AllocationMaker = "claude" | "you" | "legacy"

export type ShortTerm = {
  id: number
  memberId: string
  cycleStart: string
  cycleEnd: string
  lines: ShortTermLine[]
  summary: string | null
  fingerprint: string
  madeBy: AllocationMaker
  /** the member who agreed it, and when; null on legacy rows */
  agreedBy: string | null
  agreedAt: string | null
  /** the plan's moves for this pay when it was agreed */
  planMoves: PlanMoveSnapshot[]
  pay: PaySnapshot | null
  /** the moves through the cycle as last seen */
  progress: MoveProgress[] | null
  progressAt: string | null
  createdAt: string
  updatedAt: string
}

const COLUMNS =
  "id, memberId:member_id, cycleStart:cycle_start, cycleEnd:cycle_end, lines, summary, fingerprint, madeBy:made_by, agreedBy:agreed_by, agreedAt:agreed_at, planMoves:plan_moves, pay, progress, progressAt:progress_at, createdAt:created_at, updatedAt:updated_at"

/** Amounts come back from jsonb as numbers or strings; make them numbers. */
function normalise(row: ShortTerm): ShortTerm {
  return {
    ...row,
    lines: (row.lines ?? []).map((l) => ({ ...l, amount: Number(l.amount) })),
    planMoves: (row.planMoves ?? []).map((m) => ({ ...m, planned: Number(m.planned) })),
  }
}

/** One person's allocation for the pay cycle that starts on `cycleStart`. */
export async function getShortTerm(memberId: string, cycleStart: string) {
  const { data, error } = await (await getDb())
    .from("short_term_allocations")
    .select(COLUMNS)
    .eq("member_id", memberId)
    .eq("cycle_start", cycleStart)
    .maybeSingle()
  // before the migration's applied, there's no allocation yet
  if (error?.code === MISSING_TABLE) return null
  if (error) throw new DbError(error)
  return data ? normalise(data as ShortTerm) : null
}

/** A member's allocations, newest pay first: the history pay by pay. */
export async function listShortTerms(memberId: string, limit = 12) {
  const rows = await must<ShortTerm[]>(
    (await getDb())
      .from("short_term_allocations")
      .select(COLUMNS)
      .eq("member_id", memberId)
      .order("cycle_start", { ascending: false })
      .limit(limit)
  )
  return rows.map(normalise)
}

/** What PostgREST says when a table isn't in its schema cache. */
const MISSING_TABLE = "PGRST205"

/** Save one person's allocation for a pay cycle, replacing what was there. */
export async function saveShortTerm(row: {
  memberId: string
  cycleStart: string
  cycleEnd: string
  lines: ShortTermLine[]
  summary: string | null
  fingerprint: string
  madeBy: "claude" | "you"
  agreedBy: string
  planMoves: PlanMoveSnapshot[]
  pay: PaySnapshot
  progress: MoveProgress[]
}) {
  const now = new Date().toISOString()
  return normalise(
    await must<ShortTerm>(
      (await getDb())
        .from("short_term_allocations")
        .upsert(
          {
            member_id: row.memberId,
            cycle_start: row.cycleStart,
            cycle_end: row.cycleEnd,
            lines: row.lines,
            summary: row.summary,
            fingerprint: row.fingerprint,
            made_by: row.madeBy,
            agreed_by: row.agreedBy,
            agreed_at: now,
            plan_moves: row.planMoves,
            pay: row.pay,
            progress: row.progress,
            progress_at: now,
            updated_at: now,
          },
          { onConflict: "user_id,member_id,cycle_start" }
        )
        .select(COLUMNS)
        .single()
    )
  )
}

/** Keep how the moves have gone with the allocation, so its history shows done and left. */
export async function saveProgress(id: number, progress: MoveProgress[]) {
  await must(
    (await getDb())
      .from("short_term_allocations")
      .update({ progress, progress_at: new Date().toISOString() })
      .eq("id", id)
  )
}

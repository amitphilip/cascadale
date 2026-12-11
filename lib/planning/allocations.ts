import "server-only"

import { allocationHistory, allocationTrends } from "@/lib/allocation-history"
import { getMembers, resolveMember } from "@/lib/planning/data"
import { currentShortTerm } from "@/lib/planning/short-term"
import { listShortTerms } from "@/lib/short-term-data"
import { todayLocal } from "@/supabase/functions/_shared/akahu"

// A member's allocations pay by pay (lib/allocation-history.ts), from what's saved: what was
// agreed against the plan as it then stood, the pays that passed with nothing agreed, and
// the lines departing from the plan the same way pay after pay.

export async function loadAllocationHistory(memberId?: string | null, pays = 12) {
  const member = await resolveMember(memberId)
  const [saved, current, { members }] = await Promise.all([
    listShortTerms(member.id, pays),
    currentShortTerm(member.id).catch(() => null),
    getMembers(),
  ])
  const name = new Map(members.map((m) => [m.id, m.name]))
  const cycle = current?.basis.args.cycle ?? null
  const history = allocationHistory({
    saved,
    current: cycle && { start: cycle.start, end: cycle.end },
    today: todayLocal(),
    nameOf: (id) => name.get(id) ?? "Someone",
  })
  return {
    member: member.name,
    memberId: member.id,
    /** the payday this pay began on, when there's a pay cycle: the entry in `pays` that's still running */
    currentStart: cycle?.start ?? null,
    pays: history,
    flagged: history.filter((p) => p.flagged).map((p) => ({ cycleStart: p.cycleStart, cycleEnd: p.cycleEnd })),
    trends: allocationTrends(history),
  }
}

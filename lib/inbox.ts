import "server-only"

import { subDays } from "date-fns"

import { COLUMNS, getDb, must } from "@/lib/db"
import type { Nudge } from "@/lib/db/schema"
import { listMessages, markSeen } from "@/lib/household/messages"
import { getCurrentPlan } from "@/lib/plan-data"
import { getOpenNotes } from "@/lib/queries"
import { UNCATEGORIZED_REF } from "@/supabase/functions/_shared/uncategorized-todos"

// One inbox for everything that needs you: messages from your partner (approve, reject or
// reply), the plan's to-do actions, open to-dos, and the messages Cascadale sends on its own
// (a pay landed, the Monday check-in). Home shows it; ticking one off goes through
// completeInboxItem, and answering a partner message through answerMessage
// (app/inbox-actions.ts), by its key.

export type InboxItem = {
  /** "message:<id>", "action:<plan item id>", "note:<note id>", "nudge:<nudge id>" or "review" */
  key: string
  source: "message" | "plan" | "note" | "nudge"
  title: string
  detail: string | null
  /** yyyy-MM-dd */
  dueDate: string | null
  /** ISO */
  createdAt: string
  /** where to act on it in the app, if anywhere */
  href: string | null
  /** for a partner message: who it's from, and whether it asks for a yes or no */
  message?: { from: string; decide: boolean }
}

/** Nudges older than this drop out of the inbox even if never ticked off: they've passed. */
const NUDGE_DAYS = 10

/** To-dos are written as "action — why — how": the action is the title, the rest the detail. */
function split(content: string) {
  const [title, ...rest] = content.split(" — ")
  return { title: title.trim(), detail: rest.length ? rest.join(" — ").trim() : null }
}

export async function getInbox(): Promise<InboxItem[]> {
  const db = await getDb()
  const since = subDays(new Date(), NUDGE_DAYS).toISOString()
  const [plan, notes, nudges, messages] = await Promise.all([
    getCurrentPlan(),
    getOpenNotes(100),
    must<Nudge[]>(
      db
        .from("nudges")
        .select(COLUMNS.nudges)
        .is("done_at", null)
        .gte("created_at", since)
        .order("id", { ascending: false })
    ),
    // best effort: the inbox still shows the rest without them
    listMessages().catch((err) => {
      console.error("partner messages", err)
      return { toYou: [], fromYou: [] }
    }),
  ])

  const items: InboxItem[] = []
  for (const m of messages.toYou) {
    items.push({
      key: `message:${m.id}`,
      source: "message",
      title: m.title,
      detail: m.body,
      dueDate: m.dueDate,
      createdAt: m.createdAt,
      href: m.refType === "pending_change" ? "/plan" : m.refType === "context" ? "/household" : null,
      message: {
        from: m.from,
        decide: m.kind === "approval" || m.kind === "confirmation" || m.refType === "pending_change" || m.refType === "context",
      },
    })
  }
  // They've now seen them; the sender's check-in shows that.
  const unseen = messages.toYou.filter((m) => !m.seenAt).map((m) => m.id)
  if (unseen.length) await markSeen(unseen).catch((err) => console.error("mark seen", err))
  for (const n of nudges) {
    items.push({
      key: `nudge:${n.id}`,
      source: "nudge",
      title: n.title,
      detail: n.body,
      dueDate: n.dueDate,
      createdAt: n.createdAt,
      href: n.kind === "payday" ? "/plan" : null,
    })
  }
  for (const a of plan?.actions ?? []) {
    if (a.doneAt) continue
    items.push({
      key: `action:${a.id}`,
      source: "plan",
      title: a.title,
      detail: a.detail,
      dueDate: a.dueDate,
      createdAt: plan!.plan.createdAt,
      href: "/plan",
    })
  }

  // The sync raises a to-do per uncategorized merchant; here they're one item.
  const todos = notes.filter((n) => n.kind === "todo")
  const uncategorized = todos.filter((n) => n.ref?.startsWith(UNCATEGORIZED_REF))
  for (const n of todos) {
    if (n.ref?.startsWith(UNCATEGORIZED_REF)) continue
    items.push({ key: `note:${n.id}`, source: "note", ...split(n.content), dueDate: n.dueDate, createdAt: n.createdAt, href: null })
  }
  if (uncategorized.length) {
    items.push({
      key: "review",
      source: "note",
      title:
        uncategorized.length === 1 ? "Categorise a merchant" : `Categorise ${uncategorized.length} merchants`,
      detail: "Synced transactions with no category, so budgets miss them.",
      dueDate: null,
      createdAt: uncategorized[0].createdAt,
      href: "/review",
    })
  }

  // Partner messages and nudges first (newest first), then whatever's due soonest, then the
  // rest newest first.
  const rank = (i: InboxItem) => (i.source === "message" ? 0 : i.source === "nudge" ? 1 : i.dueDate ? 2 : 3)
  return items.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.dueDate && b.dueDate ? a.dueDate.localeCompare(b.dueDate) : 0) ||
      b.createdAt.localeCompare(a.createdAt)
  )
}

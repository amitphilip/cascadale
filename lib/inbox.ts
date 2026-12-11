import "server-only"

import { subDays } from "date-fns"

import { COLUMNS, getDb, must } from "@/lib/db"
import type { Nudge } from "@/lib/db/schema"
import { getOpenNotes } from "@/lib/queries"
import { listQuestions, type QuestionKind, type QuestionRef } from "@/lib/questions"
import { UNCATEGORIZED_REF } from "@/supabase/functions/_shared/uncategorized-todos"

// One inbox for everything that needs you: the questions waiting on you (from Claude, your
// partner or Cascadale, answered right there), the messages Cascadale sends on its own (a pay
// landed, the Monday check-in), and merchants still to categorise. Home shows it; answering a
// question goes through answerInboxQuestion, and ticking off anything else through
// completeInboxItem (app/inbox-actions.ts), by its key. Claude's own notes stay out of it.

export type InboxQuestion = {
  id: number
  kind: QuestionKind
  /** for a choice */
  options: string[] | null
  /** "Claude", "Cascadale" or your partner's name */
  from: string
  /** for both of you, not just you */
  toBoth: boolean
  /** who else it still waits on */
  alsoWaitingOn: string[]
  refType: QuestionRef | null
}

export type InboxItem = {
  /** "question:<id>", "nudge:<nudge id>" or "review" */
  key: string
  source: "question" | "nudge" | "note"
  title: string
  detail: string | null
  /** yyyy-MM-dd */
  dueDate: string | null
  /** ISO */
  createdAt: string
  /** where to act on it in the app, if anywhere */
  href: string | null
  question?: InboxQuestion
}

/** Nudges older than this drop out of the inbox even if never ticked off: they've passed. */
const NUDGE_DAYS = 10

export async function getInbox(): Promise<InboxItem[]> {
  const db = await getDb()
  const since = subDays(new Date(), NUDGE_DAYS).toISOString()
  const [questions, notes, nudges] = await Promise.all([
    listQuestions(),
    getOpenNotes(100),
    must<Nudge[]>(
      db
        .from("nudges")
        .select(COLUMNS.nudges)
        .is("done_at", null)
        .gte("created_at", since)
        .order("id", { ascending: false })
    ),
  ])

  const items: InboxItem[] = []
  for (const q of questions.forYou) {
    items.push({
      key: `question:${q.id}`,
      source: "question",
      title: q.question,
      detail: q.detail,
      dueDate: q.dueDate,
      createdAt: q.createdAt,
      href: null,
      question: {
        id: q.id,
        kind: q.kind,
        options: q.options,
        from: q.from,
        toBoth: q.toMemberId === null,
        alsoWaitingOn: q.waitingOn,
        refType: q.refType,
      },
    })
  }
  for (const n of nudges) {
    items.push({
      key: `nudge:${n.id}`,
      source: "nudge",
      title: n.title,
      detail: n.body,
      dueDate: n.dueDate,
      createdAt: n.createdAt,
      href: n.kind === "payday" ? "/pays" : null,
    })
  }

  // The sync raises a to-do per uncategorized merchant; here they're one item.
  const uncategorized = notes.filter((n) => n.kind === "todo" && n.ref?.startsWith(UNCATEGORIZED_REF))
  if (uncategorized.length) {
    items.push({
      key: "review",
      source: "note",
      title: uncategorized.length === 1 ? "Categorise a merchant" : `Categorise ${uncategorized.length} merchants`,
      detail: "Synced transactions with no category, so budgets miss them.",
      dueDate: null,
      createdAt: uncategorized[0].createdAt,
      href: "/spending/review",
    })
  }

  // Overdue and due-soon first, then questions, then nudges, then the rest; newest first within.
  const rank = (i: InboxItem) => (i.source === "question" ? 1 : i.source === "nudge" ? 2 : 3)
  return items.sort(
    (a, b) =>
      (a.dueDate && b.dueDate ? a.dueDate.localeCompare(b.dueDate) : a.dueDate ? -1 : b.dueDate ? 1 : 0) ||
      rank(a) - rank(b) ||
      b.createdAt.localeCompare(a.createdAt)
  )
}

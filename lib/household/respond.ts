import "server-only"

import { getUserId } from "@/lib/db"
import { confirmContextEntry } from "@/lib/household/context"
import { closeMessage, getMessage, type MessageStatus } from "@/lib/household/messages"
import { approveChange, rejectChange } from "@/lib/planning/plan-edit"

// Acting on a partner message, as its recipient: approving or rejecting what it's about
// does that thing too (a pending plan or income change, a context entry about them), so
// one answer settles both.

export const RESPONSES = ["approve", "reject", "reply", "done"] as const
export type Response = (typeof RESPONSES)[number]

const STATUS: Record<Response, Exclude<MessageStatus, "open" | "withdrawn">> = {
  approve: "approved",
  reject: "rejected",
  reply: "replied",
  done: "done",
}

export async function respondToMessage(
  id: number,
  response: Response,
  opts: { reply?: string | null; actorId?: string; madeBy: "claude" | "you" }
) {
  const actor = opts.actorId ?? (await getUserId())
  const m = await getMessage(id)
  if (m.toMemberId !== actor) throw new Error(`This message is for ${m.to}: they answer it in their own session.`)
  if (m.status !== "open") throw new Error(`This message is already ${m.status}`)
  if (response === "reply" && !opts.reply?.trim()) throw new Error("Give the reply")

  let outcome: unknown = null
  if ((response === "approve" || response === "reject") && m.refType && m.refId) {
    const refId = Number(m.refId)
    if (m.refType === "pending_change") {
      outcome =
        response === "approve"
          ? await approveChange(refId, actor, opts.madeBy)
          : await rejectChange(refId, actor, opts.reply?.trim() || "Rejected from a partner message", opts.madeBy)
    } else if (m.refType === "context") {
      outcome = await confirmContextEntry(refId, response === "approve", actor, opts.reply)
    }
  }
  const message = await closeMessage(id, STATUS[response], actor, opts.reply)
  return { message, outcome }
}

/** The sender takes back a message that's no longer needed. */
export async function withdrawMessage(id: number, actorId?: string) {
  const actor = actorId ?? (await getUserId())
  const m = await getMessage(id)
  if (m.fromMemberId !== actor) throw new Error("Only the sender can withdraw a message")
  return closeMessage(id, "withdrawn", actor)
}

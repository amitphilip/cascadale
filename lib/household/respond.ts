import "server-only"

import { getUserId } from "@/lib/db"
import { getMessage } from "@/lib/household/messages"
import { answerQuestion, getQuestion, withdrawQuestion } from "@/lib/questions"

// Acting on a partner message, as its recipient: messages are questions now
// (lib/questions.ts), so this answers the question, and approving or rejecting what it's
// about (a pending plan or income change, a context entry about them) does that too.

export const RESPONSES = ["approve", "reject", "reply", "done"] as const
export type Response = (typeof RESPONSES)[number]

export async function respondToMessage(
  id: number,
  response: Response,
  opts: { reply?: string | null; actorId?: string; madeBy: "claude" | "you" }
) {
  const actor = opts.actorId ?? (await getUserId())
  const q = await getQuestion(id)
  const reply = opts.reply?.trim() || null
  if (response === "reply" && !reply) throw new Error("Give the reply")

  let value: unknown
  if (response === "approve" || response === "reject") {
    if (q.kind !== "approval") throw new Error("There's nothing to approve or reject here: answer the question")
    value = response
  } else if (q.kind === "task") value = true
  else if (q.kind === "text") value = reply ?? "Done"
  else if (response === "done" && q.kind !== "approval") {
    // ticked off without an answer: it's no longer needed
    await withdrawQuestion(id, "Ticked off without an answer", actor)
    return { message: await getMessage(id), outcome: null }
  } else throw new Error(q.kind === "approval" ? "Approve or reject it" : "Answer the question itself")

  const { outcome } = await answerQuestion(id, { value, note: reply }, { actorId: actor, madeBy: opts.madeBy })
  return { message: await getMessage(id), outcome }
}

/** The sender takes back a message that's no longer needed. */
export async function withdrawMessage(id: number, actorId?: string) {
  await withdrawQuestion(id, "Withdrawn by the sender", actorId)
  return getMessage(id)
}

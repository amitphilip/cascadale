import "server-only"

import { getUserId } from "@/lib/db"
import { getMembers } from "@/lib/planning/data"
import {
  answerQuestion,
  askQuestion,
  closeQuestionsAbout,
  getQuestion,
  listQuestions,
  withdrawQuestion,
  type NamedQuestion,
  type QuestionKind,
} from "@/lib/questions"

// Partner messages, as the check-in, the household context and the MCP tools still speak of
// them, now kept as questions (lib/questions.ts). A message to the other member is a
// question for them; its answer is the message's outcome. This adapter goes once its
// callers ask questions directly.

export const MESSAGE_KINDS = ["approval", "confirmation", "allocation", "note"] as const
export type MessageKind = (typeof MESSAGE_KINDS)[number]
export const REF_TYPES = ["pending_change", "context", "transaction", "allocation"] as const
export type RefType = (typeof REF_TYPES)[number]
export const MESSAGE_STATUSES = ["open", "approved", "rejected", "replied", "done", "withdrawn"] as const
export type MessageStatus = (typeof MESSAGE_STATUSES)[number]

export type PartnerMessage = {
  id: number
  fromMemberId: string
  toMemberId: string
  kind: MessageKind
  title: string
  body: string | null
  refType: RefType | null
  refId: string | null
  dueDate: string | null
  status: MessageStatus
  reply: string | null
  pushedAt: string | null
  seenAt: string | null
  actionedBy: string | null
  actionedAt: string | null
  createdAt: string
}

/** A message with the members' names on it. */
export type NamedMessage = PartnerMessage & { from: string; to: string }

const isRef = (r: string | null): r is RefType => (REF_TYPES as readonly string[]).includes(r ?? "")

function kindOf(q: NamedQuestion): MessageKind {
  if (q.kind === "approval") return "approval"
  if (q.kind === "task") return q.refType === "allocation" ? "allocation" : "note"
  return "confirmation"
}

function statusOf(q: NamedQuestion): MessageStatus {
  if (q.status !== "answered") return q.status
  const last = Object.values(q.answers).sort((a, b) => b.at.localeCompare(a.at))[0]
  if (q.kind === "approval") return last?.value === "reject" ? "rejected" : "approved"
  return q.kind === "task" ? "done" : "replied"
}

/** A question as a message, seen by `me`: one to both counts as to them. */
function asMessage(q: NamedQuestion, me: string, myName: string): NamedMessage {
  const answered = Object.entries(q.answers).sort(([, a], [, b]) => b.at.localeCompare(a.at))[0]
  const reply = answered ? (answered[1].note ?? (q.kind === "text" ? String(answered[1].value) : null)) : null
  return {
    id: q.id,
    fromMemberId: q.askedBy ?? "",
    toMemberId: q.toMemberId ?? me,
    kind: kindOf(q),
    title: q.question,
    body: q.detail,
    refType: isRef(q.refType) ? q.refType : null,
    refId: isRef(q.refType) ? q.refId : null,
    dueDate: q.dueDate,
    status: statusOf(q),
    reply,
    pushedAt: q.pushedAt,
    seenAt: null,
    actionedBy: answered?.[0] ?? null,
    actionedAt: q.answeredAt,
    createdAt: q.createdAt,
    from: q.from,
    to: q.toMemberId ? q.to : myName,
  }
}

async function me() {
  const [{ members }, you] = await Promise.all([getMembers(), getUserId()])
  return { id: you, name: members.find((m) => m.id === you)?.name ?? "You", members }
}

/** The other member of the household, for the actor. */
export async function partnerOf(actorId?: string) {
  const { members, you } = await getMembers()
  const self = actorId ?? you
  const other = members.filter((m) => m.id !== self)
  if (other.length === 0) throw new Error("There's no other member in the household to send this to.")
  return other[0]
}

export type NewMessage = {
  toMemberId: string
  kind: MessageKind
  title: string
  body?: string | null
  refType?: RefType | null
  refId?: string | number | null
  dueDate?: string | null
}

function questionKind(m: NewMessage): QuestionKind {
  if (m.kind === "approval") return "approval"
  if (m.kind === "confirmation") return m.refType === "pending_change" || m.refType === "context" ? "approval" : "text"
  return "task"
}

/**
 * Send a message to the other member, from the signed-in person: a question for them. One
 * about the same thing (refType and refId) that's still open is updated rather than sent twice.
 */
export async function sendMessage(m: NewMessage, fromMemberId?: string): Promise<NamedMessage & { updated: boolean }> {
  const from = fromMemberId ?? (await getUserId())
  if (m.toMemberId === from) throw new Error("A partner message goes to the other member, not yourself")
  const title = m.title.replace(/\s+/g, " ").trim()
  if (!title || title.length > 120) throw new Error("Give the message a title of 120 characters or fewer")
  const q = await askQuestion(
    {
      toMemberId: m.toMemberId,
      kind: questionKind(m),
      question: title,
      detail: m.body,
      refType: m.refType ?? null,
      refId: m.refId ?? null,
      dueDate: m.dueDate,
    },
    { askedVia: "member", askedBy: from }
  )
  const self = await me()
  return { ...asMessage(q, from, self.members.find((x) => x.id === from)?.name ?? "You"), updated: q.updated }
}

/**
 * Messages to and from a member (the signed-in person by default): `to` waiting on them,
 * `from` what they sent and where each stands. Open ones only unless `all`.
 */
export async function listMessages(opts: { memberId?: string; all?: boolean; limit?: number } = {}) {
  const self = await me()
  const id = opts.memberId ?? self.id
  const name = self.members.find((m) => m.id === id)?.name ?? "You"
  const { forYou, waitingOnOthers, answered } = await listQuestions({ memberId: id, all: opts.all, limit: opts.limit })
  const rows = [...forYou, ...waitingOnOthers, ...answered]
  return {
    toYou: rows
      .filter((q) => q.toMemberId === id || (q.toMemberId === null && q.askedBy !== id))
      .map((q) => asMessage(q, id, name)),
    fromYou: rows
      .filter((q) => q.askedBy === id && q.toMemberId !== id)
      .map((q) => asMessage(q, id, name)),
  }
}

export async function getMessage(id: number) {
  const self = await me()
  return asMessage(await getQuestion(id), self.id, self.name)
}

/** Seeing a question isn't recorded: kept for callers until they move to questions. */
export async function markSeen(ids: number[], memberId?: string) {
  void ids
  void memberId
}

/** Close a message as `status`, with who did it and any reply: answer or withdraw its question. */
export async function closeMessage(id: number, status: Exclude<MessageStatus, "open">, by: string, reply?: string | null) {
  if (status === "withdrawn") await withdrawQuestion(id, reply?.trim() || "No longer needed", by)
  else {
    const q = await getQuestion(id)
    const value =
      status === "approved"
        ? "approve"
        : status === "rejected"
          ? "reject"
          : q.kind === "text"
            ? reply?.trim() || "Done"
            : true
    await answerQuestion(id, { value, note: reply }, { actorId: by, madeBy: "you" })
  }
  return getMessage(id)
}

/**
 * Close the open messages about a thing once it's been settled some other way (a pending
 * change approved in the app, an allocation set): they've done what they were for.
 */
export async function closeByRef(refType: RefType, refId: string | number, status: "approved" | "rejected" | "done", by: string) {
  void by
  await closeQuestionsAbout(refType, refId, `Settled elsewhere: ${status}`)
}

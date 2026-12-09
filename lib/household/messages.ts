import "server-only"

import { getDb, getUserId, must } from "@/lib/db"
import { getMembers } from "@/lib/planning/data"

// Messages for the partner (partner_messages): anything only the other member can decide is
// passed to them through Cascadale rather than left in one person's conversation. They see it
// in Home's inbox and their next check-in (and as a push, from the hourly sync), and it stays
// open until they act on it. Acting on one is in lib/household/respond.ts.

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

const COLUMNS =
  "id, fromMemberId:from_member_id, toMemberId:to_member_id, kind, title, body, refType:ref_type, refId:ref_id, dueDate:due_date, status, reply, pushedAt:pushed_at, seenAt:seen_at, actionedBy:actioned_by, actionedAt:actioned_at, createdAt:created_at"

/** A message with the members' names on it. */
export type NamedMessage = PartnerMessage & { from: string; to: string }

async function named(rows: PartnerMessage[]): Promise<NamedMessage[]> {
  const { members } = await getMembers()
  const name = new Map(members.map((m) => [m.id, m.name]))
  return rows.map((r) => ({ ...r, from: name.get(r.fromMemberId) ?? "Someone", to: name.get(r.toMemberId) ?? "Someone" }))
}

/** The other member of the household, for the actor. */
export async function partnerOf(actorId?: string) {
  const { members, you } = await getMembers()
  const me = actorId ?? you
  const other = members.filter((m) => m.id !== me)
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

/**
 * Send a message to the other member, from the signed-in person. A message about the same
 * thing (refType and refId) that's still open is updated rather than sent twice.
 */
export async function sendMessage(m: NewMessage, fromMemberId?: string): Promise<NamedMessage & { updated: boolean }> {
  const from = fromMemberId ?? (await getUserId())
  if (m.toMemberId === from) throw new Error("A partner message goes to the other member, not yourself")
  const { members } = await getMembers()
  if (!members.some((x) => x.id === m.toMemberId)) throw new Error("No such household member")
  const title = m.title.replace(/\s+/g, " ").trim()
  if (!title || title.length > 120) throw new Error("Give the message a title of 120 characters or fewer")
  const refId = m.refId == null ? null : String(m.refId)
  const refType = refId === null ? null : (m.refType ?? null)
  if ((refType === null) !== (refId === null)) throw new Error("Give refType and refId together")
  const db = await getDb()
  const row = { kind: m.kind, title, body: m.body?.trim() || null, due_date: m.dueDate ?? null }

  if (refType) {
    const [open] = await must<PartnerMessage[]>(
      db
        .from("partner_messages")
        .select(COLUMNS)
        .eq("to_member_id", m.toMemberId)
        .eq("ref_type", refType)
        .eq("ref_id", refId)
        .eq("status", "open")
        .limit(1)
    )
    if (open) {
      const [saved] = await must<PartnerMessage[]>(
        db.from("partner_messages").update(row).eq("id", open.id).select(COLUMNS)
      )
      return { ...(await named([saved]))[0], updated: true }
    }
  }
  const saved = await must<PartnerMessage>(
    db
      .from("partner_messages")
      .insert({ ...row, from_member_id: from, to_member_id: m.toMemberId, ref_type: refType, ref_id: refId })
      .select(COLUMNS)
      .single()
  )
  return { ...(await named([saved]))[0], updated: false }
}

/**
 * Messages to and from a member (the signed-in person by default): `to` waiting on them,
 * `from` what they sent and where each stands. Open ones only unless `all`.
 */
export async function listMessages(opts: { memberId?: string; all?: boolean; limit?: number } = {}) {
  const me = opts.memberId ?? (await getUserId())
  let q = (await getDb())
    .from("partner_messages")
    .select(COLUMNS)
    .or(`to_member_id.eq.${me},from_member_id.eq.${me}`)
    .order("id", { ascending: false })
    .limit(opts.limit ?? 50)
  if (!opts.all) q = q.eq("status", "open")
  const rows = await named(await must<PartnerMessage[]>(q))
  return {
    toYou: rows.filter((r) => r.toMemberId === me),
    fromYou: rows.filter((r) => r.fromMemberId === me),
  }
}

export async function getMessage(id: number) {
  const [row] = await must<PartnerMessage[]>((await getDb()).from("partner_messages").select(COLUMNS).eq("id", id))
  if (!row) throw new Error("Message not found")
  return (await named([row]))[0]
}

/** Record that the recipient has seen these messages. */
export async function markSeen(ids: number[], memberId?: string) {
  if (ids.length === 0) return
  const me = memberId ?? (await getUserId())
  await must(
    (await getDb())
      .from("partner_messages")
      .update({ seen_at: new Date().toISOString() })
      .in("id", ids)
      .eq("to_member_id", me)
      .is("seen_at", null)
  )
}

/**
 * Close a message, as `status`, with who did it and any reply. One already closed the same
 * way (settling what it's about closes it: closeByRef) takes the reply too.
 */
export async function closeMessage(id: number, status: Exclude<MessageStatus, "open">, by: string, reply?: string | null) {
  const [row] = await must<PartnerMessage[]>(
    (await getDb())
      .from("partner_messages")
      .update({ status, reply: reply?.trim() || null, actioned_by: by, actioned_at: new Date().toISOString() })
      .eq("id", id)
      .in("status", ["open", status])
      .select(COLUMNS)
  )
  if (!row) throw new Error("That message isn't open any more")
  return (await named([row]))[0]
}

/**
 * Close the open messages about a thing once it's been settled some other way (a pending
 * change approved in the app, an allocation set): they've done what they were for.
 */
export async function closeByRef(refType: RefType, refId: string | number, status: "approved" | "rejected" | "done", by: string) {
  await must(
    (await getDb())
      .from("partner_messages")
      .update({ status, actioned_by: by, actioned_at: new Date().toISOString() })
      .eq("ref_type", refType)
      .eq("ref_id", String(refId))
      .eq("status", "open")
  )
}

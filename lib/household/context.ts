import "server-only"

import { getDb, getUserId, must } from "@/lib/db"
import {
  BUCKET_INFO,
  CONTEXT_BUCKETS,
  REVIEW_AFTER_DAYS,
  ageInDays,
  canSettle,
  checkRoom,
  entryStatus,
  oneLine,
  type AnyBucket,
  type ContextBucket,
  type ContextStatus,
} from "@/lib/household/buckets"
import { closeByRef, sendMessage } from "@/lib/household/messages"
import { getMembers } from "@/lib/planning/data"
import { todayLocal } from "@/supabase/functions/_shared/akahu"

// The household's lasting context (household_context): who we are and what we're working
// towards, in small buckets of one-line entries, so advice fits. Read at the start of a
// conversation, a bucket at a time. Anything about one member that someone else adds waits
// for that member to see and confirm it (a partner message), and each person can edit or
// retire what's about them and the family's.

export type ContextEntry = {
  id: number
  bucket: AnyBucket
  /** who it's about; null for the whole family */
  aboutMemberId: string | null
  content: string
  target: number | null
  targetDate: string | null
  subject: string | null
  payerMemberId: string | null
  status: ContextStatus
  addedBy: string | null
  confirmedBy: string | null
  confirmedAt: string | null
  retiredAt: string | null
  retiredReason: string | null
  createdAt: string
  updatedAt: string
}

const COLUMNS =
  "id, bucket, aboutMemberId:about_member_id, content, target, targetDate:target_date, subject, payerMemberId:payer_member_id, status, addedBy:added_by, confirmedBy:confirmed_by, confirmedAt:confirmed_at, retiredAt:retired_at, retiredReason:retired_reason, createdAt:created_at, updatedAt:updated_at"

/** What PostgREST says when a table isn't in its schema cache: before the migration, there's no context. */
const MISSING_TABLE = "PGRST205"

async function rows(opts: { buckets?: ContextBucket[]; statuses: ContextStatus[] }) {
  let q = (await getDb())
    .from("household_context")
    .select(COLUMNS)
    .in("status", opts.statuses)
    .order("bucket")
    .order("id")
  if (opts.buckets?.length) q = q.in("bucket", opts.buckets)
  const { data, error } = await q
  if (error?.code === MISSING_TABLE) return []
  if (error) throw new Error(error.message)
  return (data as ContextEntry[]).map((r) => ({ ...r, target: r.target === null ? null : Number(r.target) }))
}

async function entry(id: number) {
  const [row] = await must<ContextEntry[]>((await getDb()).from("household_context").select(COLUMNS).eq("id", id))
  if (!row) throw new Error("Context entry not found")
  return row
}

/** Who an entry is about, by name: a member, or "Family". */
async function names() {
  const { members, you } = await getMembers()
  const name = new Map(members.map((m) => [m.id, m.name]))
  return { members, you, about: (id: string | null) => (id === null ? "Family" : (name.get(id) ?? "Someone")), name }
}

/**
 * The household context, by bucket, as Claude and the Household page read it: each bucket's
 * entries for the family and for each member, with who it's about, who added it and how old
 * it is (review: old enough to check it still holds). Only the buckets asked for, when given.
 * Proposed entries (about someone, waiting for them to confirm) are listed apart.
 */
export async function getContext(opts: { buckets?: ContextBucket[]; includeRetired?: boolean } = {}) {
  const today = todayLocal()
  const [list, n] = await Promise.all([
    rows({ buckets: opts.buckets, statuses: opts.includeRetired ? ["active", "proposed", "retired"] : ["active", "proposed"] }),
    names(),
  ])
  const shape = (e: ContextEntry) => {
    const age = ageInDays(e.createdAt, today)
    return {
      id: e.id,
      about: n.about(e.aboutMemberId),
      aboutMemberId: e.aboutMemberId,
      content: e.content,
      ...(e.target !== null && { target: e.target }),
      ...(e.targetDate && { targetDate: e.targetDate }),
      ...(e.subject && { subject: e.subject, payer: e.payerMemberId ? n.name.get(e.payerMemberId) ?? null : null }),
      status: e.status,
      addedBy: e.addedBy ? (n.name.get(e.addedBy) ?? null) : null,
      added: e.createdAt.slice(0, 10),
      ageDays: age,
      review: e.status === "active" && age >= REVIEW_AFTER_DAYS,
      ...(e.retiredAt && { retired: e.retiredAt.slice(0, 10), retiredReason: e.retiredReason }),
    }
  }
  const wanted = opts.buckets?.length ? opts.buckets : [...CONTEXT_BUCKETS]
  return {
    today,
    members: n.members.map((m) => ({ id: m.id, name: m.name, isYou: m.id === n.you })),
    buckets: wanted.map((b) => ({
      bucket: b,
      label: BUCKET_INFO[b].label,
      holds: BUCKET_INFO[b].holds,
      entries: list.filter((e) => e.bucket === b && e.status !== "proposed").map(shape),
    })),
    waitingToConfirm: list.filter((e) => e.status === "proposed").map((e) => ({ bucket: e.bucket, ...shape(e) })),
  }
}

/** The active standing rules, in the shape the plan checks read (lib/planning/plan-check.ts). */
export async function standingRuleEntries() {
  return (await rows({ buckets: ["standing_rules"], statuses: ["active"] })).map((e) => ({
    id: e.id,
    kind: "decision",
    content: e.content,
    subject: e.subject,
    payerMemberId: e.payerMemberId,
  }))
}

export type ContextInput = {
  /** set to change an entry; omit to add one */
  id?: number
  bucket?: ContextBucket
  /** a member's id, or null for the whole family */
  aboutMemberId?: string | null
  content?: string
  target?: number | null
  targetDate?: string | null
  subject?: string | null
  payerMemberId?: string | null
}

/**
 * Add an entry, or change one. About yourself or the family it holds straight away; about
 * the other member it waits for them to confirm, and they're sent a message to. Each bucket
 * holds at most BUCKET_LIMIT current entries per person.
 */
export async function saveContextEntry(input: ContextInput, actorId?: string) {
  const actor = actorId ?? (await getUserId())
  const n = await names()
  const was = input.id ? await entry(input.id) : null
  if (was?.status === "retired") throw new Error("That entry is retired: add a new one instead")
  const chosen = input.bucket ?? was?.bucket
  if (!chosen || !(CONTEXT_BUCKETS as readonly string[]).includes(chosen)) {
    throw new Error(`Choose a bucket: ${CONTEXT_BUCKETS.join(", ")}. Goals have their own place (save_goal).`)
  }
  const bucket = chosen as ContextBucket
  const about = input.aboutMemberId !== undefined ? input.aboutMemberId : (was?.aboutMemberId ?? null)
  if (about !== null && !n.members.some((m) => m.id === about)) throw new Error("No such household member")
  const content = oneLine(input.content ?? was?.content ?? "")
  const payer = input.payerMemberId !== undefined ? input.payerMemberId : (was?.payerMemberId ?? null)
  if (payer !== null && !n.members.some((m) => m.id === payer)) throw new Error("No such household member to pay it")

  if (!was || was.bucket !== bucket || was.aboutMemberId !== about) {
    const { count, error } = await (await getDb())
      .from("household_context")
      .select("id", { count: "exact", head: true })
      .eq("bucket", bucket)
      .in("status", ["active", "proposed"])
      .filter("about_member_id", about === null ? "is" : "eq", about === null ? null : about)
    if (error) throw new Error(error.message)
    checkRoom(count ?? 0, bucket, n.about(about))
  }

  const status = entryStatus(about, actor)
  const row = {
    bucket,
    about_member_id: about,
    content,
    target: input.target !== undefined ? input.target : (was?.target ?? null),
    target_date: input.targetDate !== undefined ? input.targetDate : (was?.targetDate ?? null),
    subject: input.subject !== undefined ? input.subject?.trim() || null : (was?.subject ?? null),
    payer_member_id: payer,
    status,
    confirmed_by: status === "active" && about !== null ? actor : null,
    confirmed_at: status === "active" && about !== null ? new Date().toISOString() : null,
    updated_at: new Date().toISOString(),
  }
  const db = await getDb()
  const saved = was
    ? (await must<ContextEntry[]>(db.from("household_context").update(row).eq("id", was.id).select(COLUMNS)))[0]
    : await must<ContextEntry>(db.from("household_context").insert({ ...row, added_by: actor }).select(COLUMNS).single())

  let message = null
  if (status === "proposed") {
    const who = n.name.get(actor) ?? "Your partner"
    message = await sendMessage(
      {
        toMemberId: about!,
        kind: "confirmation",
        title: `${who} ${was ? "updated" : "added"} something about you: ${BUCKET_INFO[bucket].label.toLowerCase()}`,
        body: `"${content}". Confirm it if it's right, or reject it, and it's saved or dropped.`,
        refType: "context",
        refId: saved.id,
      },
      actor
    )
  }
  return {
    entry: saved,
    about: n.about(about),
    status,
    ...(message && { waitingFor: n.about(about), messageId: message.id }),
  }
}

/** Retire an entry that no longer holds: kept as history, no longer read. Yours or the family's only. */
export async function retireContextEntry(id: number, reason: string, actorId?: string) {
  const actor = actorId ?? (await getUserId())
  const e = await entry(id)
  if (e.status === "retired") return e
  const n = await names()
  if (!canSettle(e.aboutMemberId, actor) && e.addedBy !== actor) {
    throw new Error(
      `This entry is about ${n.about(e.aboutMemberId)}: only they can retire it. Ask them instead (ask_question).`
    )
  }
  const why = reason.trim()
  if (!why) throw new Error("Give a reason")
  const [saved] = await must<ContextEntry[]>(
    (await getDb())
      .from("household_context")
      .update({ status: "retired", retired_at: new Date().toISOString(), retired_reason: why, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select(COLUMNS)
  )
  if (e.status === "proposed") await closeByRef("context", id, "done", actor)
  return saved
}

/** The member an entry is about confirms it (it's saved) or rejects it (it's retired). */
export async function confirmContextEntry(id: number, accept: boolean, actorId?: string, reason?: string | null) {
  const actor = actorId ?? (await getUserId())
  const e = await entry(id)
  if (e.status !== "proposed") throw new Error("That entry isn't waiting for anyone to confirm it")
  if (e.aboutMemberId !== actor) throw new Error("Only the person it's about can confirm it")
  const now = new Date().toISOString()
  const [saved] = await must<ContextEntry[]>(
    (await getDb())
      .from("household_context")
      .update(
        accept
          ? { status: "active", confirmed_by: actor, confirmed_at: now, updated_at: now }
          : { status: "retired", retired_at: now, retired_reason: reason?.trim() || "Not confirmed by the person it's about", updated_at: now }
      )
      .eq("id", id)
      .select(COLUMNS)
  )
  return saved
}

import "server-only"

import { getDb, getUserId, must } from "@/lib/db"
import { getMembers } from "@/lib/planning/data"

// Questions (the questions table): what needs one member, or both, to answer. Claude asks
// them, the app raises them on its own (a sync, a check-in), and members ask each other.
// Each asks for a kind of answer and closes once it's answered: by its member, or for a
// question to both, once both have answered or one has answered for both. Answering an
// approval approves or rejects what it points at (a pending change, something saved about
// that member) in the same step. They replace partner messages and the plan's to-dos.

export const QUESTION_KINDS = ["yes_no", "choice", "amount", "date", "text", "task", "approval"] as const
export type QuestionKind = (typeof QUESTION_KINDS)[number]

export const QUESTION_REFS = [
  "pending_change",
  "context",
  "transaction",
  "account",
  "recurring_payment",
  "one_off",
  "goal",
  "plan_item",
  "allocation",
  "income_source",
  "category",
] as const
export type QuestionRef = (typeof QUESTION_REFS)[number]

export type QuestionStatus = "open" | "answered" | "withdrawn"
export type AskedVia = "claude" | "app" | "member"

/** The value each kind takes: yes_no a boolean, choice one of the options, amount a number,
 *  date yyyy-MM-dd, text a sentence, task true (done), approval "approve" or "reject". */
export type AnswerValue = boolean | number | string

export type Answer = {
  value: AnswerValue
  note: string | null
  /** ISO */
  at: string
  /** for a question to both: this one answer settles it for both */
  forBoth?: boolean
}

export type Question = {
  id: number
  /** null: for both members */
  toMemberId: string | null
  askedVia: AskedVia
  askedBy: string | null
  kind: QuestionKind
  question: string
  detail: string | null
  options: string[] | null
  refType: QuestionRef | null
  refId: string | null
  dueDate: string | null
  status: QuestionStatus
  /** by member id */
  answers: Record<string, Answer>
  answeredAt: string | null
  withdrawnReason: string | null
  pushedAt: string | null
  createdAt: string
}

/** A question with names on it: who it's for, who asked, and who it still waits on. */
export type NamedQuestion = Question & {
  /** a member's name, or "Both" */
  to: string
  /** a member's name, "Claude" or "Cascadale" */
  from: string
  /** names of the members who still have to answer, while it's open */
  waitingOn: string[]
}

const COLUMNS =
  "id, toMemberId:to_member_id, askedVia:asked_via, askedBy:asked_by, kind, question, detail, options, refType:ref_type, refId:ref_id, dueDate:due_date, status, answers, answeredAt:answered_at, withdrawnReason:withdrawn_reason, pushedAt:pushed_at, createdAt:created_at"

type Members = Awaited<ReturnType<typeof getMembers>>["members"]

/** The members a question still waits on: none once it's closed or answered for both. */
export function waitingOn(q: Question, members: Members) {
  if (q.status !== "open") return []
  if (Object.values(q.answers).some((a) => a.forBoth)) return []
  const who = q.toMemberId ? members.filter((m) => m.id === q.toMemberId) : members
  return who.filter((m) => !q.answers[m.id])
}

async function named(rows: Question[]): Promise<NamedQuestion[]> {
  const { members } = await getMembers()
  const name = new Map(members.map((m) => [m.id, m.name]))
  return rows.map((q) => ({
    ...q,
    to: q.toMemberId ? (name.get(q.toMemberId) ?? "Someone") : "Both",
    from:
      q.askedVia === "claude"
        ? "Claude"
        : q.askedVia === "app"
          ? "Cascadale"
          : ((q.askedBy && name.get(q.askedBy)) ?? "Someone"),
    waitingOn: waitingOn(q, members).map((m) => m.name),
  }))
}

export type NewQuestion = {
  /** a member's id, or null for both */
  toMemberId: string | null
  kind: QuestionKind
  question: string
  detail?: string | null
  options?: string[] | null
  refType?: QuestionRef | null
  refId?: string | number | null
  dueDate?: string | null
}

function clean(s: string | null | undefined) {
  return s?.replace(/\s+/g, " ").trim() || null
}

/**
 * Ask a question. One still open about the same thing, for the same person, is updated
 * rather than asked twice.
 */
export async function askQuestion(
  q: NewQuestion,
  opts: { askedVia: AskedVia; askedBy?: string | null }
): Promise<NamedQuestion & { updated: boolean }> {
  const { members } = await getMembers()
  if (q.toMemberId !== null && !members.some((m) => m.id === q.toMemberId)) throw new Error("No such household member")
  const question = clean(q.question)
  if (!question || question.length > 300) throw new Error("Give the question in 300 characters or fewer")
  const options = q.options?.map((o) => clean(o)).filter((o): o is string => !!o) ?? null
  if (q.kind === "choice" && (!options || options.length < 2)) throw new Error("A choice needs at least two options")
  const refId = q.refId == null ? null : String(q.refId)
  const refType = refId === null ? null : (q.refType ?? null)
  if ((refType === null) !== (refId === null)) throw new Error("Give refType and refId together")
  if (q.kind === "approval" && refType !== "pending_change" && refType !== "context") {
    throw new Error("An approval points at what it approves: a pending change or a context entry")
  }

  const askedBy = opts.askedBy === undefined ? await getUserId() : opts.askedBy
  const db = await getDb()
  const row = {
    kind: q.kind,
    question,
    detail: clean(q.detail),
    options: q.kind === "choice" ? options : null,
    due_date: q.dueDate ?? null,
  }

  if (refType) {
    let open = db.from("questions").select(COLUMNS).eq("status", "open").eq("ref_type", refType).eq("ref_id", refId!)
    open = q.toMemberId ? open.eq("to_member_id", q.toMemberId) : open.is("to_member_id", null)
    const [existing] = await must<Question[]>(open.limit(1))
    if (existing) {
      const [saved] = await must<Question[]>(db.from("questions").update(row).eq("id", existing.id).select(COLUMNS))
      return { ...(await named([saved]))[0], updated: true }
    }
  }
  const saved = await must<Question>(
    db
      .from("questions")
      .insert({ ...row, to_member_id: q.toMemberId, asked_via: opts.askedVia, asked_by: askedBy, ref_type: refType, ref_id: refId })
      .select(COLUMNS)
      .single()
  )
  return { ...(await named([saved]))[0], updated: false }
}

/**
 * The questions as they stand for a member (the signed-in person by default): `forYou` are
 * open and waiting on them, `waitingOnOthers` open and waiting only on someone else, and
 * `answered` closed recently. Open ones only unless `all`.
 */
export async function listQuestions(opts: { memberId?: string; all?: boolean; limit?: number } = {}) {
  const me = opts.memberId ?? (await getUserId())
  let q = (await getDb())
    .from("questions")
    .select(COLUMNS)
    .order("id", { ascending: false })
    .limit(opts.limit ?? 100)
  q = opts.all ? q.neq("status", "withdrawn") : q.eq("status", "open")
  const rows = await named(await must<Question[]>(q))
  const { members } = await getMembers()
  const myName = members.find((m) => m.id === me)?.name
  return {
    forYou: rows.filter((r) => r.status === "open" && myName !== undefined && r.waitingOn.includes(myName)),
    waitingOnOthers: rows.filter((r) => r.status === "open" && (myName === undefined || !r.waitingOn.includes(myName))),
    answered: rows.filter((r) => r.status === "answered"),
  }
}

export async function getQuestion(id: number) {
  const [row] = await must<Question[]>((await getDb()).from("questions").select(COLUMNS).eq("id", id))
  if (!row) throw new Error("Question not found")
  return (await named([row]))[0]
}

/** Check an answer against what the question asks for, and put it in its stored form. */
export function checkValue(q: Question, value: unknown): AnswerValue {
  switch (q.kind) {
    case "yes_no":
      if (typeof value === "boolean") return value
      if (value === "yes" || value === "no") return value === "yes"
      throw new Error("Answer yes or no")
    case "choice":
      if (typeof value === "string" && q.options?.includes(value)) return value
      throw new Error(`Answer one of: ${q.options?.join(", ")}`)
    case "amount": {
      const n = typeof value === "number" ? value : Number(String(value).replace(/[$,\s]/g, ""))
      if (Number.isFinite(n)) return Math.round(n * 100) / 100
      throw new Error("Answer with an amount")
    }
    case "date":
      if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value
      throw new Error("Answer with a date, as yyyy-MM-dd")
    case "text":
      if (typeof value === "string" && value.trim()) return value.trim().slice(0, 1000)
      throw new Error("Give an answer")
    case "task":
      return true
    case "approval":
      if (value === "approve" || value === "reject") return value
      throw new Error("Answer approve or reject")
  }
}

/**
 * Answer a question as a member (the signed-in person by default). An approval also
 * approves or rejects what it points at. A question to both closes when both have answered,
 * or straight away with forBoth.
 */
export async function answerQuestion(
  id: number,
  input: { value: unknown; note?: string | null; forBoth?: boolean },
  opts: { actorId?: string; madeBy: "claude" | "you" }
) {
  const actor = opts.actorId ?? (await getUserId())
  const q = await getQuestion(id)
  if (q.status !== "open") throw new Error(`This question is already ${q.status}`)
  if (q.toMemberId && q.toMemberId !== actor) {
    throw new Error(`This question is for ${q.to}: they answer it in their own session.`)
  }
  const value = checkValue(q, input.value)
  const note = clean(input.note)

  let outcome: unknown = null
  if (q.kind === "approval" && q.refType && q.refId) {
    const refId = Number(q.refId)
    if (q.refType === "pending_change") {
      const { approveChange, rejectChange } = await import("@/lib/planning/plan-edit")
      outcome =
        value === "approve"
          ? await approveChange(refId, actor, opts.madeBy)
          : await rejectChange(refId, actor, note || "Rejected from a question", opts.madeBy)
    } else if (q.refType === "context") {
      const { confirmContextEntry } = await import("@/lib/household/context")
      outcome = await confirmContextEntry(refId, value === "approve", actor, note)
    }
  }

  const answers = { ...q.answers, [actor]: { value, note, at: new Date().toISOString(), ...(input.forBoth ? { forBoth: true } : {}) } }
  const { members } = await getMembers()
  // an approval or a task settles it for everyone, whoever does it
  const settled =
    q.kind === "approval" || q.kind === "task" || waitingOn({ ...q, answers }, members).length === 0
  const [saved] = await must<Question[]>(
    (await getDb())
      .from("questions")
      .update({
        answers,
        ...(settled ? { status: "answered", answered_at: new Date().toISOString(), withdrawn_reason: null } : { status: "open" }),
      })
      .eq("id", id)
      // settling what it points at (approveChange, confirmContextEntry) closes the questions
      // about it, this one included: it's answered all the same
      .neq("status", "answered")
      .select(COLUMNS)
  )
  if (!saved) throw new Error("That question isn't open any more")
  return { question: (await named([saved]))[0], outcome }
}

/** Take back a question that's no longer needed: the asker, or either member for Claude's and the app's. */
export async function withdrawQuestion(id: number, reason: string, actorId?: string) {
  const actor = actorId ?? (await getUserId())
  const q = await getQuestion(id)
  if (q.status !== "open") throw new Error(`This question is already ${q.status}`)
  if (q.askedVia === "member" && q.askedBy && q.askedBy !== actor) {
    throw new Error(`Only ${q.from}, who asked it, can withdraw it`)
  }
  const why = clean(reason)
  if (!why) throw new Error("Say why it's no longer needed")
  const [saved] = await must<Question[]>(
    (await getDb())
      .from("questions")
      .update({ status: "withdrawn", withdrawn_reason: why })
      .eq("id", id)
      .eq("status", "open")
      .select(COLUMNS)
  )
  return (await named([saved]))[0]
}

/**
 * Close the open questions about a thing once it's been settled some other way (a pending
 * change approved on the Plan page, an entry confirmed in Settings): they've done their job.
 */
export async function closeQuestionsAbout(refType: QuestionRef, refId: string | number, why: string) {
  await must(
    (await getDb())
      .from("questions")
      .update({ status: "withdrawn", withdrawn_reason: why })
      .eq("ref_type", refType)
      .eq("ref_id", String(refId))
      .eq("status", "open")
  )
}

import "server-only"

import { z } from "zod"

import { CHANGES_DATA, isoDate, tool, type Tool } from "@/lib/tools/tool"
import { BUCKET_INFO, BUCKET_LIMIT, CONTEXT_BUCKETS, ENTRY_MAX } from "@/lib/household/buckets"
import { getContext, retireContextEntry, saveContextEntry } from "@/lib/household/context"
import { MESSAGE_KINDS, REF_TYPES, listMessages, markSeen, partnerOf, sendMessage } from "@/lib/household/messages"
import { RESPONSES, respondToMessage, withdrawMessage } from "@/lib/household/respond"
import { loadAllocationHistory } from "@/lib/planning/allocations"
import { loadCheckIn } from "@/lib/planning/checkin"
import { resolveMember } from "@/lib/planning/data"

// The pay check-in, each pay's allocation history, messages for the partner, and the
// household's lasting context (see supabase/migrations/20261209000000_pay_allocations_and_context.sql).

const memberId = z
  .string()
  .trim()
  .min(1)
  .optional()
  .describe("The household member, by id or name; defaults to the signed-in person")

const bucketList = CONTEXT_BUCKETS.map((b) => `${b} (${BUCKET_INFO[b].holds}; e.g. "${BUCKET_INFO[b].example}")`).join("; ")

export const HOUSEHOLD_TOOLS: Tool[] = [
  // ── The pay check-in ──
  tool({
    name: "get_checkin",
    title: "Pay check-in",
    access: "memory",
    description:
      "The pay check-in in one call: run it when a pay lands, at the start of a money conversation, or when asked how things stand. In a fixed order: cashflow (the household's money in and out this month, so far and expected by month end), spare (what's left by month end after everything planned; negative is short), savings (total across the savings accounts and the change since the last check-in), pay (what landed, and the next one due), allocation (this pay's plan moves, its own lines, whether it's agreed, what it leaves in the pay account, anything uncovered, and suggestedLines: recurring payday transfers the plan doesn't cover, such as a card payment or an Everyday top-up, offered as lines for this pay), suggestion (one recommendation, with any shortfall and the options to cover it), forPartner (what only the other member can decide: approvals, confirmations, their allocation, each with where it stands). spoken is the whole brief in that order, a sentence each, to read out as it is (under a minute). Also: forYou (messages from the partner waiting on this member), coaching (wins since the last check-in, at most one nudge with a next step, goals, and trends: lines departing from the plan the same way pay after pay), context (this member's and the family's goals, profile, coaching style and preferences, to tailor how you say it), openItems, and data_health. It sends forPartner's items to the partner as messages (each once) and keeps the check-in so the next can say what changed; pass notifyPartner false to only look.",
    input: {
      memberId,
      notifyPartner: z.boolean().optional().describe("Send the partner's items to them as messages (default true; only for your own check-in)"),
    },
    run: ({ memberId: id, notifyPartner }) => loadCheckIn({ memberId: id ?? null, notifyPartner }),
  }),

  tool({
    name: "get_allocation_history",
    title: "Allocations pay by pay",
    access: "read",
    description:
      "A member's allocations pay by pay, newest first: for each pay its status (agreed, not_agreed: it passed with nothing agreed so the plan's moves applied, and it's flagged; open: this pay, not agreed yet; legacy: set by the retired advisor agent), who agreed it and when, the summary, the pay, each line against what the plan had for it (diff), the plan's and the allocation's totals, and the moves' progress (planned, done, left). trends lists lines that have gone the same way 3 or more pays running (a plan move kept below or above the plan, or a move the plan doesn't name made every pay), each with the plan change worth proposing.",
    input: { memberId, pays: z.number().int().min(1).max(26).optional().describe("How many pays back (default 12)") },
    run: ({ memberId: id, pays }) => loadAllocationHistory(id ?? null, pays ?? 12),
  }),

  // ── Messages for the partner ──
  tool({
    name: "get_partner_messages",
    title: "Partner messages",
    access: "read",
    description:
      "Messages between the members: toYou are waiting on the signed-in person (approve, reject, reply or mark done with respond_to_message, once they've said so), fromYou are what they sent, with status (open, approved, rejected, replied, done, withdrawn), whether it's been seen, and any reply. Open ones only unless all. Reading them marks the ones to you as seen.",
    input: { all: z.boolean().optional() },
    run: async ({ all }) => {
      const out = await listMessages({ all })
      await markSeen(out.toYou.filter((m) => m.status === "open").map((m) => m.id))
      return out
    },
  }),

  tool({
    name: "send_partner_message",
    title: "Message the partner",
    access: "memory",
    description: `Pass something only the other member can decide or answer to them through Cascadale, rather than leaving it in this conversation: kind approval (a change only they can approve; refType pending_change, refId its id), confirmation (a fact only they know, e.g. whether a payment was a one-off bonus; refType transaction, refId its id), allocation (an allocation for their pay to set; refType allocation, refId the cycle start date, dueDate when) or note. They see it in Home's inbox and their next check-in, and get a notification if they've turned them on. A message about the same thing that's still open is updated, not sent twice. Say what it's about in the title (at most 120 characters), and anything they need in body. Read the partner_messages bucket of get_context first for how this household likes it done.`,
    input: {
      kind: z.enum(MESSAGE_KINDS),
      title: z.string().trim().min(1).max(120),
      body: z.string().trim().max(1000).optional(),
      refType: z.enum(REF_TYPES).optional(),
      refId: z.union([z.string().trim().min(1), z.number().int()]).optional(),
      dueDate: isoDate.optional(),
      toMemberId: memberId.describe("Who it's for; defaults to the other member"),
    },
    run: async ({ toMemberId, ...m }) => {
      const to = toMemberId ? await resolveMember(toMemberId) : await partnerOf()
      return sendMessage({ ...m, toMemberId: to.id })
    },
  }),

  tool({
    name: "respond_to_message",
    title: "Answer a partner message",
    access: "action",
    description: `${CHANGES_DATA} Answer a message to the signed-in person, once they've said so in this conversation: approve or reject (when it's about a pending change, that approves or rejects the change too; about a context entry, that confirms it or drops it), reply (with reply) or done. Or withdraw a message they sent that's no longer needed. Only the recipient can answer and only the sender can withdraw; never answer for the other member.`,
    input: {
      id: z.number().int().positive(),
      response: z.enum([...RESPONSES, "withdraw"]),
      reply: z.string().trim().max(1000).optional().describe("Their answer, or why they rejected it"),
    },
    run: ({ id, response, reply }) =>
      response === "withdraw" ? withdrawMessage(id) : respondToMessage(id, response, { reply, madeBy: "claude" }),
  }),

  // ── Household context ──
  tool({
    name: "get_context",
    title: "Household context",
    access: "read",
    description: `The household's lasting context, read at the start of a conversation so advice fits who they are and what they're working towards. Small buckets of one-line entries, each for the family or one member: ${bucketList}. Pass buckets to read only those a task needs (e.g. standing_rules and pay_allocations to plan a pay; goals and coaching_style for a check-in). Each entry has who it's about, who added it, when (review: old enough to check it still holds) and, for a goal, its target and date. waitingToConfirm are entries about a member that they haven't confirmed yet: don't rely on them.`,
    input: {
      buckets: z.array(z.enum(CONTEXT_BUCKETS)).optional(),
      includeRetired: z.boolean().optional(),
    },
    run: ({ buckets, includeRetired }) => getContext({ buckets, includeRetired }),
  }),

  tool({
    name: "save_context_entry",
    title: "Save to the household context",
    access: "memory",
    description: `When something lasting comes up (a standing rule, a goal, how someone likes things handled, a pattern they've confirmed), propose it for the right bucket and save it once they agree; pass id to change an entry. One line of at most ${ENTRY_MAX} characters, about the family (aboutMemberId null) or one member. Each bucket holds at most ${BUCKET_LIMIT} entries per person: retire or fold old ones first. A standing rule about who pays for something takes subject (e.g. "school fees") and payerMemberId; plan items are checked against it. A goal takes target and targetDate where it has them. Profiles are short and constructive (strengths, how they decide, what motivates them, what they find hard), built from what they say and patterns they confirm, never criticism. Anything about the other member is saved as proposed and sent to them to confirm: nothing about them holds until they've seen it. To-dos aren't context: they're open items (save_note).`,
    input: {
      id: z.number().int().positive().optional().describe("The entry to change; omit to add one"),
      bucket: z.enum(CONTEXT_BUCKETS).optional().describe("Needed when adding"),
      aboutMemberId: z.string().trim().min(1).nullable().optional().describe("The member it's about, by id or name; null for the whole family (the default when adding)"),
      content: z.string().trim().min(1).max(ENTRY_MAX).optional().describe("Needed when adding"),
      target: z.number().nonnegative().nullable().optional(),
      targetDate: isoDate.nullable().optional(),
      subject: z.string().trim().min(2).max(80).nullable().optional().describe("For a standing rule about who pays: what it's about"),
      payerMemberId: z.string().trim().min(1).nullable().optional().describe("For a standing rule about who pays: the member who pays, by id or name"),
    },
    run: async ({ aboutMemberId, payerMemberId, ...rest }) => {
      // left out: a change keeps who it's about, a new entry is the family's; null: the family
      const about =
        aboutMemberId === undefined ? (rest.id ? undefined : null) : aboutMemberId === null ? null : (await resolveMember(aboutMemberId)).id
      const payer = payerMemberId == null ? payerMemberId : (await resolveMember(payerMemberId)).id
      return saveContextEntry({ ...rest, ...(about !== undefined && { aboutMemberId: about }), ...(payer !== undefined && { payerMemberId: payer }) })
    },
  }),

  tool({
    name: "retire_context_entry",
    title: "Retire a context entry",
    access: "memory",
    description:
      "Retire an entry that no longer holds, with a short reason: it's kept as history and no longer read. Entries about the family or the signed-in person (or that they added) only; for one about the other member, send them a partner message instead.",
    input: { id: z.number().int().positive(), reason: z.string().trim().min(1).max(300) },
    run: ({ id, reason }) => retireContextEntry(id, reason),
  }),
]

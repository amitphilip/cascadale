// The household context's buckets and the rules for keeping them: pure, so the tools, the
// app and the tests agree. The data is in household_context (see its migration).

export const CONTEXT_BUCKETS = ["standing_rules", "preferences", "key_dates"] as const
export type ContextBucket = (typeof CONTEXT_BUCKETS)[number]

/** Buckets entries used to be kept in, before goals got their own table and the rest became
 *  preferences: retired entries may still carry them. */
export type AnyBucket = ContextBucket | "goals" | "pay_allocations" | "profiles" | "coaching_style" | "partner_messages"

/** What each bucket holds, for the tools and the page. */
export const BUCKET_INFO: Record<ContextBucket, { label: string; holds: string; example: string }> = {
  standing_rules: {
    label: "Standing rules",
    holds: "Who pays for what, how costs are split, and rules the money follows",
    example: "Mary pays the school fees",
  },
  preferences: {
    label: "Preferences",
    holds: "How each person likes things handled, coached and asked",
    example: "Celebrate wins; one next step after a slip",
  },
  key_dates: {
    label: "Key dates",
    holds: "Dates that matter to the household's money",
    example: "School fees are due at the start of each term",
  },
}

/** Each bucket holds at most this many current entries for one person (or the family), so it stays readable. */
export const BUCKET_LIMIT = 12
/** One line each. */
export const ENTRY_MAX = 200
/** An entry this old is worth checking still holds. */
export const REVIEW_AFTER_DAYS = 180

export type ContextStatus = "proposed" | "active" | "retired"

/**
 * How a new or changed entry is saved, by who it's about. Anything about the other member is
 * proposed until they've seen and confirmed it; about yourself or the whole family, it holds
 * straight away.
 */
export function entryStatus(aboutMemberId: string | null, actorId: string): Exclude<ContextStatus, "retired"> {
  return aboutMemberId !== null && aboutMemberId !== actorId ? "proposed" : "active"
}

/** Whether the actor may retire (or confirm) an entry: their own, or the family's. */
export function canSettle(aboutMemberId: string | null, actorId: string) {
  return aboutMemberId === null || aboutMemberId === actorId
}

/** Throws when adding one more to this bucket would take it past the limit. */
export function checkRoom(current: number, bucket: ContextBucket, about: string) {
  if (current >= BUCKET_LIMIT) {
    throw new Error(
      `${BUCKET_INFO[bucket].label} for ${about} already has ${BUCKET_LIMIT} entries. Retire one that no longer holds, or fold two together, first.`
    )
  }
}

/** One line: trimmed, single spaces, within the limit. */
export function oneLine(content: string) {
  const line = content.replace(/\s+/g, " ").trim()
  if (!line) throw new Error("An entry needs some words")
  if (line.length > ENTRY_MAX) throw new Error(`Keep an entry to one line of ${ENTRY_MAX} characters or fewer`)
  return line
}

/** Days from `from` (ISO) to `today` (yyyy-MM-dd). */
export function ageInDays(from: string, today: string) {
  return Math.max(0, Math.floor((Date.parse(today) - Date.parse(from.slice(0, 10))) / 86_400_000))
}

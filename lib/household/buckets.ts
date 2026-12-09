// The household context's buckets and the rules for keeping them: pure, so the tools, the
// app and the tests agree. The data is in household_context (see its migration).

export const CONTEXT_BUCKETS = [
  "standing_rules",
  "pay_allocations",
  "profiles",
  "goals",
  "coaching_style",
  "partner_messages",
  "preferences",
  "key_dates",
] as const
export type ContextBucket = (typeof CONTEXT_BUCKETS)[number]

/** What each bucket holds, for the tools and the page. */
export const BUCKET_INFO: Record<ContextBucket, { label: string; holds: string; example: string }> = {
  standing_rules: {
    label: "Standing rules",
    holds: "Who pays for what, how costs are split, and rules the money follows",
    example: "Mary pays the school fees",
  },
  pay_allocations: {
    label: "Pay allocations",
    holds: "How each member's pay is usually split",
    example: "Amit's pay: mortgage share first, then the Joint paydown",
  },
  profiles: {
    label: "Profiles",
    holds: "A short, constructive profile of each person: strengths, how they decide, what motivates them, what they find hard",
    example: "Plans ahead and likes to see the numbers before agreeing",
  },
  goals: {
    label: "Goals",
    holds: "The household's financial goals, with targets and dates, and how we want our money to feel",
    example: "Clear the Joint account by June",
  },
  coaching_style: {
    label: "Coaching style",
    holds: "How check-ins should coach",
    example: "Celebrate wins; one next step after a slip",
  },
  partner_messages: {
    label: "Partner messages",
    holds: "How and when to pass items to the other member",
    example: "Batch approvals for Mary into her payday check-in",
  },
  preferences: {
    label: "Preferences",
    holds: "How each person likes things handled",
    example: "Round transfers to the nearest $5",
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

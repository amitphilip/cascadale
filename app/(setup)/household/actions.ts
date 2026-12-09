"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"

import type { ActionResult } from "@/app/actions"
import { CONTEXT_BUCKETS, ENTRY_MAX } from "@/lib/household/buckets"
import { confirmContextEntry, retireContextEntry, saveContextEntry } from "@/lib/household/context"
import { closeByRef } from "@/lib/household/messages"
import { getUserId } from "@/lib/db"

// The Household page's actions on the household context (lib/household/context.ts), as the
// signed-in member: anything they save about their partner waits for the partner to confirm.

async function run<T extends object>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    const out = await fn()
    revalidatePath("/", "layout")
    return { ok: true, ...out }
  } catch (err) {
    if (err instanceof z.ZodError) return { ok: false, error: err.issues.map((i) => i.message).join(", ") }
    console.error(err)
    return { ok: false, error: err instanceof Error ? err.message : "Something went wrong" }
  }
}

const entry = z.object({
  id: z.number().int().positive().optional(),
  bucket: z.enum(CONTEXT_BUCKETS),
  aboutMemberId: z.uuid().nullable(),
  content: z.string().trim().min(1, "An entry needs some words").max(ENTRY_MAX),
  target: z.number().positive().nullable().optional(),
  targetDate: z.iso.date().nullable().optional(),
})

/** Add an entry, or change one. */
export async function saveEntry(input: z.input<typeof entry>) {
  return run(async () => {
    const e = entry.parse(input)
    const saved = await saveContextEntry({
      id: e.id,
      bucket: e.bucket,
      aboutMemberId: e.aboutMemberId,
      content: e.content,
      ...(e.target !== undefined && { target: e.target }),
      ...(e.targetDate !== undefined && { targetDate: e.targetDate }),
    })
    return { status: saved.status, waitingFor: saved.waitingFor ?? null }
  })
}

/** Retire an entry that no longer holds: kept as history, no longer read. */
export async function retireEntry(id: number, reason: string) {
  return run(async () => {
    await retireContextEntry(z.number().int().positive().parse(id), z.string().trim().min(1, "Give a reason").max(200).parse(reason))
    return {}
  })
}

/** Confirm (or reject) something your partner saved about you. */
export async function confirmEntry(id: number, accept: boolean) {
  return run(async () => {
    const entryId = z.number().int().positive().parse(id)
    const actor = await getUserId()
    await confirmContextEntry(entryId, accept, actor)
    // the message that asked is answered too
    await closeByRef("context", entryId, accept ? "approved" : "rejected", actor)
    return {}
  })
}

"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"

import type { ActionResult } from "@/app/actions"
import { getDb, must } from "@/lib/db"
import { answerQuestion, withdrawQuestion } from "@/lib/questions"

// The Home inbox (lib/inbox.ts): answering a question, and ticking off anything else, by key.

const key = z.string().regex(/^(nudge|question):\d+$|^review$/, "Unknown inbox item")

function failed(err: unknown): ActionResult<object> {
  if (err instanceof z.ZodError) return { ok: false, error: err.issues.map((i) => i.message).join(", ") }
  console.error(err)
  return { ok: false, error: err instanceof Error ? err.message : "Something went wrong" }
}

export async function completeInboxItem(itemKey: string): Promise<ActionResult<object>> {
  try {
    const parsed = key.parse(itemKey)
    if (parsed === "review") {
      throw new Error("These clear themselves once the merchants are categorised on the Review page.")
    }
    const [kind, raw] = parsed.split(":")
    const id = Number(raw)
    if (kind === "question") {
      // dismissed without an answer
      await withdrawQuestion(id, "Dismissed on Home")
    } else {
      await must((await getDb()).from("nudges").update({ done_at: new Date().toISOString() }).eq("id", id))
    }
    revalidatePath("/", "layout")
    return { ok: true }
  } catch (err) {
    return failed(err)
  }
}

const answer = z.object({
  id: z.number().int().positive(),
  value: z.union([z.boolean(), z.number(), z.string().trim().min(1).max(1000)]),
  note: z.string().trim().max(500).optional(),
  forBoth: z.boolean().optional(),
})

/** Answer a question on Home: an approval approves or rejects what it points at too. */
export async function answerInboxQuestion(input: z.input<typeof answer>): Promise<ActionResult<object>> {
  try {
    const { id, value, note, forBoth } = answer.parse(input)
    await answerQuestion(id, { value, note: note || null, forBoth }, { madeBy: "you" })
    revalidatePath("/", "layout")
    return { ok: true }
  } catch (err) {
    return failed(err)
  }
}

"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"

import type { ActionResult } from "@/app/actions"
import { GROCERY_SECTIONS } from "@/lib/db/schema"
import {
  addShoppingItems,
  clearTicked,
  deleteReceipt,
  markUsed,
  removeShoppingItems,
  tickShoppingItems,
} from "@/lib/groceries-data"
import { removeReceiptPhoto } from "@/lib/receipt-photos"

// The shopping list and receipts in the app (lib/groceries-data.ts): adding, ticking off,
// clearing, marking a perishable used, deleting a receipt, and discarding a waiting photo.

const id = z.number().int().positive()

async function run<T extends object>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    const out = await fn()
    revalidatePath("/shopping", "layout")
    return { ok: true, ...out }
  } catch (err) {
    if (err instanceof z.ZodError) return { ok: false, error: err.issues.map((i) => i.message).join(", ") }
    console.error(err)
    return { ok: false, error: err instanceof Error ? err.message : "Something went wrong" }
  }
}

const newItem = z.object({
  name: z.string().trim().min(1, "Name what to get").max(80),
  quantity: z.string().trim().max(30).nullable().optional(),
  section: z.enum(GROCERY_SECTIONS).nullable().optional(),
})

/** Put things on the list: "milk, eggs, bread" adds three. */
export async function addToList(items: z.input<typeof newItem>[]) {
  return run(async () => {
    const parsed = z.array(newItem).min(1).max(50).parse(items)
    const { added, alreadyOnList } = await addShoppingItems(parsed, "app")
    return { added: added.length, alreadyOnList: alreadyOnList.map((i) => i.name) }
  })
}

export async function setTicked(itemId: number, checked: boolean) {
  return run(async () => {
    await tickShoppingItems([id.parse(itemId)], checked)
    return {}
  })
}

export async function removeFromList(itemId: number) {
  return run(async () => {
    await removeShoppingItems([id.parse(itemId)])
    return {}
  })
}

export async function clearTickedItems() {
  return run(async () => ({ cleared: (await clearTicked()).length }))
}

/** A perishable used or thrown out leaves "use soon". */
export async function setUsed(receiptItemId: number, used: boolean) {
  return run(async () => {
    await markUsed(id.parse(receiptItemId), used)
    return {}
  })
}

export async function removeReceipt(receiptId: number) {
  return run(async () => {
    const gone = await deleteReceipt(id.parse(receiptId))
    if (gone.length === 0) throw new Error("Receipt not found")
    return {}
  })
}

/** Take back a receipt photo that's waiting for Claude (the wrong one, or snapped twice). */
export async function discardPhoto(photoId: number) {
  return run(async () => {
    if (!(await removeReceiptPhoto(id.parse(photoId)))) throw new Error("Photo not found")
    return {}
  })
}

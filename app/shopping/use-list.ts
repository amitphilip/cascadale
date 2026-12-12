"use client"

import { useOptimistic, useTransition } from "react"
import { toast } from "sonner"

import type { ShoppingItem } from "@/lib/db/schema"
import { guessSection, nameKey, type Section } from "@/lib/groceries"

import { addToList, clearTickedItems, moveToSection, removeFromList, setTicked } from "./actions"
import type { NewThing } from "./add-items"
import type { PickedSection } from "./section-picker"

type Change =
  | { type: "add"; items: ShoppingItem[] }
  | { type: "tick"; id: number; checked: boolean }
  | { type: "remove"; id: number }
  | { type: "move"; id: number; section: string }
  | { type: "clear" }

function apply(items: ShoppingItem[], c: Change): ShoppingItem[] {
  switch (c.type) {
    case "add":
      return [...items, ...c.items]
    case "tick":
      return items.map((i) => (i.id === c.id ? { ...i, checkedAt: c.checked ? new Date().toISOString() : null } : i))
    case "remove":
      return items.filter((i) => i.id !== c.id)
    case "move":
      return items.map((i) => (i.id === c.id ? { ...i, section: c.section } : i))
    case "clear":
      return items.filter((i) => i.checkedAt === null)
  }
}

/** A new aisle shows at once, after the built-in ones and before Other. */
function withAisle(sections: Section[], s: Section) {
  if (sections.some((x) => x.key === s.key)) return sections
  return [...sections.slice(0, -1), s, ...sections.slice(-1)]
}

/** Items added here wait under negative ids until the server has them. */
let draftId = -1

/**
 * The shared list, for the list page and the shopping view alike: what's still to get and
 * what's in the trolley, with adding, ticking, moving to another aisle (or a new one),
 * removing and clearing. Every tap shows at once and saves behind it.
 */
export function useList(items: ShoppingItem[], sections: Section[]) {
  const [shown, change] = useOptimistic(items, apply)
  const [aisles, addAisle] = useOptimistic(sections, withAisle)
  const [, startTransition] = useTransition()

  function save(c: Change, act: () => Promise<{ ok: boolean; error?: string }>, success?: string) {
    startTransition(async () => {
      change(c)
      try {
        const res = await act()
        if (!res.ok) toast.error(res.error)
        else if (success) toast.success(success)
      } catch {
        toast.error("Couldn't reach the server. Try again.")
      }
    })
  }

  const toGet = shown.filter((i) => i.checkedAt === null)
  const ticked = shown.filter((i) => i.checkedAt !== null)

  /** Add things, once each: what's on the list already is named instead. */
  function add(things: NewThing[], success?: string) {
    const onList = new Set(toGet.map((i) => nameKey(i.name)))
    const fresh = things.filter((t) => !onList.has(nameKey(t.name)))
    const already = things.filter((t) => onList.has(nameKey(t.name)))
    if (already.length > 0) toast.message(`Already on the list: ${already.map((t) => t.name).join(", ")}`)
    if (fresh.length === 0) return
    const drafts = fresh.map(
      (t): ShoppingItem => ({
        id: draftId--,
        name: t.name,
        quantity: null,
        section: t.section ?? guessSection(t.name),
        note: null,
        addedBy: null,
        addedVia: "app",
        checkedAt: null,
        checkedBy: null,
        receiptId: null,
        clearedAt: null,
        createdAt: new Date().toISOString(),
      })
    )
    save(
      { type: "add", items: drafts },
      () => addToList(fresh.map((t) => ({ name: t.name, section: t.section ?? null }))),
      success
    )
  }

  function tick(i: ShoppingItem, checked: boolean) {
    if (i.id > 0) save({ type: "tick", id: i.id, checked }, () => setTicked(i.id, checked))
  }

  function remove(i: ShoppingItem) {
    if (i.id > 0) save({ type: "remove", id: i.id }, () => removeFromList(i.id))
  }

  function move(i: ShoppingItem, to: PickedSection) {
    if (i.id <= 0) return
    startTransition(async () => {
      if (to.isNew) addAisle(to)
      change({ type: "move", id: i.id, section: to.key })
      try {
        const res = await moveToSection(i.id, to.isNew ? { newLabel: to.label } : { key: to.key })
        if (!res.ok) toast.error(res.error)
        else toast.success(to.isNew ? `Added the ${to.label} aisle and moved ${i.name} there` : `Moved ${i.name} to ${to.label}`)
      } catch {
        toast.error("Couldn't reach the server. Try again.")
      }
    })
  }

  /** Empty the trolley: what's ticked leaves the list. */
  function clear(success = "Cleared") {
    save({ type: "clear" }, clearTickedItems, success)
  }

  return { shown, toGet, ticked, aisles, add, tick, remove, move, clear }
}

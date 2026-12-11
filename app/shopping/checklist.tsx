"use client"

import { useOptimistic, useRef, useState, useTransition } from "react"
import { BroomIcon, CheckIcon, PlusIcon, ShoppingCartIcon, XIcon } from "@phosphor-icons/react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import type { ShoppingItem } from "@/lib/db/schema"
import { bySection, guessSection } from "@/lib/groceries"
import { cn } from "@/lib/utils"

import { addToList, clearTickedItems, removeFromList, setTicked } from "./actions"

type Change =
  | { type: "add"; items: ShoppingItem[] }
  | { type: "tick"; id: number; checked: boolean }
  | { type: "remove"; id: number }
  | { type: "clear" }

function apply(items: ShoppingItem[], c: Change): ShoppingItem[] {
  switch (c.type) {
    case "add":
      return [...items, ...c.items]
    case "tick":
      return items.map((i) => (i.id === c.id ? { ...i, checkedAt: c.checked ? new Date().toISOString() : null } : i))
    case "remove":
      return items.filter((i) => i.id !== c.id)
    case "clear":
      return items.filter((i) => i.checkedAt === null)
  }
}

/** "milk, eggs; 2 avocados" → milk, eggs, 2 avocados. */
const split = (text: string) =>
  text
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean)

/** Items added here wait under negative ids until the server has them. */
let draftId = -1

/**
 * The shared list as a checklist: add one or several things at once, tick them off by aisle
 * as you go, and clear what's in the trolley when you're done. Every tap shows at once and
 * saves behind it.
 */
export function Checklist({ items }: { items: ShoppingItem[] }) {
  const [shown, change] = useOptimistic(items, apply)
  const [, startTransition] = useTransition()
  const [text, setText] = useState("")
  const input = useRef<HTMLInputElement>(null)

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

  function add(e: React.FormEvent) {
    e.preventDefault()
    const names = split(text)
    if (names.length === 0) return
    const drafts = names.map(
      (name): ShoppingItem => ({
        id: draftId--,
        name,
        quantity: null,
        section: guessSection(name),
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
    setText("")
    input.current?.focus()
    startTransition(async () => {
      change({ type: "add", items: drafts })
      try {
        const res = await addToList(names.map((name) => ({ name })))
        if (!res.ok) toast.error(res.error)
        else if (res.alreadyOnList.length > 0) toast.message(`Already on the list: ${res.alreadyOnList.join(", ")}`)
      } catch {
        toast.error("Couldn't reach the server. Try again.")
      }
    })
  }

  const toGet = shown.filter((i) => i.checkedAt === null)
  const ticked = shown.filter((i) => i.checkedAt !== null)
  const tick = (i: ShoppingItem, checked: boolean) =>
    i.id > 0 && save({ type: "tick", id: i.id, checked }, () => setTicked(i.id, checked))
  const remove = (i: ShoppingItem) => i.id > 0 && save({ type: "remove", id: i.id }, () => removeFromList(i.id))

  return (
    <Card className="max-sm:[--card-spacing:--spacing(4)]">
      <CardContent className="grid gap-5">
        <form onSubmit={add} className="flex gap-2">
          <Input
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Add milk, bread, eggs…"
            aria-label="Add to the list (separate several with commas)"
            enterKeyHint="done"
            autoComplete="off"
            className="h-11 text-base sm:text-sm"
          />
          <Button type="submit" size="icon" className="size-11 shrink-0" aria-label="Add" disabled={!text.trim()}>
            <PlusIcon weight="bold" />
          </Button>
        </form>

        {shown.length === 0 && (
          <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <ShoppingCartIcon className="size-5" aria-hidden />
            The list is empty. Add something above, or ask Claude to.
          </p>
        )}

        {toGet.length === 0 && ticked.length > 0 && (
          <p className="flex items-center gap-2 text-sm font-medium text-positive">
            <CheckIcon weight="bold" className="size-4" aria-hidden />
            Got everything.
          </p>
        )}

        {bySection(toGet).map((g) => (
          <section key={g.section} aria-label={g.label} className="grid gap-1">
            <h2 className="text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
              {g.label}
            </h2>
            <ul className="-mx-2 grid">
              {g.items.map((i) => (
                <Row key={i.id} item={i} onTick={(c) => tick(i, c)} onRemove={() => remove(i)} />
              ))}
            </ul>
          </section>
        ))}

        {ticked.length > 0 && (
          <section aria-label="In the trolley" className="grid gap-1 border-t pt-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                In the trolley · {ticked.length}
              </h2>
              <Button
                variant="ghost"
                size="sm"
                className="-mr-2 text-muted-foreground"
                onClick={() => save({ type: "clear" }, clearTickedItems, "Cleared")}
              >
                <BroomIcon aria-hidden />
                Clear
              </Button>
            </div>
            <ul className="-mx-2 grid">
              {ticked.map((i) => (
                <Row key={i.id} item={i} onTick={(c) => tick(i, c)} onRemove={() => remove(i)} />
              ))}
            </ul>
          </section>
        )}
      </CardContent>
    </Card>
  )
}

/** One thing on the list: the whole row ticks it, with a quiet remove at the end. */
function Row({
  item: i,
  onTick,
  onRemove,
}: {
  item: ShoppingItem
  onTick: (checked: boolean) => void
  onRemove: () => void
}) {
  const done = i.checkedAt !== null
  const saving = i.id < 0
  return (
    <li className="group flex items-center gap-1">
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        disabled={saving}
        onClick={() => onTick(!done)}
        className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring active:bg-muted disabled:opacity-60"
      >
        <span
          aria-hidden
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors",
            done ? "border-primary bg-primary text-primary-foreground" : "border-input"
          )}
        >
          {done && <CheckIcon weight="bold" className="size-3.5" />}
        </span>
        <span className="grid min-w-0">
          <span className={cn("truncate text-base sm:text-sm", done && "text-muted-foreground line-through")}>
            {i.quantity && <span className="font-medium tabular-nums">{i.quantity} </span>}
            {i.name}
          </span>
          {i.note && <span className="truncate text-xs text-muted-foreground">{i.note}</span>}
        </span>
      </button>
      <Button
        variant="ghost"
        size="icon"
        className="size-10 shrink-0 text-muted-foreground opacity-60 group-hover:opacity-100 hover:text-destructive"
        aria-label={`Remove ${i.name}`}
        disabled={saving}
        onClick={onRemove}
      >
        <XIcon />
      </Button>
    </li>
  )
}

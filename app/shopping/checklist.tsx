"use client"

import { BroomIcon, CheckIcon, ShoppingCartIcon, TagIcon, XIcon } from "@phosphor-icons/react"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import type { ShoppingItem } from "@/lib/db/schema"
import { type AddPrompt, bySection, type CatalogueEntry, type Section } from "@/lib/groceries"
import { cn } from "@/lib/utils"

import { AddItems } from "./add-items"
import { type PickedSection, SectionPicker } from "./section-picker"
import { useList } from "./use-list"

/**
 * The shared list as a checklist: add one or several things at once (as tags, from a list
 * that learns what the household gets), tick them off by aisle as you go, move one to another
 * aisle (or a new one), and clear what's in the trolley when you're done. Every tap shows at
 * once and saves behind it.
 */
export function Checklist({
  items,
  sections,
  catalogue,
  prompts,
}: {
  items: ShoppingItem[]
  sections: Section[]
  catalogue: CatalogueEntry[]
  prompts: AddPrompt[]
}) {
  const { shown, toGet, ticked, aisles, add, tick, remove, move, clear } = useList(items, sections)

  const row = (i: ShoppingItem) => (
    <Row
      key={i.id}
      item={i}
      sections={aisles}
      onTick={(c) => tick(i, c)}
      onMove={(to) => move(i, to)}
      onRemove={() => remove(i)}
    />
  )

  return (
    <Card className="max-sm:[--card-spacing:--spacing(4)]">
      <CardContent className="grid gap-5">
        <AddItems
          catalogue={catalogue}
          prompts={prompts}
          sections={aisles}
          onList={toGet.map((i) => i.name)}
          onAdd={add}
        />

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

        {bySection(toGet, aisles).map((g) => (
          <section key={g.section} aria-label={g.label} className="grid gap-1">
            <h2 className="text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
              {g.label}
            </h2>
            <ul className="-mx-2 grid">{g.items.map(row)}</ul>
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
                onClick={() => clear()}
              >
                <BroomIcon aria-hidden />
                Clear
              </Button>
            </div>
            <ul className="-mx-2 grid">{ticked.map(row)}</ul>
          </section>
        )}
      </CardContent>
    </Card>
  )
}

/**
 * One thing on the list: the whole row ticks it, with a quiet move to another aisle and a
 * remove at the end. Something in Other asks for an aisle outright.
 */
function Row({
  item: i,
  sections,
  onTick,
  onMove,
  onRemove,
}: {
  item: ShoppingItem
  sections: Section[]
  onTick: (checked: boolean) => void
  onMove: (to: PickedSection) => void
  onRemove: () => void
}) {
  const done = i.checkedAt !== null
  const saving = i.id < 0
  const unplaced = !done && !sections.some((s) => s.key === i.section && s.key !== "other")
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
      {!saving && (
        <SectionPicker
          item={i.name}
          sections={sections}
          current={i.section}
          onPick={onMove}
          trigger={
            unplaced ? (
              <Button variant="outline" size="sm" className="shrink-0 rounded-full text-muted-foreground">
                <TagIcon aria-hidden />
                Pick aisle
              </Button>
            ) : (
              <Button
                variant="ghost"
                size="icon"
                className="size-10 shrink-0 text-muted-foreground opacity-60 group-hover:opacity-100 hover:text-foreground"
                aria-label={`Move ${i.name} to another aisle`}
                title="Move to another aisle"
              >
                <TagIcon />
              </Button>
            )
          }
        />
      )}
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

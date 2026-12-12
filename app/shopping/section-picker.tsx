"use client"

import { useId, useMemo, useState } from "react"
import {
  CaretLeftIcon,
  CaretRightIcon,
  CheckIcon,
  MagnifyingGlassIcon,
  PlusIcon,
} from "@phosphor-icons/react"

import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { resolveSection, type Section } from "@/lib/groceries"
import { cn } from "@/lib/utils"

/** What was picked: an aisle there already, or a new one to add. */
export type PickedSection = Section & { isNew: boolean }

/** Aisles shown at a time; the rest are a page away. */
const PAGE = 6

/**
 * Move a thing to another aisle: find one by typing, page through the rest, or type a name
 * that isn't there to add it as a new aisle (it then shows for everything else too).
 */
export function SectionPicker({
  item,
  sections,
  current,
  onPick,
  trigger,
}: {
  item: string
  sections: Section[]
  current: string
  onPick: (section: PickedSection) => void
  trigger: React.ReactElement
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(0)
  const [active, setActive] = useState(0)
  const id = useId()

  const q = query.replace(/\s+/g, " ").trim().toLowerCase()
  const matches = useMemo(() => {
    if (!q) return sections
    const hits = sections.filter(
      (s) => s.label.toLowerCase().includes(q) || s.key.includes(q)
    )
    const starts = (s: Section) => (s.label.toLowerCase().startsWith(q) ? 0 : 1)
    return hits.sort((a, b) => starts(a) - starts(b))
  }, [sections, q])
  const create = q ? resolveSection(query, sections) : null
  const offerNew = create?.isNew ? create : null

  const pages = Math.max(1, Math.ceil(matches.length / PAGE))
  const at = Math.min(page, pages - 1)
  const visible = matches.slice(at * PAGE, at * PAGE + PAGE)
  const rows: PickedSection[] = [
    ...(offerNew ? [offerNew] : []),
    ...visible.map((s) => ({ ...s, isNew: false })),
  ]

  function reset() {
    setQuery("")
    setPage(0)
    setActive(0)
  }

  function pick(s: PickedSection) {
    setOpen(false)
    reset()
    if (s.key !== current || s.isNew) onPick(s)
  }

  function turn(to: number) {
    setPage(Math.max(0, Math.min(pages - 1, to)))
    setActive(0)
  }

  function keyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault()
        if (active < rows.length - 1) setActive(active + 1)
        else if (at < pages - 1) turn(at + 1)
        return
      case "ArrowUp":
        e.preventDefault()
        if (active > 0) setActive(active - 1)
        else if (at > 0) {
          turn(at - 1)
          setActive(PAGE - 1)
        }
        return
      case "PageDown":
        e.preventDefault()
        turn(at + 1)
        return
      case "PageUp":
        e.preventDefault()
        turn(at - 1)
        return
      case "Enter":
        e.preventDefault()
        if (rows[active]) pick(rows[active])
        return
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) reset()
      }}
    >
      <PopoverTrigger render={trigger} />
      <PopoverContent align="end" className="w-72 gap-2 p-2">
        <p className="truncate px-1 pt-0.5 text-xs text-muted-foreground">
          Move <span className="font-medium text-foreground">{item}</span> to
        </p>
        <div className="relative">
          <MagnifyingGlassIcon
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setPage(0)
              setActive(0)
            }}
            onKeyDown={keyDown}
            maxLength={40}
            placeholder="Find or add an aisle"
            role="combobox"
            aria-label="Find or add an aisle"
            aria-expanded
            aria-controls={`${id}-list`}
            aria-activedescendant={rows[active] ? `${id}-${active}` : undefined}
            autoComplete="off"
            autoCapitalize="sentences"
            spellCheck={false}
            className="h-10 w-full rounded-lg border border-input bg-background pr-2 pl-8 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 sm:h-9 sm:text-sm dark:bg-input/30"
          />
        </div>

        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label="Aisles"
          className="grid"
        >
          {rows.map((s, i) => (
            <li
              key={`${s.isNew ? "new" : "aisle"}-${s.key}`}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              onPointerMove={() => setActive(i)}
              onClick={() => pick(s)}
              className={cn(
                "flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 text-base select-none sm:min-h-9 sm:text-sm",
                i === active
                  ? "bg-accent text-accent-foreground"
                  : "active:bg-accent/70"
              )}
            >
              {s.isNew ? (
                <>
                  <PlusIcon
                    aria-hidden
                    className="size-4 shrink-0 text-primary"
                  />
                  <span className="min-w-0 flex-1 truncate">
                    Add aisle{" "}
                    <span className="font-medium">&ldquo;{s.label}&rdquo;</span>
                  </span>
                </>
              ) : (
                <>
                  <span className="min-w-0 flex-1 truncate">{s.label}</span>
                  {s.key === current && (
                    <CheckIcon
                      aria-label="Current aisle"
                      className="size-4 shrink-0 text-primary"
                    />
                  )}
                </>
              )}
            </li>
          ))}
          {rows.length === 0 && (
            <li className="px-2 py-3 text-sm text-muted-foreground">
              Type a name with a letter or number in it.
            </li>
          )}
        </ul>

        {pages > 1 && (
          <div className="flex items-center justify-between gap-2 border-t pt-2 pl-1">
            <span className="text-xs text-muted-foreground tabular-nums">
              {at * PAGE + 1}–{Math.min(matches.length, at * PAGE + PAGE)} of{" "}
              {matches.length}
            </span>
            <div className="flex gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Previous aisles"
                disabled={at === 0}
                onClick={() => turn(at - 1)}
              >
                <CaretLeftIcon />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="More aisles"
                disabled={at >= pages - 1}
                onClick={() => turn(at + 1)}
              >
                <CaretRightIcon />
              </Button>
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

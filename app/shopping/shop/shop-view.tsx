"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { CheckIcon, MagnifyingGlassIcon, PlusIcon, ShoppingCartIcon, SunIcon, XIcon } from "@phosphor-icons/react"
import { toast } from "sonner"

import { Meter } from "@/components/meter"
import { Button } from "@/components/ui/button"
import { useWakeLock } from "@/hooks/use-wake-lock"
import type { ShoppingItem } from "@/lib/db/schema"
import { bySection, searchList, type Section } from "@/lib/groceries"
import { cn } from "@/lib/utils"

import { clearTickedItems } from "../actions"
import { useList } from "../use-list"

/** How often the list is fetched again while the view is open, for what the other one adds. */
const REFRESH_MS = 30_000

const HEADING = "text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase"

const tidy = (s: string) => s.replace(/\s+/g, " ").trim()
const capitalise = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

/**
 * The list in the shop: full screen over the rest of the app, with only what's needed in an
 * aisle. Find a thing by typing, or narrow to one aisle; tap to put it in the trolley. The
 * screen stays on while it's open, and the list keeps up with what the other one adds.
 */
export function ShopView({ items, sections }: { items: ShoppingItem[]; sections: Section[] }) {
  const { shown, toGet, ticked, aisles, add, tick } = useList(items, sections)
  const [query, setQuery] = useState("")
  const [aisle, setAisle] = useState<string | null>(null)
  const [finishing, startFinishing] = useTransition()
  const search = useRef<HTMLInputElement>(null)
  const router = useRouter()
  const screen = useWakeLock()

  // The view stays open for the whole shop: fetch the list again now and then, and on coming back to it.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") router.refresh()
    }
    const timer = setInterval(refresh, REFRESH_MS)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [router])

  const q = tidy(query)
  const total = shown.length
  const groups = bySection(toGet, aisles)
  // an aisle that's finished falls back to the whole list
  const chosen = !q && groups.some((g) => g.section === aisle) ? aisle : null
  const left = q ? bySection(searchList(toGet, q), aisles) : groups.filter((g) => chosen === null || g.section === chosen)
  const inTrolley = q
    ? searchList(ticked, q)
    : chosen === null
      ? ticked
      : (bySection(ticked, aisles).find((g) => g.section === chosen)?.items ?? [])
  const found = left.length > 0 || inTrolley.length > 0
  // something typed that isn't on the list can go on it from here
  const offerAdd = q.length > 0 && q.length <= 80 && !found

  /** One aisle, or all of them: either way the search is put down. */
  function pick(section: string | null) {
    setAisle(section)
    setQuery("")
  }

  function addTyped() {
    const name = capitalise(q)
    add([{ name }], `Added ${name}`)
    setQuery("")
  }

  function finish() {
    startFinishing(async () => {
      try {
        const res = await clearTickedItems()
        if (!res.ok) return void toast.error(res.error)
        toast.success("Trolley cleared")
        router.push("/shopping")
      } catch {
        toast.error("Couldn't reach the server. Try again.")
      }
    })
  }

  const row = (i: ShoppingItem) => <Row key={i.id} item={i} onTick={(c) => tick(i, c)} />

  return (
    <div className="fixed inset-0 z-40 flex flex-col overflow-y-auto overscroll-contain bg-background">
      <header className="sticky top-0 z-10 border-b bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur supports-backdrop-filter:bg-background/85">
        <div className="mx-auto grid w-full max-w-2xl gap-3 px-3 pt-3 pb-3 sm:px-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="font-heading text-xl leading-tight font-semibold tracking-[-0.01em]">In the shop</h1>
              <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground tabular-nums">
                {total > 0 && (
                  <span>
                    {ticked.length} of {total} in the trolley
                  </span>
                )}
                {screen === "on" && (
                  <span className="flex items-center gap-1">
                    {total > 0 && <span aria-hidden>·</span>}
                    <SunIcon aria-hidden className="size-3.5" />
                    Screen stays on
                  </span>
                )}
              </p>
            </div>
            <Button variant="outline" className="h-10 shrink-0 px-4" nativeButton={false} render={<Link href="/shopping" />}>
              Done
            </Button>
          </div>

          {total > 0 && (
            <Meter
              value={ticked.length}
              max={total}
              tone="positive"
              label={`${ticked.length} of ${total} in the trolley`}
            />
          )}

          {total > 0 && (
            <div className="relative">
              <MagnifyingGlassIcon
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground"
              />
              <input
                ref={search}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setQuery("")
                  // Search on the keyboard puts it away, so what was found has the screen
                  if (e.key === "Enter") e.currentTarget.blur()
                }}
                placeholder="Find on the list"
                aria-label="Find on the list"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className="h-12 w-full rounded-xl border border-input bg-background pr-12 pl-11 text-base shadow-xs transition-[border-color,box-shadow] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 dark:bg-input/30"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear the search"
                  onClick={() => {
                    setQuery("")
                    search.current?.focus()
                  }}
                  className="absolute top-1/2 right-1.5 flex size-9 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <XIcon className="size-4" weight="bold" />
                </button>
              )}
            </div>
          )}

          {groups.length > 1 && (
            <div
              role="group"
              aria-label="Show one aisle"
              className="-mx-3 flex gap-2 overflow-x-auto px-3 [scrollbar-width:none] sm:-mx-4 sm:px-4 [&::-webkit-scrollbar]:hidden"
            >
              <Chip label="All" count={toGet.length} pressed={chosen === null && !q} onPress={() => pick(null)} />
              {groups.map((g) => (
                <Chip
                  key={g.section}
                  label={g.label}
                  count={g.items.length}
                  pressed={chosen === g.section}
                  onPress={() => pick(g.section)}
                />
              ))}
            </div>
          )}
        </div>
      </header>

      <div className="mx-auto grid w-full max-w-2xl flex-1 content-start gap-5 px-3 pt-4 pb-[calc(2rem+env(safe-area-inset-bottom))] sm:px-4">
        {total === 0 && (
          <div className="grid justify-items-center gap-3 py-12 text-center">
            <ShoppingCartIcon aria-hidden className="size-10 text-muted-foreground" />
            <p className="text-base text-muted-foreground">Nothing on the list yet.</p>
            <Button variant="outline" size="lg" nativeButton={false} render={<Link href="/shopping" />}>
              Back to the list
            </Button>
          </div>
        )}

        {!q && toGet.length === 0 && ticked.length > 0 && (
          <div className="grid justify-items-center gap-3 py-8 text-center">
            <span className="flex size-14 items-center justify-center rounded-full bg-positive/10 text-positive">
              <CheckIcon aria-hidden weight="bold" className="size-7" />
            </span>
            <div>
              <p className="font-heading text-xl font-semibold">Got everything</p>
              <p className="text-sm text-muted-foreground tabular-nums">
                {ticked.length} thing{ticked.length === 1 ? "" : "s"} in the trolley.
              </p>
            </div>
            <Button size="lg" className="h-12 px-5 text-base" disabled={finishing} onClick={finish}>
              {finishing ? "Clearing…" : "Clear the trolley and finish"}
            </Button>
          </div>
        )}

        {q && !found && (
          <p className="pt-4 text-center text-base text-pretty text-muted-foreground">
            Nothing on the list matches “{q}”.
          </p>
        )}

        {left.map((g) => (
          <section key={g.section} aria-label={g.label} className="grid gap-1">
            <h2 className={HEADING}>{g.label}</h2>
            <ul className="-mx-2 grid">{g.items.map(row)}</ul>
          </section>
        ))}

        {offerAdd && (
          <Button variant="outline" className="h-12 justify-start gap-2 rounded-xl px-3.5 text-base" onClick={addTyped}>
            <PlusIcon aria-hidden weight="bold" className="size-4 shrink-0 text-primary" />
            <span className="truncate">Add “{capitalise(q)}” to the list</span>
          </Button>
        )}

        {inTrolley.length > 0 && (
          <section aria-label="In the trolley" className={cn("grid gap-1", left.length > 0 && "border-t pt-4")}>
            <h2 className={cn(HEADING, "tabular-nums")}>In the trolley · {inTrolley.length}</h2>
            <ul className="-mx-2 grid">{inTrolley.map(row)}</ul>
          </section>
        )}

        {screen === "off" && (
          <p className="text-center text-xs text-pretty text-muted-foreground">
            This phone or browser didn’t let Cascadale keep the screen on, so it may dim as usual. Low power mode can
            do that.
          </p>
        )}
      </div>
    </div>
  )
}

/** An aisle to narrow the list to, with how many things are left in it. */
function Chip({
  label,
  count,
  pressed,
  onPress,
}: {
  label: string
  count: number
  pressed: boolean
  onPress: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onPress}
      className={cn(
        "flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
        pressed
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-background text-foreground hover:bg-muted active:bg-muted dark:border-input dark:bg-input/30"
      )}
    >
      {label}
      <span className={cn("text-xs tabular-nums", pressed ? "text-primary-foreground/80" : "text-muted-foreground")}>
        {count}
      </span>
    </button>
  )
}

/** One thing, sized for a thumb: the whole row puts it in the trolley, or takes it back out. */
function Row({ item: i, onTick }: { item: ShoppingItem; onTick: (checked: boolean) => void }) {
  const done = i.checkedAt !== null
  const saving = i.id < 0
  return (
    <li>
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        disabled={saving}
        onClick={() => onTick(!done)}
        className="flex min-h-14 w-full items-center gap-3.5 rounded-xl px-2 py-2.5 text-left transition-colors outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring active:bg-muted disabled:opacity-60"
      >
        <span
          aria-hidden
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-full border-2 transition-colors",
            done ? "border-primary bg-primary text-primary-foreground" : "border-input"
          )}
        >
          {done && <CheckIcon weight="bold" className="size-4" />}
        </span>
        <span className="grid min-w-0">
          <span className={cn("text-lg leading-snug text-pretty", done && "text-muted-foreground line-through")}>
            {i.quantity && <span className="font-medium tabular-nums">{i.quantity} </span>}
            {i.name}
          </span>
          {i.note && <span className="text-sm text-pretty text-muted-foreground">{i.note}</span>}
        </span>
      </button>
    </li>
  )
}

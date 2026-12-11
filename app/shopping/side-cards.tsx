"use client"

import { useOptimistic, useTransition } from "react"
import { CheckIcon, ClockIcon, PlusIcon } from "@phosphor-icons/react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import type { Suggestion, UseSoon } from "@/lib/groceries"
import { SOON_DAYS } from "@/lib/groceries"
import { cn } from "@/lib/utils"

import { addToList, setUsed } from "./actions"

const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"

/** Run an action behind an optimistic change, saying so when it fails. */
function useSaving<T>(initial: T[], drop: (rows: T[], key: string) => T[]) {
  const [shown, remove] = useOptimistic(initial, drop)
  const [, startTransition] = useTransition()
  const save = (key: string, act: () => Promise<{ ok: boolean; error?: string }>, success: string) =>
    startTransition(async () => {
      remove(key)
      try {
        const res = await act()
        if (res.ok) toast.success(success)
        else toast.error(res.error)
      } catch {
        toast.error("Couldn't reach the server. Try again.")
      }
    })
  return { shown, save }
}

/** What the receipts show the household rebuys and is due for, one tap to put on the list. */
export function Suggestions({ suggestions }: { suggestions: Suggestion[] }) {
  const { shown, save } = useSaving(suggestions, (rows, product: string) => rows.filter((s) => s.product !== product))
  if (shown.length === 0) return null
  return (
    <Card className={TIGHT} size="sm">
      <CardHeader>
        <CardTitle>Usually due</CardTitle>
        <CardDescription>From your receipts: things you buy regularly and haven&apos;t for a while.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="-mx-2 grid">
          {shown.map((s) => (
            <li key={s.product}>
              <button
                type="button"
                onClick={() =>
                  save(s.product, () => addToList([{ name: s.product, section: s.section }]), `Added ${s.product}`)
                }
                className="group flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left transition-colors outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="grid min-w-0">
                  <span className="truncate font-medium first-letter:uppercase">{s.product}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    About every {s.everyDays} day{s.everyDays === 1 ? "" : "s"} · last {s.daysSince} days ago
                  </span>
                </span>
                <PlusIcon aria-label="Add to the list" className="size-4 shrink-0 text-primary" />
              </button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

/**
 * Perishables from the receipts, soonest first, by Claude's estimate of a typical shelf life.
 * The dates are only an indication, said once under the title. "Used" takes one off; the rest
 * drop off on their own after their date.
 */
export function UseSoonList({ items, note, locale }: { items: UseSoon[]; note: string; locale: string }) {
  const { shown, save } = useSaving(items, (rows, id: string) => rows.filter((i) => String(i.id) !== id))
  if (shown.length === 0) return null
  const day = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number)
    return new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short" }).format(new Date(y, m - 1, d))
  }
  return (
    <Card className={TIGHT} size="sm">
      <CardHeader>
        <CardTitle>Use soon</CardTitle>
        <CardDescription className="text-pretty">{note}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="-mx-2 grid">
          {shown.map((i) => {
            const soon = i.daysLeft <= SOON_DAYS
            return (
              <li key={i.id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5">
                <span className="grid min-w-0">
                  <span className="truncate font-medium">{i.name}</span>
                  <span
                    className={cn(
                      "flex items-center gap-1 text-xs tabular-nums",
                      soon ? "font-medium text-warning" : "text-muted-foreground"
                    )}
                  >
                    <ClockIcon aria-hidden className="size-3.5" />
                    {i.daysLeft === 0 ? "Today, roughly" : `By about ${day(i.useBy)}`}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="shrink-0 text-muted-foreground"
                  onClick={() => save(String(i.id), () => setUsed(i.id, true), `${i.name}: used`)}
                >
                  <CheckIcon aria-hidden />
                  Used
                </Button>
              </li>
            )
          })}
        </ul>
      </CardContent>
    </Card>
  )
}

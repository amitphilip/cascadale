"use client"

import { useOptimistic, useTransition } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"

export type HomeView = "mine" | "family"

/**
 * Switches Home between the family's view (the household's month) and your own (your pay,
 * what needs you). Home opens on the family's; yours rides in the URL as ?view=mine.
 */
export function ViewPicker({ value, name, inbox }: { value: HomeView; name: string; /** what's waiting on you */ inbox: number }) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const [, startTransition] = useTransition()
  // the tab moves on the tap, before the other view has loaded
  const [shown, setShown] = useOptimistic(value)

  function change(v: HomeView) {
    const next = new URLSearchParams(params)
    if (v === "mine") next.set("view", "mine")
    else next.delete("view")
    const query = next.toString()
    startTransition(() => {
      setShown(v)
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
    })
  }

  return (
    <Tabs value={shown} onValueChange={(v) => change(v as HomeView)} className="w-full sm:w-auto">
      <TabsList aria-label="Whose view" className="w-full group-data-horizontal/tabs:h-10 sm:w-fit sm:group-data-horizontal/tabs:h-9">
        <TabsTrigger value="family" className="sm:px-4">
          Family
        </TabsTrigger>
        <TabsTrigger value="mine" className="sm:px-4">
          <span className="truncate">{name}</span>
          {inbox > 0 && (
            <span
              className="min-w-5 rounded-full bg-primary px-1.5 text-center text-xs leading-5 font-semibold text-primary-foreground tabular-nums"
              title="Waiting on you"
            >
              {inbox > 99 ? "99+" : inbox}
            </span>
          )}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  )
}

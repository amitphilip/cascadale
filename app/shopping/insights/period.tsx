"use client"

import { usePathname, useRouter, useSearchParams } from "next/navigation"

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"

/** How far back Insights looks: the last 3, 6 or 12 months (the first choice is the default). */
export function InsightsPeriod({ months, choices }: { months: number; choices: readonly number[] }) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()

  function change(v: string) {
    const next = new URLSearchParams(params)
    if (v === String(choices[0])) next.delete("months")
    else next.set("months", v)
    const query = next.toString()
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
  }

  return (
    <Tabs value={String(months)} onValueChange={(v) => change(String(v))} className="w-full sm:w-auto">
      <TabsList aria-label="How far back to look" className="w-full sm:w-fit">
        {choices.map((m) => (
          <TabsTrigger key={m} value={String(m)}>
            {m} months
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}

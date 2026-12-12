"use client"

import { useEffect, useState } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

const ALL = "all"

/** Search the receipts by store or item, and narrow them to a month. */
export function ReceiptFilters({ months }: { months: { value: string; label: string }[] }) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const [q, setQ] = useState(params.get("q") ?? "")

  function update(key: string, value: string | null) {
    const next = new URLSearchParams(params)
    if (value === null || value === "" || value === ALL) next.delete(key)
    else next.set(key, value)
    next.delete("page")
    router.replace(`${pathname}?${next}`, { scroll: false })
  }

  // Debounced search
  useEffect(() => {
    if (q === (params.get("q") ?? "")) return
    const t = setTimeout(() => update("q", q.trim()), 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  const monthItems = [{ value: ALL, label: "All time" }, ...months]
  const hasFilters = ["month", "q"].some((k) => params.get(k))

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <div className="relative w-full sm:w-64">
        <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search stores and items"
          className="pl-8"
          aria-label="Search stores and items"
        />
      </div>
      <Select items={monthItems} value={params.get("month") ?? ALL} onValueChange={(v) => update("month", v as string)}>
        <SelectTrigger aria-label="Month" className="w-full sm:w-fit">
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false} className="max-h-80">
          {monthItems.map((m) => (
            <SelectItem key={m.value} value={m.value}>
              {m.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {hasFilters && (
        <Button
          variant="ghost"
          className="self-start sm:self-auto"
          onClick={() => {
            setQ("")
            router.replace(pathname, { scroll: false })
          }}
        >
          <XIcon data-icon="inline-start" />
          Clear
        </Button>
      )}
    </div>
  )
}

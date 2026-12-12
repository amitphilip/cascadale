import type { Metadata } from "next"
import Link from "next/link"

import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { formatMoney, formatMonth } from "@/lib/format"
import { getSections, loadReceipts } from "@/lib/groceries-data"
import { getMoneyFormat } from "@/lib/queries"
import { waitingPhotosWithLinks } from "@/lib/receipt-photos"

import { SnapReceipt, WaitingPhotos } from "../receipt-photos"
import { ReceiptFilters } from "./filters"
import { ReceiptCard } from "./receipt-card"

export const metadata: Metadata = { title: "Receipts" }

const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"

type SearchParams = Promise<Record<string, string | string[] | undefined>>

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)
const receipts = (n: number) => `${n} receipt${n === 1 ? "" : "s"}`

/**
 * Every receipt saved through Claude, newest first and by month: searched by store or item,
 * narrowed to a month, a page at a time. What they add up to is on Insights.
 */
export default async function ReceiptsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams
  const filters = { month: one(sp.month), q: one(sp.q)?.trim() || undefined, page: Number(one(sp.page)) || 1 }
  const [archive, fmt, photos, sections] = await Promise.all([
    loadReceipts(filters),
    getMoneyFormat(),
    waitingPhotosWithLinks(),
    getSections(),
  ])
  const filtered = Boolean(filters.q || (filters.month && archive.months.includes(filters.month)))

  const pageHref = (page: number) => {
    const p = new URLSearchParams()
    if (filters.month) p.set("month", filters.month)
    if (filters.q) p.set("q", filters.q)
    if (page > 1) p.set("page", String(page))
    const query = p.toString()
    return query ? `/shopping/receipts?${query}` : "/shopping/receipts"
  }

  return (
    <>
      <PageHeader
        title="Receipts"
        description={
          archive.all.count === 0
            ? "Snap a receipt and Claude reads it and saves it here."
            : `${receipts(archive.all.count)} saved, ${formatMoney(archive.all.spent, fmt)} in all.`
        }
      >
        <SnapReceipt className="max-sm:w-full" />
      </PageHeader>

      {photos.length > 0 && (
        <div className="max-w-md">
          <WaitingPhotos photos={photos} />
        </div>
      )}

      {archive.all.count === 0 ? (
        <Card className={TIGHT}>
          <CardContent className="grid gap-2 text-sm text-pretty text-muted-foreground">
            <p>
              No receipts yet, and that&apos;s fine: the shopping list works without them. When you snap one, Claude
              reads every line, works out the aisle and roughly how long fresh food keeps, matches it to the bank
              payment, and ticks off what you bought.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          <ReceiptFilters
            months={archive.months.map((m) => ({ value: m, label: formatMonth(m, fmt.locale) }))}
          />

          {filtered && archive.matched.count > 0 && (
            <p className="text-sm text-muted-foreground tabular-nums">
              {receipts(archive.matched.count)}, {formatMoney(archive.matched.spent, fmt)}
            </p>
          )}

          {archive.matched.count === 0 ? (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
              No receipts match.
              <Button variant="link" size="sm" className="h-auto p-0" nativeButton={false} render={<Link href="/shopping/receipts" />}>
                Clear
              </Button>
            </p>
          ) : (
            archive.groups.map((g) => (
              <section key={g.month} aria-label={formatMonth(g.month, fmt.locale)} className="grid gap-3">
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="font-heading text-lg font-semibold">{formatMonth(g.month, fmt.locale)}</h2>
                  <span className="text-sm text-muted-foreground tabular-nums">
                    {receipts(g.count)} · {formatMoney(g.spent, fmt)}
                  </span>
                </div>
                <div className="grid items-start gap-4 md:grid-cols-2">
                  {g.receipts.map((r) => (
                    <ReceiptCard key={r.id} receipt={r} sections={sections} fmt={fmt} />
                  ))}
                </div>
              </section>
            ))
          )}

          {archive.pageCount > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm sm:justify-end">
              <span className="text-muted-foreground">
                Page {archive.page} of {archive.pageCount}
              </span>
              {archive.page <= 1 ? (
                <Button variant="outline" size="sm" disabled>
                  Previous
                </Button>
              ) : (
                <Button variant="outline" size="sm" nativeButton={false} render={<Link href={pageHref(archive.page - 1)} />}>
                  Previous
                </Button>
              )}
              {archive.page >= archive.pageCount ? (
                <Button variant="outline" size="sm" disabled>
                  Next
                </Button>
              ) : (
                <Button variant="outline" size="sm" nativeButton={false} render={<Link href={pageHref(archive.page + 1)} />}>
                  Next
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </>
  )
}

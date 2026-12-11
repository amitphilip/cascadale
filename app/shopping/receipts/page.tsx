import type { Metadata } from "next"
import { CameraIcon, LeafIcon } from "@phosphor-icons/react/ssr"

import { Meter } from "@/components/meter"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { formatDate, formatMoney, type MoneyFormat } from "@/lib/format"
import { bySection, SECTION_LABELS } from "@/lib/groceries"
import { loadGroceryReport, type GroceryReport } from "@/lib/groceries-data"
import { getSettings } from "@/lib/queries"
import { cn } from "@/lib/utils"

import { DeleteReceipt } from "./delete-receipt"

export const metadata: Metadata = { title: "Receipts" }

const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"

const MONTHS = 3

const RECEIPT_WITH_CLAUDE = `https://claude.ai/new?q=${encodeURIComponent(
  "Here's a photo of our grocery receipt. Save it to Cascadale and tell me what it shows."
)}`

/**
 * What the grocery receipts saved through Claude show over the last three months: spend by
 * aisle, what costs the most, prices that have moved, and each receipt with its lines.
 */
export default async function ReceiptsPage() {
  const [report, fmt] = await Promise.all([loadGroceryReport(MONTHS), getSettings()])
  const pct = new Intl.NumberFormat(fmt.locale, { style: "percent", maximumFractionDigits: 0, signDisplay: "always" })

  return (
    <>
      <PageHeader
        title="Receipts"
        description={
          report.receiptCount === 0
            ? "Share a photo of a grocery receipt with Claude and it's read and saved here."
            : `${report.receiptCount} receipt${report.receiptCount === 1 ? "" : "s"} in the last ${MONTHS} months, ${formatMoney(report.spent, fmt)} in all. Only as complete as the receipts you share.`
        }
      >
        <Button
          variant="outline"
          className="max-sm:w-full"
          nativeButton={false}
          render={<a href={RECEIPT_WITH_CLAUDE} target="_blank" rel="noopener noreferrer" />}
        >
          <CameraIcon aria-hidden />
          Add a receipt with Claude
        </Button>
      </PageHeader>

      {report.receiptCount === 0 ? (
        <Card className={TIGHT}>
          <CardContent className="grid gap-2 text-sm text-pretty text-muted-foreground">
            <p>
              No receipts yet, and that&apos;s fine: the shopping list works without them. When you share one, Claude
              reads every line, works out the aisle and roughly how long fresh food keeps, matches it to the bank
              payment, and ticks off what you bought.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid items-start gap-6 md:grid-cols-2 xl:grid-cols-3">
            <SectionSpend report={report} fmt={fmt} />

            <Card className={TIGHT}>
              <CardHeader>
                <CardTitle>Costs the most</CardTitle>
                <CardDescription>By product, over the receipts saved.</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="-mx-2 grid">
                  {report.topProducts.map((p) => (
                    <li key={p.product} className="flex items-baseline justify-between gap-3 rounded-lg px-2 py-1.5 odd:bg-muted/40">
                      <span className="min-w-0 truncate first-letter:uppercase">{p.product}</span>
                      <span className="shrink-0 text-sm tabular-nums">
                        <span className="text-muted-foreground">{p.times}× · </span>
                        <span className="font-semibold">{formatMoney(p.spent, fmt)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>

            <Card className={TIGHT}>
              <CardHeader>
                <CardTitle>Prices that moved</CardTitle>
                <CardDescription>Price each, first time to last; specials skew it, so it&apos;s a guide.</CardDescription>
              </CardHeader>
              <CardContent>
                {report.priceChanges.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nothing has moved by 10% or more yet.</p>
                ) : (
                  <ul className="-mx-2 grid">
                    {report.priceChanges.map((c) => (
                      <li key={c.product} className="flex items-baseline justify-between gap-3 rounded-lg px-2 py-1.5 odd:bg-muted/40">
                        <span className="grid min-w-0">
                          <span className="truncate first-letter:uppercase">{c.product}</span>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {formatMoney(c.from.unitPrice, fmt)} → {formatMoney(c.to.unitPrice, fmt)}
                          </span>
                        </span>
                        <span
                          className={cn(
                            "shrink-0 text-sm font-semibold tabular-nums",
                            c.change > 0 ? "text-destructive" : "text-positive"
                          )}
                        >
                          {pct.format(c.change)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          <section aria-label="Receipts" className="grid gap-3">
            <h2 className="font-heading text-lg font-semibold">Each receipt</h2>
            <div className="grid items-start gap-4 md:grid-cols-2">
              {report.receipts.map((r) => (
                <ReceiptCard key={r.id} receipt={r} fmt={fmt} />
              ))}
            </div>
          </section>
        </>
      )}
    </>
  )
}

function SectionSpend({ report, fmt }: { report: GroceryReport; fmt: MoneyFormat }) {
  const top = report.bySection[0]?.spent ?? 0
  return (
    <Card className={TIGHT}>
      <CardHeader>
        <CardTitle>By aisle</CardTitle>
        <CardDescription>Where the receipts&apos; money went.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {report.bySection.map((s) => (
          <div key={s.section} className="grid gap-1">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span>{s.label}</span>
              <span className="font-semibold tabular-nums">{formatMoney(s.spent, fmt)}</span>
            </div>
            <Meter value={s.spent} max={top} label={`${s.label}: ${formatMoney(s.spent, fmt)}`} />
          </div>
        ))}
      </CardContent>
    </Card>
  )
}

function ReceiptCard({ receipt: r, fmt }: { receipt: GroceryReport["receipts"][number]; fmt: MoneyFormat }) {
  const groups = bySection(r.items)
  return (
    <Card className={TIGHT} size="sm">
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div className="grid min-w-0 gap-0.5">
            <CardTitle className="truncate">{r.store}</CardTitle>
            <CardDescription>
              {formatDate(r.purchasedOn, fmt.locale)} · {r.items.length} line{r.items.length === 1 ? "" : "s"}
            </CardDescription>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <span className="text-base font-semibold tabular-nums">{formatMoney(r.total, fmt)}</span>
            <DeleteReceipt id={r.id} store={r.store} />
          </div>
        </div>
        <div>
          {r.transactionId ? (
            <Badge variant="outline">Matched to the bank payment</Badge>
          ) : (
            <Badge variant="outline" className="text-muted-foreground">
              No bank payment matched
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent>
        <details className="group">
          <summary className="cursor-pointer text-sm font-medium text-primary select-none">Show the lines</summary>
          <div className="mt-3 grid gap-3">
            {groups.map((g) => (
              <div key={g.section} className="grid gap-1">
                <p className="text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                  {SECTION_LABELS[g.section]}
                </p>
                <ul className="grid gap-0.5">
                  {g.items.map((l) => (
                    <li key={l.id} className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate">
                          {l.quantity !== 1 && <span className="text-muted-foreground tabular-nums">{l.quantity}× </span>}
                          {l.name}
                        </span>
                        {l.perishable && l.shelfLifeDays && (
                          <span
                            className="flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground"
                            title="Claude's estimate of a typical shelf life; only an indication"
                          >
                            <LeafIcon aria-hidden className="size-3" />~{l.shelfLifeDays}d
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 tabular-nums">{formatMoney(l.price, fmt)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      </CardContent>
    </Card>
  )
}

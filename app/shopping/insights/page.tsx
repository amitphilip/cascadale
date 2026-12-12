import type { Metadata } from "next"
import Link from "next/link"

import { Meter } from "@/components/meter"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { formatMoney, type MoneyFormat } from "@/lib/format"
import { loadGroceryReport, type GroceryReport } from "@/lib/groceries-data"
import { getMoneyFormat } from "@/lib/queries"
import { cn } from "@/lib/utils"

import { InsightsPeriod } from "./period"

export const metadata: Metadata = { title: "Insights" }

const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"

/** How far back Insights can look, in months; the first is the default. */
const CHOICES = [3, 6, 12] as const

type SearchParams = Promise<Record<string, string | string[] | undefined>>

/**
 * What the receipts saved through Claude show over the last 3, 6 or 12 months: spend by aisle,
 * what costs the most, and prices that have moved. The receipts themselves are on Receipts.
 */
export default async function InsightsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams
  const asked = Number(Array.isArray(sp.months) ? sp.months[0] : sp.months)
  const months = CHOICES.find((m) => m === asked) ?? CHOICES[0]
  const [report, fmt] = await Promise.all([loadGroceryReport(months), getMoneyFormat()])
  const pct = new Intl.NumberFormat(fmt.locale, { style: "percent", maximumFractionDigits: 0, signDisplay: "always" })

  return (
    <>
      <PageHeader
        title="Insights"
        description={
          report.receiptCount === 0
            ? "What your receipts show, once there are some."
            : `${report.receiptCount} receipt${report.receiptCount === 1 ? "" : "s"} in the last ${months} months, ${formatMoney(report.spent, fmt)} in all. Only as complete as the receipts you share.`
        }
      >
        <InsightsPeriod months={months} choices={CHOICES} />
      </PageHeader>

      {report.receiptCount === 0 ? (
        <Card className={TIGHT}>
          <CardContent className="grid gap-2 text-sm text-pretty text-muted-foreground">
            <p>
              Nothing to show for the last {months} months yet. Once Claude has read a few receipts, this shows where
              the money goes by aisle, what costs the most, and which prices have moved.
            </p>
            <p>
              <Link href="/shopping/receipts" className="font-medium text-primary underline-offset-2 hover:underline">
                Go to Receipts
              </Link>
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

          <div>
            <Button variant="link" className="h-auto p-0" nativeButton={false} render={<Link href="/shopping/receipts" />}>
              See the receipts
            </Button>
          </div>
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

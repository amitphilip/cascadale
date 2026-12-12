import type { Metadata } from "next"
import Link from "next/link"

import { TIGHT, payPoint } from "../../pay-card"
import { PayLinesChart, type PayLineKey } from "@/components/charts"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { chartLines, payLines } from "@/lib/allocation-history"
import { formatMoney } from "@/lib/format"
import { loadAllocationHistory } from "@/lib/planning/allocations"
import { getMembers } from "@/lib/planning/data"
import { getMoneyFormat } from "@/lib/queries"
import { cn } from "@/lib/utils"

export const metadata: Metadata = { title: "Pay after pay" }

/** A year of fortnightly pays. */
const PAYS = 26

/**
 * A member's allocation pay after pay as lines: one for each line of it (the largest eight,
 * the rest added together), turned on and off from the chart's key, or the total with how
 * much of it went. Under it, the same figures as a table: every line by pay.
 */
export default async function PayChartPage({ searchParams }: { searchParams: Promise<{ member?: string }> }) {
  const { member } = await searchParams
  const [{ members, you }, fmt] = await Promise.all([getMembers(), getMoneyFormat()])
  const chosen = members.find((m) => m.id === member)?.id ?? you
  const history = await loadAllocationHistory(chosen, PAYS).catch(() => null)
  const mine = chosen === you
  const whose = mine ? "" : `?member=${chosen}`

  const { pays, lines } = payLines(history?.pays ?? [])
  const { shown, rest, folded } = chartLines(lines)
  const keys: PayLineKey[] = [
    ...shown.map((l, i) => ({ id: `s${i}`, title: l.title, color: `var(--series-${i + 1})` })),
    ...(rest ? [{ id: "rest", title: rest.title, color: "var(--muted-foreground)" }] : []),
  ]
  const points = pays.map((p, i) => ({
    ...payPoint(p, history?.currentStart ?? null, fmt.locale),
    ...Object.fromEntries(shown.map((l, j) => [`s${j}`, l.amounts[i]])),
    ...(rest ? { rest: rest.amounts[i] } : null),
  }))
  const colorOf = new Map(shown.map((l, i) => [l.key, `var(--series-${i + 1})`]))
  // the table reads newest pay first, the largest line at the top
  const latest = (amounts: (number | null)[]) => amounts.findLast((a) => a !== null) ?? 0
  const rows = [...lines].sort((a, b) => latest(b.amounts) - latest(a.amounts))
  const cols = points.map((p, i) => ({ p, i })).reverse()
  const withAmounts = points.filter((p) => p.allocated !== null).length

  return (
    <>
      <PageHeader
        title="Pay after pay"
        description={`How each line of ${mine ? "your" : `${history?.member ?? "their"}'s`} allocation has moved from one pay to the next. Switch to the total, or turn lines on and off.`}
      >
        <Button
          variant="outline"
          className="max-sm:w-full"
          nativeButton={false}
          render={<Link href={`/pays/history${whose}`} />}
        >
          Back to pay by pay
        </Button>
      </PageHeader>

      {members.length > 1 && (
        <nav aria-label="Whose pays" className="flex flex-wrap gap-2">
          {members.map((m) => (
            <Button
              key={m.id}
              size="sm"
              variant={m.id === chosen ? "default" : "outline"}
              nativeButton={false}
              render={<Link href={m.id === you ? "/pays/history/chart" : `/pays/history/chart?member=${m.id}`} />}
            >
              {m.id === you ? "You" : m.name}
            </Button>
          ))}
        </nav>
      )}

      {lines.length === 0 ? (
        <Card className={TIGHT}>
          <CardContent className="text-sm text-muted-foreground">
            No pays with an allocation yet. Once one is agreed, its lines show here pay after pay.
          </CardContent>
        </Card>
      ) : (
        <>
          <Card className={TIGHT}>
            <CardHeader>
              <CardTitle>Each pay&rsquo;s allocation</CardTitle>
              <CardDescription>
                {withAmounts < 2
                  ? "One pay so far. The lines start once a second pay has an allocation."
                  : `${withAmounts} pays, oldest on the left.${folded > 0 ? ` The ${folded} smallest lines are added together; the table has each one.` : ""}`}
              </CardDescription>
            </CardHeader>
            {withAmounts >= 2 && (
              <CardContent>
                <PayLinesChart data={points} lines={keys} fmt={fmt} />
              </CardContent>
            )}
          </Card>

          <Card className={TIGHT}>
            <CardHeader>
              <CardTitle>Every line by pay</CardTitle>
              <CardDescription>
                What each pay allocated to each line, newest pay first. Older pays were saved with only their own
                lines, so a blank there isn&rsquo;t always a zero.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto overscroll-x-contain">
                <table className="w-full border-separate border-spacing-0 text-sm">
                  <thead>
                    <tr>
                      <th scope="col" className={cn(CELL, STICKY, "text-left font-medium text-muted-foreground")}>
                        Line
                      </th>
                      {cols.map(({ p }) => (
                        <th key={p.start} scope="col" className={cn(CELL, "text-right font-medium whitespace-nowrap")}>
                          <span className="grid">
                            <span>{p.label}</span>
                            <span className="text-xs font-normal text-muted-foreground">wk {p.week}</span>
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((l) => (
                      <tr key={l.key}>
                        <th scope="row" className={cn(CELL, STICKY, "max-w-56 text-left font-medium")}>
                          <span className="flex items-center gap-2">
                            {/* the line's colour on the chart; the smallest ones share one line there */}
                            <span
                              className="size-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: colorOf.get(l.key) ?? "var(--muted-foreground)" }}
                              aria-hidden
                            />
                            <span className="truncate">{l.title}</span>
                          </span>
                        </th>
                        {cols.map(({ p, i }) => (
                          <td key={p.start} className={cn(CELL, "text-right tabular-nums")}>
                            {l.amounts[i] === null ? (
                              <span className="text-muted-foreground">–</span>
                            ) : (
                              formatMoney(l.amounts[i]!, fmt)
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row" className={cn(CELL, STICKY, "border-b-0 text-left font-semibold")}>
                        Total
                      </th>
                      {cols.map(({ p }) => (
                        <td key={p.start} className={cn(CELL, "border-b-0 text-right font-semibold tabular-nums")}>
                          {p.allocated === null ? "–" : formatMoney(p.allocated, fmt)}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                </table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </>
  )
}

const CELL = "border-b border-border/70 px-3 py-2 first:pl-0 last:pr-0"
/** The line's name stays put while the pays scroll sideways. */
const STICKY = "sticky left-0 z-10 bg-card"

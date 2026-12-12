import Link from "next/link"
import { LeafIcon } from "@phosphor-icons/react/ssr"

import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { formatDate, formatMoney, type MoneyFormat } from "@/lib/format"
import { bySection, type Section } from "@/lib/groceries"
import type { ArchivedReceipt } from "@/lib/groceries-data"

import { DeleteReceipt } from "./delete-receipt"

const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"

/** The bank payment on the Transactions page: there's no filter by id, so its month and description. */
function paymentHref(t: NonNullable<ArchivedReceipt["transaction"]>) {
  return `/spending/transactions?${new URLSearchParams({ month: t.date.slice(0, 7), q: t.description })}`
}

/**
 * One receipt: store, day, total and the bank payment that paid for it, with its lines by aisle
 * behind "Show the lines" (open when a search found one of them).
 */
export function ReceiptCard({
  receipt: r,
  sections,
  fmt,
}: {
  receipt: ArchivedReceipt
  sections: Section[]
  fmt: MoneyFormat
}) {
  const groups = bySection(r.items, sections)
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
        {r.transaction ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <Link
              href={paymentHref(r.transaction)}
              className="min-w-0 truncate text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            >
              Paid {formatDate(r.transaction.date, fmt.locale)} · {r.transaction.description}
            </Link>
            {r.transaction.category && <Badge variant="outline">{r.transaction.category.name}</Badge>}
          </div>
        ) : (
          <div>
            <Badge variant="outline" className="text-muted-foreground">
              No bank payment matched
            </Badge>
          </div>
        )}
      </CardHeader>
      <CardContent>
        <details className="group" open={r.linesMatched}>
          <summary className="cursor-pointer text-sm font-medium text-primary select-none">Show the lines</summary>
          <div className="mt-3 grid gap-3">
            {groups.map((g) => (
              <div key={g.section} className="grid gap-1">
                <p className="text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                  {g.label}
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

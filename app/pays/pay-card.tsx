import { FlagIcon } from "@phosphor-icons/react/ssr"

import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import type { PayPoint } from "@/components/charts"
import { payAmounts, payWeek, type HistoryPay, type PayStatus } from "@/lib/allocation-history"
import { formatDate, formatMoney, noteText, type MoneyFormat } from "@/lib/format"
import { cn } from "@/lib/utils"

// One pay's allocation as it was saved: on Pay by pay as a card, and under This pay as a row
// that opens.

export const STATUS: Record<PayStatus, { label: string; variant: "positive" | "warning" | "secondary" | "outline" }> = {
  agreed: { label: "Agreed", variant: "positive" },
  open: { label: "This pay, not agreed yet", variant: "outline" },
  not_agreed: { label: "Not agreed: usual split applied", variant: "warning" },
  legacy: { label: "Earlier planner", variant: "secondary" },
}

/** Cards hold to a phone's width with less padding. */
export const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"

/** "Wed 9 Dec": a payday, short enough to head a row. */
export function payday(iso: string, locale: string) {
  const [y, m, d] = iso.split("-").map(Number)
  return new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short" }).format(new Date(y, m - 1, d))
}

/** A pay as a point on the pay charts: which pay it is, whether it was agreed, and what it came to. */
export function payPoint(pay: HistoryPay, currentStart: string | null, locale: string): PayPoint {
  const [y, m, d] = pay.cycleStart.split("-").map(Number)
  const { allocated, done } = payAmounts(pay)
  return {
    start: pay.cycleStart,
    label: new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(new Date(y, m - 1, d)),
    day: payday(pay.cycleStart, locale),
    week: payWeek(pay.cycleStart),
    status: pay.cycleStart === currentStart && pay.status === "agreed" ? "This pay, agreed" : STATUS[pay.status].label,
    allocated,
    gone: done,
  }
}

/** Where a pay sits on the page, so a link can land on it. */
export const payAnchor = (cycleStart: string) => `pay-${cycleStart}`

export function StatusBadge({ pay }: { pay: HistoryPay }) {
  const status = STATUS[pay.status]
  return (
    <Badge variant={status.variant}>
      {pay.flagged && <FlagIcon weight="fill" data-icon="inline-start" aria-hidden />}
      {status.label}
    </Badge>
  )
}

/** A pay on Pay by pay: which pay it is (payday and week), whether it was agreed, and what it held. */
export function PayCard({ pay, fmt, children }: { pay: HistoryPay; fmt: MoneyFormat; children?: React.ReactNode }) {
  const range = `${formatDate(pay.cycleStart, fmt.locale)} to ${formatDate(pay.cycleEnd, fmt.locale)}`
  return (
    <Card id={payAnchor(pay.cycleStart)} className={cn(TIGHT, "scroll-mt-24", pay.flagged && "ring-1 ring-warning/40")}>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <span>Pay of {payday(pay.cycleStart, fmt.locale)}</span>
          <Badge variant="secondary" className="tabular-nums">
            Week {payWeek(pay.cycleStart)}
          </Badge>
          <StatusBadge pay={pay} />
        </CardTitle>
        <CardDescription className="grid gap-0.5">
          <span>
            {range}
            {pay.pay?.amount != null && ` · ${pay.pay.name ?? "Pay"} ${formatMoney(pay.pay.amount, fmt)}`}
          </span>
          {pay.agreedAt && (
            <span>
              Agreed by {pay.agreedBy ?? "someone"} on {formatDate(pay.agreedAt.slice(0, 10), fmt.locale)}
            </span>
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {children && <div className="flex flex-wrap items-center gap-x-4 gap-y-2">{children}</div>}
        <PayBody pay={pay} fmt={fmt} />
      </CardContent>
    </Card>
  )
}

/** What a pay's allocation held: its summary, each line with why, and the totals. */
export function PayBody({ pay, fmt }: { pay: HistoryPay; fmt: MoneyFormat }) {
  return (
    <div className="grid gap-4">
      {pay.summary && <p className="text-sm text-pretty">{pay.summary}</p>}

      {pay.lines.length > 0 ? (
        <ul className="grid divide-y divide-border/70 text-sm">
          {pay.lines.map((l, i) => (
            <li key={`${l.key}-${i}`} className="grid gap-0.5 py-2">
              <span className="flex items-baseline justify-between gap-3">
                <span className="font-medium">{l.title}</span>
                <span className="shrink-0 tabular-nums">
                  {formatMoney(l.thisPay, fmt)}
                  {l.plan !== null && l.diff !== 0 && (
                    <span className={cn("ml-2 text-xs", (l.diff ?? 0) < 0 ? "text-warning" : "text-muted-foreground")}>
                      usually {formatMoney(l.plan, fmt)}
                    </span>
                  )}
                  {l.plan === null && l.planItemId === null && (
                    <span className="ml-2 text-xs text-muted-foreground">this pay only</span>
                  )}
                </span>
              </span>
              {l.reason && <span className="text-pretty text-muted-foreground">Why: {noteText(l.reason, fmt)}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          {pay.status === "not_agreed" || pay.status === "open"
            ? "Nothing agreed, so the usual split applies as it is."
            : "The usual split as it is, with nothing changed."}
        </p>
      )}

      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
        {pay.planTotal !== null && pay.planTotal > 0 && <Figure label="Usual split" value={formatMoney(pay.planTotal, fmt)} />}
        {pay.planTotal !== null && pay.planTotal > 0 && pay.allocationTotal !== null && (
          <Figure label="This pay" value={formatMoney(pay.allocationTotal, fmt)} />
        )}
        {pay.progress && (
          <>
            <Figure label="Allocated" value={formatMoney(sum(pay.progress.map((m) => m.planned)), fmt)} />
            <Figure label="Gone" value={formatMoney(sum(pay.progress.map((m) => m.done ?? 0)), fmt)} />
            <Figure label="Left" value={formatMoney(sum(pay.progress.map((m) => m.left)), fmt)} />
          </>
        )}
      </dl>
    </div>
  )
}

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  )
}

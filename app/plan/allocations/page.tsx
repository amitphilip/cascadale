import type { Metadata } from "next"
import Link from "next/link"
import { FlagIcon, TrendDownIcon, TrendUpIcon, PlusCircleIcon } from "@phosphor-icons/react/ssr"

import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import type { HistoryPay, PayStatus, Trend } from "@/lib/allocation-history"
import { formatDate, formatMoney, type MoneyFormat } from "@/lib/format"
import { getMembers } from "@/lib/planning/data"
import { loadAllocationHistory } from "@/lib/planning/allocations"
import { getSettings } from "@/lib/queries"
import { cn } from "@/lib/utils"

export const metadata: Metadata = { title: "Pay by pay" }

const STATUS: Record<PayStatus, { label: string; variant: "positive" | "warning" | "secondary" | "outline" }> = {
  agreed: { label: "Agreed", variant: "positive" },
  open: { label: "This pay, not agreed yet", variant: "outline" },
  not_agreed: { label: "Not agreed: plan applied", variant: "warning" },
  legacy: { label: "Earlier planner", variant: "secondary" },
}

const TREND_ICON: Record<Trend["kind"], typeof TrendDownIcon> = {
  below: TrendDownIcon,
  above: TrendUpIcon,
  outside: PlusCircleIcon,
}

/** Cards hold to a phone's width with less padding. */
const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"

const AGREE_WITH_CLAUDE = `https://claude.ai/new?q=${encodeURIComponent("Let's do my pay check-in on Cascadale.")}`

/**
 * Each pay's allocation against the plan, newest first: what was agreed and why, the pays
 * that passed with nothing agreed (flagged), and the lines that keep departing from the plan
 * the same way, each with the plan change worth making.
 */
export default async function AllocationsPage({ searchParams }: { searchParams: Promise<{ member?: string }> }) {
  const { member } = await searchParams
  const [{ members, you }, fmt] = await Promise.all([getMembers(), getSettings()])
  const chosen = members.find((m) => m.id === member)?.id ?? you
  const history = await loadAllocationHistory(chosen).catch(() => null)
  const mine = chosen === you

  return (
    <>
      <PageHeader
        title="Pay by pay"
        description={`${mine ? "Your" : `${history?.member ?? "Their"}'s`} allocation for each pay against the plan. A pay with nothing agreed gets the plan's moves and is flagged.`}
      >
        {mine && (
          <Button
            className="max-sm:w-full"
            nativeButton={false}
            render={<a href={AGREE_WITH_CLAUDE} target="_blank" rel="noopener noreferrer" />}
          >
            Do my pay check-in
          </Button>
        )}
      </PageHeader>

      {members.length > 1 && (
        <nav aria-label="Whose pays" className="flex flex-wrap gap-2">
          {members.map((m) => (
            <Button
              key={m.id}
              size="sm"
              variant={m.id === chosen ? "default" : "outline"}
              nativeButton={false}
              render={<Link href={m.id === you ? "/plan/allocations" : `/plan/allocations?member=${m.id}`} />}
            >
              {m.id === you ? "You" : m.name}
            </Button>
          ))}
        </nav>
      )}

      {!history || history.pays.length === 0 ? (
        <Card className={TIGHT}>
          <CardContent className="text-sm text-muted-foreground">
            No pays yet. Once a regular pay is set up and lands, each pay&rsquo;s allocation shows here.
          </CardContent>
        </Card>
      ) : (
        <>
          {history.trends.length > 0 && <Trends trends={history.trends} fmt={fmt} />}
          {history.flagged.length > 0 && (
            <p className="flex items-start gap-2 rounded-xl bg-warning/10 px-4 py-3 text-sm text-pretty">
              <FlagIcon weight="fill" className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
              <span>
                {history.flagged.length === 1 ? "One pay" : `${history.flagged.length} pays`} passed with nothing agreed, so
                the plan&rsquo;s moves applied. Raise {history.flagged.length === 1 ? "it" : "them"} at the next check-in.
              </span>
            </p>
          )}
          <div className="grid gap-4">
            {history.pays.map((p) => (
              <PayCard key={p.cycleStart} pay={p} fmt={fmt} />
            ))}
          </div>
        </>
      )}
    </>
  )
}

function Trends({ trends, fmt }: { trends: Trend[]; fmt: MoneyFormat }) {
  return (
    <Card className={TIGHT}>
      <CardHeader>
        <CardTitle>Against the plan, pay after pay</CardTitle>
        <CardDescription>
          Lines that have gone the same way three pays or more running. Worth putting in the plan, so it says what
          really happens.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-3">
          {trends.map((t) => {
            const Icon = TREND_ICON[t.kind]
            return (
              <li key={t.key} className="flex items-start gap-3">
                <Icon weight="duotone" className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
                <span className="grid gap-0.5">
                  <span className="font-medium">
                    {t.title}: {t.pays} pays running
                  </span>
                  <span className="text-sm text-muted-foreground tabular-nums">
                    {t.amounts.map((a) => formatMoney(a, fmt)).join(", ")}
                    {t.plan !== null && ` against ${formatMoney(t.plan, fmt)} in the plan`}
                  </span>
                  <span className="text-sm text-pretty">{t.suggestion}</span>
                </span>
              </li>
            )
          })}
        </ul>
      </CardContent>
    </Card>
  )
}

function PayCard({ pay, fmt }: { pay: HistoryPay; fmt: MoneyFormat }) {
  const status = STATUS[pay.status]
  const range = `${formatDate(pay.cycleStart, fmt.locale)} to ${formatDate(pay.cycleEnd, fmt.locale)}`
  return (
    <Card className={cn(TIGHT, pay.flagged && "ring-1 ring-warning/40")}>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <span>Pay of {formatDate(pay.cycleStart, fmt.locale)}</span>
          <Badge variant={status.variant}>
            {pay.flagged && <FlagIcon weight="fill" data-icon="inline-start" aria-hidden />}
            {status.label}
          </Badge>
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
        {pay.summary && <p className="text-sm text-pretty">{pay.summary}</p>}

        {pay.lines.length > 0 ? (
          <ul className="grid divide-y divide-border/70 text-sm">
            {pay.lines.map((l) => (
              <li key={l.key} className="grid gap-0.5 py-2">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="font-medium">{l.title}</span>
                  <span className="shrink-0 tabular-nums">
                    {formatMoney(l.thisPay, fmt)}
                    {l.plan !== null && l.diff !== 0 && (
                      <span className={cn("ml-2 text-xs", (l.diff ?? 0) < 0 ? "text-warning" : "text-muted-foreground")}>
                        plan {formatMoney(l.plan, fmt)}
                      </span>
                    )}
                    {l.plan === null && <span className="ml-2 text-xs text-muted-foreground">not in the plan</span>}
                  </span>
                </span>
                {l.reason && <span className="text-muted-foreground text-pretty">Why: {l.reason}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            {pay.status === "not_agreed" || pay.status === "open"
              ? "Nothing agreed, so the plan's moves apply as they are."
              : "The plan's moves as they are, with nothing changed."}
          </p>
        )}

        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
          {pay.planTotal !== null && <Figure label="Plan" value={formatMoney(pay.planTotal, fmt)} />}
          {pay.allocationTotal !== null && <Figure label="This pay" value={formatMoney(pay.allocationTotal, fmt)} />}
          {pay.progress && (
            <>
              <Figure label="Done" value={formatMoney(sum(pay.progress.map((m) => m.done ?? 0)), fmt)} />
              <Figure label="Left" value={formatMoney(sum(pay.progress.map((m) => m.left)), fmt)} />
            </>
          )}
        </dl>
      </CardContent>
    </Card>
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

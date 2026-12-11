import Link from "next/link"
import { CaretRightIcon } from "@phosphor-icons/react/ssr"

import { PayBody, StatusBadge, TIGHT, payPoint, payday } from "./pay-card"
import { PayByPayChart } from "@/components/charts"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { payAmounts, payWeek } from "@/lib/allocation-history"
import { formatMoney, type MoneyFormat } from "@/lib/format"
import { loadAllocationHistory } from "@/lib/planning/allocations"

/** Where This pay's cards link to for the pays before. */
export const EARLIER_PAYS = "earlier-pays"

/**
 * The pays before this one, for each member, under This pay: a chart of what each pay
 * allocated and how much of it went, then every earlier pay as a row (payday, week, whether it
 * was agreed) that opens to its lines and why. Each links on to its lines charted pay after pay.
 */
export async function EarlierPays({
  members,
  you,
  fmt,
}: {
  members: { id: string; name: string }[]
  you: string
  fmt: MoneyFormat
}) {
  const histories = await Promise.all(
    members.map(async (m) => ({ member: m, history: await loadAllocationHistory(m.id).catch(() => null) }))
  )
  const shown = histories.filter((h) => h.history && h.history.pays.length > 0)
  if (shown.length === 0) return null

  return (
    <section aria-label="Earlier pays" className="grid items-start gap-6 lg:grid-cols-2">
      {shown.map(({ member, history }) => (
        <MemberPays key={member.id} name={member.name} mine={member.id === you} history={history!} fmt={fmt} />
      ))}
    </section>
  )
}

function MemberPays({
  name,
  mine,
  history,
  fmt,
}: {
  name: string
  mine: boolean
  history: NonNullable<Awaited<ReturnType<typeof loadAllocationHistory>>>
  fmt: MoneyFormat
}) {
  const rows = history.pays.map((p) => ({ pay: p, ...payAmounts(p) }))
  // oldest first, this pay last
  const points = [...history.pays].reverse().map((p) => payPoint(p, history.currentStart, fmt.locale))
  const earlier = rows.filter((r) => r.pay.cycleStart !== history.currentStart)
  const whose = mine ? "" : `?member=${history.memberId}`
  const all = `/pays/history${whose}`
  const chart = `/pays/history/chart${whose}`

  return (
    <Card className={TIGHT}>
      <CardHeader>
        <CardTitle>{name}&rsquo;s earlier pays</CardTitle>
        <CardDescription>
          {earlier.length === 0
            ? "This is the first pay with an allocation. Each pay shows here once the next one lands."
            : "What each pay allocated and how much of it went, then each pay's own lines."}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {points.filter((p) => p.allocated !== null).length >= 2 && (
          <div className="grid gap-1">
            <PayByPayChart data={points} fmt={fmt} />
            {rows.some((r) => r.basis === "lines") && (
              <p className="text-xs text-pretty text-muted-foreground">
                Older pays were saved with only their own lines, not the whole usual split, so they read low.
              </p>
            )}
          </div>
        )}

        {earlier.length > 0 && (
          <ul className="grid divide-y divide-border/70 border-t">
            {earlier.map(({ pay, allocated }) => (
              <li key={pay.cycleStart}>
                <details className="group">
                  <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 py-2.5 text-sm [&::-webkit-details-marker]:hidden">
                    <CaretRightIcon
                      className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
                      aria-hidden
                    />
                    <span className="font-medium">{payday(pay.cycleStart, fmt.locale)}</span>
                    <Badge variant="secondary" className="tabular-nums">
                      Week {payWeek(pay.cycleStart)}
                    </Badge>
                    <StatusBadge pay={pay} />
                    {allocated !== null && (
                      <span className="ml-auto font-medium tabular-nums">{formatMoney(allocated, fmt)}</span>
                    )}
                  </summary>
                  <div className="pb-4 pl-5.5">
                    <PayBody pay={pay} fmt={fmt} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap gap-x-6 text-sm font-medium">
          <Link href={chart} className="inline-flex min-h-10 w-fit items-center gap-1 underline-offset-4 hover:underline">
            Chart each line, pay after pay <CaretRightIcon aria-hidden />
          </Link>
          <Link href={all} className="inline-flex min-h-10 w-fit items-center gap-1 underline-offset-4 hover:underline">
            Pay by pay, with what keeps changing <CaretRightIcon aria-hidden />
          </Link>
        </div>
      </CardContent>
    </Card>
  )
}

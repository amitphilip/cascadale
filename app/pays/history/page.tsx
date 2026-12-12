import type { Metadata } from "next"
import Link from "next/link"
import { FlagIcon, TrendDownIcon, TrendUpIcon, PlusCircleIcon } from "@phosphor-icons/react/ssr"

import { AgreeButton, AskToAgreeButton } from "../agree-buttons"
import { PayCard, TIGHT } from "../pay-card"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import type { Trend } from "@/lib/allocation-history"
import { formatMoney, type MoneyFormat } from "@/lib/format"
import { getMembers } from "@/lib/planning/data"
import { loadAllocationHistory } from "@/lib/planning/allocations"
import { getMoneyFormat } from "@/lib/queries"

export const metadata: Metadata = { title: "Pay by pay" }

const TREND_ICON: Record<Trend["kind"], typeof TrendDownIcon> = {
  below: TrendDownIcon,
  above: TrendUpIcon,
  outside: PlusCircleIcon,
}

const AGREE_WITH_CLAUDE = `https://claude.ai/new?q=${encodeURIComponent("Let's do my pay check-in on Cascadale.")}`

/**
 * Each pay's allocation against the plan, newest first: what was agreed and why, the pays
 * that passed with nothing agreed (flagged), and the lines that keep departing from the plan
 * the same way, each with the plan change worth making.
 */
export default async function AllocationsPage({ searchParams }: { searchParams: Promise<{ member?: string }> }) {
  const { member } = await searchParams
  const [{ members, you }, fmt] = await Promise.all([getMembers(), getMoneyFormat()])
  const chosen = members.find((m) => m.id === member)?.id ?? you
  const history = await loadAllocationHistory(chosen).catch(() => null)
  const mine = chosen === you

  return (
    <>
      <PageHeader
        title="Pay by pay"
        description={`${mine ? "Your" : `${history?.member ?? "Their"}'s`} allocation for each pay, by payday and week, against the usual split. A pay with nothing agreed gets the usual split and is flagged.`}
      >
        <Button
          variant="outline"
          className="max-sm:w-full"
          nativeButton={false}
          render={<Link href={mine ? "/pays/history/chart" : `/pays/history/chart?member=${chosen}`} />}
        >
          Chart pay after pay
        </Button>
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
              render={<Link href={m.id === you ? "/pays/history" : `/pays/history?member=${m.id}`} />}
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
                the usual split applied. Raise {history.flagged.length === 1 ? "it" : "them"} at the next check-in.
              </span>
            </p>
          )}
          <div className="grid gap-4">
            {history.pays.map((p) => (
              <PayCard key={p.cycleStart} pay={p} fmt={fmt}>
                {/* this pay can be agreed right here: your own, or by asking the other member */}
                {p.cycleStart === history.currentStart &&
                  (mine ? (
                    <AgreeButton again={p.status === "agreed"} />
                  ) : (
                    p.status !== "agreed" && <AskToAgreeButton memberId={history.memberId} name={history.member} />
                  ))}
              </PayCard>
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

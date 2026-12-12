import type { Metadata } from "next"

import { Ring } from "@/components/ring"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { formatDate, formatMoney, noteText, type MoneyFormat } from "@/lib/format"
import { listGoals, type GoalProgress } from "@/lib/goals"
import { getMembers } from "@/lib/planning/data"
import { getMoneyFormat } from "@/lib/queries"
import { usualSplit } from "@/lib/usual-split"

export const metadata: Metadata = { title: "Goals" }

/** Cards hold to a phone's width with less padding. */
const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"

const GOALS_WITH_CLAUDE = `https://claude.ai/new?q=${encodeURIComponent(
  "Let's go over our goals in Cascadale: how each is going, and what it needs from our pays."
)}`

/** What a line of the usual split puts towards a goal. */
type Funding = { from: string; monthly: number }

/**
 * What the household chooses to save for or pay down: short term (within about a year) and
 * long term, each with where it stands, what it needs a month, and what the usual split puts
 * towards it.
 */
export default async function GoalsPage() {
  const [goals, split, { members }, fmt] = await Promise.all([listGoals(), usualSplit(), getMembers(), getMoneyFormat()])
  const funding = new Map<number, Funding[]>()
  for (const g of split.split ?? []) {
    for (const l of g.lines) {
      if (l.funds.goalId === null || l.monthly === null) continue
      funding.set(l.funds.goalId, [...(funding.get(l.funds.goalId) ?? []), { from: g.from, monthly: l.monthly }])
    }
  }
  const owner = (g: GoalProgress) =>
    g.ownerMemberId ? (members.find((m) => m.id === g.ownerMemberId)?.name ?? null) : null
  const short = goals.filter((g) => g.horizon === "short")
  const long = goals.filter((g) => g.horizon === "long")

  return (
    <>
      <PageHeader title="Goals" description="What you're saving for or paying down, and how each is going.">
        <Button
          variant="outline"
          className="max-sm:w-full"
          nativeButton={false}
          render={<a href={GOALS_WITH_CLAUDE} target="_blank" rel="noopener noreferrer" />}
        >
          Add or change with Claude
        </Button>
      </PageHeader>

      {goals.length === 0 ? (
        <Card>
          <CardContent className="text-sm text-muted-foreground">
            No goals yet. Ask Claude to set them up: a trip this year, an emergency fund, clearing a debt.
          </CardContent>
        </Card>
      ) : (
        <>
          <Section
            title="Short term"
            description="Within about a year."
            goals={short}
            funding={funding}
            owner={owner}
            fmt={fmt}
          />
          <Section
            title="Long term"
            description="Years away: debt, investing, savings for the family."
            goals={long}
            funding={funding}
            owner={owner}
            fmt={fmt}
          />
        </>
      )}
    </>
  )
}

function Section({
  title,
  description,
  goals,
  funding,
  owner,
  fmt,
}: {
  title: string
  description: string
  goals: GoalProgress[]
  funding: Map<number, Funding[]>
  owner: (g: GoalProgress) => string | null
  fmt: MoneyFormat
}) {
  if (goals.length === 0) return null
  return (
    <section className="grid gap-3" aria-label={title}>
      <div>
        <h2 className="font-heading text-lg font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        {goals.map((g) => (
          <GoalCard key={g.id} goal={g} funding={funding.get(g.id) ?? []} owner={owner(g)} fmt={fmt} />
        ))}
      </div>
    </section>
  )
}

function GoalCard({
  goal: g,
  funding,
  owner,
  fmt,
}: {
  goal: GoalProgress
  funding: Funding[]
  owner: string | null
  fmt: MoneyFormat
}) {
  const money = (n: number) => formatMoney(Math.round(n), fmt)
  const payDown = g.kind === "pay_down"
  const putIn = funding.reduce((s, f) => s + f.monthly, 0)
  const enough = g.perMonth === null || putIn >= g.perMonth - 1
  const who = [owner ? `${owner}'s` : "The family's", g.forWhom && `for ${g.forWhom}`].filter(Boolean).join(", ")

  return (
    <Card className={TIGHT}>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {g.name}
          {payDown && <Badge variant="outline">Pay down</Badge>}
        </CardTitle>
        <CardDescription>
          {who}
          {g.account && ` · in ${g.account}`}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        {g.current !== null ? (
          <div className="flex items-center gap-4">
            {!payDown && g.target !== null && g.target > 0 && (
              <Ring
                value={g.current}
                max={g.target}
                // amber while the usual split puts in less than it needs
                tone={g.current >= g.target ? "positive" : enough ? "positive" : "warning"}
                size={72}
                thickness={6}
                label={`${money(g.current)} of ${money(g.target)}`}
              >
                <span className="text-sm font-semibold tabular-nums">
                  {Math.min(100, Math.round((g.current / g.target) * 100))}%
                </span>
              </Ring>
            )}
            <p className="grid gap-0.5 tabular-nums">
              <span className="font-heading text-2xl leading-none font-semibold">{money(g.current)}</span>
              <span className="text-muted-foreground">
                {payDown
                  ? g.target
                    ? `owed, down to ${money(g.target)}`
                    : "still owed"
                  : g.target !== null
                    ? `of ${money(g.target)}`
                    : "saved"}
              </span>
            </p>
          </div>
        ) : (
          <p className="text-muted-foreground">
            {g.target !== null ? `Target ${money(g.target)}` : "No target yet"}
            {g.account ? "" : " · not held in a tracked account"}
          </p>
        )}

        <dl className="grid gap-1 text-xs">
          {g.targetDate && (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">By</dt>
              <dd>
                {formatDate(g.targetDate, fmt.locale)}
                {g.monthsLeft !== null && ` · ${g.monthsLeft} month${g.monthsLeft === 1 ? "" : "s"}`}
              </dd>
            </div>
          )}
          {g.perMonth !== null && g.perMonth > 0 && (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Needs</dt>
              <dd className="tabular-nums">{money(g.perMonth)} a month</dd>
            </div>
          )}
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Usual split</dt>
            <dd className={enough ? "tabular-nums" : "text-warning tabular-nums"}>
              {funding.length === 0
                ? "nothing yet"
                : `${money(putIn)} a month (${funding.map((f) => f.from).join(" and ")})`}
            </dd>
          </div>
        </dl>
        {g.notes && <p className="text-xs text-pretty text-muted-foreground">{noteText(g.notes, fmt)}</p>}
      </CardContent>
    </Card>
  )
}

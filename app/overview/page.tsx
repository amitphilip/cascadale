import { Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { addDays, format, parseISO } from "date-fns"
import { CheckCircleIcon, UploadSimpleIcon, UserIcon } from "@phosphor-icons/react/ssr"

import { AskClaude } from "./ask-claude"
import { DataHealthBanner } from "./data-health-banner"
import { InboxList } from "./inbox-list"
import { MoneyFlow } from "./money-flow"
import { MyAllocationCard } from "./my-allocation"
import { Meter } from "@/components/meter"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { getUserId } from "@/lib/db"
import type { OneOff } from "@/lib/db/schema"
import { formatDate, formatMonth, formatMoney, type MoneyFormat } from "@/lib/format"
import { getInbox } from "@/lib/inbox"
import { loadMonthFigures, loadMyAllocation } from "@/lib/month"
import type { MonthFigures } from "@/lib/month-figures"
import { planOneOff, type OneOffPlan } from "@/lib/one-offs"
import { getCurrentPlan } from "@/lib/plan-data"
import { loadPlanInputs } from "@/lib/plan-inputs"
import {
  getAccountHolders,
  getAccountsWithBalances,
  getMyPrefs,
  getOneOffs,
  getPeople,
  getSettings,
  getTransactionMonths,
} from "@/lib/queries"
import { cn } from "@/lib/utils"
import { todayLocal } from "@/supabase/functions/_shared/akahu"

export const metadata: Metadata = { title: "Home" }

/** One-off payments due within this many days show on Home. */
const DUE_SOON_DAYS = 30

/** Cards hold to a phone's width with less padding. */
const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"

/** A small label over a group of rows. */
const EYEBROW = "text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase"

export default async function HomePage() {
  const userId = await getUserId()
  const [fmt, prefs, people, holders, accounts, months] = await Promise.all([
    getSettings(),
    getMyPrefs(userId),
    getPeople(),
    getAccountHolders(),
    getAccountsWithBalances(),
    getTransactionMonths(),
  ])

  if (accounts.length === 0 || months.length === 0) {
    return <Onboarding hasAccounts={accounts.length > 0} />
  }

  // Home is yours: your pay first, then what needs you and the household's month
  const myName = prefs.name ?? people.find((p) => p.id === userId)?.name ?? "Me"
  const mine = [...holders].filter(([, h]) => h === userId).map(([id]) => id)

  const today = todayLocal()
  const inputs = loadPlanInputs()
  const plan = getCurrentPlan()
  const [figures, inbox, { oneOffs }, allocation] = await Promise.all([
    inputs.then((i) => loadMonthFigures({ inputs: i })),
    getInbox(),
    getOneOffs(),
    mine.length > 0
      ? Promise.all([plan, inputs]).then(([p, i]) => loadMyAllocation({ memberId: userId, mine, plan: p, inputs: i }))
      : null,
  ])

  const soon = format(addDays(parseISO(today), DUE_SOON_DAYS), "yyyy-MM-dd")
  const dueSoon = oneOffs
    .map((o) => {
      const plan = planOneOff(o, o.linked, today)
      const nextOut = plan.moves.find((m) => m.kind === "out")
      return { oneOff: o, plan, date: nextOut?.date ?? o.finishDate, amount: nextOut?.amount ?? plan.remaining }
    })
    .filter((d) => d.plan.status !== "paid" && (d.plan.status === "overdue" || d.date <= soon))
    .sort((a, b) => a.date.localeCompare(b.date))

  return (
    <>
      <PageHeader title={`Hi ${myName}`} description="Your pay, what needs you, and the household's month." />

      <Suspense fallback={null}>
        <DataHealthBanner fmt={fmt} />
      </Suspense>

      {mine.length === 0 && (
        <Alert variant="warning">
          <UserIcon />
          <AlertTitle>No accounts are marked as yours yet</AlertTitle>
          <AlertDescription>Mark whose each account is, and Home shows what happens to your pay.</AlertDescription>
          <AlertAction>
            <Button size="sm" variant="outline" nativeButton={false} render={<Link href="/accounts" />}>
              Mark accounts
            </Button>
          </AlertAction>
        </Alert>
      )}

      {allocation && <MyAllocationCard allocation={allocation} name={myName} today={today} fmt={fmt} />}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-6">
          <Card className={TIGHT}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                Inbox
                {inbox.length > 0 && (
                  <span className="rounded-full bg-primary px-2 text-xs leading-5 font-semibold text-primary-foreground tabular-nums">
                    {inbox.length}
                  </span>
                )}
              </CardTitle>
              <CardDescription>Questions for you, and what needs doing, most urgent first.</CardDescription>
            </CardHeader>
            <CardContent>
              <InboxList items={inbox} today={today} locale={fmt.locale} />
            </CardContent>
          </Card>

          <MonthCard figures={figures} today={today} fmt={fmt} />
        </div>

        <div className="grid min-w-0 gap-6">
          <WatchCard dueSoon={dueSoon} today={today} fmt={fmt} />
          <AskClaude />
        </div>
      </div>
    </>
  )
}

/** This month at a glance: money in against what's expected, money out against the plan, and where it's heading. */
function MonthCard({ figures, today, fmt }: { figures: MonthFigures; today: string; fmt: MoneyFormat }) {
  const money = (n: number) => formatMoney(Math.round(n), fmt)
  const { in: income, out, net, month } = figures
  const still = income.stillDue.filter((p) => p.status !== "missed")
  const missed = income.stillDue.filter((p) => p.status === "missed")
  const over = out.diff > 0
  // a few dollars either way is on plan
  const onPlan = Math.abs(out.diff) < Math.max(20, out.planned * 0.01)
  const day = (iso: string) =>
    new Intl.DateTimeFormat(fmt.locale, { weekday: "short", day: "numeric", month: "short" }).format(parseISO(iso))

  return (
    <Card className={TIGHT}>
      <CardContent className="grid gap-6">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="font-heading text-lg font-semibold">{formatMonth(today.slice(0, 7), fmt.locale)} so far</h2>
          <p className="text-sm text-muted-foreground tabular-nums">
            {month.daysLeft} day{month.daysLeft === 1 ? "" : "s"} to go
          </p>
        </div>

        <div className="grid gap-6 sm:grid-cols-2 sm:gap-8">
          <section className="grid content-start gap-2" aria-label="Money in">
            <p className={EYEBROW}>In</p>
            <p className="font-heading text-3xl leading-none font-semibold tracking-[-0.015em] tabular-nums sm:text-4xl">
              {money(income.soFar)}
            </p>
            <p className="text-sm text-muted-foreground tabular-nums">
              of <span className="font-medium text-foreground">{money(income.expected)}</span> expected
            </p>
            <Meter
              value={income.soFar}
              max={income.expected}
              tone="positive"
              label={`${money(income.soFar)} in of ${money(income.expected)} expected`}
              className="mt-1 h-2"
            />
            {still.length > 0 && (
              <ul className="mt-1 grid gap-1 text-xs text-muted-foreground">
                {still.map((p) => (
                  <li key={`${p.name}:${p.date}`} className="flex justify-between gap-3">
                    {/* a long payer name gives way before when it's due */}
                    <span className={cn("flex min-w-0 gap-1", p.status === "late" && "text-warning")}>
                      <span className="truncate">{p.name}</span>
                      <span className="shrink-0">· {p.status === "late" ? `late, due ${day(p.date)}` : day(p.date)}</span>
                    </span>
                    <span className="shrink-0 tabular-nums">{money(p.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
            {missed.length > 0 && (
              <p className="text-xs text-destructive">
                Not counted: {missed.map((p) => `${p.name} (due ${day(p.date)})`).join(", ")} hasn&rsquo;t landed.
              </p>
            )}
          </section>

          <section className="grid content-start gap-2" aria-label="Money out">
            <p className={EYEBROW}>Out</p>
            <p className="font-heading text-3xl leading-none font-semibold tracking-[-0.015em] tabular-nums sm:text-4xl">
              {money(out.soFar)}
            </p>
            <p className="text-sm text-muted-foreground tabular-nums">
              of <span className="font-medium text-foreground">{money(out.planned)}</span> expected
            </p>
            <Meter
              value={out.soFar}
              max={out.planned}
              mark={month.share}
              tone={out.soFar > out.planned ? "destructive" : "primary"}
              label={`${money(out.soFar)} out of ${money(out.planned)} expected`}
              className="mt-1 h-2"
            />
            <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-sm tabular-nums">
              <span className="text-muted-foreground">Heading for</span>
              <span className="font-semibold">{money(out.projected)}</span>
              <span
                className={cn(
                  "rounded-full px-2 text-xs leading-5 font-semibold",
                  onPlan
                    ? "bg-muted text-muted-foreground"
                    : over
                      ? "bg-destructive/10 text-destructive"
                      : "bg-positive/10 text-positive"
                )}
              >
                {onPlan ? "on plan" : `${over ? "+" : "−"}${money(Math.abs(out.diff))} ${over ? "over" : "under"}`}
              </span>
            </p>
          </section>
        </div>

        <div className="border-t pt-5">
          <MoneyFlow flow={figures.flow} fmt={fmt} />
        </div>

        <div className="grid gap-1 border-t pt-4 text-sm">
          <p className="text-pretty">
            By the end of the month:{" "}
            <span className={cn("font-semibold tabular-nums", net < 0 ? "text-destructive" : "text-positive")}>
              {net < 0 ? `${money(-net)} short` : `${money(net)} to spare`}
            </span>
            <span className="text-muted-foreground"> · expected in, less where spending is heading.</span>
          </p>
          <p className="text-xs text-muted-foreground">
            The whole household.{" "}
            <Link href="/spending" className="font-medium text-foreground underline-offset-4 hover:underline">
              Budgets and spending
            </Link>
          </p>
        </div>
      </CardContent>
    </Card>
  )
}

type DueSoon = { oneOff: OneOff; plan: OneOffPlan; date: string; amount: number }

/** One-off payments coming up in the next month. */
function WatchCard({ dueSoon, today, fmt }: { dueSoon: DueSoon[]; today: string; fmt: MoneyFormat }) {
  if (dueSoon.length === 0) {
    return (
      <p className="flex items-start gap-2 rounded-2xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
        <CheckCircleIcon weight="fill" className="mt-0.5 size-4 shrink-0 text-positive" aria-hidden />
        No one-off payments are due in the next month.
      </p>
    )
  }
  const money = (n: number) => formatMoney(n, fmt)
  return (
    <Card className={TIGHT}>
      <CardHeader>
        <CardTitle>One-off payments due soon</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="-mx-2 grid">
          {dueSoon.map(({ oneOff: o, plan, date, amount }) => {
            const late = plan.status === "overdue" || date < today
            const short = plan.status === "catch_up"
            return (
              <li key={o.id}>
                <Link href="/bills/one-offs" className="flex min-h-12 items-center justify-between gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-muted/60">
                  <span className="grid min-w-0">
                    <span className="truncate font-medium">{o.name}</span>
                    <span className={cn("text-xs", late || short ? "text-destructive" : "text-muted-foreground")}>
                      {late
                        ? `Overdue since ${formatDate(date, fmt.locale)}`
                        : short
                          ? `Due ${formatDate(date, fmt.locale)} · needs money put in now`
                          : `Due ${formatDate(date, fmt.locale)} · ${money(plan.held)} put aside`}
                    </span>
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{money(amount)}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      </CardContent>
    </Card>
  )
}

function Onboarding({ hasAccounts }: { hasAccounts: boolean }) {
  return (
    <>
      <PageHeader title="Welcome" description="Let's get your finances in one place." />
      <Empty className="rounded-2xl border border-dashed bg-card">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <UploadSimpleIcon />
          </EmptyMedia>
          <EmptyTitle>{hasAccounts ? "Import your first statement" : "Start with your accounts"}</EmptyTitle>
          <EmptyDescription>
            {hasAccounts
              ? "Upload a CSV export from your bank, or link a bank feed. The columns are detected automatically."
              : "Add the accounts you want to track, then import a statement or link a bank feed for each."}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button nativeButton={false} render={<Link href={hasAccounts ? "/import" : "/accounts"} />}>
            {hasAccounts ? "Import a statement" : "Add an account"}
          </Button>
        </EmptyContent>
      </Empty>
    </>
  )
}

import { Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { addDays, format, parseISO } from "date-fns"
import { CheckCircleIcon, UploadSimpleIcon, UserIcon } from "@phosphor-icons/react/ssr"

import { AskClaude } from "./ask-claude"
import { DataHealthBanner } from "./data-health-banner"
import { InboxList } from "./inbox-list"
import { MonthGlance } from "./month-glance"
import { MyAllocationCard } from "./my-allocation"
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
import { formatDate, formatMoney, type MoneyFormat } from "@/lib/format"
import { getInbox } from "@/lib/inbox"
import { loadMonthFigures, loadMyAllocation } from "@/lib/month"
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
          <MonthGlance
            figures={figures}
            accounts={accounts
              .filter((a) => !a.archived)
              .map((a) => ({ id: a.id, name: a.name, type: a.type, balance: a.balance, logoUrl: a.logoUrl, creditLimit: a.creditLimit, bankAvailable: a.bankAvailable }))}
            today={today}
            fmt={fmt}
          />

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
        </div>

        <div className="grid min-w-0 gap-6">
          <WatchCard dueSoon={dueSoon} today={today} fmt={fmt} />
          <AskClaude />
        </div>
      </div>
    </>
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

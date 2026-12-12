import { Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { addDays, format, parseISO } from "date-fns"
import { CheckCircleIcon, UploadSimpleIcon, UserIcon } from "@phosphor-icons/react/ssr"

import { DataHealthBanner } from "./data-health-banner"
import { InboxList } from "./inbox-list"
import { MonthGlance } from "./month-glance"
import { MyAllocationCard } from "./my-allocation"
import { Notice } from "./notice"
import { ViewPicker, type HomeView } from "./view-picker"
import { PageHeader } from "@/components/page-header"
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
import { getInbox, type InboxItem } from "@/lib/inbox"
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
  getMoneyFormat,
  getTransactionMonths,
} from "@/lib/queries"
import { cn } from "@/lib/utils"
import { todayLocal } from "@/supabase/functions/_shared/akahu"

export const metadata: Metadata = { title: "Home" }

/** One-off payments due within this many days show on Home. */
const DUE_SOON_DAYS = 30

/** Cards hold to a phone's width with less padding. */
const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"

export default async function HomePage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const userId = await getUserId()
  const [{ view: viewParam }, fmt, prefs, people, holders, accounts, months] = await Promise.all([
    searchParams,
    getMoneyFormat(),
    getMyPrefs(userId),
    getPeople(),
    getAccountHolders(),
    getAccountsWithBalances(),
    getTransactionMonths(),
  ])

  if (accounts.length === 0 || months.length === 0) {
    return <Onboarding hasAccounts={accounts.length > 0} />
  }

  // Home has two views: the family's (the household's month), which it opens on, and yours
  // (your pay, what needs you)
  const view: HomeView = viewParam === "mine" ? "mine" : "family"
  const myName = prefs.name ?? people.find((p) => p.id === userId)?.name ?? "Me"
  const today = todayLocal()
  // the inbox is yours, and its count shows on your tab from either view
  const inbox = getInbox()

  return (
    <>
      {/* On a phone the app bar is the title: the greeting gives its room to the switch and the figures */}
      <PageHeader
        title={view === "family" ? "Family" : `Hi ${myName}`}
        description={
          view === "family" ? "How the household's month is going, and what's coming up." : "Your pay, and what needs you."
        }
        titleOnPhone={false}
      >
        <ViewPicker value={view} name={myName} inbox={(await inbox).length} />
      </PageHeader>

      <Suspense fallback={null}>
        <DataHealthBanner fmt={fmt} />
      </Suspense>

      {view === "family" ? (
        <FamilyView accounts={accounts} today={today} fmt={fmt} />
      ) : (
        <MyView
          userId={userId}
          myName={myName}
          mine={[...holders].filter(([, h]) => h === userId).map(([id]) => id)}
          inbox={await inbox}
          today={today}
          fmt={fmt}
        />
      )}
    </>
  )
}

/** Your own view: what happens to your pay, then what's waiting on you. */
async function MyView({
  userId,
  myName,
  mine,
  inbox,
  today,
  fmt,
}: {
  userId: string
  myName: string
  /** the accounts marked as yours */
  mine: number[]
  inbox: InboxItem[]
  today: string
  fmt: MoneyFormat
}) {
  const allocation =
    mine.length > 0
      ? await Promise.all([getCurrentPlan(), loadPlanInputs()]).then(([plan, inputs]) =>
          loadMyAllocation({ memberId: userId, mine, plan, inputs })
        )
      : null

  return (
    <>
      {mine.length === 0 && (
        <Notice
          icon={<UserIcon aria-hidden />}
          title="No accounts are marked as yours yet"
          href="/accounts"
          action="Mark accounts"
        >
          Mark whose each account is, and Home shows what happens to your pay.
        </Notice>
      )}

      {allocation && (
        <MyAllocationCard
          allocation={allocation}
          member={{ id: userId, name: myName }}
          mine
          today={today}
          fmt={fmt}
          folded
        />
      )}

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
    </>
  )
}

/** The family's view: how the household's month is going, and the one-off payments coming up. */
async function FamilyView({
  accounts,
  today,
  fmt,
}: {
  accounts: Awaited<ReturnType<typeof getAccountsWithBalances>>
  today: string
  fmt: MoneyFormat
}) {
  const [figures, { oneOffs }] = await Promise.all([
    loadPlanInputs().then((inputs) => loadMonthFigures({ inputs })),
    getOneOffs(),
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
  // the ones that need money now lead the status, ahead of the full list beside it
  const urgent = dueSoon
    .map((d) => ({ ...d, overdue: d.plan.status === "overdue" || d.date < today }))
    .filter((d) => d.overdue || d.plan.status === "catch_up")
    .map((d) => ({ name: d.oneOff.name, amount: d.amount, date: d.date, overdue: d.overdue }))

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
      <MonthGlance
        figures={figures}
        accounts={accounts
          .filter((a) => !a.archived)
          .map((a) => ({ id: a.id, name: a.name, type: a.type, balance: a.balance, logoUrl: a.logoUrl, creditLimit: a.creditLimit, bankAvailable: a.bankAvailable }))}
        urgent={urgent}
        fmt={fmt}
      />
      <WatchCard dueSoon={dueSoon} today={today} fmt={fmt} />
    </div>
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

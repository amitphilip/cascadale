import type { Metadata } from "next"
import Link from "next/link"

import { FlowPair } from "@/components/flow-pair"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { formatMoney, type MoneyFormat } from "@/lib/format"
import { getMembers } from "@/lib/planning/data"
import { listPending } from "@/lib/planning/plan-edit"
import { getAccountsWithBalances, getMoneyFormat } from "@/lib/queries"
import type { AccountType } from "@/lib/db/schema"
import { usualSplit, type UsualSplit } from "@/lib/usual-split"
import { cn } from "@/lib/utils"

export const metadata: Metadata = { title: "Usual split" }

/** Cards hold to a phone's width with less padding. */
const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"

const EVERY: Record<string, string> = { week: "a week", fortnight: "a fortnight", month: "a month", once: "once" }

/** Opens a chat in Claude, where the usual split is changed (as approval questions). */
const CHANGE_WITH_CLAUDE = `https://claude.ai/new?q=${encodeURIComponent(
  "Let's go over our usual split in Cascadale: check it against what really goes out, and suggest changes."
)}`

type Group = NonNullable<Extract<UsualSplit, { split: unknown[] }>["split"]>[number]
type Line = Group["lines"][number]

/**
 * The usual split: how each member's pay is divided, every pay, before that pay's own
 * changes. Each line funds one thing: a bill, a goal, a one-off or a budget. It changes only
 * through approval questions, which Claude raises.
 */
export default async function UsualSplitPage() {
  const [split, pending, { you, members }, fmt, accounts] = await Promise.all([
    usualSplit(),
    listPending("pending"),
    getMembers(),
    getMoneyFormat(),
    getAccountsWithBalances(),
  ])
  const types = new Map(accounts.map((a) => [a.id, { type: a.type, logo: a.logoUrl }]))
  const changes = pending.filter((p) => p.kind === "upsert" || p.kind === "remove")
  const myName = members.find((m) => m.id === you)?.name
  const waitingOnMe = changes.filter((p) => myName !== undefined && p.approvableBy.includes(myName)).length

  return (
    <>
      <PageHeader
        title="Usual split"
        description="How each pay is divided before that pay's own changes. Each line pays for a bill, a goal, a one-off or a budget."
      >
        <Button
          variant="outline"
          className="max-sm:w-full"
          nativeButton={false}
          render={<a href={CHANGE_WITH_CLAUDE} target="_blank" rel="noopener noreferrer" />}
        >
          Change it with Claude
        </Button>
      </PageHeader>

      {changes.length > 0 && (
        <Card className={cn(TIGHT, "border-warning/40 bg-warning/5")}>
          <CardHeader>
            <CardTitle>
              {changes.length} change{changes.length === 1 ? "" : "s"} waiting for approval
            </CardTitle>
            <CardDescription>
              Nothing below moves until they&rsquo;re approved.{" "}
              {waitingOnMe > 0 ? (
                <>
                  {waitingOnMe} {waitingOnMe === 1 ? "is" : "are"} waiting on you:{" "}
                  <Link href="/overview" className="font-medium text-foreground underline-offset-4 hover:underline">
                    answer them in your inbox
                  </Link>
                  .
                </>
              ) : (
                "They're waiting on the other member."
              )}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-1 text-sm">
              {changes.slice(0, 12).map((p) => (
                <li key={p.id} className="flex flex-wrap justify-between gap-x-3">
                  <span className="min-w-0">
                    <span className="font-medium">{p.kind === "remove" ? "Remove" : p.planItemId ? "Change" : "Add"}</span>{" "}
                    {titleOf(p.payload) ?? titleOf(p.before) ?? "a line"}
                  </span>
                  <span className="text-xs text-muted-foreground">{p.approvableBy.join(" or ")}</span>
                </li>
              ))}
              {changes.length > 12 && <li className="text-xs text-muted-foreground">and {changes.length - 12} more</li>}
            </ul>
          </CardContent>
        </Card>
      )}

      {!split.split ? (
        <Card>
          <CardContent className="text-sm text-muted-foreground">
            There&rsquo;s no usual split yet. Ask Claude to set one up from your pays, bills and goals.
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid items-start gap-6 xl:grid-cols-2">
            {split.split.map((g) => (
              <GroupCard key={g.from} group={g} types={types} fmt={fmt} />
            ))}
          </div>
          {(split.unfunded.recurringPayments.length > 0 || split.unfunded.goals.length > 0) && (
            <Card className={TIGHT}>
              <CardHeader>
                <CardTitle>Not funded by any line</CardTitle>
                <CardDescription>
                  Bills and goals no line of the usual split pays for yet. A bill paid straight from a pay account
                  doesn&rsquo;t need one.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {split.unfunded.recurringPayments.map((r) => (
                  <Badge key={`r${r.id}`} variant="outline">
                    {r.name} · {formatMoney(r.monthly, fmt)}/mo
                  </Badge>
                ))}
                {split.unfunded.goals.map((g) => (
                  <Badge key={`g${g.id}`} variant="secondary">
                    Goal: {g.name}
                  </Badge>
                ))}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </>
  )
}

function titleOf(v: unknown) {
  return v && typeof v === "object" && "title" in v && typeof v.title === "string" ? v.title : null
}

/** One member's pay (or the shared lines): every line with what it funds. */
function GroupCard({ group, types, fmt }: { group: Group; types: Map<number, { type: AccountType; logo: string | null }>; fmt: MoneyFormat }) {
  const money = (n: number) => formatMoney(n, fmt)
  return (
    <Card className={TIGHT}>
      <CardHeader>
        <CardTitle>{group.from === "Shared" ? "Shared" : `${group.from}'s pay`}</CardTitle>
        <CardDescription className="tabular-nums">{money(group.monthlyTotal)} a month in all</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="-mx-2 grid">
          {group.lines.map((l) => (
            <li key={l.id} className="grid gap-0.5 rounded-lg px-2 py-2.5 odd:bg-muted/40">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate font-medium">{l.title}</span>
                <span className="shrink-0 text-sm font-semibold tabular-nums">
                  {l.amount === null ? "—" : money(l.amount)}{" "}
                  <span className="font-normal text-muted-foreground">{l.every ? EVERY[l.every] : ""}</span>
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <FlowPair
                  from={
                    l.fromAccount
                      ? { name: l.fromAccount, ...(l.fromAccountId !== null ? types.get(l.fromAccountId) : null) }
                      : { name: "Pay", kind: "pay" }
                  }
                  to={
                    l.toAccount
                      ? { name: l.toAccount, ...(l.toAccountId !== null ? types.get(l.toAccountId) : null) }
                      : { name: l.toAccountId === null ? "Paid out" : "Account", kind: l.toAccountId === null ? "out" : undefined }
                  }
                />
                <Funds line={l} />
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

/** What a line pays for, linked to where it lives. */
function Funds({ line: l }: { line: Line }) {
  const f = l.funds
  const [label, href] = f.recurringPayment
    ? [`Bill: ${f.recurringPayment}`, "/bills"]
    : f.goal
      ? [`Goal: ${f.goal}`, "/goals"]
      : f.oneOff
        ? [`One-off: ${f.oneOff}`, "/bills/one-offs"]
        : f.category
          ? [`Budget: ${f.category}`, "/spending"]
          : [null, null]
  if (!label || !href) return <span className="italic">Not linked to anything yet</span>
  return (
    <Link href={href} className="shrink-0 rounded-full bg-muted px-2 leading-5 text-foreground hover:bg-accent">
      {label}
    </Link>
  )
}

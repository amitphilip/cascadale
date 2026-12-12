import type { Metadata } from "next"

import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { formatDate, formatMoney, noteText, type MoneyFormat } from "@/lib/format"
import { getMembers, loadRecurringPayments } from "@/lib/planning/data"
import { getAccountsWithBalances, getCategories, getMoneyFormat } from "@/lib/queries"
import { listRecurringPayments, type RecurringPaymentRow } from "@/lib/recurring-payments"

export const metadata: Metadata = { title: "Bills" }

/** Cards hold to a phone's width with less padding. */
const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"

const EVERY: Record<string, string> = {
  week: "a week",
  fortnight: "a fortnight",
  month: "a month",
  quarter: "a quarter",
  year: "a year",
}

const SAVE_WITH_CLAUDE = `https://claude.ai/new?q=${encodeURIComponent(
  "Let's go over our recurring payments in Cascadale: save any that aren't saved yet, with who pays each."
)}`

/**
 * The household's bills that repeat, by who pays them, each with how much, how often, the
 * account it comes from and when it's next due. Below, what the bank feeds show repeating
 * that isn't saved as a bill yet.
 */
export default async function BillsPage() {
  const [saved, { payments: detected }, { members, you }, accounts, categories, fmt] = await Promise.all([
    listRecurringPayments(),
    loadRecurringPayments(3),
    getMembers(),
    getAccountsWithBalances(),
    getCategories(),
    getMoneyFormat(),
  ])
  const accountName = (id: number | null) => (id === null ? null : (accounts.find((a) => a.id === id)?.name ?? null))
  const categoryName = (id: number | null) => (id === null ? null : (categories.find((c) => c.id === id)?.name ?? null))

  // you first, then the other member, then the shared ones
  const payers = [
    ...[...members].sort((a, b) => Number(b.id === you) - Number(a.id === you)).map((m) => ({ id: m.id as string | null, name: m.name })),
    { id: null, name: "Both" },
  ]
  const groups = payers
    .map((p) => ({ ...p, bills: saved.filter((r) => r.payerMemberId === p.id) }))
    .filter((g) => g.bills.length > 0)
  const monthly = (rs: RecurringPaymentRow[]) => rs.reduce((s, r) => s + r.monthly, 0)

  const notSaved = detected
    .filter(
      (p) =>
        p.kind === "payment" &&
        !saved.some((r) => r.matchKeys.includes(p.matchKey.toLowerCase()) && (r.accountId === null || r.accountId === p.fromAccountId))
    )
    .slice(0, 20)

  return (
    <>
      <PageHeader
        title="Recurring payments"
        description={`Bills that repeat, by who pays them: ${formatMoney(monthly(saved), fmt)} a month in all.`}
      >
        <Button
          variant="outline"
          className="max-sm:w-full"
          nativeButton={false}
          render={<a href={SAVE_WITH_CLAUDE} target="_blank" rel="noopener noreferrer" />}
        >
          Add or change with Claude
        </Button>
      </PageHeader>

      {saved.length === 0 ? (
        <Card>
          <CardContent className="text-sm text-muted-foreground">
            No recurring payments are saved yet. Ask Claude to save them from what your bank feeds show.
          </CardContent>
        </Card>
      ) : (
        <div className="grid items-start gap-6 xl:grid-cols-2">
          {groups.map((g) => (
            <Card key={g.id ?? "both"} className={TIGHT}>
              <CardHeader>
                <CardTitle>{g.id === null ? "Shared" : `${g.name} pays`}</CardTitle>
                <CardDescription className="tabular-nums">
                  {g.bills.length} bill{g.bills.length === 1 ? "" : "s"} · {formatMoney(monthly(g.bills), fmt)} a month
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="-mx-2 grid">
                  {g.bills.map((r) => (
                    <BillRow
                      key={r.id}
                      bill={r}
                      from={accountName(r.accountId)}
                      savedIn={accountName(r.savedInAccountId)}
                      category={categoryName(r.categoryId)}
                      fmt={fmt}
                    />
                  ))}
                </ul>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {notSaved.length > 0 && (
        <Card className={TIGHT}>
          <CardHeader>
            <CardTitle>Repeating, but not saved as a bill</CardTitle>
            <CardDescription>
              What the last three months show going out on a schedule. Save the real bills, with who pays each, so
              the usual split and check-ins count them.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="-mx-2 grid">
              {notSaved.map((p) => (
                <li key={p.key} className="flex items-baseline justify-between gap-3 rounded-lg px-2 py-2 odd:bg-muted/40">
                  <span className="grid min-w-0">
                    <span className="truncate font-medium">{p.name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {p.fromAccount} · {p.cadence} · next around {formatDate(p.nextExpected, fmt.locale)}
                    </span>
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{formatMoney(p.typicalAmount, fmt)}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </>
  )
}

function BillRow({
  bill: r,
  from,
  savedIn,
  category,
  fmt,
}: {
  bill: RecurringPaymentRow
  from: string | null
  savedIn: string | null
  category: string | null
  fmt: MoneyFormat
}) {
  const details = [
    from && `from ${from}`,
    r.nextDate && `next ${formatDate(r.nextDate, fmt.locale)}`,
    savedIn && `saved in ${savedIn}`,
  ].filter(Boolean)
  return (
    <li className="grid gap-0.5 rounded-lg px-2 py-2.5 odd:bg-muted/40">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate font-medium">{r.name}</span>
        <span className="shrink-0 text-sm font-semibold tabular-nums">
          {formatMoney(r.amount, fmt)} <span className="font-normal text-muted-foreground">{EVERY[r.every]}</span>
        </span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">{details.join(" · ") || " "}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          {category && <Badge variant="outline">{category}</Badge>}
          {r.every !== "month" && <span className="tabular-nums">{formatMoney(r.monthly, fmt)}/mo</span>}
        </span>
      </div>
      {r.notes && <p className="text-xs text-pretty text-muted-foreground">{noteText(r.notes, fmt)}</p>}
    </li>
  )
}

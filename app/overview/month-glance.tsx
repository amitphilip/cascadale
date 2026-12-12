import type { ReactNode } from "react"
import Link from "next/link"
import { parseISO } from "date-fns"
import {
  CaretDownIcon,
  CaretRightIcon,
  DotsThreeIcon,
  ReceiptIcon,
  CalendarCheckIcon,
} from "@phosphor-icons/react/ssr"

import { MoneyFlow } from "./money-flow"
import { Meter, type MeterTone } from "@/components/meter"
import { accountIcon, categoryIcon } from "@/components/money-icons"
import { Tile, TILE, TILE_GRID } from "@/components/tile"
import { Card, CardContent } from "@/components/ui/card"
import { roomOf } from "@/lib/account-room"
import type { AccountType } from "@/lib/db/schema"
import { formatMoney, type MoneyFormat } from "@/lib/format"
import type { MonthFigures, TrackRow } from "@/lib/month-figures"
import { onPlan, statusPoints, type PointTone, type StatusPoint, type UrgentOneOff } from "@/lib/status-points"
import { cn } from "@/lib/utils"

/** Cards hold to a phone's width with less padding. */
const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"

/** One of the status card's figures. */
const FIGURE =
  "font-heading text-2xl leading-none font-semibold tracking-[-0.015em] tabular-nums"

/** Everyday categories shown on Home before the rest give way to "All budgets". */
const EVERYDAY_SHOWN = 6

/** Accounts that hold what's owed rather than money to hand. */
const DEBT = new Set<AccountType>(["credit_card", "credit_line", "loan"])

export type GlanceAccount = {
  logoUrl: string | null
  /** the bank's credit limit on a card or overdraft */
  creditLimit: number | null
  /** what the bank says is available to spend now */
  bankAvailable: number | null
  id: number
  name: string
  type: AccountType
  balance: number
}

/** A small label over a figure. */
const EYEBROW =
  "text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase"

/** Points shown before "more". */
const POINTS_SHOWN = 3

const DOT: Record<PointTone, string> = {
  bad: "bg-destructive",
  watch: "bg-warning",
  good: "bg-positive",
  info: "bg-muted-foreground/45",
}

/**
 * The household's month, the status first: where the month ends up, what's come in and gone
 * out against what was expected, and the few things worth knowing, each a tap from its detail.
 * Then the budgets, and under them what folds away: income, the accounts, and the month as a flow.
 */
export function MonthGlance({
  figures,
  accounts,
  urgent,
  fmt,
}: {
  figures: MonthFigures
  accounts: GlanceAccount[]
  /** one-off payments that need money now */
  urgent: UrgentOneOff[]
  fmt: MoneyFormat
}) {
  // at a glance, in whole dollars
  const money = (n: number) => formatMoney(Math.round(n), fmt, { whole: true })
  const { in: income, out, net, month, leftToSpend: left } = figures
  const day = (iso: string) =>
    new Intl.DateTimeFormat(fmt.locale, {
      weekday: "short",
      day: "numeric",
      month: "short",
    }).format(parseISO(iso))

  const received = figures.flow.soFar.sources.filter((s) => s.kind === "income")
  const still = income.stillDue.filter((p) => p.status !== "missed")
  const missed = income.stillDue.filter((p) => p.status === "missed")

  // money to hand, then what's owed on cards and loans; empty accounts stay out of the way
  const isDebt = (a: GlanceAccount) => DEBT.has(a.type) || a.balance < 0
  const held = accounts
    .filter((a) => !isDebt(a) && Math.round(a.balance) !== 0)
    .sort((a, b) => b.balance - a.balance)
  const owing = accounts
    .filter((a) => isDebt(a) && Math.round(a.balance) !== 0)
    .sort((a, b) => a.balance - b.balance)
  const cash = held.reduce((s, a) => s + a.balance, 0)
  const owed = owing.reduce((s, a) => s + a.balance, 0)

  const over = out.diff > 0
  const steady = onPlan(out)

  const everyday = figures.rows
    .filter((r) => r.group === "everyday" && r.budget !== null && r.budget > 0)
    .sort((a, b) => b.budget! - a.budget!)
  const shown = everyday.slice(0, EVERYDAY_SHOWN)
  const bills = rollUp(figures.rows.filter((r) => r.group === "bills"))
  const oneOffs = rollUp(figures.rows.filter((r) => r.group === "one_offs"))

  const points = statusPoints(figures, urgent, { money, day })
  const first = points.slice(0, POINTS_SHOWN)
  const rest = points.slice(POINTS_SHOWN)

  return (
    <div className="grid min-w-0 gap-6">
      <Card className={TIGHT}>
        <CardContent className="grid gap-5">
          <div className="grid gap-1">
            <p className={EYEBROW}>
              By the end of the month · {month.daysLeft} day
              {month.daysLeft === 1 ? "" : "s"} to go
            </p>
            <p
              className={cn(
                "font-heading text-3xl leading-tight font-semibold tracking-[-0.015em] tabular-nums",
                net < 0 ? "text-destructive" : "text-positive"
              )}
            >
              {net < 0 ? `${money(-net)} short` : `${money(net)} to spare`}
            </p>
            <p className="text-xs text-muted-foreground">
              What&rsquo;s expected in, less where spending is heading.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-3 sm:gap-x-8">
            <section className="grid content-start gap-1.5" aria-label="In so far">
              <p className={EYEBROW}>In so far</p>
              <p className={FIGURE}>{money(income.soFar)}</p>
              <p className="text-xs text-muted-foreground tabular-nums">
                of {money(income.expected)} expected
              </p>
              <Meter
                value={income.soFar}
                max={income.expected}
                tone="positive"
                label={`${money(income.soFar)} in of ${money(income.expected)} expected`}
                className="mt-0.5 h-2"
              />
            </section>

            <section className="grid content-start gap-1.5" aria-label="Out so far">
              <p className={EYEBROW}>Out so far</p>
              <p className={FIGURE}>{money(out.soFar)}</p>
              <p className="text-xs text-muted-foreground tabular-nums">
                of {money(out.planned)} planned
              </p>
              <Meter
                value={out.soFar}
                max={out.planned}
                mark={month.share}
                tone={
                  out.soFar > out.planned
                    ? "destructive"
                    : over && !steady
                      ? "warning"
                      : "primary"
                }
                label={`${money(out.soFar)} out of ${money(out.planned)} planned`}
                className="mt-0.5 h-2"
              />
            </section>

            {/* a row under the two on a phone, a third column from sm up */}
            <section
              className="col-span-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-t pt-3 sm:col-span-1 sm:grid sm:content-start sm:justify-start sm:gap-1.5 sm:border-0 sm:pt-0"
              aria-label="Where spending is heading"
            >
              <p className={EYEBROW}>Heading for</p>
              <p className="flex flex-wrap items-baseline justify-end gap-x-2 gap-y-1 sm:contents">
                <span className={cn(FIGURE, "max-sm:text-lg")}>
                  {money(out.projected)}
                </span>
                <span
                  className={cn(
                    "w-fit rounded-full px-2 text-xs leading-5 font-semibold tabular-nums",
                    steady
                      ? "bg-muted text-muted-foreground"
                      : over
                        ? "bg-destructive/10 text-destructive"
                        : "bg-positive/10 text-positive"
                  )}
                >
                  {steady
                    ? "on plan"
                    : `${money(Math.abs(out.diff))} ${over ? "over" : "under"}`}
                </span>
              </p>
            </section>
          </div>

          {points.length > 0 && (
            <div className="border-t pt-3">
              <ul className="-mx-2 grid">
                {first.map((p) => (
                  <Point key={p.key} point={p} />
                ))}
              </ul>
              {rest.length > 0 && (
                <details className="group/fold">
                  <summary className="-mx-2 flex min-h-10 cursor-pointer list-none items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground [&::-webkit-details-marker]:hidden">
                    <span className="group-open/fold:hidden">
                      {rest.length} more
                    </span>
                    <span className="hidden group-open/fold:inline">Fewer</span>
                    <CaretDownIcon
                      aria-hidden
                      className="size-3.5 transition-transform group-open/fold:rotate-180"
                    />
                  </summary>
                  <ul className="-mx-2 grid">
                    {rest.map((p) => (
                      <Point key={p.key} point={p} />
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className={TIGHT}>
        <CardContent className="grid gap-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="font-heading text-lg font-semibold">Budgets</h2>
            <p className="text-sm text-muted-foreground tabular-nums">
              <span
                className={cn(
                  "font-semibold",
                  left.amount < 0 ? "text-destructive" : "text-foreground"
                )}
              >
                {money(Math.abs(left.amount))}
              </span>{" "}
              {left.amount < 0 ? "over" : "left to spend"}
              {left.perDay > 0 && ` · ${money(left.perDay)} a day`}
            </p>
          </div>
          <ul className={TILE_GRID}>
            {shown.map((row) => (
              <li key={row.key} className="min-w-0">
                <Link href={`/spending#track-row-${row.key}`} className={TILE}>
                  <BudgetTile row={row} money={money} />
                </Link>
              </li>
            ))}
            {bills && (
              <li className="min-w-0">
                <Link href="/bills" className={TILE}>
                  <Tile
                    icon={ReceiptIcon}
                    name="Bills"
                    amount={money(bills.spent)}
                    caption={
                      bills.due > 0 ? `${money(bills.due)} due` : "all paid"
                    }
                    ring={{
                      value: bills.spent,
                      max: bills.spent + bills.due,
                      tone: "primary",
                      label: `Bills: ${money(bills.spent)} paid, ${money(bills.due)} still due`,
                    }}
                  />
                </Link>
              </li>
            )}
            {oneOffs && (
              <li className="min-w-0">
                <Link href="/bills/one-offs" className={TILE}>
                  <Tile
                    icon={categoryIcon("travel")}
                    name="One-offs"
                    amount={money(oneOffs.spent)}
                    caption={
                      oneOffs.due > 0
                        ? `${money(oneOffs.due)} due`
                        : "this month"
                    }
                    ring={{
                      value: oneOffs.spent,
                      max: oneOffs.spent + oneOffs.due,
                      tone: "primary",
                      label: `One-off payments: ${money(oneOffs.spent)} paid, ${money(oneOffs.due)} still due`,
                    }}
                  />
                </Link>
              </li>
            )}
            {everyday.length > shown.length && (
              <li className="min-w-0">
                <Link href="/spending" className={TILE}>
                  <Tile
                    icon={DotsThreeIcon}
                    name="All budgets"
                    amount={`${everyday.length - shown.length} more`}
                  />
                </Link>
              </li>
            )}
          </ul>
        </CardContent>
      </Card>

      <Card className={TIGHT}>
        <CardContent className="grid gap-3">
          <Fold
            title="Coming in"
            total={
              <>
                {money(income.soFar)}{" "}
                <span className="font-normal text-muted-foreground">
                  of {money(income.expected)}
                </span>
              </>
            }
          >
            <ul className={TILE_GRID}>
              {received.map((s) => (
                <li key={`in:${s.name}`} className="min-w-0">
                  <Link href="/pays/income" className={TILE}>
                    <Tile
                      icon={categoryIcon(s.name)}
                      name={s.name}
                      amount={money(s.amount)}
                      caption="landed"
                    />
                  </Link>
                </li>
              ))}
              {still.map((p) => (
                <li key={`due:${p.name}:${p.date}`} className="min-w-0">
                  <Link href="/pays/income" className={cn(TILE, "opacity-70")}>
                    <Tile
                      icon={CalendarCheckIcon}
                      name={p.name}
                      amount={money(p.amount)}
                      caption={
                        p.status === "late"
                          ? `late, ${day(p.date)}`
                          : day(p.date)
                      }
                      amountClassName={
                        p.status === "late" ? "text-warning" : undefined
                      }
                    />
                  </Link>
                </li>
              ))}
            </ul>
            {missed.length > 0 && (
              <p className="text-xs text-destructive">
                Not counted:{" "}
                {missed.map((p) => `${p.name} (due ${day(p.date)})`).join(", ")}{" "}
                hasn&rsquo;t landed.
              </p>
            )}
          </Fold>

          <Fold
            title="In the bank"
            total={
              <>
                {money(cash)}
                {owing.length > 0 && (
                  <span className="font-normal text-muted-foreground">
                    {" "}
                    · {money(-owed)} owing
                  </span>
                )}
              </>
            }
          >
            <AccountTiles accounts={held} money={money} />
            {owing.length > 0 && (
              <>
                <p className={EYEBROW}>Owing</p>
                <AccountTiles accounts={owing} money={money} />
              </>
            )}
          </Fold>

          <Fold title="Where it goes">
            <MoneyFlow flow={figures.flow} fmt={fmt} />
          </Fold>
        </CardContent>
      </Card>
    </div>
  )
}

/** One thing worth knowing about the month, a tap from where it's set out in full. */
function Point({ point }: { point: StatusPoint }) {
  return (
    <li>
      <Link
        href={point.href}
        className="flex min-h-10 items-start gap-2.5 rounded-lg px-2 py-2 text-sm transition-colors hover:bg-muted/60"
      >
        <span
          aria-hidden
          className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOT[point.tone])}
        />
        <span className="min-w-0 flex-1 text-pretty">{point.text}</span>
        <CaretRightIcon
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
      </Link>
    </li>
  )
}

/** A section that folds away, its total on the right; closed until asked for. Native, so it works before any script loads. */
function Fold({
  title,
  total,
  open = false,
  children,
}: {
  title: string
  total?: ReactNode
  open?: boolean
  children: ReactNode
}) {
  return (
    <details
      open={open}
      className="group/fold grid gap-3 border-t pt-3 first-of-type:border-t-0 first-of-type:pt-0"
    >
      <summary className="-mx-2 flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-2 py-1 transition-colors hover:bg-muted/60 [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-1.5 font-heading font-semibold">
          {title}
          <CaretDownIcon
            aria-hidden
            className="size-3.5 -rotate-90 text-muted-foreground transition-transform group-open/fold:rotate-0"
          />
        </span>
        {total && (
          <span className="text-sm font-semibold tabular-nums">{total}</span>
        )}
      </summary>
      <div className="mt-3 grid gap-3">{children}</div>
    </details>
  )
}

function AccountTiles({
  accounts,
  money,
}: {
  accounts: GlanceAccount[]
  money: (n: number) => string
}) {
  return (
    <ul className={TILE_GRID}>
      {accounts.map((a) => {
        const room = roomOf(a)
        return (
          <li key={a.id} className="min-w-0">
            <Link
              href={`/spending/transactions?account=${a.id}`}
              className={TILE}
            >
              <Tile
                icon={accountIcon(a.type)}
                logo={a.logoUrl}
                name={a.name}
                amount={money(a.balance)}
                amountClassName={a.balance < 0 ? "text-destructive" : undefined}
                caption={
                  room
                    ? `${money(room.left)} left of ${money(room.limit)}`
                    : undefined
                }
                ring={
                  room
                    ? {
                        value: room.used,
                        max: room.limit,
                        tone: room.tone,
                        label: `${a.name}: ${money(room.used)} used of a ${money(room.limit)} limit, ${money(room.left)} left`,
                      }
                    : undefined
                }
              />
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

function BudgetTile({
  row,
  money,
}: {
  row: TrackRow
  money: (n: number) => string
}) {
  const budget = row.budget!
  const left = budget - row.spent
  const tone: MeterTone =
    row.pace === "over"
      ? "destructive"
      : row.pace === "ahead"
        ? "warning"
        : "positive"
  return (
    <Tile
      icon={categoryIcon(row.name)}
      name={row.name}
      amount={left < 0 ? `${money(-left)} over` : `${money(left)} left`}
      amountClassName={
        left < 0
          ? "text-destructive"
          : row.pace === "ahead"
            ? "text-warning"
            : undefined
      }
      caption={`of ${money(budget)}${row.period === "week" ? " a week" : ""}`}
      ring={{
        value: row.spent,
        max: budget,
        mark: row.expected !== null ? row.expected / budget : undefined,
        tone,
        label: `${row.name}: ${money(row.spent)} of ${money(budget)} this ${row.period}`,
      }}
    />
  )
}

/** A group's rows as one: what's been paid and what's still to go out this month. */
function rollUp(rows: TrackRow[]) {
  if (rows.length === 0) return null
  const spent = rows.reduce((s, r) => s + Math.max(0, r.spent), 0)
  const due = rows.reduce((s, r) => s + r.due, 0)
  return spent + due > 0 ? { spent, due } : null
}

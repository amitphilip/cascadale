import type { ReactNode } from "react"
import Link from "next/link"
import { parseISO } from "date-fns"
import {
  CaretDownIcon,
  DotsThreeIcon,
  ReceiptIcon,
  CalendarCheckIcon,
} from "@phosphor-icons/react/ssr"

import { MoneyFlow } from "./money-flow"
import type { MeterTone } from "@/components/meter"
import { accountIcon, categoryIcon } from "@/components/money-icons"
import { Tile, TILE, TILE_GRID } from "@/components/tile"
import { Card, CardContent } from "@/components/ui/card"
import type { AccountType } from "@/lib/db/schema"
import { formatMonth, formatMoney, type MoneyFormat } from "@/lib/format"
import type { MonthFigures, TrackRow } from "@/lib/month-figures"
import { cn } from "@/lib/utils"

/** Cards hold to a phone's width with less padding. */
const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"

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

/**
 * The household's month on one card: what's coming in, what's in the accounts, and how
 * spending is going against the budgets, each a row of tiles that folds away, then the
 * month as a flow and where it ends up.
 */
export function MonthGlance({
  figures,
  accounts,
  today,
  fmt,
}: {
  figures: MonthFigures
  accounts: GlanceAccount[]
  today: string
  fmt: MoneyFormat
}) {
  const money = (n: number) => formatMoney(Math.round(n), fmt)
  const { in: income, out, net, month } = figures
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
  // a few dollars either way is on plan
  const onPlan = Math.abs(out.diff) < Math.max(20, out.planned * 0.01)

  const everyday = figures.rows
    .filter((r) => r.group === "everyday" && r.budget !== null && r.budget > 0)
    .sort((a, b) => b.budget! - a.budget!)
  const shown = everyday.slice(0, EVERYDAY_SHOWN)
  const bills = rollUp(figures.rows.filter((r) => r.group === "bills"))
  const oneOffs = rollUp(figures.rows.filter((r) => r.group === "one_offs"))

  return (
    <Card className={TIGHT}>
      <CardContent className="grid gap-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="font-heading text-2xl font-semibold tracking-[-0.01em]">
            {formatMonth(today.slice(0, 7), fmt.locale)}
          </h2>
          <p className="text-sm text-muted-foreground tabular-nums">
            {month.daysLeft} day{month.daysLeft === 1 ? "" : "s"} to go
          </p>
        </div>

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
                      p.status === "late" ? `late, ${day(p.date)}` : day(p.date)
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
              <p className="text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                Owing
              </p>
              <AccountTiles accounts={owing} money={money} />
            </>
          )}
        </Fold>

        <Fold
          title="Spending"
          total={
            <>
              {money(out.soFar)}{" "}
              <span className="font-normal text-muted-foreground">
                of {money(out.planned)}
              </span>
            </>
          }
        >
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
          <p className="flex flex-wrap items-baseline gap-x-2 text-sm tabular-nums">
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
              {onPlan
                ? "on plan"
                : `${over ? "+" : "−"}${money(Math.abs(out.diff))} ${over ? "over" : "under"}`}
            </span>
          </p>
        </Fold>

        <Fold title="Where it goes" open={false}>
          <MoneyFlow flow={figures.flow} fmt={fmt} />
        </Fold>

        <p className="border-t pt-4 text-sm text-pretty">
          By the end of the month:{" "}
          <span
            className={cn(
              "font-semibold tabular-nums",
              net < 0 ? "text-destructive" : "text-positive"
            )}
          >
            {net < 0 ? `${money(-net)} short` : `${money(net)} to spare`}
          </span>
          <span className="text-muted-foreground">
            {" "}
            · expected in, less where spending is heading.
          </span>
        </p>
      </CardContent>
    </Card>
  )
}

/** A section that folds away, its total on the right. Native, so it works before any script loads. */
function Fold({
  title,
  total,
  open = true,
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
      className="group/fold grid gap-3 border-t pt-4 first-of-type:border-t-0"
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

/** Past these shares of a limit, its ring turns amber, then red. */
const LIMIT_WARN = 0.7
const LIMIT_HIGH = 0.9

/**
 * How much of a card's or overdraft's limit is used and what's left, when the bank gives a
 * limit. What's left is the bank's available figure when it has one, as it counts holds.
 */
function roomOf(a: GlanceAccount) {
  if (a.creditLimit === null || a.creditLimit <= 0) return null
  const limit = a.creditLimit
  const used = Math.max(0, -a.balance)
  const left = Math.max(0, a.bankAvailable ?? limit - used)
  const share = Math.min(1, (limit - left) / limit)
  const tone: MeterTone =
    share >= LIMIT_HIGH
      ? "destructive"
      : share >= LIMIT_WARN
        ? "warning"
        : "primary"
  return { limit, used: limit - left, left, tone, share }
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

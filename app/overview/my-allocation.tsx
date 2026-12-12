import Link from "next/link"
import { addDays, format, parseISO } from "date-fns"
import { CaretDownIcon, CaretRightIcon } from "@phosphor-icons/react/ssr"

import { LineAccountPicker } from "@/app/overview/line-account-picker"
import { AgreeButton, AskToAgreeButton } from "@/app/pays/agree-buttons"
import { FlowPair } from "@/components/flow-pair"
import { Meter, type MeterTone } from "@/components/meter"
import { Card, CardContent } from "@/components/ui/card"
import { payWeek } from "@/lib/allocation-history"
import { formatMonth, formatMoney, noteText, type MoneyFormat } from "@/lib/format"
import type { MyAllocationView } from "@/lib/month"
import type { AllocationStatus, TrackedAllocation } from "@/lib/my-allocation"
import type { AccountType } from "@/lib/db/schema"
import { getAccountsWithBalances } from "@/lib/queries"
import { cn } from "@/lib/utils"

/** Cards hold to a phone's width with less padding. */
const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"

/** A small label over a group of rows. */
const EYEBROW =
  "text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase"

const TONE: Record<AllocationStatus, MeterTone> = {
  done: "positive",
  on_track: "primary",
  behind: "warning",
  untracked: "primary",
  skipped: "primary",
}

/** Opens a chat in Claude, with the Cascadale connector, about this pay's allocation. */
export const TALK_IT_THROUGH = `https://claude.ai/new?q=${encodeURIComponent(
  "Let's do my pay check-in and agree my allocation for this pay."
)}`

/**
 * One of the card's three figures. From sm up they sit side by side, each a stack; on a phone
 * each is a row, its label left and its number right, so all three fit the first screen.
 */
const FIGURE =
  "grid content-start gap-2 max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-baseline max-sm:gap-x-3 max-sm:gap-y-1.5"
const FIGURE_NUMBER =
  "font-heading text-2xl leading-none font-semibold tracking-[-0.015em] tabular-nums sm:text-3xl"
const FIGURE_NOTE = "text-sm text-muted-foreground tabular-nums max-sm:col-span-2"

/** A small link beside the buttons. */
const QUIET_LINK =
  "w-fit text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"

/**
 * A member's allocation for one pay, named by its payday and week: what the usual split and
 * this pay's own lines do with it, how it's going, and whether it's agreed. Your own is agreed
 * right on the card; the other member's can be asked for.
 */
export async function MyAllocationCard({
  allocation: a,
  member,
  mine,
  today,
  fmt,
  footer = true,
  folded = false,
}: {
  allocation: MyAllocationView
  /** whose pay it is */
  member: { id: string; name: string }
  /** it's the signed-in member's own, so they can agree it here */
  mine: boolean
  today: string
  fmt: MoneyFormat
  /** the link through to Pays, on Home */
  footer?: boolean
  /** the lines start folded away under their totals, on Home */
  folded?: boolean
}) {
  const { name } = member
  const money = (n: number) => formatMoney(Math.round(n), fmt)
  const note = (text: string) => noteText(text, fmt)
  // cached for the request, so Home and Pays read the accounts once
  const accounts = await getAccountsWithBalances()
  const types = new Map(accounts.map((x) => [x.id, { type: x.type, logo: x.logoUrl }]))
  // what a line can be pointed at: one with no account, or one with the wrong one
  const choices = accounts.filter((x) => !x.archived).map((x) => ({ id: x.id, name: x.name }))
  const day = (iso: string) =>
    new Intl.DateTimeFormat(fmt.locale, {
      weekday: "short",
      day: "numeric",
      month: "short",
    }).format(parseISO(iso))
  const behind = Math.round(a.byNow - a.done)
  const onPace = behind < Math.max(20, a.byNow * 0.02)
  const { spending, cycle } = a
  const over = spending.left < 0
  // the cycle runs to the day before the next pay
  const lastDay = format(addDays(parseISO(cycle.end), -1), "yyyy-MM-dd")
  const short = (iso: string) =>
    new Intl.DateTimeFormat(fmt.locale, {
      day: "numeric",
      month: "short",
    }).format(parseISO(iso))
  const period = cycle.pay ? "this pay" : "the month"

  if (a.moves.length === 0 && a.bills.length === 0) {
    return (
      <Card className={TIGHT}>
        <CardContent className="grid gap-2">
          <h2 className="font-heading text-lg font-semibold">
            {name}&rsquo;s allocation
          </h2>
          <p className="text-sm text-pretty text-muted-foreground">
            Your usual split doesn&rsquo;t move anything out of your accounts yet.{" "}
            <Link
              href="/pays/split"
              className="font-medium text-foreground underline-offset-4 hover:underline"
            >
              Set up your usual split
            </Link>{" "}
            with Claude
            and each allocation from your pay shows here, with how it&rsquo;s
            going.
          </p>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className={TIGHT}>
      <CardContent className="grid gap-6 max-sm:gap-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <div className="grid gap-0.5">
            <h2 className="font-heading text-lg leading-snug font-semibold text-balance">
              {name}&rsquo;s allocation{" "}
              {cycle.pay
                ? `for the pay of ${day(cycle.start)}`
                : `for ${formatMonth(today.slice(0, 7), fmt.locale)}`}
            </h2>
            {cycle.pay && (
              <p className="text-sm text-muted-foreground tabular-nums">
                <span className="font-medium text-foreground">Week {payWeek(cycle.start)}</span>
                {" · "}
                {cycle.late
                  ? `since payday, ${short(cycle.start)}`
                  : `${short(cycle.start)} – ${short(lastDay)}`}
              </p>
            )}
          </div>
          {a.pay.next && (
            <p
              className={cn(
                "text-sm tabular-nums",
                cycle.late ? "text-warning" : "text-muted-foreground"
              )}
            >
              {cycle.late ? "Next pay late, due" : "Next pay"}{" "}
              {day(a.pay.next.date)} · {money(a.pay.next.amount)}
            </p>
          )}
        </div>

        <div
          className={cn(
            "grid gap-1 rounded-lg px-3 py-2.5 text-sm max-sm:order-1",
            a.shortTerm.agreedAt ? "bg-muted/60" : "bg-warning/10"
          )}
        >
          {a.shortTerm.agreedAt ? (
            <p className="text-pretty">
              <span className="font-semibold">Agreed {short(a.shortTerm.agreedAt.slice(0, 10))}: </span>
              {a.shortTerm.summary ? noteText(a.shortTerm.summary, fmt) : "the usual split, with this pay's own lines below."}
            </p>
          ) : (
            <p className="text-pretty">
              <span className="font-semibold">Not agreed yet. </span>
              Until this pay&rsquo;s allocation is agreed, the usual split applies.
            </p>
          )}
          {a.shortTerm.agreedAt && a.shortTerm.stale && (
            <p className="text-xs text-muted-foreground">
              A pay or a move has come in since this was agreed. Ask Claude to look at it again.
            </p>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
            {mine ? (
              <>
                <AgreeButton again={a.shortTerm.agreedAt !== null} />
                <a href={TALK_IT_THROUGH} target="_blank" rel="noopener noreferrer" className={QUIET_LINK}>
                  Change it with Claude
                </a>
              </>
            ) : (
              !a.shortTerm.agreedAt && <AskToAgreeButton memberId={member.id} name={name} />
            )}
            <Link href="/pays#earlier-pays" className={QUIET_LINK}>
              Earlier pays
            </Link>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3 sm:gap-8">
          <section className={FIGURE} aria-label="Pay">
            <p className={EYEBROW}>Pay</p>
            <p className={FIGURE_NUMBER}>
              {money(a.pay.total)}
            </p>
            <p className={FIGURE_NOTE}>
              {money(a.pay.soFar)} in
              {a.pay.stillDue > 0 && `, ${money(a.pay.stillDue)} still due`}
            </p>
          </section>

          <section className={FIGURE} aria-label="Allocated">
            <p className={EYEBROW}>Allocated</p>
            <p className={FIGURE_NUMBER}>
              {money(a.planned)}
            </p>
            <p className={FIGURE_NOTE}>
              <span className="font-medium text-foreground">
                {money(a.done)}
              </span>{" "}
              gone of {money(a.byNow)} due by now
            </p>
            <Meter
              value={a.done}
              max={a.planned}
              mark={a.planned > 0 ? a.byNow / a.planned : undefined}
              tone={onPace ? "positive" : "warning"}
              label={`${money(a.done)} gone of ${money(a.planned)} allocated, ${money(a.byNow)} due by now`}
              className="h-2 max-sm:col-span-2 sm:mt-1"
            />
            <p
              className={cn(
                "text-xs font-semibold max-sm:col-span-2",
                onPace ? "text-positive" : "text-warning"
              )}
            >
              {onPace ? "On track" : `${money(behind)} behind`}
            </p>
          </section>

          <section className={FIGURE} aria-label="Left for spending">
            <p className={EYEBROW}>Spending</p>
            <p
              className={cn(FIGURE_NUMBER, over && "text-destructive")}
            >
              {over ? `−${money(-spending.left)}` : money(spending.left)}
            </p>
            <p className={FIGURE_NOTE}>
              {over ? "over" : "left"} · {money(spending.spent)} spent of{" "}
              {money(spending.allowance)}
            </p>
            <Meter
              value={spending.spent}
              max={spending.allowance}
              mark={
                spending.allowance > 0
                  ? spending.byNow / spending.allowance
                  : undefined
              }
              tone={
                over
                  ? "destructive"
                  : spending.spent > spending.byNow
                    ? "warning"
                    : "primary"
              }
              label={`${money(spending.spent)} spent of ${money(spending.allowance)} left for spending`}
              className="h-2 max-sm:col-span-2 sm:mt-1"
            />
          </section>
        </div>

        <div
          className={cn(
            "grid items-start border-t max-sm:order-1",
            folded ? "pt-3" : "gap-5 pt-5 lg:grid-cols-2 lg:gap-8"
          )}
        >
          {(a.moves.length > 0 || a.otherMoves.parts.length > 0) && (
            <Group
              title="From the pay"
              items={a.moves}
              extras={a.otherMoves.parts}
              paced
              folded={folded}
              period={period}
              types={types}
              choices={choices}
              money={money}
              note={note}
            />
          )}
          {a.bills.length > 0 && (
            <Group
              title="Bills from these accounts"
              items={a.bills}
              folded={folded}
              period={period}
              money={money}
              note={note}
            />
          )}
        </div>

        {footer && <div className="border-t pt-4 text-sm max-sm:order-1">
          <Link
            href="/pays"
            className="inline-flex min-h-10 w-fit items-center gap-1 font-medium underline-offset-4 hover:underline"
          >
            This pay for both of you <CaretRightIcon aria-hidden />
          </Link>
        </div>}
      </CardContent>
    </Card>
  )
}

function Group({
  title,
  items,
  extras = [],
  paced = false,
  folded = false,
  period,
  types,
  choices = [],
  money,
  note,
}: {
  title: string
  items: TrackedAllocation[]
  /** moves out of your pay the plan doesn't name, decided as they go */
  extras?: { name: string; amount: number }[]
  /** tick where each should be by now; bills go when they're due, so they don't */
  paced?: boolean
  /** starts closed, its total showing: native, so it opens before any script loads */
  folded?: boolean
  /** "this pay" or "the month" */
  period: string
  /** each account's type and logo, for its icon */
  types?: Map<number, { type: AccountType; logo: string | null }>
  /** the accounts a line can be pointed at, when it has none or the wrong one */
  choices?: { id: number; name: string }[]
  money: (n: number) => string
  /** a line's saved reason, as shown: its amounts masked while values are hidden */
  note: (text: string) => string
}) {
  const total = money(
    items.reduce((s, i) => s + i.planned, 0) + extras.reduce((s, e) => s + e.amount, 0)
  )
  const lines = (
    <ul className="grid divide-y divide-border/70">
        {items.map((i) => (
          <li key={i.id} className="grid gap-1.5 py-2.5 first:pt-1">
            <div className="flex items-baseline justify-between gap-3">
              {/* where it goes sits under the title, so a long title can't hide it */}
              <span className="grid min-w-0">
                <span className="flex min-w-0 items-baseline gap-1.5">
                  <span className="truncate font-medium">{i.title}</span>
                  {i.extra && (
                    <span className="shrink-0 text-[0.625rem] font-semibold tracking-[0.06em] text-muted-foreground uppercase">
                      This pay
                    </span>
                  )}
                </span>
                {i.to && (
                  <FlowPair
                    className="mt-1"
                    from={{ name: "Pay", kind: "pay" }}
                    to={{
                      name: i.to,
                      ...(i.toAccountId !== null ? types?.get(i.toAccountId) : null),
                    }}
                    // a usual-split line's account can be changed right here, if it's the wrong one
                    wrapTo={
                      !i.extra && choices.length > 0
                        ? (to) => (
                            <LineAccountPicker
                              planItemId={i.id}
                              title={i.title}
                              accounts={choices}
                              current={i.toAccountId}
                            >
                              {to}
                            </LineAccountPicker>
                          )
                        : undefined
                    }
                  />
                )}
              </span>
              <span className="shrink-0 text-sm tabular-nums">
                {i.done !== null && (
                  <span className="font-medium">{money(i.done)} </span>
                )}
                <span className="text-muted-foreground">
                  {i.done !== null ? "of " : ""}
                  {money(i.planned)}
                </span>
              </span>
            </div>
            {i.done !== null && (
              <Meter
                value={i.done}
                max={i.planned}
                mark={paced && i.planned > 0 ? i.byNow / i.planned : undefined}
                tone={TONE[i.status]}
                label={`${i.title}: ${money(i.done)} of ${money(i.planned)}`}
              />
            )}
            <Status item={i} period={period} money={money} choices={choices} />
            {i.note && (
              <p className="text-xs text-pretty text-muted-foreground">
                <span className="font-medium text-foreground/80">Why:</span>{" "}
                {note(i.note)}
              </p>
            )}
          </li>
        ))}
        {extras.map((e) => (
          <li key={`extra-${e.name}`} className="grid gap-1 py-2.5 first:pt-1">
            <div className="flex items-baseline justify-between gap-3">
              <span className="truncate font-medium">{e.name}</span>
              <span className="shrink-0 text-sm font-medium tabular-nums">
                {money(e.amount)}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              Moved {period}, outside the plan
            </p>
          </li>
        ))}
    </ul>
  )

  if (folded) {
    return (
      <details className="group/fold">
        <summary
          className={cn(
            EYEBROW,
            "-mx-2 flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-2 transition-colors hover:bg-muted/60 [&::-webkit-details-marker]:hidden"
          )}
        >
          <span className="flex items-center gap-1.5">
            {title}
            <span className="font-medium tracking-normal normal-case">
              · {items.length + extras.length} {items.length + extras.length === 1 ? "line" : "lines"}
            </span>
            <CaretDownIcon
              aria-hidden
              className="size-3 -rotate-90 transition-transform group-open/fold:rotate-0"
            />
          </span>
          <span className="tabular-nums">{total}</span>
        </summary>
        <div className="border-t pt-2 pb-3">{lines}</div>
      </details>
    )
  }

  return (
    <section className="grid content-start gap-2">
      <h3
        className={cn(
          EYEBROW,
          "flex items-baseline justify-between border-b pb-2"
        )}
      >
        {title}
        <span className="tabular-nums">{total}</span>
      </h3>
      {lines}
    </section>
  )
}

function Status({
  item: i,
  period,
  money,
  choices,
}: {
  item: TrackedAllocation
  period: string
  money: (n: number) => string
  choices: { id: number; name: string }[]
}) {
  switch (i.status) {
    case "done":
      return <p className="text-xs text-positive">Done for {period}</p>
    case "behind":
      return (
        <p className="text-xs text-warning tabular-nums">
          {money(i.byNow - i.done!)} short of what should have gone by now
        </p>
      )
    case "on_track":
      return (
        <p className="text-xs text-muted-foreground tabular-nums">
          On track · {money(i.planned - i.done!)} still to go
        </p>
      )
    case "skipped":
      return <p className="text-xs text-muted-foreground">Not this pay</p>
    case "untracked":
      // a usual-split line can be given its account here; this pay's own lines are agreed with Claude
      return (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <p className="text-xs text-muted-foreground">
            Can&rsquo;t see this one: the plan doesn&rsquo;t say which account it
            goes to
          </p>
          {!i.extra && choices.length > 0 && (
            <LineAccountPicker planItemId={i.id} title={i.title} accounts={choices} />
          )}
        </div>
      )
  }
}

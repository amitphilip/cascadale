"use client"

import { useState } from "react"
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, LineChart, XAxis, YAxis } from "recharts"

import { useIsMobile } from "@/hooks/use-mobile"

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"

import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart"
import { formatMoney, type MoneyFormat } from "@/lib/format"

export function moneyTooltipRow(fmt: MoneyFormat, config: ChartConfig) {
  // eslint-disable-next-line react/display-name
  return (value: unknown, name: unknown, item: { color?: string }) => (
    <div className="flex w-full items-center gap-2">
      <span
        className="size-2.5 shrink-0 rounded-[2px]"
        style={{ backgroundColor: item.color }}
      />
      <span className="text-muted-foreground">
        {config[String(name)]?.label ?? String(name)}
      </span>
      <span className="ml-auto font-medium text-foreground tabular-nums">
        {formatMoney(Number(value), fmt)}
      </span>
    </div>
  )
}

const cashflowConfig = {
  income: { label: "Income", color: "var(--chart-1)" },
  expense: { label: "Spending", color: "var(--chart-2)" },
} satisfies ChartConfig

export function CashflowChart({
  data,
  fmt,
}: {
  data: { label: string; income: number; expense: number }[]
  fmt: MoneyFormat
}) {
  const mobile = useIsMobile()
  return (
    <ChartContainer config={cashflowConfig} className="aspect-auto h-64 w-full sm:h-72">
      <BarChart data={data} barGap={2} margin={{ left: 0, right: 4 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
        <YAxis
          tickLine={false}
          axisLine={false}
          width={mobile ? 44 : 64}
          tickFormatter={(v: number) => formatMoney(v, fmt, { compact: true })}
        />
        <ChartTooltip
          cursor={{ fillOpacity: 0.4 }}
          content={<ChartTooltipContent formatter={moneyTooltipRow(fmt, cashflowConfig)} />}
        />
        {/* keep legend in bar order rather than alphabetical */}
        <ChartLegend content={<ChartLegendContent />} itemSorter={null} />
        <Bar dataKey="income" fill="var(--color-income)" radius={[4, 4, 0, 0]} maxBarSize={22} />
        <Bar dataKey="expense" fill="var(--color-expense)" radius={[4, 4, 0, 0]} maxBarSize={22} />
      </BarChart>
    </ChartContainer>
  )
}

const spendConfig = {
  spent: { label: "Spent", color: "var(--chart-1)" },
} satisfies ChartConfig

export function CategorySpendChart({
  data,
  fmt,
}: {
  data: { name: string; spent: number }[]
  fmt: MoneyFormat
}) {
  const mobile = useIsMobile()
  return (
    <ChartContainer
      config={spendConfig}
      className="aspect-auto w-full"
      style={{ height: Math.max(120, data.length * 36 + 16) }}
    >
      <BarChart data={data} layout="vertical" margin={{ left: 0, right: 8 }}>
        <XAxis type="number" hide />
        <YAxis
          type="category"
          dataKey="name"
          tickLine={false}
          axisLine={false}
          width={mobile ? 88 : 140}
          tick={{ fontSize: mobile ? 11 : 12 }}
        />
        <ChartTooltip
          cursor={{ fillOpacity: 0.4 }}
          content={<ChartTooltipContent hideLabel formatter={(v, _n, item) => (
            <div className="flex w-full items-center gap-2">
              <span className="text-muted-foreground">{(item.payload as { name: string }).name}</span>
              <span className="ml-auto font-medium text-foreground tabular-nums">
                {formatMoney(Number(v), fmt)}
              </span>
            </div>
          )} />}
        />
        <Bar dataKey="spent" fill="var(--color-spent)" radius={4} barSize={16} />
      </BarChart>
    </ChartContainer>
  )
}

const incomeConfig = {
  regular: { label: "Regular pay", color: "var(--chart-1)" },
  oneOff: { label: "One-offs", color: "var(--chart-2)" },
  rate: { label: "Regular rate /mo", color: "var(--foreground)" },
} satisfies ChartConfig

/** Income received per month, one-offs stacked on regular pay, with the regular run rate. */
export function IncomeChart({
  data,
  fmt,
}: {
  data: { label: string; regular: number; oneOff: number; rate: number }[]
  fmt: MoneyFormat
}) {
  const mobile = useIsMobile()
  return (
    <ChartContainer config={incomeConfig} className="aspect-auto h-64 w-full sm:h-72">
      <ComposedChart data={data} margin={{ left: 0, right: 4, top: 8 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
        <YAxis
          tickLine={false}
          axisLine={false}
          width={mobile ? 44 : 64}
          tickFormatter={(v: number) => formatMoney(v, fmt, { compact: true })}
        />
        <ChartTooltip
          cursor={{ fillOpacity: 0.4 }}
          content={<ChartTooltipContent formatter={moneyTooltipRow(fmt, incomeConfig)} />}
        />
        <ChartLegend content={<ChartLegendContent />} itemSorter={null} />
        <Bar
          dataKey="regular"
          stackId="income"
          fill="var(--color-regular)"
          stroke="var(--card)"
          strokeWidth={1}
          maxBarSize={28}
        />
        <Bar
          dataKey="oneOff"
          stackId="income"
          fill="var(--color-oneOff)"
          stroke="var(--card)"
          strokeWidth={1}
          radius={[4, 4, 0, 0]}
          maxBarSize={28}
        />
        <Line
          dataKey="rate"
          type="stepAfter"
          stroke="var(--color-rate)"
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 4 }}
        />
      </ComposedChart>
    </ChartContainer>
  )
}

const payConfig = {
  allocated: { label: "Allocated", color: "var(--chart-1)" },
  gone: { label: "Gone", color: "var(--chart-2)" },
} satisfies ChartConfig

export type PayPoint = {
  /** the payday, ISO */
  start: string
  /** "9 Dec" */
  label: string
  /** "Wed 9 Dec" */
  day: string
  week: number
  /** "Agreed", "Not agreed: usual split applied"… */
  status: string
  /** null when nothing was saved for the pay */
  allocated: number | null
  /** null when the pay's moves weren't tracked */
  gone: number | null
}

/** A pay on the x axis: its payday with the week under it. */
function payTick(byStart: Map<string, PayPoint>) {
  // eslint-disable-next-line react/display-name
  return ({ x, y, payload }: { x: number | string; y: number | string; payload: { value: unknown } }) => {
    const d = byStart.get(String(payload.value))
    return (
      <text x={x} y={y} textAnchor="middle" className="fill-muted-foreground">
        <tspan x={x} dy="0.71em">
          {d?.label ?? String(payload.value)}
        </tspan>
        {d && (
          <tspan x={x} dy="1.25em" fontSize={10}>
            wk {d.week}
          </tspan>
        )}
      </text>
    )
  }
}

/** A pay heading its tooltip: which pay it is, and whether it was agreed. */
function payTooltipLabel(_value: unknown, payload: readonly { payload?: unknown }[] | undefined) {
  const d = payload?.[0]?.payload as PayPoint | undefined
  return d ? (
    <span className="grid">
      <span>
        Pay of {d.day} · week {d.week}
      </span>
      <span className="font-normal text-muted-foreground">{d.status}</span>
    </span>
  ) : null
}

/** Each pay's allocation side by side, oldest first: what was allocated and how much of it went. */
export function PayByPayChart({ data, fmt }: { data: PayPoint[]; fmt: MoneyFormat }) {
  const mobile = useIsMobile()
  const byStart = new Map(data.map((d) => [d.start, d]))
  return (
    <ChartContainer config={payConfig} className="aspect-auto h-56 w-full">
      <BarChart data={data} barGap={2} margin={{ left: 0, right: 4, top: 8 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="start"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={12}
          height={44}
          // the payday with its week under it; the formatter sizes the tick so crowded ones drop out
          tickFormatter={(v: string) => byStart.get(v)?.label ?? v}
          tick={payTick(byStart)}
        />
        <YAxis
          tickLine={false}
          axisLine={false}
          width={mobile ? 44 : 64}
          tickFormatter={(v: number) => formatMoney(v, fmt, { compact: true })}
        />
        <ChartTooltip
          cursor={{ fillOpacity: 0.4 }}
          content={
            <ChartTooltipContent labelFormatter={payTooltipLabel} formatter={moneyTooltipRow(fmt, payConfig)} />
          }
        />
        {/* keep legend in bar order rather than alphabetical */}
        <ChartLegend content={<ChartLegendContent />} itemSorter={null} />
        <Bar dataKey="allocated" fill="var(--color-allocated)" radius={[4, 4, 0, 0]} maxBarSize={22} />
        <Bar dataKey="gone" fill="var(--color-gone)" radius={[4, 4, 0, 0]} maxBarSize={22} />
      </BarChart>
    </ChartContainer>
  )
}

export type PayLineKey = {
  /** the key its amounts sit under in each point */
  id: string
  title: string
  color: string
}

const TOTAL_LINES: PayLineKey[] = [
  { id: "allocated", title: "Allocated", color: "var(--chart-1)" },
  { id: "gone", title: "Gone", color: "var(--chart-2)" },
]

/**
 * The allocation pay after pay as lines, oldest pay first: one for each line of it, turned on
 * and off from the key under the chart, or just the total with how much of it went.
 */
export function PayLinesChart({
  data,
  lines,
  fmt,
}: {
  /** each pay, with each line's amount under its id; null where the pay didn't have it */
  data: (PayPoint & Record<string, string | number | null>)[]
  lines: PayLineKey[]
  fmt: MoneyFormat
}) {
  const mobile = useIsMobile()
  const [mode, setMode] = useState<"lines" | "total">("lines")
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const byStart = new Map<string, PayPoint>(data.map((d) => [d.start, d]))
  const total = mode === "total"
  const keys = total ? TOTAL_LINES : lines
  const drawn = total ? keys : keys.filter((k) => !hidden.has(k.id))
  const config: ChartConfig = Object.fromEntries(keys.map((k) => [k.id, { label: k.title, color: k.color }]))
  const row = moneyTooltipRow(fmt, config)

  function toggle(id: string) {
    setHidden((h) => {
      const next = new Set(h)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Tabs value={mode} onValueChange={(v) => setMode(v === "total" ? "total" : "lines")} className="w-full sm:w-auto">
          <TabsList aria-label="What to chart" className="w-full sm:w-fit">
            <TabsTrigger value="lines">Each line</TabsTrigger>
            <TabsTrigger value="total">Total</TabsTrigger>
          </TabsList>
        </Tabs>
        {!total && lines.length > 1 && (
          <div className="flex gap-3 text-xs font-medium text-muted-foreground">
            <button type="button" className="underline-offset-4 hover:text-foreground hover:underline" onClick={() => setHidden(new Set())}>
              Show all
            </button>
            <button
              type="button"
              className="underline-offset-4 hover:text-foreground hover:underline"
              onClick={() => setHidden(new Set(lines.map((l) => l.id)))}
            >
              Hide all
            </button>
          </div>
        )}
      </div>

      {drawn.length === 0 ? (
        <p className="grid h-72 place-items-center rounded-lg bg-muted/40 text-sm text-muted-foreground sm:h-80">
          Turn a line on below to chart it.
        </p>
      ) : (
        <ChartContainer config={config} className="aspect-auto h-72 w-full sm:h-80">
          <LineChart data={data} margin={{ left: 0, right: 12, top: 8 }}>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="start"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              minTickGap={12}
              height={44}
              padding={{ left: 16, right: 16 }}
              tickFormatter={(v: string) => byStart.get(v)?.label ?? v}
              tick={payTick(byStart)}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={mobile ? 44 : 64}
              tickFormatter={(v: number) => formatMoney(v, fmt, { compact: true })}
            />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  labelFormatter={payTooltipLabel}
                  // a pay that didn't have the line has no row
                  formatter={(value, name, item) => (value == null ? null : row(value, name, item))}
                />
              }
            />
            {drawn.map((k) => (
              <Line
                key={k.id}
                dataKey={k.id}
                type="linear"
                stroke={k.color}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                dot={{ r: 4, fill: k.color, stroke: "var(--card)", strokeWidth: 2 }}
                activeDot={{ r: 5 }}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ChartContainer>
      )}

      {/* the key: in Each line it turns lines on and off */}
      <ul className="flex flex-wrap gap-2">
        {keys.map((k) => {
          const on = total || !hidden.has(k.id)
          const swatch = (
            <span
              className="size-2.5 shrink-0 rounded-full border-2"
              style={{ borderColor: k.color, backgroundColor: on ? k.color : "transparent" }}
              aria-hidden
            />
          )
          return (
            <li key={k.id}>
              {total ? (
                <span className="flex items-center gap-1.5 px-1 text-xs">
                  {swatch}
                  {k.title}
                </span>
              ) : (
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(k.id)}
                  className={cn(
                    "flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors hover:bg-muted",
                    on ? "border-border text-foreground" : "border-transparent text-muted-foreground"
                  )}
                >
                  {swatch}
                  {k.title}
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

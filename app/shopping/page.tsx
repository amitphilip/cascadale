import type { Metadata } from "next"
import { CameraIcon } from "@phosphor-icons/react/ssr"

import { Meter, type MeterTone } from "@/components/meter"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { formatMoney } from "@/lib/format"
import { loadShoppingPage } from "@/lib/groceries-data"
import { getSettings } from "@/lib/queries"

import { Checklist } from "./checklist"
import { Suggestions, UseSoonList } from "./side-cards"

export const metadata: Metadata = { title: "Shopping" }

/** Cards hold to a phone's width with less padding. */
const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"

const RECEIPT_WITH_CLAUDE = `https://claude.ai/new?q=${encodeURIComponent(
  "Here's a photo of our grocery receipt. Save it to Cascadale and tell me what it shows."
)}`

const TONE: Record<string, MeterTone> = { over: "destructive", ahead: "warning", on_pace: "positive" }

/**
 * The household's shared shopping list as a checklist, by aisle, with what's left in the
 * groceries budget. With receipts saved through Claude, also what's usually due again and the
 * perishables to use soon; without them, just the list.
 */
export default async function ShoppingPage() {
  const [view, fmt] = await Promise.all([loadShoppingPage(), getSettings()])
  const items = [...view.toGet.flatMap((g) => g.items), ...view.ticked]
  const budget = view.groceriesBudget

  return (
    <>
      <PageHeader
        title="Shopping list"
        description="Shared between you both. Tick things off in the shop; ask Claude to add to it from anywhere."
      >
        <Button
          variant="outline"
          className="max-sm:w-full"
          nativeButton={false}
          render={<a href={RECEIPT_WITH_CLAUDE} target="_blank" rel="noopener noreferrer" />}
        >
          <CameraIcon aria-hidden />
          Add a receipt with Claude
        </Button>
      </PageHeader>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Checklist items={items} catalogue={view.add.catalogue} prompts={view.add.prompts} />

        <div className="grid gap-6">
          {budget && (
            <Card className={TIGHT} size="sm">
              <CardHeader>
                <CardDescription>
                  Left in {budget.name} this {budget.period}
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">{formatMoney(budget.left, fmt)}</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-2">
                <Meter
                  value={budget.spent}
                  max={budget.budget}
                  tone={TONE[budget.pace]}
                  label={`${formatMoney(budget.spent, fmt)} spent of ${formatMoney(budget.budget, fmt)}`}
                />
                <p className="text-xs text-muted-foreground tabular-nums">
                  {formatMoney(budget.spent, fmt)} spent of {formatMoney(budget.budget, fmt)}
                </p>
              </CardContent>
            </Card>
          )}

          {view.suggestions.length > 0 && <Suggestions suggestions={view.suggestions} />}

          {view.useSoon.length > 0 && (
            <UseSoonList items={view.useSoon} note={view.useByNote} locale={fmt.locale} />
          )}

          {!view.hasReceipts && (
            <Card className={TIGHT} size="sm">
              <CardHeader>
                <CardTitle>Receipts are optional</CardTitle>
                <CardDescription className="text-pretty">
                  Share a photo of a grocery receipt with Claude and it splits the shop by aisle, ticks off what you
                  bought, and over time suggests what you usually need and which perishables to use soon.
                </CardDescription>
              </CardHeader>
            </Card>
          )}
        </div>
      </div>
    </>
  )
}

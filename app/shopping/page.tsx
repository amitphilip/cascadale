import type { Metadata } from "next"

import { Meter, type MeterTone } from "@/components/meter"
import { PageHeader } from "@/components/page-header"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { formatMoney } from "@/lib/format"
import { loadShoppingPage } from "@/lib/groceries-data"
import { getMoneyFormat } from "@/lib/queries"
import { waitingPhotosWithLinks } from "@/lib/receipt-photos"

import { Checklist } from "./checklist"
import { SnapReceipt, WaitingPhotos } from "./receipt-photos"
import { Suggestions, UseSoonList } from "./side-cards"

export const metadata: Metadata = { title: "Shopping" }

/** Cards hold to a phone's width with less padding. */
const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"

const TONE: Record<string, MeterTone> = { over: "destructive", ahead: "warning", on_pace: "positive" }

/**
 * The household's shared shopping list as a checklist, by aisle, with what's left in the
 * groceries budget, and any receipt photos waiting for Claude. With receipts saved through Claude, also what's usually due again and the
 * perishables to use soon; without them, just the list.
 */
export default async function ShoppingPage() {
  const [view, fmt, photos] = await Promise.all([loadShoppingPage(), getMoneyFormat(), waitingPhotosWithLinks()])
  const items = [...view.toGet.flatMap((g) => g.items), ...view.ticked]
  const budget = view.groceriesBudget

  return (
    <>
      <PageHeader
        title="Shopping list"
        description="Shared between you both. Tick things off in the shop; ask Claude to add to it from anywhere."
      >
        <SnapReceipt className="max-sm:w-full" />
      </PageHeader>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Checklist items={items} catalogue={view.add.catalogue} prompts={view.add.prompts} />

        <div className="grid gap-6">
          <WaitingPhotos photos={photos} />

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

          {!view.hasReceipts && photos.length === 0 && (
            <Card className={TIGHT} size="sm">
              <CardHeader>
                <CardTitle>Receipts are optional</CardTitle>
                <CardDescription className="text-pretty">
                  Snap a grocery receipt and Claude reads it next time you talk to it: it splits the shop by aisle,
                  ticks off what you bought, and over time suggests what you usually need and which perishables to use
                  soon.
                </CardDescription>
              </CardHeader>
            </Card>
          )}
        </div>
      </div>
    </>
  )
}

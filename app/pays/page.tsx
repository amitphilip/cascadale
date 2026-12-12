import type { Metadata } from "next"
import Link from "next/link"
import { Suspense } from "react"

import { EARLIER_PAYS, EarlierPays } from "./earlier-pays"
import { MyAllocationCard } from "@/app/overview/my-allocation"
import { PageHeader } from "@/components/page-header"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { loadMyAllocation } from "@/lib/month"
import { getCurrentPlan } from "@/lib/plan-data"
import { loadPlanInputs } from "@/lib/plan-inputs"
import { getMembers } from "@/lib/planning/data"
import { getAccountHolders, getMoneyFormat } from "@/lib/queries"
import { todayLocal } from "@/supabase/functions/_shared/akahu"

export const metadata: Metadata = { title: "This pay" }

/**
 * This pay for both members: each one's allocation for the pay it belongs to, named by its
 * payday and week (the usual split with that pay's own lines), how it's going, and whether
 * it's agreed. You agree your own right on its card or with Claude; the other member agrees
 * theirs, and can be asked to. Under them, the pays before: a chart and each pay's lines.
 */
export default async function ThisPayPage() {
  const [{ members, you }, holders, plan, inputs, fmt] = await Promise.all([
    getMembers(),
    getAccountHolders(),
    getCurrentPlan(),
    loadPlanInputs(),
    getMoneyFormat(),
  ])
  const today = todayLocal()
  // you first, then the other member
  const ordered = [...members].sort((a, b) => Number(b.id === you) - Number(a.id === you))
  const pays = await Promise.all(
    ordered.map(async (m) => {
      const mine = [...holders].filter(([, h]) => h === m.id).map(([id]) => id)
      const allocation = mine.length > 0 ? await loadMyAllocation({ memberId: m.id, mine, plan, inputs }) : null
      return { member: m, allocation }
    })
  )

  return (
    <>
      <PageHeader
        title="This pay"
        description="Every pay gets its own allocation, starting from the usual split. Agree it as it stands, or change it for this pay with Claude."
      />

      <div className="grid items-start gap-6">
        {pays.map(({ member, allocation }) =>
          allocation ? (
            <MyAllocationCard
              key={member.id}
              allocation={allocation}
              member={member}
              mine={member.id === you}
              today={today}
              fmt={fmt}
              footer={false}
            />
          ) : (
            <Card key={member.id}>
              <CardContent className="grid gap-2 text-sm">
                <h2 className="font-heading text-lg font-semibold">{member.name}</h2>
                <p className="text-pretty text-muted-foreground">
                  No accounts are marked as {member.id === you ? "yours" : `${member.name}'s`} yet, so there&rsquo;s no
                  pay to allocate.{" "}
                  <Link href="/accounts" className="font-medium text-foreground underline-offset-4 hover:underline">
                    Mark accounts
                  </Link>
                </p>
              </CardContent>
            </Card>
          )
        )}
      </div>

      {/* the anchor sits outside the boundary, so a link to it lands before the pays stream in */}
      <div id={EARLIER_PAYS} className="scroll-mt-24">
        <Suspense fallback={<Skeleton className="h-64 rounded-2xl" />}>
          <EarlierPays members={ordered} you={you} fmt={fmt} />
        </Suspense>
      </div>
    </>
  )
}

import type { Metadata } from "next"
import Link from "next/link"

import { AgreeButton, AskToAgreeButton } from "./agree-buttons"
import { MyAllocationCard, TALK_IT_THROUGH } from "@/app/overview/my-allocation"
import { PageHeader } from "@/components/page-header"
import { Card, CardContent } from "@/components/ui/card"
import { loadMyAllocation } from "@/lib/month"
import { getCurrentPlan } from "@/lib/plan-data"
import { loadPlanInputs } from "@/lib/plan-inputs"
import { getMembers } from "@/lib/planning/data"
import { getAccountHolders, getSettings } from "@/lib/queries"
import { todayLocal } from "@/supabase/functions/_shared/akahu"

export const metadata: Metadata = { title: "This pay" }

/** A small link beside the buttons. */
const QUIET_LINK =
  "w-fit text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"

/**
 * This pay for both members, side by side: each one's allocation (the usual split with this
 * pay's own lines), how it's going, and whether it's agreed. You agree your own here or with
 * Claude; the other member agrees theirs, and can be asked to.
 */
export default async function ThisPayPage() {
  const [{ members, you }, holders, plan, inputs, fmt] = await Promise.all([
    getMembers(),
    getAccountHolders(),
    getCurrentPlan(),
    loadPlanInputs(),
    getSettings(),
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
        description="Each pay starts from the usual split. Agree it as it stands, or change it for this pay with Claude."
      />

      <div className="grid items-start gap-6">
        {pays.map(({ member, allocation }) =>
          allocation ? (
            <MyAllocationCard
              key={member.id}
              allocation={allocation}
              name={member.name}
              today={today}
              fmt={fmt}
              footer={false}
            >
              {member.id === you ? (
                <>
                  <AgreeButton again={allocation.shortTerm.agreedAt !== null} />
                  <a href={TALK_IT_THROUGH} target="_blank" rel="noopener noreferrer" className={QUIET_LINK}>
                    Change it with Claude
                  </a>
                </>
              ) : (
                !allocation.shortTerm.agreedAt && <AskToAgreeButton memberId={member.id} name={member.name} />
              )}
            </MyAllocationCard>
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
    </>
  )
}

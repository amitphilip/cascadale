import type { Metadata } from "next"

import { ContextSection, ConfirmList, type Entry } from "./context-editor"
import { PageHeader } from "@/components/page-header"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { BUCKET_INFO, BUCKET_LIMIT, CONTEXT_BUCKETS } from "@/lib/household/buckets"
import { getContext } from "@/lib/household/context"
import { getMoneyFormat } from "@/lib/queries"

export const metadata: Metadata = { title: "Household" }

/**
 * The household's context, as Claude reads it: the family's and each person's entries, a
 * bucket at a time. Each person edits what's about them and the family; what they add about
 * their partner waits for the partner to confirm, so nothing about someone is kept without
 * them seeing it.
 */
export default async function HouseholdPage() {
  const [context, fmt] = await Promise.all([getContext(), getMoneyFormat()])
  const you = context.members.find((m) => m.isYou)
  const others = context.members.filter((m) => !m.isYou)

  const forPerson = (aboutMemberId: string | null) =>
    context.buckets.map((b) => ({
      bucket: b.bucket,
      entries: b.entries.filter((e) => e.aboutMemberId === aboutMemberId) as Entry[],
    }))

  const toConfirm = context.waitingToConfirm.filter((e) => e.aboutMemberId === you?.id) as Entry[]
  const waiting = context.waitingToConfirm.filter((e) => e.aboutMemberId !== you?.id) as Entry[]

  const buckets = CONTEXT_BUCKETS.map((b) => ({ bucket: b, ...BUCKET_INFO[b] }))

  return (
    <>
      <PageHeader
        title="Household"
        description={`What Claude knows about your family and each of you, so its advice fits. One line each, in small buckets of up to ${BUCKET_LIMIT}. You can change anything about you or the family; what you add about someone else waits for them to confirm it.`}
      />

      {toConfirm.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>For you to confirm</CardTitle>
            <CardDescription>Added about you by someone else. It&rsquo;s kept only once you confirm it.</CardDescription>
          </CardHeader>
          <CardContent>
            <ConfirmList entries={toConfirm} locale={fmt.locale} />
          </CardContent>
        </Card>
      )}

      <ContextSection
        title="Family"
        description="Shared rules, goals and dates for the whole household."
        aboutMemberId={null}
        mine
        groups={forPerson(null)}
        buckets={buckets}
        locale={fmt.locale}
      />
      {you && (
        <ContextSection
          title={`${you.name} (you)`}
          description="Your profile, preferences and how you like to be coached. Only you can change these."
          aboutMemberId={you.id}
          mine
          groups={forPerson(you.id)}
          buckets={buckets}
          locale={fmt.locale}
        />
      )}
      {others.map((m) => (
        <ContextSection
          key={m.id}
          title={m.name}
          description={`What you add or change here is sent to ${m.name} to confirm first.`}
          aboutMemberId={m.id}
          mine={false}
          partnerName={m.name}
          groups={forPerson(m.id)}
          waiting={waiting.filter((e) => e.aboutMemberId === m.id)}
          buckets={buckets}
          locale={fmt.locale}
        />
      ))}
    </>
  )
}

"use client"

import { useOptimistic, useState, useTransition } from "react"
import Link from "next/link"
import { BellRingingIcon, CaretRightIcon, ChatCircleTextIcon, CheckCircleIcon, CircleIcon } from "@phosphor-icons/react"
import { toast } from "sonner"

import { answerMessage, completeInboxItem } from "@/app/inbox-actions"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { formatDate } from "@/lib/format"
import { cn } from "@/lib/utils"

/** What lib/inbox.ts's InboxItem carries, as the page passes it down. */
export type InboxRow = {
  key: string
  source: "message" | "plan" | "note" | "nudge"
  title: string
  detail: string | null
  dueDate: string | null
  createdAt: string
  href: string | null
  message?: { from: string; decide: boolean }
}

type Answer = "approve" | "reject" | "reply"

/** Shown before "Show all". */
const FIRST = 5

const SOURCE_LABEL: Record<InboxRow["source"], string> = {
  message: "From your partner",
  nudge: "From Cascadale",
  plan: "From your plan",
  note: "Open item",
}

const ANSWERED: Record<Answer, string> = { approve: "Approved", reject: "Rejected", reply: "Reply sent" }

/**
 * Everything that needs you, most urgent first: your partner's messages and Cascadale's,
 * then to-dos by due date.
 */
export function InboxList({ items, today, locale }: { items: InboxRow[]; today: string; locale: string }) {
  const [shown, removeShown] = useOptimistic(items, (rows, key: string) => rows.filter((r) => r.key !== key))
  const [, startTransition] = useTransition()
  const [all, setAll] = useState(false)

  if (shown.length === 0) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <CheckCircleIcon weight="fill" className="size-4 text-positive" aria-hidden />
        Nothing needs you right now.
      </p>
    )
  }

  function done(item: InboxRow) {
    startTransition(async () => {
      removeShown(item.key)
      try {
        const res = await completeInboxItem(item.key)
        if (res.ok) toast.success(item.source === "nudge" ? "Dismissed" : "Done")
        else toast.error(res.error)
      } catch {
        toast.error("Couldn't reach the server. Try again.")
      }
    })
  }

  function answer(item: InboxRow, response: Answer, reply?: string) {
    const id = Number(item.key.split(":")[1])
    startTransition(async () => {
      removeShown(item.key)
      try {
        const res = await answerMessage({ id, response, reply })
        if (res.ok) toast.success(ANSWERED[response])
        else toast.error(res.error)
      } catch {
        toast.error("Couldn't reach the server. Try again.")
      }
    })
  }

  const visible = all ? shown : shown.slice(0, FIRST)
  return (
    <div className="grid gap-2">
      <ul className="-mx-2 grid divide-y divide-border/70">
        {visible.map((item) => (
          <InboxEntry
            key={item.key}
            item={item}
            today={today}
            locale={locale}
            onDone={() => done(item)}
            onAnswer={(response, reply) => answer(item, response, reply)}
          />
        ))}
      </ul>
      {shown.length > FIRST && (
        <Button variant="ghost" size="sm" className="-ml-1 justify-self-start text-primary" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${shown.length}`}
        </Button>
      )}
    </div>
  )
}

function due(dueDate: string, today: string, locale: string) {
  if (dueDate < today) return { text: `Overdue · was due ${formatDate(dueDate, locale)}`, urgent: true }
  if (dueDate === today) return { text: "Due today", urgent: true }
  return { text: `Due ${formatDate(dueDate, locale)}`, urgent: false }
}

function InboxEntry({
  item,
  today,
  locale,
  onDone,
  onAnswer,
}: {
  item: InboxRow
  today: string
  locale: string
  onDone: () => void
  onAnswer: (response: Answer, reply?: string) => void
}) {
  const nudge = item.source === "nudge"
  const message = item.message
  const [replying, setReplying] = useState(false)
  const [reply, setReply] = useState("")
  // "review" clears itself once the merchants are categorised, so it has nothing to tick
  const tickable = item.key !== "review"
  const when = item.dueDate ? due(item.dueDate, today, locale) : null

  const body = (
    <span className="grid min-w-0 gap-0.5">
      <span
        className={cn(
          "text-[0.6875rem] font-semibold tracking-[0.06em] uppercase",
          nudge || message ? "text-primary" : "text-muted-foreground"
        )}
      >
        {message ? `From ${message.from}` : SOURCE_LABEL[item.source]}
      </span>
      <span className="font-medium text-pretty text-foreground">{item.title}</span>
      {item.detail && <span className="text-sm text-pretty text-muted-foreground">{item.detail}</span>}
      {when && (
        <span
          className={cn(
            "mt-0.5 w-fit rounded-full text-xs tabular-nums",
            when.urgent ? "bg-destructive/10 px-2 py-0.5 font-medium text-destructive" : "text-muted-foreground"
          )}
        >
          {when.text}
        </span>
      )}
    </span>
  )

  return (
    <li
      className={cn(
        "flex flex-wrap items-start gap-1 py-1",
        (nudge || message) && "my-1 rounded-xl border-none bg-accent py-1.5"
      )}
    >
      {message ? (
        <span className="flex size-11 shrink-0 items-center justify-center" aria-hidden>
          <ChatCircleTextIcon weight="duotone" className="size-5 text-primary" />
        </span>
      ) : nudge ? (
        <span className="flex size-11 shrink-0 items-center justify-center" aria-hidden>
          <BellRingingIcon weight="duotone" className="size-5 text-primary" />
        </span>
      ) : tickable ? (
        <button
          type="button"
          onClick={onDone}
          aria-label={`Mark done: ${item.title}`}
          className="group flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-muted/60"
        >
          <CircleIcon className="size-5 text-foreground/30 group-hover:hidden" />
          <CheckCircleIcon weight="fill" className="hidden size-5 text-positive group-hover:block" />
        </button>
      ) : (
        <span className="flex size-11 shrink-0 items-center justify-center" aria-hidden>
          <CircleIcon className="size-5 text-foreground/15" />
        </span>
      )}

      {item.href ? (
        <Link
          href={item.href}
          className="group/row flex min-w-0 flex-1 items-start justify-between gap-2 rounded-lg py-2.5 pr-3 transition-colors hover:bg-muted/50"
        >
          {body}
          <CaretRightIcon className="mt-5 shrink-0 text-muted-foreground transition-transform group-hover/row:translate-x-0.5" aria-hidden />
        </Link>
      ) : (
        <div className="min-w-0 flex-1 py-2.5 pr-3">{body}</div>
      )}

      {nudge && (
        <Button variant="outline" size="sm" className="my-2 mr-2 shrink-0 bg-card" onClick={onDone}>
          Got it
        </Button>
      )}

      {message && (
        <div className="grid w-full gap-2 pr-2 pb-2 pl-12">
          {replying && (
            <Textarea
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              maxLength={500}
              rows={2}
              placeholder={`Your reply to ${message.from}`}
              aria-label={`Reply to ${message.from}`}
              className="bg-card"
              autoFocus
            />
          )}
          <div className="flex flex-wrap gap-2">
            {replying ? (
              <>
                <Button size="sm" disabled={!reply.trim()} onClick={() => onAnswer("reply", reply)}>
                  Send reply
                </Button>
                {message.decide && (
                  <Button variant="outline" size="sm" className="bg-card" disabled={!reply.trim()} onClick={() => onAnswer("reject", reply)}>
                    Reject with this reason
                  </Button>
                )}
                <Button variant="ghost" size="sm" onClick={() => setReplying(false)}>
                  Cancel
                </Button>
              </>
            ) : (
              <>
                {message.decide ? (
                  <>
                    <Button size="sm" onClick={() => onAnswer("approve")}>
                      Approve
                    </Button>
                    <Button variant="outline" size="sm" className="bg-card" onClick={() => onAnswer("reject")}>
                      Reject
                    </Button>
                  </>
                ) : (
                  <Button variant="outline" size="sm" className="bg-card" onClick={onDone}>
                    Done
                  </Button>
                )}
                <Button variant="ghost" size="sm" onClick={() => setReplying(true)}>
                  Reply
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </li>
  )
}

"use client"

import { useOptimistic, useState, useTransition } from "react"
import Link from "next/link"
import {
  BellRingingIcon,
  CaretRightIcon,
  CheckCircleIcon,
  CircleIcon,
  ListChecksIcon,
  QuestionIcon,
  UsersIcon,
} from "@phosphor-icons/react"
import { toast } from "sonner"

import { answerInboxQuestion, completeInboxItem } from "@/app/inbox-actions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { formatDate } from "@/lib/format"
import type { InboxItem } from "@/lib/inbox"
import { cn } from "@/lib/utils"

/** What lib/inbox.ts's InboxItem carries, as the page passes it down. */
export type InboxRow = InboxItem

type Reply = { value: boolean | number | string; note?: string; forBoth?: boolean }

/** Shown before "Show all". */
const FIRST = 5

/** Approvals of usual-split changes this many or more go together as one entry. */
const BUNDLE_FROM = 3

/** Approvals shown in a bundle before "Show all". */
const BUNDLE_FIRST = 4

const isSplitApproval = (r: InboxRow) => r.question?.kind === "approval" && r.question.refType === "pending_change"

type Entry = { kind: "item"; item: InboxRow } | { kind: "bundle"; items: InboxRow[] }

/** The inbox's entries: approvals of the usual split as one, where the first of them stood. */
function entriesOf(rows: InboxRow[]): Entry[] {
  const approvals = rows.filter(isSplitApproval)
  if (approvals.length < BUNDLE_FROM) return rows.map((item) => ({ kind: "item", item }))
  const out: Entry[] = []
  for (const item of rows) {
    if (!isSplitApproval(item)) out.push({ kind: "item", item })
    else if (item === approvals[0]) out.push({ kind: "bundle", items: approvals })
  }
  return out
}

/**
 * Everything that needs you, most urgent first: questions waiting on you (answered here),
 * Cascadale's messages, and merchants to categorise.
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

  function run(item: InboxRow, act: () => Promise<{ ok: boolean; error?: string }>, success: string) {
    startTransition(async () => {
      removeShown(item.key)
      try {
        const res = await act()
        if (res.ok) toast.success(success)
        else toast.error(res.error)
      } catch {
        toast.error("Couldn't reach the server. Try again.")
      }
    })
  }

  const entries = entriesOf(shown)
  const visible = all ? entries : entries.slice(0, FIRST)
  const answer = (item: InboxRow, reply: Reply) =>
    run(item, () => answerInboxQuestion({ id: item.question!.id, ...reply }), "Answered")
  const done = (item: InboxRow) =>
    run(item, () => completeInboxItem(item.key), item.source === "nudge" ? "Dismissed" : "Done")
  return (
    <div className="grid gap-2">
      <ul className="-mx-2 grid divide-y divide-border/70">
        {visible.map((e) =>
          e.kind === "bundle" ? (
            <ApprovalBundle key="bundle" items={e.items} onAnswer={answer} />
          ) : (
            <InboxEntry
              key={e.item.key}
              item={e.item}
              today={today}
              locale={locale}
              onDone={() => done(e.item)}
              onAnswer={(reply) => answer(e.item, reply)}
            />
          )
        )}
      </ul>
      {entries.length > FIRST && (
        <Button variant="ghost" size="sm" className="-ml-1 justify-self-start text-primary" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${entries.length}`}
        </Button>
      )}
    </div>
  )
}

/**
 * Many changes to the usual split waiting on you, as one entry: a line each, with Approve and
 * Reject. Each answer is yours alone; a change for both of you still waits on the other.
 */
function ApprovalBundle({ items, onAnswer }: { items: InboxRow[]; onAnswer: (item: InboxRow, reply: Reply) => void }) {
  const [all, setAll] = useState(false)
  const visible = all ? items : items.slice(0, BUNDLE_FIRST)
  const from = new Set(items.map((i) => i.question!.from))
  return (
    <li className="my-1 grid gap-1 rounded-xl bg-accent py-1.5">
      <div className="flex items-start gap-1">
        <span className="flex size-11 shrink-0 items-center justify-center" aria-hidden>
          <ListChecksIcon weight="duotone" className="size-5 text-primary" />
        </span>
        <div className="grid min-w-0 flex-1 gap-0.5 py-2.5 pr-3">
          <span className="text-[0.6875rem] font-semibold tracking-[0.06em] text-primary uppercase">
            {from.size === 1 ? `${[...from][0]} asks` : "Changes to approve"}
          </span>
          <span className="font-medium text-pretty">
            {items.length} changes to the usual split need your yes
          </span>
          <span className="text-sm text-pretty text-muted-foreground">
            Each changes one line of how your pays are divided.{" "}
            <Link href="/pays/split" className="font-medium text-foreground underline-offset-4 hover:underline">
              See the usual split
            </Link>
          </span>
        </div>
      </div>
      <ul className="grid divide-y divide-foreground/6 pr-2 pl-12">
        {visible.map((item) => (
          <li key={item.key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2">
            <span className="grid min-w-0 flex-1 basis-56">
              <span className="text-sm font-medium text-pretty">{item.title.replace(/^Approve:\s*/i, "")}</span>
              {item.detail && <span className="line-clamp-2 text-xs text-pretty text-muted-foreground">{item.detail}</span>}
            </span>
            <span className="flex shrink-0 gap-1.5">
              <Button size="sm" onClick={() => onAnswer(item, { value: "approve" })}>
                Approve
              </Button>
              <Button variant="outline" size="sm" className="bg-card" onClick={() => onAnswer(item, { value: "reject" })}>
                Reject
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {items.length > BUNDLE_FIRST && (
        <Button
          variant="ghost"
          size="sm"
          className="ml-11 justify-self-start text-primary"
          onClick={() => setAll((v) => !v)}
        >
          {all ? "Show fewer" : `Show all ${items.length}`}
        </Button>
      )}
    </li>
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
  onAnswer: (reply: Reply) => void
}) {
  const nudge = item.source === "nudge"
  const q = item.question
  // "review" clears itself once the merchants are categorised, so it has nothing to tick
  const tickable = item.key !== "review"
  const when = item.dueDate ? due(item.dueDate, today, locale) : null
  const label = q
    ? `${q.from === "Claude" || q.from === "Cascadale" ? `${q.from} asks` : `From ${q.from}`}${q.toBoth ? " · for both of you" : ""}`
    : nudge
      ? "From Cascadale"
      : "To do"

  const body = (
    <span className="grid min-w-0 gap-0.5">
      <span
        className={cn(
          "text-[0.6875rem] font-semibold tracking-[0.06em] uppercase",
          nudge || q ? "text-primary" : "text-muted-foreground"
        )}
      >
        {label}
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
      {q?.toBoth && q.alsoWaitingOn.length > 1 && (
        <span className="text-xs text-muted-foreground">Waiting on {q.alsoWaitingOn.join(" and ")}</span>
      )}
    </span>
  )

  const Icon = q ? (q.toBoth ? UsersIcon : QuestionIcon) : BellRingingIcon
  return (
    <li className={cn("flex flex-wrap items-start gap-1 py-1", (nudge || q) && "my-1 rounded-xl border-none bg-accent py-1.5")}>
      {nudge || q ? (
        <span className="flex size-11 shrink-0 items-center justify-center" aria-hidden>
          <Icon weight="duotone" className="size-5 text-primary" />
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

      {q && <AnswerControls q={q} onAnswer={onAnswer} onDismiss={onDone} />}
    </li>
  )
}

/** The answer a question asks for, in a tap where it can be. */
function AnswerControls({
  q,
  onAnswer,
  onDismiss,
}: {
  q: NonNullable<InboxRow["question"]>
  onAnswer: (reply: Reply) => void
  onDismiss: () => void
}) {
  const [text, setText] = useState("")
  const [noting, setNoting] = useState(false)
  const [note, setNote] = useState("")
  // a question for both: answer just for yourself, or settle it for both
  const [forBoth, setForBoth] = useState(false)
  const send = (value: Reply["value"]) => onAnswer({ value, note: note.trim() || undefined, forBoth: q.toBoth && forBoth })

  const outline = "bg-card"
  let controls: React.ReactNode
  switch (q.kind) {
    case "approval":
      controls = (
        <>
          <Button size="sm" onClick={() => send("approve")}>Approve</Button>
          <Button variant="outline" size="sm" className={outline} onClick={() => send("reject")}>Reject</Button>
        </>
      )
      break
    case "yes_no":
      controls = (
        <>
          <Button size="sm" onClick={() => send(true)}>Yes</Button>
          <Button variant="outline" size="sm" className={outline} onClick={() => send(false)}>No</Button>
        </>
      )
      break
    case "choice":
      controls = (q.options ?? []).map((o, i) => (
        <Button key={o} size="sm" variant={i === 0 ? "default" : "outline"} className={i === 0 ? undefined : outline} onClick={() => send(o)}>
          {o}
        </Button>
      ))
      break
    case "task":
      controls = <Button size="sm" onClick={() => send(true)}>Done</Button>
      break
    default: {
      const kind = q.kind
      controls = (
        <form
          className="flex w-full flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (text.trim()) send(kind === "amount" ? Number(text.replace(/[$,\s]/g, "")) : text.trim())
          }}
        >
          {kind === "text" ? (
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={1000}
              rows={2}
              placeholder="Your answer"
              aria-label="Your answer"
              className="bg-card"
            />
          ) : (
            <Input
              type={kind === "date" ? "date" : "text"}
              inputMode={kind === "amount" ? "decimal" : undefined}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={kind === "amount" ? "$0" : undefined}
              aria-label="Your answer"
              className="max-w-48 bg-card"
            />
          )}
          <Button size="sm" type="submit" disabled={!text.trim()}>Answer</Button>
        </form>
      )
    }
  }

  return (
    <div className="grid w-full gap-2 pr-2 pb-2 pl-12">
      {noting && (
        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
          rows={2}
          placeholder="Add a note (optional)"
          aria-label="Note"
          className="bg-card"
          autoFocus
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        {controls}
        {q.kind !== "text" && !noting && (
          <Button variant="ghost" size="sm" onClick={() => setNoting(true)}>Add a note</Button>
        )}
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={onDismiss}>
          Not needed
        </Button>
      </div>
      {q.toBoth && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={forBoth} onChange={(e) => setForBoth(e.target.checked)} className="size-4 accent-primary" />
          Answer for both of us
        </label>
      )}
    </div>
  )
}

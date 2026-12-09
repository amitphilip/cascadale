"use client"

import { useState } from "react"
import { CheckIcon, ClockIcon, PencilSimpleIcon, PlusIcon, XIcon } from "@phosphor-icons/react"

import { confirmEntry, retireEntry, saveEntry } from "./actions"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useServerAction } from "@/hooks/use-server-action"
import { formatDate } from "@/lib/format"
import type { ContextBucket } from "@/lib/household/buckets"

/** An entry as lib/household/context.ts's getContext gives it. */
export type Entry = {
  id: number
  bucket?: ContextBucket
  about: string
  aboutMemberId: string | null
  content: string
  target?: number
  targetDate?: string
  status: "active" | "proposed" | "retired"
  addedBy: string | null
  added: string
  ageDays: number
  review: boolean
}

type BucketOption = { bucket: ContextBucket; label: string; holds: string; example: string }

/** A small label over a group of rows. */
const EYEBROW = "text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase"

/** One person's (or the family's) context, bucket by bucket, with adding, editing and retiring. */
export function ContextSection({
  title,
  description,
  aboutMemberId,
  mine,
  partnerName,
  groups,
  waiting = [],
  buckets,
  locale,
}: {
  title: string
  description: string
  aboutMemberId: string | null
  /** about you or the family: saved straight away. Otherwise it waits for them to confirm. */
  mine: boolean
  partnerName?: string
  groups: { bucket: ContextBucket; entries: Entry[] }[]
  waiting?: Entry[]
  buckets: BucketOption[]
  locale: string
}) {
  const label = new Map(buckets.map((b) => [b.bucket, b.label]))
  const filled = groups.filter((g) => g.entries.length > 0)
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
        {filled.length === 0 && waiting.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Nothing yet. It builds up as you talk things through with Claude, or add a line here.
          </p>
        )}
        {filled.map((g) => (
          <section key={g.bucket} className="grid gap-1">
            <h3 className={EYEBROW}>{label.get(g.bucket)}</h3>
            <ul className="grid divide-y divide-border/70">
              {g.entries.map((e) => (
                <EntryRow key={e.id} entry={{ ...e, bucket: g.bucket }} mine={mine} partnerName={partnerName} locale={locale} />
              ))}
            </ul>
          </section>
        ))}
        {waiting.length > 0 && (
          <section className="grid gap-1">
            <h3 className={EYEBROW}>Waiting for {partnerName} to confirm</h3>
            <ul className="grid divide-y divide-border/70">
              {waiting.map((e) => (
                <li key={e.id} className="flex items-start gap-2 py-2 text-sm">
                  <ClockIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="grid gap-0.5">
                    <span>{e.content}</span>
                    <span className="text-xs text-muted-foreground">
                      {e.bucket && label.get(e.bucket)} · added {formatDate(e.added, locale)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <AddEntry aboutMemberId={aboutMemberId} mine={mine} partnerName={partnerName} buckets={buckets} />
      </CardContent>
    </Card>
  )
}

function EntryRow({
  entry,
  mine,
  partnerName,
  locale,
}: {
  entry: Entry
  mine: boolean
  partnerName?: string
  locale: string
}) {
  const { pending, execute } = useServerAction()
  const [mode, setMode] = useState<"view" | "edit" | "retire">("view")
  const [content, setContent] = useState(entry.content)
  const [reason, setReason] = useState("")

  if (mode === "edit") {
    return (
      <li className="grid gap-2 py-2">
        <Input value={content} onChange={(e) => setContent(e.target.value)} maxLength={200} aria-label="Entry" autoFocus />
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={pending || !content.trim()}
            onClick={() =>
              execute(
                () =>
                  saveEntry({
                    id: entry.id,
                    bucket: entry.bucket!,
                    aboutMemberId: entry.aboutMemberId,
                    content,
                  }),
                {
                  success: mine ? "Saved" : `Sent to ${partnerName} to confirm`,
                  onSuccess: () => setMode("view"),
                }
              )
            }
          >
            {mine ? "Save" : `Send to ${partnerName}`}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMode("view")}>
            Cancel
          </Button>
        </div>
      </li>
    )
  }

  if (mode === "retire") {
    return (
      <li className="grid gap-2 py-2">
        <span className="text-sm">{entry.content}</span>
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={200}
          placeholder="Why it no longer holds"
          aria-label="Why it no longer holds"
          autoFocus
        />
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="destructive"
            disabled={pending || !reason.trim()}
            onClick={() => execute(() => retireEntry(entry.id, reason), { success: "Retired", onSuccess: () => setMode("view") })}
          >
            Retire it
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMode("view")}>
            Cancel
          </Button>
        </div>
      </li>
    )
  }

  return (
    <li className="flex items-start justify-between gap-3 py-2">
      <span className="grid min-w-0 gap-0.5 text-sm">
        <span className="text-pretty">{entry.content}</span>
        <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          {entry.target !== undefined && <span className="tabular-nums">Target {entry.target.toLocaleString(locale)}</span>}
          {entry.targetDate && <span>by {formatDate(entry.targetDate, locale)}</span>}
          <span>
            {entry.addedBy ? `${entry.addedBy}, ` : ""}
            {formatDate(entry.added, locale)}
          </span>
          {entry.review && <Badge variant="warning">Still true?</Badge>}
        </span>
      </span>
      <span className="flex shrink-0 gap-1">
        <Button size="icon-sm" variant="ghost" aria-label={`Edit: ${entry.content}`} onClick={() => setMode("edit")}>
          <PencilSimpleIcon />
        </Button>
        {mine && (
          <Button size="icon-sm" variant="ghost" aria-label={`Retire: ${entry.content}`} onClick={() => setMode("retire")}>
            <XIcon />
          </Button>
        )}
      </span>
    </li>
  )
}

function AddEntry({
  aboutMemberId,
  mine,
  partnerName,
  buckets,
}: {
  aboutMemberId: string | null
  mine: boolean
  partnerName?: string
  buckets: BucketOption[]
}) {
  const { pending, execute } = useServerAction()
  const [open, setOpen] = useState(false)
  const [bucket, setBucket] = useState<ContextBucket>(aboutMemberId === null ? "standing_rules" : "profiles")
  const [content, setContent] = useState("")
  const [target, setTarget] = useState("")
  const [targetDate, setTargetDate] = useState("")
  const info = buckets.find((b) => b.bucket === bucket)
  const items = buckets.map((b) => ({ value: b.bucket, label: b.label }))

  if (!open) {
    return (
      <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setOpen(true)}>
        <PlusIcon data-icon="inline-start" />
        Add a line
      </Button>
    )
  }

  return (
    <form
      className="grid max-w-xl gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        const goal = bucket === "goals"
        execute(
          () =>
            saveEntry({
              bucket,
              aboutMemberId,
              content,
              ...(goal && { target: target ? Number(target) : null, targetDate: targetDate || null }),
            }),
          {
            success: mine ? "Added" : `Sent to ${partnerName} to confirm`,
            onSuccess: () => {
              setContent("")
              setTarget("")
              setTargetDate("")
              setOpen(false)
            },
          }
        )
      }}
    >
      <FieldGroup>
        <Field>
          <FieldLabel>Bucket</FieldLabel>
          <Select items={items} value={bucket} onValueChange={(v) => v && setBucket(v as ContextBucket)}>
            <SelectTrigger className="w-56" aria-label="Bucket">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {items.map((i) => (
                <SelectItem key={i.value} value={i.value}>
                  {i.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor={`content-${aboutMemberId ?? "family"}`}>{info?.holds}</FieldLabel>
          <Input
            id={`content-${aboutMemberId ?? "family"}`}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            maxLength={200}
            placeholder={info ? `e.g. ${info.example}` : undefined}
          />
        </Field>
        {bucket === "goals" && (
          <div className="flex flex-wrap gap-4">
            <Field className="w-40">
              <FieldLabel htmlFor={`target-${aboutMemberId ?? "family"}`}>Target</FieldLabel>
              <Input
                id={`target-${aboutMemberId ?? "family"}`}
                type="number"
                inputMode="decimal"
                min={0}
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              />
            </Field>
            <Field className="w-44">
              <FieldLabel htmlFor={`date-${aboutMemberId ?? "family"}`}>By</FieldLabel>
              <Input
                id={`date-${aboutMemberId ?? "family"}`}
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
              />
            </Field>
          </div>
        )}
      </FieldGroup>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={pending || !content.trim()}>
          {mine ? "Add" : `Send to ${partnerName} to confirm`}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

/** Entries someone else added about you: confirm to keep, reject to drop. */
export function ConfirmList({ entries, locale }: { entries: Entry[]; locale: string }) {
  return (
    <ul className="grid divide-y divide-border/70">
      {entries.map((e) => (
        <ConfirmRow key={e.id} entry={e} locale={locale} />
      ))}
    </ul>
  )
}

function ConfirmRow({ entry, locale }: { entry: Entry; locale: string }) {
  const { pending, execute } = useServerAction()
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 py-2">
      <span className="grid min-w-0 gap-0.5 text-sm">
        <span className="text-pretty">{entry.content}</span>
        <span className="text-xs text-muted-foreground">
          {entry.addedBy ?? "Someone"}, {formatDate(entry.added, locale)}
        </span>
      </span>
      <span className="flex shrink-0 gap-2">
        <Button size="sm" disabled={pending} onClick={() => execute(() => confirmEntry(entry.id, true), { success: "Confirmed" })}>
          <CheckIcon data-icon="inline-start" />
          Confirm
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() => execute(() => confirmEntry(entry.id, false), { success: "Dropped" })}
        >
          Reject
        </Button>
      </span>
    </li>
  )
}

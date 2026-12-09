"use client"

import { useState } from "react"
import { PaperPlaneRightIcon } from "@phosphor-icons/react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

const claude = (q: string) => `https://claude.ai/new?q=${encodeURIComponent(q)}`

/** Claude sees Cascadale through its connector: a question opens a new chat there. */
export function AskClaude() {
  const [question, setQuestion] = useState("")

  return (
    <form
      className="grid gap-3 rounded-2xl bg-primary p-5 text-primary-foreground max-sm:p-4"
      onSubmit={(e) => {
        e.preventDefault()
        const q = question.trim()
        if (!q) return
        window.open(claude(q), "_blank", "noopener,noreferrer")
        setQuestion("")
      }}
    >
      <label htmlFor="ask-claude" className="grid gap-0.5">
        <span className="font-heading text-lg font-semibold">Ask Claude</span>
        <span className="text-sm text-primary-foreground/75">About anything money, with your accounts to hand.</span>
      </label>
      <div className="flex gap-2">
        <Input
          id="ask-claude"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Can we afford a weekend away?"
          enterKeyHint="send"
          className="h-10 border-transparent bg-primary-foreground text-foreground placeholder:text-foreground/45 dark:bg-background dark:text-foreground"
        />
        <Button
          type="submit"
          size="icon"
          variant="secondary"
          className="size-10 shrink-0 bg-primary-foreground/15 text-primary-foreground hover:bg-primary-foreground/25 disabled:opacity-60"
          aria-label="Ask Claude"
          disabled={!question.trim()}
        >
          <PaperPlaneRightIcon />
        </Button>
      </div>
      <a
        href={claude("Give me my pay check-in.")}
        target="_blank"
        rel="noopener noreferrer"
        className="w-fit text-sm font-medium text-primary-foreground underline-offset-4 hover:underline"
      >
        Do my pay check-in
      </a>
      <p className="text-xs text-primary-foreground/65">Opens in Claude, through the Cascadale connector.</p>
    </form>
  )
}

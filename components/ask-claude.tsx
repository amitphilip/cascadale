"use client"

import { useEffect, useState } from "react"
import { usePathname } from "next/navigation"
import { ArrowUpRightIcon, PaperPlaneRightIcon, SparkleIcon } from "@phosphor-icons/react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

/** Fired by any Ask Claude button; the one dialog, in the layout, opens on it. */
const OPEN_EVENT = "ask-claude:open"

/** A new chat in Claude, which sees Cascadale through its connector. */
export const claudeChat = (q: string) => `https://claude.ai/new?q=${encodeURIComponent(q)}`

/** Questions worth asking from each part of the app, the first being the likeliest. */
const SUGGESTIONS: { under: string; questions: string[] }[] = [
  {
    under: "/pays",
    questions: [
      "Let's do my pay check-in and agree my allocation for this pay.",
      "Is my pay on track against the usual split?",
      "What should change in the usual split?",
    ],
  },
  {
    under: "/spending",
    questions: [
      "How is our spending going this month?",
      "Which budgets are we likely to go over, and what can we do?",
      "Categorise what's waiting and tell me what you changed.",
    ],
  },
  {
    under: "/bills",
    questions: [
      "Are any of our bills going up or due soon?",
      "Which repeating payments aren't saved as bills yet?",
      "Are we putting enough aside for the one-off payments coming up?",
    ],
  },
  {
    under: "/goals",
    questions: [
      "Are we on track for our goals?",
      "What would it take to reach our goals sooner?",
      "How has our net worth changed?",
    ],
  },
]

const HOME = [
  "Give me my pay check-in.",
  "How is this month going for the household?",
  "Can we afford a weekend away?",
]

function suggestionsFor(pathname: string) {
  return SUGGESTIONS.find((s) => pathname === s.under || pathname.startsWith(`${s.under}/`))?.questions ?? HOME
}

/** Opens the Ask Claude dialog from anywhere. */
export function openAskClaude() {
  window.dispatchEvent(new Event(OPEN_EVENT))
}

/**
 * Ask Claude from any page: a question, or one suggested for the part of the app you're in,
 * opens a new chat in Claude. Mounted once in the layout; ⌘K or Ctrl+K opens it too.
 */
export function AskClaudeDialog() {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [question, setQuestion] = useState("")

  useEffect(() => {
    const show = () => setOpen(true)
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault()
        setOpen((v) => !v)
      }
    }
    window.addEventListener(OPEN_EVENT, show)
    window.addEventListener("keydown", key)
    return () => {
      window.removeEventListener(OPEN_EVENT, show)
      window.removeEventListener("keydown", key)
    }
  }, [])

  const ask = (q: string) => {
    window.open(claudeChat(q), "_blank", "noopener,noreferrer")
    setQuestion("")
    setOpen(false)
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="gap-5 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SparkleIcon weight="fill" className="size-5 text-primary" aria-hidden />
            Ask Claude
          </DialogTitle>
          <DialogDescription>
            About anything money, with your accounts to hand. It opens in Claude, through the Cascadale connector.
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            const q = question.trim()
            if (q) ask(q)
          }}
        >
          <Input
            autoFocus
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Can we afford a weekend away?"
            enterKeyHint="send"
            aria-label="Your question"
            className="h-10"
          />
          <Button type="submit" size="icon" className="size-10 shrink-0" aria-label="Ask" disabled={!question.trim()}>
            <PaperPlaneRightIcon />
          </Button>
        </form>

        <div className="grid gap-1">
          <p className="text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
            Or ask
          </p>
          <ul className="-mx-2 grid">
            {suggestionsFor(pathname).map((q) => (
              <li key={q}>
                <button
                  type="button"
                  onClick={() => ask(q)}
                  className="group flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left text-sm transition-colors hover:bg-muted/70 focus-visible:bg-muted/70 focus-visible:outline-none"
                >
                  <span className="text-pretty">{q}</span>
                  <ArrowUpRightIcon
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
                  />
                </button>
              </li>
            ))}
          </ul>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** The shortcut, as this computer writes it. */
function useShortcut() {
  const [mac, setMac] = useState(true)
  useEffect(() => {
    const id = requestAnimationFrame(() => setMac(/Mac|iPhone|iPad/.test(navigator.userAgent)))
    return () => cancelAnimationFrame(id)
  }, [])
  return mac ? "⌘K" : "Ctrl K"
}

/** A button that opens Ask Claude: an icon in the phone header, a full button in the sidebar. */
export function AskClaudeButton({ variant = "icon", className }: { variant?: "icon" | "full"; className?: string }) {
  const shortcut = useShortcut()
  if (variant === "icon") {
    return (
      <Button
        variant="ghost"
        size="icon"
        onClick={openAskClaude}
        aria-label="Ask Claude"
        className={cn("size-10 rounded-full text-primary", className)}
      >
        <SparkleIcon weight="fill" className="size-5" />
      </Button>
    )
  }
  return (
    <button
      type="button"
      onClick={openAskClaude}
      className={cn(
        "flex h-9 w-full items-center gap-2 rounded-md bg-primary/8 px-2 text-sm font-medium text-primary transition-colors outline-none hover:bg-primary/12 focus-visible:ring-2 focus-visible:ring-sidebar-ring",
        className
      )}
    >
      <SparkleIcon weight="fill" className="size-4 shrink-0" aria-hidden />
      <span className="truncate group-data-[collapsible=icon]:hidden">Ask Claude</span>
      <kbd className="ml-auto rounded border bg-background/60 px-1.5 font-sans text-[10px] font-medium text-muted-foreground group-data-[collapsible=icon]:hidden">
        {shortcut}
      </kbd>
    </button>
  )
}

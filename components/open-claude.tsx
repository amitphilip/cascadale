import { SparkleIcon } from "@phosphor-icons/react/dist/ssr"

import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/**
 * A new chat in Claude, which sees Cascadale through its connector. On a phone with the
 * Claude app, the link opens the app; anywhere else, claude.ai.
 */
const CLAUDE_URL = "https://claude.ai/new"

/** Opens Claude: an icon in the phone header, a full button in the sidebar. */
export function OpenClaudeButton({ variant = "icon", className }: { variant?: "icon" | "full"; className?: string }) {
  if (variant === "icon") {
    return (
      <a
        href={CLAUDE_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Open Claude"
        className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "size-10 rounded-full text-primary", className)}
      >
        <SparkleIcon weight="fill" className="size-5" />
      </a>
    )
  }
  return (
    <a
      href={CLAUDE_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "flex h-9 w-full items-center gap-2 rounded-md bg-primary/8 px-2 text-sm font-medium text-primary transition-colors outline-none hover:bg-primary/12 focus-visible:ring-2 focus-visible:ring-sidebar-ring",
        className
      )}
    >
      <SparkleIcon weight="fill" className="size-4 shrink-0" aria-hidden />
      <span className="truncate group-data-[collapsible=icon]:hidden">Open Claude</span>
    </a>
  )
}

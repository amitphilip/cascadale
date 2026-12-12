import { createElement, type ReactNode } from "react"
import {
  ArrowRightIcon,
  BriefcaseIcon,
  SignOutIcon,
} from "@phosphor-icons/react/ssr"
import type { Icon } from "@phosphor-icons/react"

import { BankLogo, usableLogo } from "@/components/bank-logo"
import { accountIcon } from "@/components/money-icons"
import type { AccountType } from "@/lib/db/schema"
import { cn } from "@/lib/utils"

/** One end of a move: an account, the pay itself, or money paid out of the household. */
export type FlowEnd = {
  name: string
  type?: AccountType | null
  /** the bank's logo, shown in place of the icon */
  logo?: string | null
  kind?: "pay" | "out"
}

function iconOf(end: FlowEnd): Icon {
  if (end.kind === "pay") return BriefcaseIcon
  if (end.kind === "out") return SignOutIcon
  return accountIcon(end.type ?? "other")
}

function End({ end }: { end: FlowEnd }) {
  const src = usableLogo(end.logo)
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="grid size-6 shrink-0 place-items-center overflow-hidden rounded-full bg-card shadow-xs ring-1 ring-foreground/8">
        {/* the icon is one of a fixed set, picked by the end's kind */}
        {src ? (
          <BankLogo src={src} />
        ) : (
          createElement(iconOf(end), {
            "aria-hidden": true,
            weight: "duotone",
            className: "size-3.5 text-foreground/75",
          })
        )}
      </span>
      <span className="truncate">{end.name}</span>
    </span>
  )
}

/** Where a move's money comes from and where it goes, as two small round icons joined by an arrow. */
export function FlowPair({
  from,
  to,
  wrapTo,
  className,
}: {
  from: FlowEnd
  to: FlowEnd
  /** wraps where it goes, e.g. in a button that changes it */
  wrapTo?: (to: ReactNode) => ReactNode
  className?: string
}) {
  return (
    <span
      className={cn(
        "flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground",
        className
      )}
    >
      <End end={from} />
      <ArrowRightIcon
        aria-hidden
        className="size-3 shrink-0 text-muted-foreground/70"
      />
      <span className="sr-only">to</span>
      {wrapTo ? wrapTo(<End end={to} />) : <End end={to} />}
    </span>
  )
}

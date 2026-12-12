"use client"

import type { ReactNode } from "react"
import { CaretDownIcon, CheckIcon } from "@phosphor-icons/react"

import { setLineAccount } from "@/app/pays/actions"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useServerAction } from "@/hooks/use-server-action"
import { cn } from "@/lib/utils"

/**
 * Choose the account a usual-split line goes into, so its moves can be tracked. A line with no
 * account gets a "Choose account" link; a line that has one passes it as `children`, which
 * becomes the button, so the wrong account can be changed from where it shows.
 */
export function LineAccountPicker({
  planItemId,
  title,
  accounts,
  current = null,
  children,
}: {
  planItemId: number
  title: string
  accounts: { id: number; name: string }[]
  /** the account it goes into now, ticked in the list */
  current?: number | null
  /** the account as it shows on the line, to click to change it */
  children?: ReactNode
}) {
  const { pending, execute } = useServerAction()
  const changing = children !== undefined
  const currentName = accounts.find((acc) => acc.id === current)?.name
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={pending}
        aria-label={
          changing
            ? `${title} goes into ${currentName ?? "an account"}. Change the account`
            : `Choose the account ${title} goes into`
        }
        render={
          <button
            type="button"
            className={cn(
              "inline-flex items-center gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
              changing
                ? // the hit area reaches past the small text, for a thumb
                  "relative min-w-0 cursor-pointer text-left transition-colors after:absolute after:-inset-x-1 after:-inset-y-2 hover:text-foreground aria-expanded:text-foreground"
                : "w-fit text-xs font-medium text-primary underline-offset-4 hover:underline"
            )}
          />
        }
      >
        {pending ? "Saving…" : (children ?? "Choose account")}
        <CaretDownIcon aria-hidden className="size-3 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Where {title} goes</DropdownMenuLabel>
          {accounts.map((acc) => (
            <DropdownMenuItem
              key={acc.id}
              onClick={() => {
                if (acc.id === current) return
                execute(() => setLineAccount(planItemId, acc.id), {
                  success: (r) =>
                    r.approved
                      ? `${title} now goes to ${acc.name}`
                      : `Sent to ${r.approver ?? "its owner"} to approve`,
                })
              }}
            >
              <span className="truncate">{acc.name}</span>
              {acc.id === current && (
                <>
                  <CheckIcon aria-hidden className="ml-auto" />
                  <span className="sr-only">, where it goes now</span>
                </>
              )}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

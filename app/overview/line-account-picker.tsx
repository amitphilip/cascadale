"use client"

import { CaretDownIcon } from "@phosphor-icons/react"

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

/** For a usual-split line with no account: choose the one it goes into, so its moves can be tracked. */
export function LineAccountPicker({
  planItemId,
  title,
  accounts,
}: {
  planItemId: number
  title: string
  accounts: { id: number; name: string }[]
}) {
  const { pending, execute } = useServerAction()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={pending}
        aria-label={`Choose the account ${title} goes into`}
        render={
          <button
            type="button"
            className="inline-flex w-fit items-center gap-1 rounded-sm text-xs font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
          />
        }
      >
        {pending ? "Saving…" : "Choose account"}
        <CaretDownIcon aria-hidden className="size-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Where {title} goes</DropdownMenuLabel>
          {accounts.map((acc) => (
            <DropdownMenuItem
              key={acc.id}
              onClick={() =>
                execute(() => setLineAccount(planItemId, acc.id), {
                  success: (r) =>
                    r.approved
                      ? `${title} now goes to ${acc.name}`
                      : `Sent to ${r.approver ?? "its owner"} to approve`,
                })
              }
            >
              <span className="truncate">{acc.name}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

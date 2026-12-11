"use client"

import { TrashIcon } from "@phosphor-icons/react"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { useServerAction } from "@/hooks/use-server-action"

import { removeReceipt } from "../actions"

/** Delete a receipt saved by mistake or twice. */
export function DeleteReceipt({ id, store }: { id: number; store: string }) {
  const { execute } = useServerAction()
  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="icon" className="size-9 text-muted-foreground" aria-label={`Delete the ${store} receipt`}>
          <TrashIcon />
        </Button>
      }
      title={`Delete the ${store} receipt?`}
      description="Its lines go too. What it ticked off the shopping list stays off, and the bank payment isn't touched."
      onConfirm={() => execute(() => removeReceipt(id), { success: "Receipt deleted" })}
    />
  )
}

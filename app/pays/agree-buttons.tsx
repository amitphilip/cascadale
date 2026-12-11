"use client"

import { agreeMyAllocation, askToAgree } from "./actions"
import { Button } from "@/components/ui/button"
import { useServerAction } from "@/hooks/use-server-action"

/** Agree your own allocation for this pay as it stands. */
export function AgreeButton({ again }: { again: boolean }) {
  const { pending, execute } = useServerAction()
  return (
    <Button size="sm" disabled={pending} onClick={() => execute(() => agreeMyAllocation(), { success: "Agreed for this pay" })}>
      {again ? "Agree it again" : "Agree as it stands"}
    </Button>
  )
}

/** Ask the other member to agree theirs: a task in their inbox and a notification. */
export function AskToAgreeButton({ memberId, name }: { memberId: string; name: string }) {
  const { pending, execute } = useServerAction()
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() =>
        execute(() => askToAgree(memberId), {
          success: (r) => (r.updated ? `${name} has already been asked` : `Asked ${name}`),
        })
      }
    >
      Ask {name} to agree it
    </Button>
  )
}

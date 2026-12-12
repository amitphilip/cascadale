"use client"

import { useOptimistic } from "react"
import { EyeIcon, EyeSlashIcon } from "@phosphor-icons/react"

import { setValuesHidden } from "@/app/actions"
import { SidebarMenuButton } from "@/components/ui/sidebar"
import { useServerAction } from "@/hooks/use-server-action"
import { cn } from "@/lib/utils"

function useHideValues(hidden: boolean) {
  const { pending, execute } = useServerAction()
  const [on, setOn] = useOptimistic(hidden)
  const toggle = () =>
    execute(async () => {
      setOn(!on)
      return setValuesHidden(!on)
    })
  return { on, pending, toggle, Icon: on ? EyeSlashIcon : EyeIcon, label: on ? "Show amounts" : "Hide amounts" }
}

/**
 * The eye beside the avatar in the phone header: hides every amount on this device (they print
 * as dots) until it's tapped again. For opening the app with someone looking over your shoulder.
 */
export function HideValuesToggle({ hidden, className }: { hidden: boolean; className?: string }) {
  const { on, pending, toggle, Icon, label } = useHideValues(hidden)

  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label="Hide amounts"
      title={label}
      disabled={pending}
      onClick={toggle}
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-muted",
        on && "bg-primary/10 text-primary",
        className
      )}
    >
      <Icon className="size-5" aria-hidden />
    </button>
  )
}

/** The same switch as a sidebar row, so wider screens can always turn amounts back on. */
export function HideValuesSidebarButton({ hidden }: { hidden: boolean }) {
  const { on, pending, toggle, Icon, label } = useHideValues(hidden)

  return (
    <SidebarMenuButton
      tooltip={label}
      aria-pressed={on}
      disabled={pending}
      onClick={toggle}
      className={cn("h-9 text-sidebar-foreground/75", on && "text-sidebar-primary")}
    >
      <Icon />
      <span>{label}</span>
    </SidebarMenuButton>
  )
}

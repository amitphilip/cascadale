"use client"

import { usePathname, useRouter } from "next/navigation"
import { GearSixIcon, SignOutIcon } from "@phosphor-icons/react"

import { signOut } from "@/app/actions"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useServerAction } from "@/hooks/use-server-action"
import { inSection, SETTINGS } from "@/lib/nav"
import { cn } from "@/lib/utils"

/** The signed-in person's initial, in a circle. */
export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 font-heading text-sm font-semibold text-primary",
        className
      )}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  )
}

/**
 * The avatar and its menu: who's signed in, Settings and Sign out. Settings lives here rather
 * than in the main navigation, which keeps to the five money places.
 */
export function AccountMenu({
  name,
  email,
  trigger,
  children,
  side = "bottom",
  align = "end",
}: {
  name: string
  email: string | null
  /** the element that opens the menu; a round button by default */
  trigger?: React.ReactElement
  /** what's inside it; the avatar by default */
  children?: React.ReactNode
  side?: "top" | "bottom" | "right"
  align?: "start" | "end"
}) {
  const router = useRouter()
  const pathname = usePathname()
  const { pending, execute } = useServerAction()
  const inSettings = inSection(SETTINGS, pathname)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${name}: settings and sign out`}
        render={
          trigger ?? (
            <button
              type="button"
              className={cn(
                "rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
                inSettings && "ring-2 ring-primary/40"
              )}
            />
          )
        }
      >
        {children ?? <Avatar name={name} />}
      </DropdownMenuTrigger>
      <DropdownMenuContent side={side} align={align} className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="grid gap-0.5">
            <span className="text-sm font-semibold text-foreground">{name}</span>
            {email && <span className="truncate font-normal">{email}</span>}
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => router.push("/settings")}>
          <GearSixIcon />
          Settings
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={pending}
          onClick={() =>
            execute(() => signOut(), {
              onSuccess: () => {
                router.replace("/sign-in")
                router.refresh()
              },
            })
          }
        >
          <SignOutIcon />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

import Link from "next/link"
import { CaretRightIcon } from "@phosphor-icons/react/ssr"

import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"

/**
 * A warning at the top of Home. On a phone it's one line that links through to the fix, so the
 * figures stay on the first screen; from sm up it's the full alert with its detail and button.
 */
export function Notice({
  icon,
  title,
  href,
  action,
  children,
}: {
  icon: React.ReactNode
  title: string
  href: string
  /** the button's label */
  action: string
  /** the detail, shown from sm up */
  children: React.ReactNode
}) {
  return (
    <>
      <Link
        href={href}
        className="flex min-h-11 items-center gap-2.5 rounded-xl border border-warning/25 bg-warning/8 px-3.5 py-2 text-sm font-medium sm:hidden [&>svg]:size-4 [&>svg]:shrink-0 [&>svg:first-child]:text-warning"
      >
        {icon}
        <span className="min-w-0 flex-1 text-pretty">{title}</span>
        <CaretRightIcon className="text-muted-foreground" aria-hidden />
      </Link>
      <Alert variant="warning" className="max-sm:hidden">
        {icon}
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>{children}</AlertDescription>
        <AlertAction>
          <Button size="sm" variant="outline" nativeButton={false} render={<Link href={href} />}>
            {action}
          </Button>
        </AlertAction>
      </Alert>
    </>
  )
}

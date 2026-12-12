"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"

import { inSection, NAV } from "@/lib/nav"
import { cn } from "@/lib/utils"

/**
 * Phone navigation: Home, Pays, Spending, Bills, Goals and Shopping, as icons alone in a pill that
 * floats above the bottom of the screen with the page showing through it. Each name stays for
 * screen readers. Hidden from md up.
 */
export function MobileTabBar({ uncategorized }: { uncategorized: number }) {
  const pathname = usePathname()

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-md gap-0.5 rounded-full bg-card/85 p-1 shadow-lg ring-1 shadow-foreground/10 ring-foreground/8 backdrop-blur-xl supports-backdrop-filter:bg-card/70 md:hidden"
    >
      {NAV.map((tab) => {
        const active = inSection(tab, pathname)
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex min-h-12 min-w-0 flex-1 items-center justify-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active ? "bg-primary/10 text-primary" : "text-muted-foreground active:bg-muted"
            )}
          >
            <span className="sr-only">{tab.label}</span>
            <span className="relative">
              <tab.icon className="size-6" weight={active ? "fill" : "regular"} aria-hidden />
              {tab.href === "/spending" && uncategorized > 0 && (
                <span
                  className="absolute -top-1 left-3.5 min-w-4 rounded-full bg-destructive px-1 text-center text-[10px] leading-4 font-semibold text-white tabular-nums ring-2 ring-card"
                  title="Uncategorized transactions"
                >
                  <span className="sr-only">, </span>
                  {uncategorized > 99 ? "99+" : uncategorized}
                  <span className="sr-only"> uncategorized</span>
                </span>
              )}
            </span>
          </Link>
        )
      })}
    </nav>
  )
}

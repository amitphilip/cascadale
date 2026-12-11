import type { ReactNode } from "react"
import type { Icon } from "@phosphor-icons/react"

import type { MeterTone } from "@/components/meter"
import { BankLogo, usableLogo } from "@/components/bank-logo"
import { Ring } from "@/components/ring"
import { cn } from "@/lib/utils"

/** The classes a tile's link or button takes, so tiles line up whatever wraps them. */
export const TILE =
  "group/tile flex w-full min-w-0 flex-col items-center gap-1.5 rounded-2xl px-1 py-2 text-center outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"

/** A grid of tiles: four across on a phone, more as there's room. */
export const TILE_GRID =
  "grid grid-cols-4 gap-x-1 gap-y-2 sm:grid-cols-5 lg:grid-cols-6"

/**
 * One thing at a glance: a round icon, its name and an amount under it. With `ring`, the
 * icon sits inside a round meter, for a budget's spending or a goal's progress.
 */
export function Tile({
  icon: IconC,
  name,
  amount,
  caption,
  ring,
  amountClassName,
  logo,
  size = 52,
}: {
  icon: Icon
  /** a bank's logo, shown in place of the icon */
  logo?: string | null
  name: string
  amount: ReactNode
  caption?: ReactNode
  ring?: {
    value: number
    max: number
    mark?: number
    tone: MeterTone
    label: string
  }
  amountClassName?: string
  size?: number
}) {
  const src = usableLogo(logo)
  const face = (
    <span
      className="grid place-items-center overflow-hidden rounded-full bg-card shadow-xs ring-1 ring-foreground/6 transition-transform group-hover/tile:scale-105"
      style={{ width: size - 12, height: size - 12 }}
    >
      {src ? (
        <BankLogo src={src} />
      ) : (
        <IconC
          aria-hidden
          weight="duotone"
          className="size-5 text-foreground/80"
        />
      )}
    </span>
  )
  return (
    <>
      {ring ? (
        <Ring {...ring} size={size}>
          {face}
        </Ring>
      ) : (
        <span
          className="grid place-items-center"
          style={{ width: size, height: size }}
        >
          {face}
        </span>
      )}
      <span className="grid w-full min-w-0 gap-0.5">
        <span className="truncate text-[0.6875rem] leading-tight text-muted-foreground">
          {name}
        </span>
        <span
          className={cn(
            "truncate text-xs leading-tight font-semibold tabular-nums",
            amountClassName
          )}
        >
          {amount}
        </span>
        {caption && (
          <span className="truncate text-[0.625rem] leading-tight text-muted-foreground">
            {caption}
          </span>
        )}
      </span>
    </>
  )
}

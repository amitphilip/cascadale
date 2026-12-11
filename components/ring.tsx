import type { ReactNode } from "react"

import type { MeterTone } from "@/components/meter"
import { cn } from "@/lib/utils"

const STROKE: Record<MeterTone, string> = {
  primary: "stroke-primary",
  positive: "stroke-positive",
  warning: "stroke-warning",
  destructive: "stroke-destructive",
}

const round = (n: number) => Math.round(n * 100) / 100

/**
 * A round meter: the ring fills clockwise from the top with how much of something is used.
 * `mark` ticks where it should be by now, as the bar Meter does, and whatever is passed as
 * children sits in the middle.
 */
export function Ring({
  value,
  max,
  mark,
  tone = "primary",
  size = 56,
  thickness = 4,
  label,
  className,
  children,
}: {
  value: number
  max: number
  /** 0 to 1: where an even pace would be */
  mark?: number
  tone?: MeterTone
  /** in pixels */
  size?: number
  thickness?: number
  /** read out in place of the ring */
  label: string
  className?: string
  children?: ReactNode
}) {
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0
  const r = (size - thickness) / 2
  const c = 2 * Math.PI * r
  const centre = size / 2
  const at = (turn: number, radius: number) => {
    const a = turn * 2 * Math.PI - Math.PI / 2
    // rounded, so the server and the browser draw the same numbers
    return {
      x: round(centre + radius * Math.cos(a)),
      y: round(centre + radius * Math.sin(a)),
    }
  }
  const showMark = mark !== undefined && mark > 0 && mark < 1
  const inner = showMark ? at(mark, r - thickness) : null
  const outer = showMark ? at(mark, r + thickness) : null

  return (
    <span
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.max(0, Math.min(value, max))}
      className={cn(
        "relative inline-grid shrink-0 place-items-center",
        className
      )}
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        aria-hidden
        className="absolute inset-0"
      >
        <circle
          cx={centre}
          cy={centre}
          r={r}
          fill="none"
          strokeWidth={thickness}
          className="stroke-foreground/8"
        />
        {share > 0 && (
          <circle
            cx={centre}
            cy={centre}
            r={r}
            fill="none"
            strokeWidth={thickness}
            strokeLinecap="round"
            strokeDasharray={`${round(share * c)} ${round(c)}`}
            transform={`rotate(-90 ${centre} ${centre})`}
            className={cn(
              STROKE[tone],
              "transition-[stroke-dasharray] duration-500"
            )}
          />
        )}
        {inner && outer && (
          <line
            x1={inner.x}
            y1={inner.y}
            x2={outer.x}
            y2={outer.y}
            strokeWidth={2}
            strokeLinecap="round"
            className="stroke-foreground/40"
          />
        )}
      </svg>
      <span className="relative grid place-items-center">{children}</span>
    </span>
  )
}

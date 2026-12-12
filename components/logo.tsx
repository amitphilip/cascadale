/** The Cascadale mark: water stepping down into the dale. Drawn in currentColor. */
export const LOGO_PATH =
  "M6 9h5c2 0 3 1 3 3v1c0 2 1 3 3 3h1c2 0 3 1 3 3v1c0 2 1 3 3 3h2"

/** The app icon's colours: the light theme's primary green, with the mark in its foreground. */
export const LOGO_BG = "#1d5a46"
export const LOGO_FG = "#f6f5f0"

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth={3}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      <path d={LOGO_PATH} />
    </svg>
  )
}

/** One stair of the mark (riser, tread and their two bends), as a share of `pathLength` below. */
const STAIR = 10

/**
 * The mark as a progress sign: steps ride up the stairs like an escalator, over a faint
 * outline of the whole mark. Each step moves up by exactly one stair per loop, so it never
 * jumps. Stands still, as the plain mark, for anyone who asked for reduced motion.
 */
export function LogoLoader({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth={3}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      <path d={LOGO_PATH} opacity={0.25} />
      <path
        d={LOGO_PATH}
        // the path is 29.48 long and one stair is 11.74 of it; this scale makes a stair 10
        pathLength={25.11}
        strokeDasharray={`${STAIR * 0.35} ${STAIR * 0.65}`}
        className="animate-escalator motion-reduce:animate-none motion-reduce:[stroke-dasharray:none]"
      />
    </svg>
  )
}

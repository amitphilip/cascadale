import { LogoLoader } from "@/components/logo"

/** Shown while a page loads, so taps on the tab bar respond straight away. */
export function PageLoading() {
  return (
    <div role="status" aria-label="Loading" className="flex min-h-[50dvh] items-center justify-center">
      <span className="flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-sm">
        <LogoLoader className="size-9" />
      </span>
    </div>
  )
}

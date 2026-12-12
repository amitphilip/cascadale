"use client"

import { useEffect, useState } from "react"

/** Whether the screen is being kept on: not asked yet, held, or not allowed here. */
export type WakeLock = "pending" | "on" | "off"

/**
 * Keeps the screen from dimming or locking while the component is on screen, with the Screen
 * Wake Lock API. The browser drops the lock whenever the page is hidden (another app, a locked
 * phone), so it's taken again each time the page comes back. "off" means the browser has no
 * such thing or refused (low power mode can), and the screen sleeps as usual.
 */
export function useWakeLock(): WakeLock {
  const [state, setState] = useState<WakeLock>("pending")

  useEffect(() => {
    let lock: WakeLockSentinel | null = null
    let left = false

    async function hold() {
      if (left || lock || document.visibilityState !== "visible") return
      if (!("wakeLock" in navigator)) return setState("off")
      try {
        const taken = await navigator.wakeLock.request("screen")
        if (left || lock) return void taken.release()
        lock = taken
        setState("on")
        taken.addEventListener("release", () => {
          if (lock === taken) lock = null
          if (!left) setState("off")
        })
      } catch {
        setState("off")
      }
    }

    const onVisibility = () => void hold()
    void hold()
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      left = true
      document.removeEventListener("visibilitychange", onVisibility)
      void lock?.release()
    }
  }, [])

  return state
}

"use client"

import { useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { CameraIcon, XIcon } from "@phosphor-icons/react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { useServerAction } from "@/hooks/use-server-action"
import { cn } from "@/lib/utils"

import { discardPhoto } from "./actions"

// Receipts snapped in the app wait here for Claude, which reads them through the Cascadale
// connector the next time either member talks to it (or straight away, from the link).

const TIGHT = "max-sm:[--card-spacing:--spacing(5)]"
const READ_WITH_CLAUDE = `https://claude.ai/new?q=${encodeURIComponent("Read the receipt photos waiting in Cascadale.")}`
const TYPES = ["image/jpeg", "image/png", "image/webp"]
const MAX_BYTES = 5 * 1024 * 1024
/** Plenty for receipt text; Claude scales larger images down anyway. */
const MAX_EDGE = 2000

/** The photo as a JPEG no larger than it needs to be (phones' photos are often 5MB+, or HEIC). */
async function shrink(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85))
    if (blob) return blob
  } catch {
    // fall through: send it as it is, if it can go as it is
  }
  if (TYPES.includes(file.type) && file.size <= MAX_BYTES) return file
  throw new Error("Couldn't read that photo. Try a JPEG or PNG.")
}

/** Snap (or pick) a receipt photo and keep it for Claude to read. */
export function SnapReceipt({ className }: { className?: string }) {
  const input = useRef<HTMLInputElement>(null)
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  async function upload(file: File) {
    setBusy(true)
    try {
      const body = new FormData()
      const photo = await shrink(file)
      body.append("photo", photo, photo === file ? file.name : "receipt.jpg")
      const res = await fetch("/api/receipt-photos", { method: "POST", body })
      const out = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(out.error ?? "Couldn't save the photo")
      toast.success("Saved. Claude reads it next time either of you talks to it.")
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save the photo")
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ""
    }
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void upload(file)
        }}
      />
      <Button variant="outline" className={className} disabled={busy} onClick={() => input.current?.click()}>
        <CameraIcon aria-hidden />
        {busy ? "Saving…" : "Snap a receipt"}
      </Button>
    </>
  )
}

export type WaitingPhoto = { id: number; url: string | null; createdAt: string }

/** The photos waiting for Claude, with a way to read them now and to take one back. */
export function WaitingPhotos({ photos }: { photos: WaitingPhoto[] }) {
  const { execute, pending } = useServerAction()
  if (photos.length === 0) return null
  const n = photos.length
  return (
    <Card className={TIGHT} size="sm">
      <CardHeader>
        <CardTitle>
          {n} receipt{n === 1 ? "" : "s"} waiting for Claude
        </CardTitle>
        <CardDescription className="text-pretty">
          Claude reads {n === 1 ? "it" : "them"} the next time either of you talks to it, splits the shop by aisle and
          ticks off what you bought.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <ul className="flex flex-wrap gap-2">
          {photos.map((p) => (
            <li key={p.id} className="relative">
              {p.url ? (
                // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed link; nothing to optimise
                <img
                  src={p.url}
                  alt="Receipt photo"
                  loading="lazy"
                  decoding="async"
                  className="size-16 rounded-lg border object-cover"
                />
              ) : (
                <div className="grid size-16 place-items-center rounded-lg border text-muted-foreground">
                  <CameraIcon aria-hidden />
                </div>
              )}
              <button
                type="button"
                disabled={pending}
                aria-label="Remove this photo"
                onClick={() => execute(() => discardPhoto(p.id), { success: "Photo removed" })}
                className={cn(
                  "absolute -top-2 -right-2 grid size-6 place-items-center rounded-full border bg-background text-muted-foreground shadow-sm",
                  "outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                )}
              >
                <XIcon className="size-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        <Button
          variant="secondary"
          size="sm"
          className="justify-self-start"
          nativeButton={false}
          render={<a href={READ_WITH_CLAUDE} target="_blank" rel="noopener noreferrer" />}
        >
          Read {n === 1 ? "it" : "them"} with Claude now
        </Button>
      </CardContent>
    </Card>
  )
}

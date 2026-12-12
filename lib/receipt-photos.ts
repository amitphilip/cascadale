import "server-only"

import { getDb, getOwnerId, must } from "@/lib/db"

// Receipt photos waiting for Claude (receipt_photos, and the private "receipt-photos" bucket):
// snapped in the app, read by Claude through the connector, removed once the receipt is saved.

const BUCKET = "receipt-photos"
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024
/** How many photos one get_receipt_photos call hands over, to keep each response a sensible size. */
export const PHOTOS_PER_READ = 3

const EXT: Record<(typeof PHOTO_TYPES)[number], string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }

export type ReceiptPhoto = { id: number; path: string; mimeType: string; addedBy: string | null; createdAt: string }
const COLUMNS = "id, path, mimeType:mime_type, addedBy:added_by, createdAt:created_at"

/** Keep a photo of a receipt for Claude to read. */
export async function addReceiptPhoto(file: File) {
  const type = PHOTO_TYPES.find((t) => t === file.type)
  if (!type) throw new Error("Use a JPEG, PNG or WebP photo")
  if (file.size > MAX_PHOTO_BYTES) throw new Error("The photo is larger than 5MB")
  if (file.size === 0) throw new Error("The photo is empty")
  const db = await getDb()
  const path = `${await getOwnerId(db)}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${EXT[type]}`
  const { error } = await db.storage.from(BUCKET).upload(path, file, { contentType: type })
  if (error) throw error
  try {
    return await must<ReceiptPhoto>(
      db.from("receipt_photos").insert({ path, mime_type: type }).select(COLUMNS).single()
    )
  } catch (err) {
    await db.storage.from(BUCKET).remove([path])
    throw err
  }
}

/** The photos waiting to be read, oldest first. */
export async function waitingPhotos() {
  return must<ReceiptPhoto[]>((await getDb()).from("receipt_photos").select(COLUMNS).order("created_at").order("id"))
}

/** The waiting photos with a short-lived link to each, for thumbnails in the app. */
export async function waitingPhotosWithLinks() {
  const photos = await waitingPhotos()
  if (photos.length === 0) return []
  const { data } = await (await getDb()).storage.from(BUCKET).createSignedUrls(
    photos.map((p) => p.path),
    60 * 60
  )
  const url = new Map((data ?? []).map((d) => [d.path, d.signedUrl]))
  return photos.map((p) => ({ ...p, url: url.get(p.path) ?? null }))
}

/** A waiting photo's image, base64-encoded, for Claude to read. */
export async function photoData(photo: ReceiptPhoto) {
  const { data, error } = await (await getDb()).storage.from(BUCKET).download(photo.path)
  if (error) throw error
  return Buffer.from(await data.arrayBuffer()).toString("base64")
}

/** Remove a photo once it's been read (or isn't a receipt). Returns whether there was one. */
export async function removeReceiptPhoto(id: number) {
  const db = await getDb()
  const gone = await must<{ path: string }[]>(db.from("receipt_photos").delete().eq("id", id).select("path"))
  if (gone.length > 0) await db.storage.from(BUCKET).remove(gone.map((g) => g.path))
  return gone.length > 0
}

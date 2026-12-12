import { revalidatePath } from "next/cache"

import { addReceiptPhoto } from "@/lib/receipt-photos"

// A receipt photo snapped in the app (Shopping), kept for Claude to read through the
// connector. A route handler rather than a server action, for the photo's size.

export async function POST(request: Request) {
  const form = await request.formData()
  const file = form.get("photo")
  if (!(file instanceof File)) return Response.json({ error: "No photo uploaded" }, { status: 400 })
  try {
    const photo = await addReceiptPhoto(file)
    revalidatePath("/shopping", "layout")
    return Response.json({ id: photo.id })
  } catch (err) {
    console.error(err)
    return Response.json({ error: err instanceof Error ? err.message : "Couldn't save the photo" }, { status: 400 })
  }
}

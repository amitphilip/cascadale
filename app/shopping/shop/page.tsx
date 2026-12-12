import type { Metadata } from "next"

import { getSections, getShoppingList } from "@/lib/groceries-data"

import { ShopView } from "./shop-view"

export const metadata: Metadata = { title: "In the shop" }

/**
 * The list for the shop itself: full screen, just what's left to get by aisle, with a search
 * and the screen kept on.
 */
export default async function ShopPage() {
  const [list, sections] = await Promise.all([getShoppingList(), getSections()])
  return <ShopView items={[...list.toGet, ...list.ticked]} sections={sections} />
}

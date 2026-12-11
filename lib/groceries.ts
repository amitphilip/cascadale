import { addDays, differenceInCalendarDays, format, parseISO } from "date-fns"

import { GROCERY_SECTIONS, type GrocerySection } from "@/lib/db/schema"

// Groceries and shopping, the figures: matching what's on the list to what a receipt
// bought, what the household usually rebuys and is due for, the perishables to use soon
// (from Claude's estimate of a typical shelf life, only ever an indication), price changes,
// and spend by aisle section. Pure, so it's tested without a database; lib/groceries-data.ts
// loads and saves.

export const SECTION_LABELS: Record<GrocerySection, string> = {
  produce: "Fruit & veg",
  bakery: "Bakery",
  dairy: "Dairy & eggs",
  meat: "Meat & fish",
  pantry: "Pantry",
  frozen: "Frozen",
  drinks: "Drinks",
  snacks: "Snacks",
  household: "Household",
  personal: "Personal care",
  baby: "Baby",
  pets: "Pets",
  alcohol: "Beer & wine",
  other: "Other",
}

/** Shown once beside the use-soon list: the dates are Claude's estimate, not the pack's. */
export const USE_BY_DISCLAIMER =
  "Approximate: a typical shelf life from the day it was bought, estimated by Claude, not the date on the pack. Check the label."

const iso = (d: Date) => format(d, "yyyy-MM-dd")
const round2 = (n: number) => Math.round(n * 100) / 100

// ── Matching names ──

/** A name's words, lower case, without punctuation or a plural "s": "Bananas (1kg)" → banana, 1kg. */
export function words(name: string) {
  return name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w))
}

/** The name as a key, for spotting the same thing twice: "Milk " and "milk" are one. */
export const nameKey = (name: string) => words(name).join(" ")

/**
 * Whether a list item and a product are the same thing: every word of the shorter is in
 * the longer. "milk" is "Anchor blue milk 2L"; "oat milk" isn't "milk chocolate".
 */
export function sameThing(a: string, b: string) {
  const [wa, wb] = [words(a), words(b)]
  if (wa.length === 0 || wb.length === 0) return false
  const [short, long] = wa.length <= wb.length ? [wa, new Set(wb)] : [wb, new Set(wa)]
  return short.every((w) => long.has(w))
}

// ── Sections ──

/** Words that place a thing in a section, for items added in the app without one. */
const SECTION_WORDS: Partial<Record<GrocerySection, string[]>> = {
  produce: ["apple", "banana", "orange", "mandarin", "lemon", "lime", "kiwifruit", "grape", "berry", "strawberry", "blueberry", "avocado", "tomato", "potato", "kumara", "onion", "garlic", "carrot", "broccoli", "cauliflower", "lettuce", "spinach", "cucumber", "capsicum", "courgette", "mushroom", "pumpkin", "cabbage", "celery", "ginger", "herb", "fruit", "veg", "salad"],
  bakery: ["bread", "loaf", "bun", "roll", "wrap", "bagel", "croissant", "muffin", "pita", "naan"],
  dairy: ["milk", "cheese", "yoghurt", "yogurt", "butter", "cream", "egg", "custard"],
  meat: ["chicken", "beef", "mince", "pork", "lamb", "sausage", "bacon", "ham", "steak", "fish", "salmon", "prawn", "tuna"],
  pantry: ["rice", "pasta", "noodle", "flour", "sugar", "oil", "sauce", "cereal", "oat", "bean", "lentil", "stock", "spice", "salt", "honey", "jam", "peanut butter", "spread", "tin", "can"],
  frozen: ["frozen", "ice cream", "pea", "chip"],
  drinks: ["juice", "water", "coffee", "tea", "soda", "coke", "lemonade"],
  snacks: ["biscuit", "chocolate", "cracker", "chippie", "crisp", "snack", "lolly"],
  household: ["toilet paper", "paper towel", "detergent", "dishwash", "laundry", "bin bag", "rubbish bag", "foil", "glad wrap", "sponge", "cleaner", "bleach"],
  personal: ["shampoo", "conditioner", "soap", "toothpaste", "toothbrush", "deodorant", "razor", "tissue"],
  baby: ["nappy", "nappie", "wipe", "formula", "baby"],
  pets: ["dog", "cat", "pet", "kitty litter"],
  alcohol: ["beer", "wine", "cider", "spirit", "gin", "vodka", "whisky"],
}

/**
 * The section for a thing added without one: where the household's receipts put it last,
 * else by its words, else other.
 */
export function guessSection(name: string, known: { product: string; section: GrocerySection }[] = []): GrocerySection {
  const past = known.find((k) => sameThing(name, k.product))
  if (past) return past.section
  // the longest phrase wins, so "peanut butter" is pantry and "ice cream" frozen
  const have = new Set(words(name))
  let best: { section: GrocerySection; length: number } = { section: "other", length: 0 }
  for (const section of GROCERY_SECTIONS) {
    for (const phrase of SECTION_WORDS[section] ?? []) {
      const ws = words(phrase)
      if (ws.length > best.length && ws.every((w) => have.has(w))) best = { section, length: ws.length }
    }
  }
  return best.section
}

/** Things grouped by section, in the order of a shop, sections without any left out. */
export function bySection<T extends { section: GrocerySection }>(items: T[]) {
  return GROCERY_SECTIONS.map((section) => ({
    section,
    label: SECTION_LABELS[section],
    items: items.filter((i) => i.section === section),
  })).filter((g) => g.items.length > 0)
}

// ── What's usually rebought ──

export type Purchase = { product: string; section: GrocerySection; date: string }

export type Suggestion = {
  product: string
  section: GrocerySection
  /** bought about this often */
  everyDays: number
  lastBought: string
  daysSince: number
}

/** Purchases on this many different days before a product has a rhythm worth suggesting. */
export const SUGGEST_AFTER = 3

/**
 * What the household is due to buy again: products bought on at least three different days,
 * where it's been at least as long as the usual gap since the last time. Not once it's been
 * three times as long (they've stopped buying it), nor anything already on the list. Most
 * overdue first.
 */
export function suggestions(purchases: Purchase[], today: string, onList: string[], limit = 8): Suggestion[] {
  const byProduct = new Map<string, { product: string; section: GrocerySection; dates: Set<string> }>()
  for (const p of purchases) {
    const key = nameKey(p.product)
    if (!key) continue
    const entry = byProduct.get(key) ?? { product: p.product, section: p.section, dates: new Set() }
    entry.dates.add(p.date)
    byProduct.set(key, entry)
  }
  const out: (Suggestion & { overdue: number })[] = []
  for (const { product, section, dates } of byProduct.values()) {
    if (dates.size < SUGGEST_AFTER) continue
    if (onList.some((name) => sameThing(name, product))) continue
    const sorted = [...dates].sort()
    const gaps = sorted.slice(1).map((d, i) => differenceInCalendarDays(parseISO(d), parseISO(sorted[i])))
    const everyDays = Math.max(1, median(gaps))
    const lastBought = sorted[sorted.length - 1]
    const daysSince = differenceInCalendarDays(parseISO(today), parseISO(lastBought))
    if (daysSince < everyDays || daysSince >= everyDays * 3) continue
    out.push({ product, section, everyDays, lastBought, daysSince, overdue: daysSince / everyDays })
  }
  return out
    .sort((a, b) => b.overdue - a.overdue || a.product.localeCompare(b.product))
    .slice(0, limit)
    .map(({ product, section, everyDays, lastBought, daysSince }) => ({ product, section, everyDays, lastBought, daysSince }))
}

function median(ns: number[]) {
  const s = [...ns].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2)
}

// ── Use soon ──

export type Perishable = {
  id: number
  name: string
  product: string
  purchasedOn: string
  perishable: boolean
  shelfLifeDays: number | null
  usedAt: string | null
}

export type UseSoon = {
  id: number
  name: string
  product: string
  purchasedOn: string
  /** approximate: purchase date plus a typical shelf life */
  useBy: string
  daysLeft: number
}

/** Within this many days of its estimated date, a perishable is one to use soon. */
export const SOON_DAYS = 2

/**
 * Perishables still within Claude's estimate of their shelf life and not marked used,
 * soonest first. Each drops off on its own once its estimated date has passed, so nobody
 * has to keep the list.
 */
export function toUseSoon(items: Perishable[], today: string): UseSoon[] {
  return items
    .filter((i) => i.perishable && i.shelfLifeDays !== null && i.usedAt === null)
    .map((i) => {
      const useBy = iso(addDays(parseISO(i.purchasedOn), i.shelfLifeDays!))
      return {
        id: i.id,
        name: i.name,
        product: i.product,
        purchasedOn: i.purchasedOn,
        useBy,
        daysLeft: differenceInCalendarDays(parseISO(useBy), parseISO(today)),
      }
    })
    .filter((i) => i.daysLeft >= 0)
    .sort((a, b) => a.daysLeft - b.daysLeft || a.name.localeCompare(b.name))
}

// ── Prices and spend ──

export type Line = { product: string; section: GrocerySection; date: string; quantity: number; price: number }

export type PriceChange = {
  product: string
  from: { date: string; unitPrice: number }
  to: { date: string; unitPrice: number }
  /** the change, as a share of the first price: 0.18 is up 18% */
  change: number
}

/** A change this big or more in what something costs each is worth mentioning. */
export const PRICE_CHANGE_FROM = 0.1

/**
 * Products whose price each has moved by a tenth or more, first time bought in the period to
 * the last, biggest move first. Discounted lines skew it, so it's a guide.
 */
export function priceChanges(lines: Line[], limit = 10): PriceChange[] {
  const byProduct = new Map<string, { product: string; points: { date: string; unitPrice: number }[] }>()
  for (const l of lines) {
    if (!(l.price > 0) || !(l.quantity > 0)) continue
    const key = nameKey(l.product)
    const entry = byProduct.get(key) ?? { product: l.product, points: [] }
    entry.points.push({ date: l.date, unitPrice: round2(l.price / l.quantity) })
    byProduct.set(key, entry)
  }
  const out: PriceChange[] = []
  for (const { product, points } of byProduct.values()) {
    const sorted = points.sort((a, b) => a.date.localeCompare(b.date))
    const [from, to] = [sorted[0], sorted[sorted.length - 1]]
    if (from.date === to.date) continue
    const change = Math.round(((to.unitPrice - from.unitPrice) / from.unitPrice) * 1000) / 1000
    if (Math.abs(change) >= PRICE_CHANGE_FROM) out.push({ product, from, to, change })
  }
  return out.sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, limit)
}

/** What went on each section, most first. */
export function sectionSpend(lines: Line[]) {
  const totals = new Map<GrocerySection, number>()
  for (const l of lines) totals.set(l.section, (totals.get(l.section) ?? 0) + l.price)
  return [...totals]
    .map(([section, spent]) => ({ section, label: SECTION_LABELS[section], spent: round2(spent) }))
    .sort((a, b) => b.spent - a.spent)
}

/** What the household spends most on, by product. */
export function topProducts(lines: Line[], limit = 10) {
  const totals = new Map<string, { product: string; spent: number; times: Set<string> }>()
  for (const l of lines) {
    const key = nameKey(l.product)
    const entry = totals.get(key) ?? { product: l.product, spent: 0, times: new Set() }
    entry.spent += l.price
    entry.times.add(l.date)
    totals.set(key, entry)
  }
  return [...totals.values()]
    .map((t) => ({ product: t.product, spent: round2(t.spent), times: t.times.size }))
    .sort((a, b) => b.spent - a.spent)
    .slice(0, limit)
}

// ── Receipts and the bank ──

export type Candidate = { id: number; date: string; amount: number; description: string }

/** Banks post a card payment up to a few days after the shop, and occasionally date it the day before. */
export const MATCH_WINDOW = { before: 1, after: 4 }

/**
 * The bank transaction that paid for a receipt: money out of exactly the receipt's total,
 * dated from the day before the shop to four days after, closest to the day of the shop.
 */
export function matchTransaction(receipt: { total: number; purchasedOn: string }, candidates: Candidate[]) {
  const shop = parseISO(receipt.purchasedOn)
  return (
    candidates
      .filter((t) => Math.abs(t.amount + receipt.total) < 0.005)
      .map((t) => ({ t, days: differenceInCalendarDays(parseISO(t.date), shop) }))
      .filter(({ days }) => days >= -MATCH_WINDOW.before && days <= MATCH_WINDOW.after)
      .sort((a, b) => Math.abs(a.days) - Math.abs(b.days) || a.t.id - b.t.id)[0]?.t ?? null
  )
}

import { addDays, differenceInCalendarDays, format, parseISO } from "date-fns"

import { type BuiltInSection, GROCERY_SECTIONS, type GrocerySection } from "@/lib/db/schema"

// Groceries and shopping, the figures: matching what's on the list to what a receipt
// bought, what the household usually rebuys and is due for, the perishables to use soon
// (from Claude's estimate of a typical shelf life, only ever an indication), price changes,
// and spend by aisle section. Pure, so it's tested without a database; lib/groceries-data.ts
// loads and saves.

export const SECTION_LABELS: Record<BuiltInSection, string> = {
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
const SECTION_WORDS: Partial<Record<BuiltInSection, string[]>> = {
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

/** An aisle on the list: a built-in one, or one the household added. */
export type Section = { key: GrocerySection; label: string }

const BUILT_IN: Section[] = GROCERY_SECTIONS.map((key) => ({ key, label: SECTION_LABELS[key] }))
const OTHER = BUILT_IN[BUILT_IN.length - 1]

/** Every aisle in the order of a shop: the built-in ones, then the household's own, then Other. */
export function allSections(custom: Section[] = []): Section[] {
  const builtIn = new Set<string>(GROCERY_SECTIONS)
  return [...BUILT_IN.slice(0, -1), ...custom.filter((c) => !builtIn.has(c.key)), OTHER]
}

/** An aisle's name; a key with no aisle (one since removed) reads as Other. */
export function sectionLabel(key: GrocerySection, sections: Section[] = BUILT_IN) {
  return sections.find((s) => s.key === key)?.label ?? OTHER.label
}

/** An aisle's name as a key: "Kitchen & garden" → "kitchen-garden". */
export function sectionKey(label: string) {
  return label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "")
}

/** The longest name an aisle can have. */
export const SECTION_LABEL_MAX = 40

/**
 * The aisle a typed name means: one there already, by its name or key ("dairy" is Dairy &
 * eggs), else a new one to add. Null for a name that makes no key.
 */
export function resolveSection(typed: string, sections: Section[]): (Section & { isNew: boolean }) | null {
  const label = typed.replace(/\s+/g, " ").trim().slice(0, SECTION_LABEL_MAX)
  const key = sectionKey(label)
  if (!key) return null
  const lower = label.toLowerCase()
  const existing = sections.find((s) => s.label.toLowerCase() === lower || s.key === key)
  if (existing) return { ...existing, isNew: false }
  return { key, label: label[0].toUpperCase() + label.slice(1), isNew: true }
}

/** Things grouped by aisle, in the order of a shop, aisles without any left out. */
export function bySection<T extends { section: GrocerySection }>(items: T[], sections: Section[] = BUILT_IN) {
  const known = new Set(sections.map((s) => s.key))
  const order = known.has(OTHER.key) ? sections : [...sections, OTHER]
  const of = (i: T) => (known.has(i.section) ? i.section : OTHER.key)
  return order
    .map((s) => ({ section: s.key, label: s.label, items: items.filter((i) => of(i) === s.key) }))
    .filter((g) => g.items.length > 0)
}

/**
 * What on the list matches what's typed in the shop: every typed word is somewhere in the
 * thing's name or note, plurals aside. "mil" finds Milk and Oat milk; "berr" Strawberries.
 * Nothing typed is the whole list.
 */
export function searchList<T extends { name: string; note?: string | null }>(items: T[], typed: string): T[] {
  const wanted = words(typed)
  if (wanted.length === 0) return items
  return items.filter((i) => {
    const have = words(`${i.name} ${i.note ?? ""}`)
    return wanted.every((w) => have.some((h) => h.includes(w)))
  })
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
export function sectionSpend(lines: Line[], sections: Section[] = BUILT_IN) {
  const known = new Set(sections.map((s) => s.key))
  const totals = new Map<GrocerySection, number>()
  for (const l of lines) {
    const key = known.has(l.section) ? l.section : OTHER.key
    totals.set(key, (totals.get(key) ?? 0) + l.price)
  }
  return [...totals]
    .map(([section, spent]) => ({ section, label: sectionLabel(section, sections), spent: round2(spent) }))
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

export type MonthOfReceipts<T> = { month: string; count: number; spent: number; receipts: T[] }

/** Receipts by the month they were bought in, latest month first, each with its count and total. */
export function receiptsByMonth<T extends { purchasedOn: string; total: number }>(receipts: T[]): MonthOfReceipts<T>[] {
  const months = new Map<string, MonthOfReceipts<T>>()
  for (const r of receipts) {
    const month = r.purchasedOn.slice(0, 7)
    const entry = months.get(month) ?? { month, count: 0, spent: 0, receipts: [] }
    entry.count += 1
    entry.spent += r.total
    entry.receipts.push(r)
    months.set(month, entry)
  }
  return [...months.values()]
    .map((m) => ({ ...m, spent: round2(m.spent) }))
    .sort((a, b) => b.month.localeCompare(a.month))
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

// ── Adding to the list: the catalogue and what to suggest ──

/**
 * Everyday things, so the add box has something to offer before the household has any
 * history. Their own names take over as they add things and share receipts.
 */
export const COMMON_ITEMS: Partial<Record<BuiltInSection, string[]>> = {
  produce: ["Bananas", "Apples", "Avocados", "Tomatoes", "Potatoes", "Kumara", "Onions", "Garlic", "Carrots", "Broccoli", "Lettuce", "Spinach", "Cucumber", "Capsicum", "Mushrooms", "Lemons", "Kiwifruit", "Mandarins", "Berries", "Grapes", "Courgettes", "Ginger", "Coriander"],
  bakery: ["Bread", "Wraps", "Bagels", "Burger buns", "Croissants", "Pita bread"],
  dairy: ["Milk", "Eggs", "Butter", "Cheese", "Yoghurt", "Cream", "Sour cream", "Oat milk"],
  meat: ["Chicken breast", "Chicken thighs", "Beef mince", "Sausages", "Bacon", "Ham", "Salmon", "Steak", "Lamb chops"],
  pantry: ["Rice", "Pasta", "Noodles", "Flour", "Sugar", "Olive oil", "Tinned tomatoes", "Baked beans", "Cereal", "Rolled oats", "Peanut butter", "Honey", "Jam", "Stock", "Soy sauce", "Tomato sauce", "Mayonnaise", "Salt", "Pepper", "Chickpeas", "Coconut milk"],
  frozen: ["Frozen peas", "Frozen berries", "Ice cream", "Frozen chips", "Frozen veg"],
  drinks: ["Coffee", "Tea", "Orange juice", "Sparkling water"],
  snacks: ["Biscuits", "Crackers", "Chips", "Chocolate", "Muesli bars", "Popcorn"],
  household: ["Toilet paper", "Paper towels", "Dishwasher tablets", "Dishwashing liquid", "Laundry powder", "Rubbish bags", "Tin foil", "Cling wrap", "Sponges", "Spray cleaner"],
  personal: ["Toothpaste", "Shampoo", "Conditioner", "Soap", "Deodorant", "Tissues"],
}

/** One thing the add box can offer: a name, its aisle, and how often the household has had it. */
export type CatalogueEntry = {
  name: string
  section: GrocerySection
  /** times put on the list plus days bought on a receipt; 0 for a common item never had */
  uses: number
  /** the last time it was on the list or bought */
  last: string | null
}

/**
 * Everything the household has put on the list or bought, most often first, then the common
 * items they haven't, so the list of things to pick from grows as they use it. A thing keeps
 * the name they last gave it on the list; a receipt's name only for what never went on it.
 */
export function catalogue(
  added: { name: string; section: GrocerySection; date: string }[],
  bought: Purchase[],
  common = COMMON_ITEMS
): CatalogueEntry[] {
  const byKey = new Map<string, CatalogueEntry & { listed: boolean; days: Set<string> }>()
  const sorted = [...added].sort((a, b) => a.date.localeCompare(b.date))
  for (const a of sorted) {
    const key = nameKey(a.name)
    if (!key) continue
    const e = byKey.get(key) ?? { name: a.name, section: a.section, uses: 0, last: null, listed: true, days: new Set() }
    Object.assign(e, { name: a.name, section: a.section, uses: e.uses + 1, last: a.date })
    byKey.set(key, e)
  }
  for (const b of bought) {
    const key = nameKey(b.product)
    if (!key) continue
    const e = byKey.get(key) ?? { name: b.product, section: b.section, uses: 0, last: null, listed: false, days: new Set() }
    if (!e.days.has(b.date)) {
      e.days.add(b.date)
      e.uses += 1
      if (!e.last || b.date > e.last) e.last = b.date
    }
    byKey.set(key, e)
  }
  const had = [...byKey.values()]
    .sort((a, b) => b.uses - a.uses || (b.last ?? "").localeCompare(a.last ?? "") || a.name.localeCompare(b.name))
    .map(({ name, section, uses, last }) => ({ name, section, uses, last }))
  const rest: CatalogueEntry[] = []
  for (const section of GROCERY_SECTIONS) {
    for (const name of common[section] ?? []) {
      const key = nameKey(name)
      if (byKey.has(key)) continue
      byKey.set(key, { name, section, uses: 0, last: null, listed: false, days: new Set() })
      rest.push({ name, section, uses: 0, last: null })
    }
  }
  return [...had, ...rest]
}

/**
 * What to offer for what's been typed, best first: names that start with it, then names with
 * a word that does, then names that contain it; among those, what the household has most.
 * Nothing in `except` (on the list already, or about to be).
 */
export function matchCatalogue(entries: CatalogueEntry[], typed: string, except: string[] = [], limit = 8) {
  const q = typed.toLowerCase().replace(/\s+/g, " ").trim()
  if (!q) return []
  const qKey = nameKey(q)
  const skip = new Set(except.map(nameKey))
  const scored: { e: CatalogueEntry; score: number }[] = []
  for (const e of entries) {
    if (skip.has(nameKey(e.name))) continue
    const name = e.name.toLowerCase()
    const key = nameKey(e.name)
    let score = 0
    if (name.startsWith(q) || (qKey && key.startsWith(qKey))) score = 3
    else if (name.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q)) || (qKey && ` ${key}`.includes(` ${qKey}`))) score = 2
    else if (name.includes(q)) score = 1
    if (score) scored.push({ e, score })
  }
  return scored
    .sort((a, b) => b.score - a.score || b.e.uses - a.e.uses || a.e.name.length - b.e.name.length)
    .slice(0, limit)
    .map((s) => s.e)
}

/** A suggestion to add, with why: due again by the household's rhythm, or probably used up. */
export type AddPrompt = { name: string; section: GrocerySection; kind: "due" | "finished"; reason: string }

/** A perishable that went past its estimated date, or was marked used, this recently is probably finished. */
export const FINISHED_WITHIN_DAYS = 5

/**
 * Perishables from the receipts that are probably finished: marked used, or past Claude's
 * estimate of their shelf life, in the last few days. Only the latest purchase of each
 * product counts (a newer one means there's still some), and nothing already on the list.
 */
export function likelyFinished(
  items: (Perishable & { section?: GrocerySection })[],
  today: string,
  onList: string[]
): AddPrompt[] {
  const latest = new Map<string, Perishable & { section?: GrocerySection }>()
  for (const i of items) {
    const key = nameKey(i.product || i.name)
    const prev = latest.get(key)
    if (!prev || i.purchasedOn > prev.purchasedOn) latest.set(key, i)
  }
  const out: (AddPrompt & { ago: number })[] = []
  for (const i of latest.values()) {
    if (!i.perishable) continue
    if (onList.some((n) => sameThing(n, i.product) || sameThing(n, i.name))) continue
    let ago: number | null = null
    let reason = ""
    if (i.usedAt) {
      ago = differenceInCalendarDays(parseISO(today), parseISO(i.usedAt.slice(0, 10)))
      reason = ago === 0 ? "Used up today" : `Used up ${ago} day${ago === 1 ? "" : "s"} ago`
    } else if (i.shelfLifeDays !== null) {
      const useBy = addDays(parseISO(i.purchasedOn), i.shelfLifeDays)
      ago = differenceInCalendarDays(parseISO(today), useBy)
      reason = "Probably finished by now"
    }
    if (ago === null || ago < 0 || ago > FINISHED_WITHIN_DAYS) continue
    out.push({ name: i.product || i.name, section: i.section ?? "other", kind: "finished", reason, ago })
  }
  return out
    .sort((a, b) => a.ago - b.ago || a.name.localeCompare(b.name))
    .map((p) => ({ name: p.name, section: p.section, kind: p.kind, reason: p.reason }))
}

/**
 * What to suggest adding before anything's typed: what's due again by the household's
 * rhythm, then the perishables probably finished, each thing once.
 */
export function addPrompts(due: Suggestion[], finished: AddPrompt[]): AddPrompt[] {
  const out: AddPrompt[] = due.map((s) => ({
    name: s.product,
    section: s.section,
    kind: "due",
    reason: `Usually every ${s.everyDays} day${s.everyDays === 1 ? "" : "s"} · last ${s.daysSince} days ago`,
  }))
  for (const f of finished) if (!out.some((p) => sameThing(p.name, f.name))) out.push(f)
  return out
}

import "server-only"

import { addDays, format, parseISO, subMonths } from "date-fns"

import { trackBudgets, weekOf, monthOf } from "@/lib/budget-tracking"
import { freshCategories } from "@/lib/budget-percent"
import { COLUMNS, DbError, getDb, getUserId, must, selectAll } from "@/lib/db"
import type { GrocerySection, Receipt, ReceiptItem, ShoppingItem } from "@/lib/db/schema"
import {
  addPrompts,
  allSections,
  bySection,
  catalogue,
  guessSection,
  likelyFinished,
  matchTransaction,
  MATCH_WINDOW,
  nameKey,
  priceChanges,
  receiptsByMonth,
  resolveSection,
  sameThing,
  sectionSpend,
  suggestions,
  topProducts,
  toUseSoon,
  USE_BY_DISCLAIMER,
  type Candidate,
  type Line,
  type Section,
} from "@/lib/groceries"
import { getCategorySpendBetween } from "@/lib/queries"
import { todayLocal } from "@/supabase/functions/_shared/akahu"

// Groceries and shopping (shopping_items, receipts, receipt_items): the shared list, the
// receipts Claude reads from photos, and what they add up to. The figures are in
// lib/groceries.ts. Optional: everything here works with no receipts at all.

/** How far back purchases count towards what's usually rebought. */
const HISTORY_MONTHS = 4

const iso = (d: Date) => format(d, "yyyy-MM-dd")
const round2 = (n: number) => Math.round(n * 100) / 100

const tidy = (s: string) => s.replace(/\s+/g, " ").trim()

// ── Aisles ──

/**
 * Every aisle in the order of a shop: the built-in ones, the household's own, then Other.
 * Before the grocery_sections migration has run, just the built-in ones.
 */
export async function getSections() {
  const custom = await must<Section[]>(
    (await getDb()).from("grocery_sections").select(COLUMNS.grocerySections).order("created_at").order("key")
  ).catch((err) => {
    if (err instanceof DbError && (err.code === "PGRST205" || err.code === "42P01")) return []
    throw err
  })
  return allSections(custom)
}

/** An aisle's key must be one of the household's aisles. */
function checkSection(key: GrocerySection, sections: Section[]) {
  if (!sections.some((s) => s.key === key)) {
    throw new Error(`section is one of ${sections.map((s) => s.key).join(", ")}`)
  }
}

/**
 * Add an aisle by name, or find the one it means: "Kitchen" adds Kitchen, "dairy" is Dairy &
 * eggs already. It goes after the built-in aisles and before Other.
 */
export async function addSection(label: string) {
  const found = resolveSection(label, await getSections())
  if (!found) throw new Error("Name the aisle with a letter or number in it")
  const section = { key: found.key, label: found.label }
  if (found.isNew) {
    await must(
      (await getDb())
        .from("grocery_sections")
        .upsert(section, { onConflict: "user_id,key", ignoreDuplicates: true })
    )
  }
  return section
}

/** Move things on the list to another aisle; the add box remembers it for next time. */
export async function moveShoppingItems(ids: number[], section: GrocerySection) {
  if (ids.length === 0) return []
  checkSection(section, await getSections())
  return must<ShoppingItem[]>(
    (await getDb()).from("shopping_items").update({ section }).in("id", ids).select(COLUMNS.shoppingItems)
  )
}

// ── The list ──

/** The list as it stands: what's still to get, then what's ticked but not yet cleared. */
export async function getShoppingList() {
  const items = await must<ShoppingItem[]>(
    (await getDb())
      .from("shopping_items")
      .select(COLUMNS.shoppingItems)
      .is("cleared_at", null)
      .order("created_at")
      .order("id")
  )
  return {
    toGet: items.filter((i) => i.checkedAt === null),
    ticked: items.filter((i) => i.checkedAt !== null),
  }
}

export type NewShoppingItem = {
  name: string
  quantity?: string | null
  section?: GrocerySection | null
  note?: string | null
}

/**
 * Put things on the list. Something already on it (still to get) isn't added twice; its
 * quantity or note is updated when a new one is given. Without a section, it goes where the
 * receipts put it last, or by its name.
 */
export async function addShoppingItems(items: NewShoppingItem[], via: "app" | "claude") {
  const db = await getDb()
  const [{ toGet }, known, sections] = await Promise.all([getShoppingList(), knownSections(), getSections()])
  const added: ShoppingItem[] = []
  const already: ShoppingItem[] = []
  for (const raw of items) {
    const name = tidy(raw.name)
    if (!name || name.length > 80) throw new Error("Give each item a name of 80 characters or fewer")
    if (raw.section) checkSection(raw.section, sections)
    const quantity = raw.quantity ? tidy(raw.quantity).slice(0, 30) || null : null
    const note = raw.note ? tidy(raw.note).slice(0, 200) || null : null
    const existing = [...toGet, ...added].find((i) => nameKey(i.name) === nameKey(name))
    if (existing) {
      if ((quantity && quantity !== existing.quantity) || (note && note !== existing.note)) {
        already.push(
          await must<ShoppingItem>(
            db
              .from("shopping_items")
              .update({ quantity: quantity ?? existing.quantity, note: note ?? existing.note })
              .eq("id", existing.id)
              .select(COLUMNS.shoppingItems)
              .single()
          )
        )
      } else {
        already.push(existing)
      }
      continue
    }
    added.push(
      await must<ShoppingItem>(
        db
          .from("shopping_items")
          .insert({ name, quantity, note, section: raw.section ?? guessSection(name, known), added_via: via })
          .select(COLUMNS.shoppingItems)
          .single()
      )
    )
  }
  return { added, alreadyOnList: already }
}

/** Tick things off (or put them back), as bought. */
export async function tickShoppingItems(ids: number[], checked: boolean) {
  if (ids.length === 0) return []
  const db = await getDb()
  const by = checked ? await getUserId(db) : null
  return must<ShoppingItem[]>(
    db
      .from("shopping_items")
      .update({ checked_at: checked ? new Date().toISOString() : null, checked_by: by })
      .in("id", ids)
      .is("cleared_at", null)
      .select(COLUMNS.shoppingItems)
  )
}

/** Take things off the list altogether. */
export async function removeShoppingItems(ids: number[]) {
  if (ids.length === 0) return []
  return must<{ id: number }[]>((await getDb()).from("shopping_items").delete().in("id", ids).select("id"))
}

/** Clear everything ticked off the list (kept, for what's usually bought). */
export async function clearTicked() {
  return must<{ id: number }[]>(
    (await getDb())
      .from("shopping_items")
      .update({ cleared_at: new Date().toISOString() })
      .is("cleared_at", null)
      .not("checked_at", "is", null)
      .select("id")
  )
}

// ── Receipts ──

export type ReceiptLineInput = {
  name: string
  product?: string | null
  quantity?: number | null
  price: number
  section: GrocerySection
  perishable?: boolean
  shelfLifeDays?: number | null
}

export type ReceiptInput = {
  /** to replace a receipt saved before */
  id?: number
  store: string
  purchasedOn: string
  total: number
  /** the bank transaction that paid for it; found by amount and date when not given */
  transactionId?: number | null
  note?: string | null
  items: ReceiptLineInput[]
}

/**
 * Save a receipt and its lines. It's matched to the bank transaction that paid for it (by
 * exact amount, within a few days), and whatever on the list it bought comes off the list.
 */
export async function saveReceipt(input: ReceiptInput) {
  const store = tidy(input.store)
  if (!store || store.length > 80) throw new Error("Give the store's name, 80 characters or fewer")
  if (!(input.total >= 0)) throw new Error("The total is what was paid, zero or more")
  if (input.items.length === 0) throw new Error("A receipt needs at least one line")
  const sections = await getSections()
  const lines = input.items.map((l) => {
    const name = tidy(l.name).slice(0, 120)
    const product = tidy(l.product || l.name).toLowerCase().slice(0, 60)
    if (!name || !product) throw new Error("Each line needs a name")
    checkSection(l.section, sections)
    const perishable = Boolean(l.perishable)
    const shelf = perishable && l.shelfLifeDays ? Math.min(60, Math.max(1, Math.round(l.shelfLifeDays))) : null
    return {
      name,
      product,
      quantity: l.quantity && l.quantity > 0 ? l.quantity : 1,
      price: round2(l.price),
      section: l.section,
      perishable,
      shelf_life_days: shelf,
    }
  })

  const db = await getDb()
  const total = round2(input.total)
  const transactionId =
    input.transactionId === undefined || input.transactionId === null
      ? ((await findPayingTransaction({ total, purchasedOn: input.purchasedOn }, input.id))?.id ?? null)
      : input.transactionId

  const row = {
    store,
    purchased_on: input.purchasedOn,
    total,
    transaction_id: transactionId,
    note: input.note ? tidy(input.note).slice(0, 300) || null : null,
  }
  const receipt = input.id
    ? await must<Receipt>(db.from("receipts").update(row).eq("id", input.id).select(COLUMNS.receipts).single())
    : await must<Receipt>(db.from("receipts").insert(row).select(COLUMNS.receipts).single())
  if (input.id) await must(db.from("receipt_items").delete().eq("receipt_id", receipt.id))
  const items = await must<ReceiptItem[]>(
    db
      .from("receipt_items")
      .insert(lines.map((l) => ({ ...l, receipt_id: receipt.id })))
      .select(COLUMNS.receiptItems)
  )

  // what it bought comes off the list
  const { toGet, ticked } = await getShoppingList()
  const bought = [...toGet, ...ticked].filter((i) => items.some((l) => sameThing(i.name, l.product) || sameThing(i.name, l.name)))
  if (bought.length > 0) {
    const now = new Date().toISOString()
    for (const i of bought) {
      await must(
        db
          .from("shopping_items")
          .update({ checked_at: i.checkedAt ?? now, receipt_id: receipt.id, cleared_at: now })
          .eq("id", i.id)
      )
    }
  }

  const sum = round2(items.reduce((s, l) => s + Number(l.price), 0))
  return {
    receipt: { ...receipt, total: Number(receipt.total) },
    lines: items.length,
    linesAddUpTo: sum,
    // receipts carry rounding, bag fees and discounts that aren't on a line
    differenceFromTotal: round2(total - sum),
    paidBy: transactionId,
    boughtOffList: bought.map((i) => ({ id: i.id, name: i.name })),
    stillOnList: toGet.filter((i) => !bought.includes(i)).map((i) => ({ id: i.id, name: i.name })),
    bySection: sectionSpend(items.map((l) => toLine(l, receipt.purchasedOn)), sections),
    useSoon: toUseSoon(
      items.map((l) => ({ ...l, purchasedOn: receipt.purchasedOn })),
      todayLocal()
    ),
    useByNote: USE_BY_DISCLAIMER,
  }
}

/** A grocery transaction paying exactly this total, around the day of the shop, not already a receipt's. */
async function findPayingTransaction(receipt: { total: number; purchasedOn: string }, exceptReceipt?: number) {
  if (receipt.total <= 0) return null
  const day = parseISO(receipt.purchasedOn)
  const db = await getDb()
  const [candidates, taken] = await Promise.all([
    must<Candidate[]>(
      db
        .from("transactions")
        .select("id, date, amount, description")
        .eq("amount", -receipt.total)
        .gte("date", iso(addDays(day, -MATCH_WINDOW.before)))
        .lte("date", iso(addDays(day, MATCH_WINDOW.after)))
    ),
    must<{ id: number; transactionId: number }[]>(
      db.from("receipts").select("id, transactionId:transaction_id").not("transaction_id", "is", null)
    ),
  ])
  const used = new Set(taken.filter((r) => r.id !== exceptReceipt).map((r) => r.transactionId))
  return matchTransaction(
    receipt,
    candidates.map((c) => ({ ...c, amount: Number(c.amount) })).filter((c) => !used.has(c.id))
  )
}

export async function deleteReceipt(id: number) {
  return must<{ id: number }[]>((await getDb()).from("receipts").delete().eq("id", id).select("id"))
}

/** Mark a perishable used (or thrown out), so it leaves "use soon"; or bring it back. */
export async function markUsed(itemId: number, used: boolean) {
  return must<{ id: number }[]>(
    (await getDb())
      .from("receipt_items")
      .update({ used_at: used ? new Date().toISOString() : null })
      .eq("id", itemId)
      .select("id")
  )
}

// ── Loading ──

type LineRow = ReceiptItem & { receipt: { purchasedOn: string } }

/** Every receipt line since a date, with the day it was bought. */
async function linesSince(since: string) {
  const db = await getDb()
  const rows = await selectAll<LineRow>((from, to) =>
    db
      .from("receipt_items")
      .select(`${COLUMNS.receiptItems}, receipt:receipts!inner(purchasedOn:purchased_on)`)
      .gte("receipt.purchased_on", since)
      .order("id")
      .range(from, to)
  )
  return rows.map((r) => ({ ...r, quantity: Number(r.quantity), price: Number(r.price), purchasedOn: r.receipt.purchasedOn }))
}

function toLine(l: { product: string; section: GrocerySection; quantity: number | string; price: number | string }, date: string): Line {
  return { product: l.product, section: l.section, date, quantity: Number(l.quantity), price: Number(l.price) }
}

/**
 * Where each thing went last, to place what's added without a section: the aisle it had on
 * the list (moved there by hand, or added with it), then where the receipts put it, latest first.
 */
async function knownSections() {
  const since = iso(subMonths(parseISO(todayLocal()), HISTORY_MONTHS))
  const [history, lines] = await Promise.all([listHistory(), linesSince(since)])
  const listed = history
    .filter((h) => h.section !== "other")
    .reverse()
    .map((h) => ({ product: h.name, section: h.section }))
  const bought = lines
    .sort((a, b) => b.purchasedOn.localeCompare(a.purchasedOn))
    .map((l) => ({ product: l.product, section: l.section }))
  return [...listed, ...bought]
}

/** The groceries budget, if the household has one: the budgeted expense category named for groceries. */
async function groceriesBudget(today: string) {
  const week = weekOf(today)
  const month = monthOf(today)
  const [{ categories }, monthSpend, weekSpend] = await Promise.all([
    freshCategories(),
    getCategorySpendBetween(month.start, month.end),
    getCategorySpendBetween(week.start, week.end),
  ])
  const grocery = categories.filter((c) => /grocer|supermarket/i.test(c.name))
  if (grocery.length === 0) return null
  const byId = (rows: { id: number | null; spent: number }[]) =>
    new Map(rows.flatMap((r) => (r.id === null ? [] : [[r.id, r.spent] as const])))
  const [track] = trackBudgets(grocery, { month: byId(monthSpend), week: byId(weekSpend) }, today)
  return track
    ? { id: track.id, name: track.name, period: track.period, budget: round2(track.budget), spent: round2(track.spent), left: round2(track.left), pace: track.pace }
    : null
}

async function shoppingBase() {
  const today = todayLocal()
  const since = iso(subMonths(parseISO(today), HISTORY_MONTHS))
  const [list, lines, budget, sections] = await Promise.all([
    getShoppingList(),
    linesSince(since),
    groceriesBudget(today).catch(() => null),
    getSections(),
  ])
  const onList = list.toGet.map((i) => i.name)
  const due = suggestions(
    lines.map((l) => ({ product: l.product, section: l.section, date: l.purchasedOn })),
    today,
    onList
  )
  return { today, list, lines, budget, onList, due, sections }
}

/**
 * The shopping page and get_shopping_list: the list by section, what's usually bought and
 * due again, the perishables to use soon, and what's left in the groceries budget.
 */
export async function loadShopping() {
  return shoppingView(await shoppingBase())
}

function shoppingView({ today, list, lines, budget, due, sections }: Awaited<ReturnType<typeof shoppingBase>>) {
  return {
    today,
    sections,
    toGet: bySection(list.toGet, sections),
    ticked: list.ticked,
    count: { toGet: list.toGet.length, ticked: list.ticked.length },
    suggestions: due,
    useSoon: toUseSoon(lines, today),
    useByNote: USE_BY_DISCLAIMER,
    groceriesBudget: budget,
    hasReceipts: lines.length > 0,
  }
}

/** Every name ever put on the list, with its aisle and day, for the add box to offer again. */
async function listHistory() {
  const db = await getDb()
  const rows = await selectAll<{ name: string; section: GrocerySection; createdAt: string }>((from, to) =>
    db.from("shopping_items").select("name, section, createdAt:created_at").order("id").range(from, to)
  )
  return rows.map((r) => ({ name: r.name, section: r.section, date: r.createdAt.slice(0, 10) }))
}

/**
 * The shopping page: the view as get_shopping_list has it, plus what the add box offers:
 * everything the household has had (and common things), and what to suggest before anything's
 * typed: what's due again and the perishables probably finished.
 */
export async function loadShoppingPage() {
  const [base, history] = await Promise.all([shoppingBase(), listHistory()])
  const bought = base.lines.map((l) => ({ product: l.product, section: l.section, date: l.purchasedOn }))
  return {
    ...shoppingView(base),
    add: {
      catalogue: catalogue(history, bought),
      prompts: addPrompts(base.due, likelyFinished(base.lines, base.today, base.onList)),
    },
  }
}

export type ShoppingView = Awaited<ReturnType<typeof loadShopping>>

/**
 * The receipts and what they show over the last few months: spend by section, the products
 * that cost the most, prices that have moved, and the receipts themselves, latest first.
 */
export async function loadGroceryReport(months = 3) {
  const today = todayLocal()
  const since = iso(subMonths(parseISO(today), months))
  const db = await getDb()
  const [receipts, lines, sections] = await Promise.all([
    must<Receipt[]>(
      db.from("receipts").select(COLUMNS.receipts).gte("purchased_on", since).order("purchased_on", { ascending: false }).order("id", { ascending: false })
    ),
    linesSince(since),
    getSections(),
  ])
  const asLines = lines.map((l) => toLine(l, l.purchasedOn))
  const spent = round2(receipts.reduce((s, r) => s + Number(r.total), 0))
  return {
    since,
    receiptCount: receipts.length,
    spent,
    bySection: sectionSpend(asLines, sections),
    topProducts: topProducts(asLines),
    priceChanges: priceChanges(asLines),
    receipts: receipts.map((r) => ({
      ...r,
      total: Number(r.total),
      items: lines.filter((l) => l.receiptId === r.id),
    })),
  }
}

export type GroceryReport = Awaited<ReturnType<typeof loadGroceryReport>>

// ── The receipts archive ──

/** How many receipts the Receipts page shows at a time. */
export const RECEIPTS_PER_PAGE = 24

type ArchiveReceipt = {
  id: number
  store: string
  purchasedOn: string
  total: number
  transactionId: number | null
  note: string | null
  transaction: { id: number; date: string; description: string; category: { name: string } | null } | null
}

/** % and _ match anything in a LIKE pattern, so what's typed is escaped to match only itself. */
const likeAny = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

/**
 * Every receipt saved, newest first, for the Receipts page: searched by store or by what's on
 * its lines, filtered to a month, and a page at a time, grouped by month. A household saves a
 * receipt or so a week, so every header is loaded: the counts, months and pages come out exact.
 */
export async function loadReceipts(filters: { month?: string; q?: string; page?: number }) {
  const db = await getDb()
  const q = filters.q?.trim().slice(0, 60) || null
  const month = filters.month && /^\d{4}-\d{2}$/.test(filters.month) ? filters.month : null

  const [headers, linesMatching] = await Promise.all([
    selectAll<ArchiveReceipt>((from, to) =>
      db
        .from("receipts")
        .select(
          `id, store, purchasedOn:purchased_on, total, transactionId:transaction_id, note,
            transaction:transactions(id, date, description, category:categories(name))`
        )
        .order("purchased_on", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)
    ),
    q ? receiptsWithLinesLike(q) : Promise.resolve(new Set<number>()),
  ])
  const all = headers.map((r) => ({ ...r, total: Number(r.total) }))

  const needle = q?.toLowerCase()
  const matched = all.filter(
    (r) =>
      (!needle || r.store.toLowerCase().includes(needle) || linesMatching.has(r.id)) &&
      (!month || r.purchasedOn.startsWith(month))
  )

  const pageCount = Math.max(1, Math.ceil(matched.length / RECEIPTS_PER_PAGE))
  const page = Math.min(pageCount, Math.max(1, Math.floor(filters.page ?? 1) || 1))
  const shown = matched.slice((page - 1) * RECEIPTS_PER_PAGE, page * RECEIPTS_PER_PAGE)

  const lines =
    shown.length === 0
      ? []
      : await must<ReceiptItem[]>(
          db
            .from("receipt_items")
            .select(COLUMNS.receiptItems)
            .in(
              "receipt_id",
              shown.map((r) => r.id)
            )
            .order("id")
        )
  const withLines = shown.map((r) => ({
    ...r,
    items: lines
      .filter((l) => l.receiptId === r.id)
      .map((l) => ({ ...l, quantity: Number(l.quantity), price: Number(l.price) })),
    linesMatched: linesMatching.has(r.id),
  }))

  // a month that runs across two pages keeps the same heading figures on both
  const figures = new Map(receiptsByMonth(matched).map((m) => [m.month, m]))
  const sum = (rs: { total: number }[]) => round2(rs.reduce((s, r) => s + r.total, 0))
  return {
    all: { count: all.length, spent: sum(all) },
    months: [...new Set(all.map((r) => r.purchasedOn.slice(0, 7)))],
    matched: { count: matched.length, spent: sum(matched) },
    page,
    pageCount,
    groups: receiptsByMonth(withLines).map((m) => ({
      ...m,
      count: figures.get(m.month)?.count ?? m.count,
      spent: figures.get(m.month)?.spent ?? m.spent,
    })),
  }
}

/** The receipts with a line whose name or product contains this, whatever the case. */
async function receiptsWithLinesLike(q: string) {
  const db = await getDb()
  const pattern = likeAny(q)
  const [byName, byProduct] = await Promise.all(
    (["name", "product"] as const).map((column) =>
      selectAll<{ receiptId: number }>((from, to) =>
        db
          .from("receipt_items")
          .select("receiptId:receipt_id")
          .ilike(column, pattern)
          .order("id")
          .range(from, to)
      )
    )
  )
  return new Set([...byName, ...byProduct].map((l) => l.receiptId))
}

export type ReceiptArchive = Awaited<ReturnType<typeof loadReceipts>>
export type ArchivedReceipt = ReceiptArchive["groups"][number]["receipts"][number]

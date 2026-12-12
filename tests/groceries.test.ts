import { describe, expect, test } from "vitest"

import {
  addPrompts,
  allSections,
  catalogue,
  likelyFinished,
  matchCatalogue,
  bySection,
  guessSection,
  matchTransaction,
  nameKey,
  priceChanges,
  receiptsByMonth,
  resolveSection,
  searchList,
  sameThing,
  sectionKey,
  sectionSpend,
  suggestions,
  toUseSoon,
  topProducts,
  type Line,
  type Purchase,
} from "@/lib/groceries"

describe("sameThing", () => {
  test("a list item matches the receipt line it was bought as", () => {
    expect(sameThing("milk", "Anchor Blue Milk 2L")).toBe(true)
    expect(sameThing("Bananas", "banana")).toBe(true)
    expect(sameThing("eggs", "Free range eggs 12pk")).toBe(true)
  })

  test("different things with a word in common don't", () => {
    expect(sameThing("oat milk", "milk chocolate")).toBe(false)
    expect(sameThing("bread", "breadcrumbs")).toBe(false)
    expect(sameThing("", "milk")).toBe(false)
  })

  test("names differing only in case, spacing and plurals are one key", () => {
    expect(nameKey(" Tomatoes ")).toBe(nameKey("tomatoe"))
    expect(nameKey("Milk")).toBe(nameKey("milk"))
  })
})

describe("guessSection", () => {
  test("by the words in the name, the longest phrase winning", () => {
    expect(guessSection("2L milk")).toBe("dairy")
    expect(guessSection("peanut butter")).toBe("pantry")
    expect(guessSection("vanilla ice cream")).toBe("frozen")
    expect(guessSection("bananas")).toBe("produce")
    expect(guessSection("birthday candles")).toBe("other")
  })

  test("where the household's receipts put it comes first", () => {
    expect(guessSection("hummus", [{ product: "hummus", section: "dairy" }])).toBe("dairy")
  })
})

describe("bySection", () => {
  test("in the order of a shop, empty sections left out", () => {
    const groups = bySection([
      { id: 1, section: "dairy" as const },
      { id: 2, section: "produce" as const },
      { id: 3, section: "dairy" as const },
    ])
    expect(groups.map((g) => [g.section, g.items.map((i) => i.id)])).toEqual([
      ["produce", [2]],
      ["dairy", [1, 3]],
    ])
  })
})

describe("the household's own aisles", () => {
  const kitchen = { key: "kitchen", label: "Kitchen" }
  const sections = allSections([kitchen])

  test("come after the built-in aisles and before Other", () => {
    expect(sections.slice(-3).map((s) => s.key)).toEqual(["alcohol", "kitchen", "other"])
  })

  test("a name becomes a key", () => {
    expect(sectionKey("Kitchen & garden")).toBe("kitchen-garden")
    expect(sectionKey("  Crème brûlée! ")).toBe("creme-brulee")
    expect(sectionKey("!!!")).toBe("")
  })

  test("a typed name finds the aisle it means, else is a new one", () => {
    expect(resolveSection("dairy & eggs", sections)).toEqual({ key: "dairy", label: "Dairy & eggs", isNew: false })
    expect(resolveSection("Dairy", sections)).toMatchObject({ key: "dairy", isNew: false })
    expect(resolveSection("kitchen!", sections)).toMatchObject({ key: "kitchen", isNew: false })
    expect(resolveSection("  garden  tools ", sections)).toEqual({ key: "garden-tools", label: "Garden tools", isNew: true })
    expect(resolveSection("??", sections)).toBeNull()
  })

  test("the list groups by them, and a key with no aisle reads as Other", () => {
    const groups = bySection(
      [
        { id: 1, section: "other" },
        { id: 2, section: "kitchen" },
        { id: 3, section: "gone" },
        { id: 4, section: "dairy" },
      ],
      sections
    )
    expect(groups.map((g) => [g.label, g.items.map((i) => i.id)])).toEqual([
      ["Dairy & eggs", [4]],
      ["Kitchen", [2]],
      ["Other", [1, 3]],
    ])
  })

  test("spend by aisle uses their names", () => {
    const lines: Line[] = [
      { product: "bin", section: "kitchen", date: "2026-12-01", quantity: 1, price: 30 },
      { product: "thing", section: "gone", date: "2026-12-01", quantity: 1, price: 5 },
    ]
    expect(sectionSpend(lines, sections)).toEqual([
      { section: "kitchen", label: "Kitchen", spent: 30 },
      { section: "other", label: "Other", spent: 5 },
    ])
  })
})

describe("suggestions", () => {
  const bought = (product: string, ...dates: string[]): Purchase[] =>
    dates.map((date) => ({ product, section: "dairy", date }))

  test("a product bought on its rhythm is due once the usual gap has passed", () => {
    const purchases = bought("milk", "2026-11-20", "2026-11-25", "2026-11-30", "2026-12-05")
    expect(suggestions(purchases, "2026-12-09", [])).toEqual([])
    expect(suggestions(purchases, "2026-12-10", [])).toEqual([
      { product: "milk", section: "dairy", everyDays: 5, lastBought: "2026-12-05", daysSince: 5 },
    ])
  })

  test("not until it's been bought on three different days", () => {
    expect(suggestions(bought("cheese", "2026-11-01", "2026-11-01", "2026-11-10"), "2026-12-01", [])).toEqual([])
  })

  test("not when it's on the list, nor once they've stopped buying it", () => {
    const purchases = bought("milk", "2026-11-20", "2026-11-25", "2026-11-30")
    expect(suggestions(purchases, "2026-12-05", ["Milk 2L"])).toEqual([])
    expect(suggestions(purchases, "2026-12-15", [])).toEqual([])
  })

  test("most overdue first", () => {
    const purchases = [
      ...bought("milk", "2026-11-26", "2026-11-30", "2026-12-04"),
      ...bought("butter", "2026-10-01", "2026-10-20", "2026-11-08"),
    ]
    expect(suggestions(purchases, "2026-12-12", []).map((s) => s.product)).toEqual(["milk", "butter"])
  })
})

describe("toUseSoon", () => {
  const item = (o: Partial<Parameters<typeof toUseSoon>[0][number]>) => ({
    id: 1,
    name: "Spinach",
    product: "spinach",
    purchasedOn: "2026-12-10",
    perishable: true,
    shelfLifeDays: 5,
    usedAt: null,
    ...o,
  })

  test("perishables by their estimated date, soonest first", () => {
    const soon = toUseSoon(
      [item({}), item({ id: 2, name: "Chicken", product: "chicken", shelfLifeDays: 2 })],
      "2026-12-11"
    )
    expect(soon.map((s) => [s.name, s.useBy, s.daysLeft])).toEqual([
      ["Chicken", "2026-12-12", 1],
      ["Spinach", "2026-12-15", 4],
    ])
  })

  test("drop off after their date, when used, or when not perishable", () => {
    expect(toUseSoon([item({})], "2026-12-15")).toHaveLength(1)
    expect(toUseSoon([item({})], "2026-12-16")).toEqual([])
    expect(toUseSoon([item({ usedAt: "2026-12-11T08:00:00Z" })], "2026-12-11")).toEqual([])
    expect(toUseSoon([item({ perishable: false, shelfLifeDays: null })], "2026-12-11")).toEqual([])
  })
})

describe("prices and spend", () => {
  const line = (product: string, date: string, price: number, quantity = 1, section: Line["section"] = "dairy"): Line => ({
    product,
    section,
    date,
    quantity,
    price,
  })

  test("price each, first to last, when it moves by a tenth or more", () => {
    const changes = priceChanges([
      line("butter", "2026-10-01", 5),
      line("butter", "2026-12-01", 11.8, 2),
      line("milk", "2026-10-01", 4),
      line("milk", "2026-12-01", 4.2),
      line("eggs", "2026-12-01", 9),
    ])
    expect(changes).toEqual([
      { product: "butter", from: { date: "2026-10-01", unitPrice: 5 }, to: { date: "2026-12-01", unitPrice: 5.9 }, change: 0.18 },
    ])
  })

  test("spend by section and by product, most first", () => {
    const lines = [
      line("milk", "2026-12-01", 4),
      line("milk", "2026-12-05", 4),
      line("apples", "2026-12-01", 6, 1, "produce"),
    ]
    expect(sectionSpend(lines)).toEqual([
      { section: "dairy", label: "Dairy & eggs", spent: 8 },
      { section: "produce", label: "Fruit & veg", spent: 6 },
    ])
    expect(topProducts(lines)).toEqual([
      { product: "milk", spent: 8, times: 2 },
      { product: "apples", spent: 6, times: 1 },
    ])
  })
})

describe("receiptsByMonth", () => {
  const receipt = (id: number, purchasedOn: string, total: number) => ({ id, purchasedOn, total })

  test("latest month first, each with its count and total, receipts in the order given", () => {
    const months = receiptsByMonth([
      receipt(5, "2026-12-09", 80),
      receipt(4, "2026-12-02", 40),
      receipt(3, "2026-11-20", 55.5),
      receipt(1, "2026-10-03", 12),
      receipt(2, "2026-11-04", 30),
    ])
    expect(months.map((m) => [m.month, m.count, m.spent])).toEqual([
      ["2026-12", 2, 120],
      ["2026-11", 2, 85.5],
      ["2026-10", 1, 12],
    ])
    expect(months[1].receipts.map((r) => r.id)).toEqual([3, 2])
  })

  test("totals rounded to the cent", () => {
    expect(receiptsByMonth([receipt(1, "2026-12-01", 10.1), receipt(2, "2026-12-02", 20.2)])[0].spent).toBe(30.3)
  })

  test("no receipts, no months", () => {
    expect(receiptsByMonth([])).toEqual([])
  })
})

describe("matchTransaction", () => {
  const tx = (id: number, date: string, amount: number) => ({ id, date, amount, description: "WOOLWORTHS" })

  test("exactly the total out, closest to the day of the shop", () => {
    const found = matchTransaction({ total: 87.4, purchasedOn: "2026-12-10" }, [
      tx(1, "2026-12-13", -87.4),
      tx(2, "2026-12-11", -87.4),
      tx(3, "2026-12-10", -87.41),
    ])
    expect(found?.id).toBe(2)
  })

  test("nothing outside the window, nor money in", () => {
    expect(matchTransaction({ total: 50, purchasedOn: "2026-12-10" }, [tx(1, "2026-12-15", -50)])).toBeNull()
    expect(matchTransaction({ total: 50, purchasedOn: "2026-12-10" }, [tx(1, "2026-12-10", 50)])).toBeNull()
    expect(matchTransaction({ total: 50, purchasedOn: "2026-12-10" }, [tx(1, "2026-12-09", -50)])?.id).toBe(1)
  })
})

describe("catalogue", () => {
  const common = { dairy: ["Milk", "Eggs"], bakery: ["Bread"] }

  test("what the household has had comes first, most often first, then common things they haven't", () => {
    const added = [
      { name: "bread", section: "bakery" as const, date: "2026-11-01" },
      { name: "Oat milk", section: "dairy" as const, date: "2026-11-02" },
      { name: "Oat milk", section: "dairy" as const, date: "2026-11-09" },
    ]
    const bought = [{ product: "Feijoas", section: "produce" as const, date: "2026-11-05" }]
    const names = catalogue(added, bought, common).map((e) => e.name)
    expect(names).toEqual(["Oat milk", "Feijoas", "bread", "Milk", "Eggs"])
  })

  test("a thing keeps the name last given it, and a receipt counts once a day", () => {
    const added = [
      { name: "eggs", section: "dairy" as const, date: "2026-11-01" },
      { name: "Eggs", section: "dairy" as const, date: "2026-11-08" },
    ]
    const bought = [
      { product: "eggs", section: "dairy" as const, date: "2026-11-08" },
      { product: "Eggs", section: "dairy" as const, date: "2026-11-08" },
    ]
    const [eggs] = catalogue(added, bought, common)
    expect(eggs).toMatchObject({ name: "Eggs", uses: 3, last: "2026-11-08" })
  })
})

describe("matchCatalogue", () => {
  const entries = catalogue(
    [{ name: "Oat milk", section: "dairy", date: "2026-11-01" }],
    [],
    { dairy: ["Milk", "Buttermilk"], produce: ["Mushrooms", "Mandarins"] }
  )

  test("names that start with what's typed, then a word that does, then anywhere", () => {
    expect(matchCatalogue(entries, "mil").map((e) => e.name)).toEqual(["Milk", "Oat milk", "Buttermilk"])
  })

  test("leaves out what's on the list already, whatever the case", () => {
    expect(matchCatalogue(entries, "m", ["milk", "MUSHROOMS"]).map((e) => e.name)).toEqual(["Mandarins", "Oat milk", "Buttermilk"])
  })

  test("nothing typed, nothing offered", () => {
    expect(matchCatalogue(entries, "  ")).toEqual([])
  })
})

describe("likelyFinished", () => {
  const item = { id: 1, name: "Strawberries 250g", product: "strawberries", purchasedOn: "2026-12-01", perishable: true, shelfLifeDays: 5, usedAt: null }

  test("past its estimated date in the last few days, or marked used", () => {
    expect(likelyFinished([item], "2026-12-08", [])).toEqual([
      { name: "strawberries", section: "other", kind: "finished", reason: "Probably finished by now" },
    ])
    expect(likelyFinished([{ ...item, usedAt: "2026-12-03T08:00:00Z" }], "2026-12-04", [])[0].reason).toBe("Used up 1 day ago")
  })

  test("not while it should still be good, nor long gone, nor on the list", () => {
    expect(likelyFinished([item], "2026-12-05", [])).toEqual([])
    expect(likelyFinished([item], "2026-12-20", [])).toEqual([])
    expect(likelyFinished([item], "2026-12-08", ["Strawberries"])).toEqual([])
  })

  test("a newer one bought means there's still some", () => {
    const newer = { ...item, id: 2, purchasedOn: "2026-12-07" }
    expect(likelyFinished([item, newer], "2026-12-08", [])).toEqual([])
  })
})

describe("addPrompts", () => {
  test("due first, and a finished thing that's also due only once", () => {
    const due = [{ product: "milk", section: "dairy" as const, everyDays: 7, lastBought: "2026-12-01", daysSince: 9 }]
    const finished = [
      { name: "Milk", section: "dairy" as const, kind: "finished" as const, reason: "Used up today" },
      { name: "spinach", section: "produce" as const, kind: "finished" as const, reason: "Probably finished by now" },
    ]
    expect(addPrompts(due, finished)).toEqual([
      { name: "milk", section: "dairy", kind: "due", reason: "Usually every 7 days · last 9 days ago" },
      finished[1],
    ])
  })
})

describe("searchList", () => {
  const list = [
    { name: "Milk", note: null },
    { name: "Oat milk", note: "the barista one" },
    { name: "Strawberries" },
    { name: "Eggs", note: "free range" },
  ]
  const names = (typed: string) => searchList(list, typed).map((i) => i.name)

  test("finds things by part of a word, whatever the case or plural", () => {
    expect(names("mil")).toEqual(["Milk", "Oat milk"])
    expect(names("BERR")).toEqual(["Strawberries"])
    expect(names("egg")).toEqual(["Eggs"])
    expect(names("eggs")).toEqual(["Eggs"])
  })

  test("every typed word has to be there, in the name or the note", () => {
    expect(names("oat milk")).toEqual(["Oat milk"])
    expect(names("milk oat")).toEqual(["Oat milk"])
    expect(names("barista")).toEqual(["Oat milk"])
    expect(names("free eggs")).toEqual(["Eggs"])
    expect(names("soy milk")).toEqual([])
  })

  test("nothing typed is the whole list", () => {
    expect(names("")).toHaveLength(4)
    expect(names("  ,  ")).toHaveLength(4)
  })
})

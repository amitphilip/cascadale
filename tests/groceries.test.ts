import { describe, expect, test } from "vitest"

import {
  bySection,
  guessSection,
  matchTransaction,
  nameKey,
  priceChanges,
  sameThing,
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

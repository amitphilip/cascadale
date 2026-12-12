import {
  ChartDonutIcon,
  HandCoinsIcon,
  HouseIcon,
  ReceiptIcon,
  ShoppingCartIcon,
  TargetIcon,
} from "@phosphor-icons/react"

// The app follows the household's seven concepts: Home, then Pays (each pay's allocation and
// the usual split), Spending (budgets, with categorisation inline), Bills (recurring and
// one-off payments) and Goals (short and long term, with net worth). Beside the money, Shopping:
// the household's shared list and grocery receipts. Settings sits behind the avatar.

/** A tab inside one of the app's sections. */
export type SectionTab = { href: string; label: string }

/** Each pay for both members: this pay, the usual split it starts from, and pay by pay. */
export const PAYS_TABS: SectionTab[] = [
  { href: "/pays", label: "This pay" },
  { href: "/pays/split", label: "Usual split" },
  { href: "/pays/history", label: "Pay by pay" },
  { href: "/pays/income", label: "Income" },
]

/** Day-to-day spending: budgets, the transactions behind them, and what needs a category. */
export const SPENDING_TABS: SectionTab[] = [
  { href: "/spending", label: "Budgets" },
  { href: "/spending/transactions", label: "Transactions" },
  { href: "/spending/review", label: "Categorise" },
]

/** What has to be paid: bills that repeat, and one-off costs. */
export const BILLS_TABS: SectionTab[] = [
  { href: "/bills", label: "Recurring" },
  { href: "/bills/one-offs", label: "One-offs" },
]

/** What the household is saving for or paying down, and where it all stands. */
export const GOALS_TABS: SectionTab[] = [
  { href: "/goals", label: "Goals" },
  { href: "/goals/net-worth", label: "Net worth" },
]

/** The household's shared shopping list, the receipts saved, and what they show. */
export const SHOPPING_TABS: SectionTab[] = [
  { href: "/shopping", label: "List" },
  { href: "/shopping/receipts", label: "Receipts" },
  { href: "/shopping/insights", label: "Insights" },
]

/** Everything that's setup: you and the household, the accounts and feeds, and the categories. */
export const SETTINGS_TABS: SectionTab[] = [
  { href: "/settings", label: "General" },
  { href: "/household", label: "Household" },
  { href: "/accounts", label: "Accounts" },
  { href: "/import", label: "Import & sync" },
  { href: "/categories", label: "Categories" },
]

export type NavItem = {
  href: string
  label: string
  icon: typeof HouseIcon
  /** the pages that count as this section */
  tabs: SectionTab[]
}

/** The app's six places, in the sidebar and the phone's tab bar. */
export const NAV: NavItem[] = [
  { href: "/overview", label: "Home", icon: HouseIcon, tabs: [{ href: "/overview", label: "Home" }] },
  { href: "/pays", label: "Pays", icon: HandCoinsIcon, tabs: PAYS_TABS },
  { href: "/spending", label: "Spending", icon: ChartDonutIcon, tabs: SPENDING_TABS },
  { href: "/bills", label: "Bills", icon: ReceiptIcon, tabs: BILLS_TABS },
  { href: "/goals", label: "Goals", icon: TargetIcon, tabs: GOALS_TABS },
  { href: "/shopping", label: "Shopping", icon: ShoppingCartIcon, tabs: SHOPPING_TABS },
]

/** Settings, reached from the avatar rather than the main navigation. */
export const SETTINGS: NavItem = { href: "/settings", label: "Settings", icon: HouseIcon, tabs: SETTINGS_TABS }

/** Whether a path is this page or one below it. */
export const isUnder = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(`${href}/`)

/** The tab a path belongs to: the most specific one that contains it. */
export function activeTab(tabs: SectionTab[], pathname: string) {
  return tabs
    .filter((t) => isUnder(pathname, t.href))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href ?? null
}

/** Whether a path is anywhere in this section. */
export const inSection = (item: NavItem, pathname: string) =>
  activeTab(item.tabs, pathname) !== null

import { SectionTabs } from "@/components/section-tabs"
import { getUncategorizedCount } from "@/lib/queries"

/** Spending: budgets, the transactions behind them, and what still needs a category. */
export default async function SpendingLayout({ children }: { children: React.ReactNode }) {
  const uncategorized = await getUncategorizedCount()
  return (
    <>
      <SectionTabs section="spending" badges={{ "/spending/review": uncategorized }} />
      {children}
    </>
  )
}

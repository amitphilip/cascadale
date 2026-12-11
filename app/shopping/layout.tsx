import { SectionTabs } from "@/components/section-tabs"

/** Shopping: the household's shared list, and what the grocery receipts show. */
export default function ShoppingLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SectionTabs section="shopping" />
      {children}
    </>
  )
}

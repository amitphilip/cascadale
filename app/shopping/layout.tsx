import { SectionTabs } from "@/components/section-tabs"

/** Shopping: the household's shared list, the receipts saved, and what they show. */
export default function ShoppingLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SectionTabs section="shopping" />
      {children}
    </>
  )
}

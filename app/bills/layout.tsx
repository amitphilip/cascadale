import { SectionTabs } from "@/components/section-tabs"

/** Bills: what has to be paid, the recurring payments and the one-off costs. */
export default function BillsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SectionTabs section="bills" />
      {children}
    </>
  )
}

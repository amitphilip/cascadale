import { SectionTabs } from "@/components/section-tabs"

/** Pays: each member's allocation for this pay, the usual split it starts from, and pay by pay. */
export default function PaysLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SectionTabs section="pays" />
      {children}
    </>
  )
}

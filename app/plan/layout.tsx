import { SectionTabs } from "@/components/section-tabs"

/** Plan: the household's plan, each pay's allocation against it, and the budgets that are its lines. */
export default function PlanLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SectionTabs section="plan" />
      {children}
    </>
  )
}

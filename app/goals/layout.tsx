import { SectionTabs } from "@/components/section-tabs"

/** Goals: what the household is saving for or paying down, and net worth. */
export default function GoalsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SectionTabs section="goals" />
      {children}
    </>
  )
}

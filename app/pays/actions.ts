"use server"

import { revalidatePath } from "next/cache"

import type { ActionResult } from "@/app/actions"
import { getUserId } from "@/lib/db"
import { closeByRef } from "@/lib/household/messages"
import { getMembers } from "@/lib/planning/data"
import { approveChange, logChange, proposeUpsert } from "@/lib/planning/plan-edit"
import { currentShortTerm, setShortTerm } from "@/lib/planning/short-term"
import { askQuestion } from "@/lib/questions"

// The Pays page's actions, acting as the signed-in member like those in app/actions.ts.

async function run<T extends object>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    const out = await fn()
    revalidatePath("/", "layout")
    return { ok: true, ...out }
  } catch (err) {
    console.error(err)
    return { ok: false, error: err instanceof Error ? err.message : "Something went wrong" }
  }
}

/**
 * Agree your own allocation for this pay as it stands: the usual split with this pay's own
 * lines, if it has any. Saved against the pay with you as the one who agreed it.
 */
export async function agreeMyAllocation() {
  return run(async () => {
    const you = await getUserId()
    const current = await currentShortTerm(you)
    if (!current) throw new Error("There's no usual split, or no accounts marked as yours, to agree this pay from.")
    const lines = (current.saved?.lines ?? []).map((l) => ({
      planItemId: l.planItemId,
      title: l.title,
      fromAccountId: l.fromAccountId,
      toAccountId: l.toAccountId,
      match: l.match,
      amount: l.amount,
      dueDate: l.dueDate,
      reason: l.reason,
      by: l.by,
    }))
    const { before, shortTerm } = await setShortTerm(lines, undefined, { memberId: you, by: "you", agreedBy: you })
    await logChange({
      entity: "short_term",
      entityId: shortTerm.id,
      action: "set",
      who: { askedBy: you, madeBy: "you", reason: "Agreed in the app as it stood" },
      before: before ? { lines: before.lines, summary: before.summary } : null,
      after: { lines: shortTerm.lines, summary: shortTerm.summary },
    })
    await closeByRef("allocation", shortTerm.cycleStart, "done", you).catch(() => {})
    return { cycleStart: shortTerm.cycleStart }
  })
}

/** Ask the other member to agree their allocation for this pay: a task in their inbox. */
export async function askToAgree(memberId: string) {
  return run(async () => {
    const [{ members, you }, current] = await Promise.all([getMembers(), currentShortTerm(memberId)])
    const them = members.find((m) => m.id === memberId)
    if (!them || them.id === you) throw new Error("Choose the other member")
    if (!current) throw new Error(`${them.name} has no usual split, or no accounts marked as theirs, yet`)
    const q = await askQuestion(
      {
        toMemberId: them.id,
        kind: "task",
        question: "Agree your allocation for this pay",
        detail: "Look over this pay on the Pays page and agree it, or do your pay check-in with Claude.",
        refType: "allocation",
        refId: current.basis.args.cycle.start,
      },
      { askedVia: "member" }
    )
    return { questionId: q.id, updated: q.updated }
  })
}

/**
 * Choose the account a usual-split line goes into, so its moves can be tracked. It's a change to
 * the usual split, so it's proposed like any other; when you can approve it (your own line, or a
 * shared one), it's approved as you straight away, and otherwise it waits for its owner.
 */
export async function setLineAccount(planItemId: number, toAccountId: number) {
  return run(async () => {
    const you = await getUserId()
    const { pending } = await proposeUpsert(
      { id: planItemId, toAccountId },
      { askedBy: you, madeBy: "you", reason: "Chose the account it goes into, in the app" }
    )
    if (!pending.shared && pending.approverId !== you) {
      return { approved: false, approver: pending.approvableBy[0] ?? null }
    }
    await approveChange(pending.id, you, "you")
    return { approved: true, approver: null }
  })
}

import "server-only"

import { COLUMNS, getDb, must } from "@/lib/db"
import { RECURRING_EVERY, type RecurringEvery, type RecurringPayment } from "@/lib/db/schema"

// Recurring payments (the recurring_payments table): the household's bills that repeat, each
// with the account it's paid from and whose pay covers it. Saved explicitly, so a payment the
// detector misses (a transfer whose description changes every month) is still known, and "who
// pays" is part of the payment itself rather than a note beside it.

/** How many times a year each comes round, to put them on one footing. */
const PER_YEAR: Record<RecurringEvery, number> = { week: 52, fortnight: 26, month: 12, quarter: 4, year: 1 }

export type RecurringPaymentRow = RecurringPayment & {
  /** the same amount, per month */
  monthly: number
}

function toRow(r: RecurringPayment): RecurringPaymentRow {
  const amount = Number(r.amount)
  return {
    ...r,
    amount,
    matchKeys: r.matchKeys ?? [],
    monthly: Math.round(((amount * PER_YEAR[r.every]) / 12) * 100) / 100,
  }
}

/** The recurring payments, biggest first. Ended ones only with `all`. */
export async function listRecurringPayments(opts: { all?: boolean } = {}) {
  let q = (await getDb()).from("recurring_payments").select(COLUMNS.recurringPayments)
  if (!opts.all) q = q.is("ended_on", null)
  return (await must<RecurringPayment[]>(q)).map(toRow).sort((a, b) => b.monthly - a.monthly)
}

export type RecurringPaymentInput = {
  id?: number
  name: string
  amount: number
  every: RecurringEvery
  nextDate?: string | null
  accountId?: number | null
  payerMemberId?: string | null
  categoryId?: number | null
  matchKeys?: string[]
  savedInAccountId?: number | null
  notes?: string | null
}

/** Add a recurring payment, or change one (with id). */
export async function saveRecurringPayment(input: RecurringPaymentInput) {
  const name = input.name.replace(/\s+/g, " ").trim()
  if (!name || name.length > 80) throw new Error("Give it a name of 80 characters or fewer")
  if (!(input.amount > 0)) throw new Error("The amount is positive: what goes out each time")
  if (!RECURRING_EVERY.includes(input.every)) throw new Error(`every is one of ${RECURRING_EVERY.join(", ")}`)
  const row = {
    name,
    amount: Math.round(input.amount * 100) / 100,
    every: input.every,
    next_date: input.nextDate ?? null,
    account_id: input.accountId ?? null,
    payer_member_id: input.payerMemberId ?? null,
    category_id: input.categoryId ?? null,
    match_keys: [...new Set((input.matchKeys ?? []).map((k) => k.trim().toLowerCase()).filter(Boolean))],
    saved_in_account_id: input.savedInAccountId ?? null,
    notes: input.notes?.trim() || null,
    updated_at: new Date().toISOString(),
  }
  const db = await getDb()
  const saved = input.id
    ? await must<RecurringPayment>(db.from("recurring_payments").update(row).eq("id", input.id).select(COLUMNS.recurringPayments).single())
    : await must<RecurringPayment>(db.from("recurring_payments").insert(row).select(COLUMNS.recurringPayments).single())
  return toRow(saved)
}

/** Stop a recurring payment (cancelled, paid off): it's kept as history. */
export async function endRecurringPayment(id: number, on: string) {
  return toRow(
    await must<RecurringPayment>(
      (await getDb())
        .from("recurring_payments")
        .update({ ended_on: on, updated_at: new Date().toISOString() })
        .eq("id", id)
        .select(COLUMNS.recurringPayments)
        .single()
    )
  )
}

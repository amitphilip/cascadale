import "server-only"

import { cache } from "react"
import { cookies, headers } from "next/headers"
import { createServerClient } from "@supabase/ssr"
import { createClient, type PostgrestError } from "@supabase/supabase-js"

import * as schema from "./schema"

export function supabaseEnv() {
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) {
    throw new Error("Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in .env.local (see .env.example)")
  }
  return { url, key }
}

/** The access token in a request's `Authorization: Bearer` header, if any. */
export function bearerToken(authorization: string | null) {
  const match = authorization?.match(/^Bearer\s+(\S+)$/i)
  return match?.[1] ?? null
}

/** A client that acts as whoever holds this access token (e.g. one issued to an MCP client). */
export function tokenClient(token: string) {
  const { url, key } = supabaseEnv()
  return createClient(url, key, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}

/**
 * A client acting as the signed-in user, one per request: from the bearer token when the
 * request carries one (the MCP endpoint), otherwise from the session cookies.
 * Row level security scopes every query to that user.
 */
export const getDb = cache(async () => {
  const token = bearerToken((await headers()).get("authorization"))
  if (token) return tokenClient(token)
  return cookieClient(await cookies())
})

function cookieClient(store: Awaited<ReturnType<typeof cookies>>) {
  const { url, key } = supabaseEnv()
  return createServerClient(url, key, {
    cookies: {
      getAll: () => store.getAll(),
      setAll(list) {
        try {
          for (const { name, value, options } of list) store.set(name, value, options)
        } catch {
          // Server components can't set cookies; proxy.ts refreshes the session instead.
        }
      },
    },
  })
}

export type Db = Awaited<ReturnType<typeof getDb>>

/** The signed-in user's id; throws when signed out. */
export async function getUserId(db?: Db) {
  db ??= await getDb()
  // A token client has no session to read claims from, so check its token instead.
  const token = bearerToken((await headers()).get("authorization"))
  const { data } = await db.auth.getClaims(token ?? undefined)
  const id = data?.claims.sub
  if (!id) throw new Error("You're signed out. Sign in again.")
  return id
}

/** Whose data the signed-in user works on: their household's owner, or themselves. */
export async function getOwnerId(db?: Db) {
  db ??= await getDb()
  const id = await must<string | null>(db.rpc("data_owner"))
  if (!id) throw new Error("You're signed out. Sign in again.")
  return id
}

type Result = { data: unknown; error: PostgrestError | null }

export class DbError extends Error {
  code: string
  constructor(error: PostgrestError) {
    super(error.message)
    this.code = error.code
  }
}

/** Await a query, throwing on error. Without generated types, the caller names the row shape. */
export async function must<T>(query: PromiseLike<Result>): Promise<T> {
  const { data, error } = await query
  if (error) throw new DbError(error)
  return data as T
}

// The API returns at most this many rows per request (Supabase's default max_rows).
const PAGE = 1000

/** Every row of a query that may exceed the API's row limit. The query must have a stable order. */
export async function selectAll<T>(page: (from: number, to: number) => PromiseLike<Result>) {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const rows = await must<T[]>(page(from, from + PAGE - 1))
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

/**
 * Every row of a query that may exceed the API's row limit, with the pages after the first
 * fetched at once: the first page asks for the total count. The query must have a stable
 * order and pass `count` to its `select`.
 */
export async function selectAllAtOnce<T>(
  page: (from: number, to: number, count?: "exact") => PromiseLike<Result & { count?: number | null }>
) {
  const first = await page(0, PAGE - 1, "exact")
  if (first.error) throw new DbError(first.error)
  const rows = first.data as T[]
  const total = first.count ?? rows.length
  const rest = await Promise.all(
    Array.from({ length: Math.ceil((total - rows.length) / PAGE) }, (_, i) =>
      must<T[]>(page(PAGE * (i + 1), PAGE * (i + 2) - 1))
    )
  )
  return rows.concat(...rest)
}

/**
 * Column lists that select a table's rows in the app's camelCase shape (see schema.ts).
 * PostgREST returns numeric columns as JSON numbers and dates as ISO strings.
 */
export const COLUMNS = {
  accounts:
    "id, name, type, institution, openingBalance:opening_balance, archived, akahuId:akahu_id, akahuStart:akahu_start, interestRate:interest_rate, createdAt:created_at",
  assets: "id, name, kind, value, valuedOn:valued_on, note",
  categories:
    "id, name, kind, monthlyBudget:monthly_budget, weeklyBudget:weekly_budget, budgetPercent:budget_percent",
  rules:
    "id, pattern, categoryId:category_id, kind, source, confidence, note, reason, createdAt:created_at",
  recurringOverrides:
    "key, basis, growthRate:growth_rate, amount, excluded, updatedAt:updated_at",
  categoryProjections:
    "categoryId:category_id, basis, growthRate:growth_rate, amount, updatedAt:updated_at",
  oneOffs:
    "id, name, total, accountId:account_id, startDate:start_date, finishDate:finish_date, outMode:out_mode, outEvery:out_every, inEvery:in_every, setAside:set_aside, note, payerMemberId:payer_member_id, createdAt:created_at",
  plans:
    "id, goals, summary, verdict, verdictNote:verdict_note, goalChecks:goal_checks, figures, madeBy:made_by, createdAt:created_at",
  planItems:
    "id, planId:plan_id, kind, purpose, title, detail, amount, every, categoryId:category_id, oneOffId:one_off_id, accountId:account_id, fromAccountId:from_account_id, fromMemberId:from_member_id, startDate:start_date, endDate:end_date, target, notes, matchKeys:match_keys, dueDate:due_date, doneAt:done_at, recurringPaymentId:recurring_payment_id, goalId:goal_id, removedAt:removed_at, updatedAt:updated_at, position",
  recurringPayments:
    "id, name, amount, every, nextDate:next_date, accountId:account_id, payerMemberId:payer_member_id, categoryId:category_id, matchKeys:match_keys, savedInAccountId:saved_in_account_id, notes, endedOn:ended_on, createdAt:created_at, updatedAt:updated_at",
  goals:
    "id, name, horizon, kind, target, targetDate:target_date, accountId:account_id, ownerMemberId:owner_member_id, forWhom:for_whom, notes, achievedAt:achieved_at, endedAt:ended_at, createdAt:created_at, updatedAt:updated_at",
  nudges: "id, kind, title, body, dedupeKey:dedupe_key, dueDate:due_date, createdAt:created_at, pushedAt:pushed_at, doneAt:done_at",
  notes:
    "id, kind, content, dueDate:due_date, affectsPlan:affects_plan, appliedAt:applied_at, ref, subject, payerMemberId:payer_member_id, addedBy:added_by, legacy, createdAt:created_at, resolvedAt:resolved_at, resolution",
  shoppingItems:
    "id, name, quantity, section, note, addedBy:added_by, addedVia:added_via, checkedAt:checked_at, checkedBy:checked_by, receiptId:receipt_id, clearedAt:cleared_at, createdAt:created_at",
  grocerySections: "key, label",
  receipts: "id, store, purchasedOn:purchased_on, total, transactionId:transaction_id, addedBy:added_by, note, createdAt:created_at",
  receiptItems:
    "id, receiptId:receipt_id, name, product, quantity, price, section, perishable, shelfLifeDays:shelf_life_days, usedAt:used_at",
} as const

export { schema }

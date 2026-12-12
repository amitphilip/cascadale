import { z } from "zod"

/**
 * - read: only reads
 * - memory: the household's memory and messages (open items, context, questions, the
 *   check-in's record): no confirmation needed, though anything about the other member waits
 *   for them
 * - list: the shopping list and receipts, everyday household lists changed as a member asks,
 *   without confirming each change
 * - action: changes your finances; Claude confirms each one with the member first
 */
export type ToolAccess = "read" | "memory" | "list" | "action"

export type Tool = {
  name: string
  title: string
  description: string
  access: ToolAccess
  input: z.ZodRawShape
  run: (args: never) => Promise<unknown>
}

export function tool<S extends z.ZodRawShape = Record<string, never>>(t: {
  name: string
  title: string
  description: string
  access: ToolAccess
  input?: S
  run: (args: z.infer<z.ZodObject<S>>) => Promise<unknown>
}): Tool {
  return { ...t, input: t.input ?? {} }
}

/** One block of a tool's MCP result: text, or an image Claude can look at. */
export type ContentBlock = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string }

/**
 * A tool's result as MCP content blocks, sent as they are instead of as JSON: for a tool
 * that hands Claude images (a receipt photo to read).
 */
export class ToolContent {
  constructor(readonly content: ContentBlock[]) {}
}

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use yyyy-MM-dd")

/** Starts the description of every tool that changes real data. */
export const CHANGES_DATA = "CHANGES REAL DATA (confirm with the user first)."

/**
 * A tool's result with the household's currency and locale on it, so every MCP response
 * says what its amounts are in. Objects get the fields alongside theirs; anything else
 * goes under result.
 */
export function withMoney(value: unknown, money: { currency: string; locale: string }) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? { currency: money.currency, locale: money.locale, ...value }
    : { currency: money.currency, locale: money.locale, result: value }
}

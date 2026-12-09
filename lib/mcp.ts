import "server-only"

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"

import { bearerToken, tokenClient } from "@/lib/db"
import { getSettings } from "@/lib/queries"
import { PRACTICE, ROLE } from "@/lib/tools/guidance"
import { withMoney } from "@/lib/tools/tool"
import { TOOLS, type Tool } from "@/lib/tools/tools"

// Cascadale's MCP server, for clients such as claude.ai, added as a connector: the
// household's data and the actions on it, with instructions for Claude. Each request is
// authenticated by an access token from Supabase's OAuth server, and getDb acts as that
// token's user, so every tool sees only that user's household, just like the app.

/** The server's path, which is also its OAuth protected resource. */
export const MCP_RESOURCES = {
  tools: "/api/mcp",
} as const

/**
 * Old tool names kept working for one release after the move to pay allocations, each
 * pointing at the tool it now is. Remove in the release after.
 */
export const TOOL_ALIASES: Record<string, string> = {
  get_short_term: "get_allocation",
  set_short_term: "agree_allocation",
  preview_short_term: "preview_allocation",
}

function instructions() {
  const actions = TOOLS.filter((t) => t.access === "action").map((t) => t.name)
  return `Cascadale is the household's budgeting app: bank accounts synced hourly from Akahu, transactions, categories and budgets, recurring payments, one-off payments, a shared plan, each pay's allocation, the household's context and goals, messages between the two members, net worth, and open items. These tools read that data and act on it directly, through the same services and database as the website. Cascadale keeps the data, the rules and the figures; you make the judgement calls, including the planning.

${ROLE}

${PRACTICE}

Using these tools:
- get_checkin is the pay check-in in one call; get_briefing is the widest overview; get_context is who the household is and what it's working towards; get_inbox is what Home shows them to do; get_system_guide explains this household's setup for planning; the other read tools answer specific questions.
- These tools change the household's real finances: ${actions.join(", ")}. Confirm with the member before calling one, and tell them what changed from the tool's result. Open items, the household context and partner messages are the household's memory and need no confirmation, though anything about the other member waits for them.
- In voice or chat, answer in a few plain sentences: the verdict or number first, then what to do. Offer detail rather than reading out lists.
- Every response carries the household's currency and locale; amounts are in that currency. Transaction amounts are signed: negative is money out.`
}

function json(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }] }
}

/** Every response carries the household's currency and locale, so amounts are never read as the wrong one. */
async function withHouseholdMoney(value: unknown) {
  return withMoney(value, await getSettings())
}

function failure(err: unknown) {
  const message = err instanceof Error ? err.message : "Something went wrong"
  return { ...json({ error: message }), isError: true }
}

function register(server: McpServer, t: Tool, name = t.name) {
  server.registerTool(
    name,
    {
      title: t.title,
      description: t.description,
      inputSchema: t.input,
      annotations: {
        readOnlyHint: t.access === "read",
        destructiveHint: t.access === "action",
        idempotentHint: "operationId" in t.input,
        openWorldHint: false,
      },
    },
    async (args: object) => {
      try {
        return json(await withHouseholdMoney(await t.run(args as never)))
      } catch (err) {
        return failure(err)
      }
    }
  )
}

/** Who's serving: the site's address and the app icon, so Claude shows the mark beside the connector. */
function serverMeta(origin: string) {
  return {
    websiteUrl: origin,
    icons: [
      { src: `${origin}/icon.svg`, mimeType: "image/svg+xml", sizes: ["any"] },
      { src: `${origin}/icons/192`, mimeType: "image/png", sizes: ["192x192"] },
      { src: `${origin}/icons/512`, mimeType: "image/png", sizes: ["512x512"] },
    ],
  }
}

/** Cascadale: every read, memory and action tool. */
export function createToolsServer(origin: string) {
  const server = new McpServer(
    { name: "cascadale", title: "Cascadale", version: "0.4.0", ...serverMeta(origin) },
    { instructions: instructions() }
  )
  for (const t of TOOLS) register(server, t)
  const byName = new Map(TOOLS.map((t) => [t.name, t]))
  for (const [alias, target] of Object.entries(TOOL_ALIASES)) {
    const t = byName.get(target)
    if (!t || byName.has(alias)) continue
    register(server, { ...t, description: `Old name for ${target}, kept for one release: use ${target}. ${t.description}` }, alias)
  }
  return server
}

/** Whether the token is a valid, unexpired access token for one of our users. */
async function isValid(token: string | null) {
  if (!token) return false
  try {
    const { data } = await tokenClient(token).auth.getClaims(token)
    return Boolean(data?.claims.sub)
  } catch {
    // getClaims throws on tokens that aren't JWTs at all.
    return false
  }
}

/** A route handler serving the MCP server (Streamable HTTP, stateless). */
export function mcpHandler() {
  return async (request: Request) => {
    if (!(await isValid(bearerToken(request.headers.get("authorization"))))) {
      // Tells the client where to find the authorization server, so it can sign the user in.
      const metadata = new URL(`/.well-known/oauth-protected-resource${MCP_RESOURCES.tools}`, request.url)
      return Response.json(
        { error: "invalid_token", error_description: "Sign in to Cascadale first" },
        {
          status: 401,
          headers: { "WWW-Authenticate": `Bearer resource_metadata="${metadata}"` },
        }
      )
    }

    const server = createToolsServer(new URL(request.url).origin)
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    })
    await server.connect(transport)
    return transport.handleRequest(request)
  }
}

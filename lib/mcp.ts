import "server-only"

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"

import { bearerToken, tokenClient } from "@/lib/db"
import { getSettings } from "@/lib/queries"
import { PRACTICE, ROLE } from "@/lib/tools/guidance"
import { ToolContent, withMoney } from "@/lib/tools/tool"
import { TOOLS, type Tool } from "@/lib/tools/tools"

// Cascadale's MCP server, for clients such as claude.ai, added as a connector: the
// household's data and the actions on it, with instructions for Claude. Each request is
// authenticated by an access token from Supabase's OAuth server, and getDb acts as that
// token's user, so every tool sees only that user's household, just like the app.

/** The server's path, which is also its OAuth protected resource. */
export const MCP_RESOURCES = {
  tools: "/api/mcp",
} as const

function instructions() {
  const actions = TOOLS.filter((t) => t.access === "action").map((t) => t.name)
  return `Cascadale is the household's budgeting app: bank accounts synced hourly from Akahu, and the household's categories, budgets, recurring payments, one-offs, goals, pay allocations and questions. Cascadale keeps the data and the figures; you make the judgement calls.

${ROLE}

${PRACTICE}

These change real data: ${actions.join(", ")}. Confirm each with the member first, then say what changed.`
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

function register(server: McpServer, t: Tool) {
  server.registerTool(
    t.name,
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
        const out = await t.run(args as never)
        if (out instanceof ToolContent) return { content: out.content }
        return json(await withHouseholdMoney(out))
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
    { name: "cascadale", title: "Cascadale", version: "0.5.0", ...serverMeta(origin) },
    { instructions: instructions() }
  )
  for (const t of TOOLS) register(server, t)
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

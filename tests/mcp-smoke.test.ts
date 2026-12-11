import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { describe, expect, it } from "vitest"

import { createToolsServer } from "@/lib/mcp"
import { TOOLS } from "@/lib/tools/tools"

// The MCP server as a client sees it: every tool listed once, each with an input schema
// that converts, and instructions short enough that clients don't cut them off.
describe("MCP server", () => {
  it("lists every tool with its schema and short instructions", async () => {
    const server = createToolsServer("https://example.test")
    const [a, b] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: "test", version: "1.0.0" })
    await Promise.all([server.connect(a), client.connect(b)])

    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(TOOLS.map((t) => t.name).sort())
    expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length)
    for (const t of tools) expect(t.inputSchema.type).toBe("object")

    const instructions = client.getInstructions() ?? ""
    expect(instructions.length).toBeLessThan(4000)
    await client.close()
  })
})

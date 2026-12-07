import "server-only";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createRebuilditMcpServer } from "@/lib/ai/mcp/server";

// Same MCP server and protocol as the HTTP endpoint, without a loopback network
// request or forwarding dashboard session cookies inside a server invocation.
export async function executeAiMcpTool({ user, conversationId, toolContext, name, args }) {
  const server = createRebuilditMcpServer({ user, conversationId, mode: toolContext?.mode || "assistant", platformTools: Boolean(toolContext?.platformTools), workspaceScope: toolContext?.workspaceScope });
  const client = new Client({ name: "usatii-assistant", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const response = await client.callTool({ name, arguments: args || {} });
    if (response.isError) {
      const detail = JSON.parse(response.content.find((item) => item.type === "text")?.text || "{}");
      throw Object.assign(new Error(detail.error || "MCP operation failed."), { code: detail.code, preExecution: detail.preExecution === true });
    }
    return response.structuredContent.execution;
  } finally {
    await client.close();
    await server.close();
  }
}

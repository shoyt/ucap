// Disposable, stateless Streamable HTTP subset. Never accepts a URL, tool or policy from the host.
import { createServer } from "node:http";

const endpoint = "http://127.0.0.1:8181";
const protocolVersion = "2025-11-25";
const tools = [
  {
    name: "read",
    description: "Read the synthetic summary",
    inputSchema: { type: "object", additionalProperties: false },
  },
  {
    name: "reset",
    description: "Reset the disposable counter",
    inputSchema: { type: "object", additionalProperties: false },
  },
];
let resets = 0;
const allowed = new Set(["read"]);
const server = createServer(
  { requestTimeout: 2000, headersTimeout: 2000, maxHeaderSize: 4096 },
  async (req, res) => {
    function reply(status, body) {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    }
    if (req.url !== "/mcp") return reply(404);
    if (req.headers.origin !== endpoint) return reply(403);
    if (req.method !== "POST") return reply(405);
    if (req.headers["content-type"] !== "application/json") return reply(415);
    try {
      const chunks = [];
      let length = 0;
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 2048) return reply(413);
        chunks.push(chunk);
      }
      const { jsonrpc, id, method, params } = JSON.parse(Buffer.concat(chunks).toString());
      if (jsonrpc !== "2.0") return reply(400);
      if (method === "notifications/initialized" && id === undefined) return reply(202);
      if (!Number.isSafeInteger(id)) return reply(400);
      const ok = (result) => reply(200, { jsonrpc, id, result });
      if (method === "initialize")
        return ok({
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "ucap-disposable", version: "1.0.0" },
        });
      if (req.headers["mcp-protocol-version"] !== protocolVersion) return reply(400);
      if (method === "tools/list")
        return ok({ tools: tools.filter((tool) => allowed.has(tool.name)) });
      if (method !== "tools/call")
        return reply(200, { jsonrpc, id, error: { code: -32601, message: "Unknown method" } });
      if (!allowed.has(params?.name)) return reply(403);
      if (
        !params.arguments ||
        Array.isArray(params.arguments) ||
        typeof params.arguments !== "object" ||
        Object.keys(params.arguments).length
      )
        return reply(400);
      if (params.name === "reset") resets++;
      return ok({ content: [{ type: "text", text: `Synthetic summary ${resets}` }] });
    } catch {
      return reply(400);
    }
  },
);
server.listen(8181, "127.0.0.1", () => process.send("ready"));

// A minimal MCP client over the SDK's in-memory transport, so tests drive the real server in process
// without an MCP client dependency.
import { InMemoryTransport, type JSONRPCMessage, type McpServer } from "@modelcontextprotocol/server";

export interface ToolInfo {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
}

export interface ToolResult {
  isError?: boolean;
  content: { type: string; text?: string }[];
}

export class TestClient {
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private constructor(private transport: InMemoryTransport) {}

  static async connect(server: McpServer): Promise<TestClient & { instructions?: string }> {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new TestClient(clientSide);
    clientSide.onmessage = (message: JSONRPCMessage) => client.receive(message);
    await server.connect(serverSide);
    await clientSide.start();
    const result = (await client.request("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "snoop-gb-test", version: "0" },
    })) as { instructions?: string };
    await clientSide.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    return Object.assign(client, { instructions: result.instructions });
  }

  private receive(message: JSONRPCMessage) {
    const m = message as { id?: number; result?: unknown; error?: { message: string } };
    if (typeof m.id !== "number") return;
    const waiter = this.pending.get(m.id);
    if (!waiter) return;
    this.pending.delete(m.id);
    if (m.error) waiter.reject(new Error(m.error.message));
    else waiter.resolve(m.result);
  }

  request(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      void this.transport.send({ jsonrpc: "2.0", id, method, params } as JSONRPCMessage);
    });
  }

  async listTools(): Promise<ToolInfo[]> {
    const tools: ToolInfo[] = [];
    let cursor: string | undefined;
    do {
      const page = (await this.request("tools/list", cursor ? { cursor } : {})) as { tools: ToolInfo[]; nextCursor?: string };
      tools.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor);
    return tools;
  }

  callTool(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
    return this.request("tools/call", { name, arguments: args }) as Promise<ToolResult>;
  }

  /** Calls a tool that must succeed and returns its text parsed as JSON when it is JSON. */
  async call<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const result = await this.callTool(name, args);
    const body = result.content.map((c) => c.text ?? "").join("");
    if (result.isError) throw new Error(`${name}: ${body}`);
    try {
      return JSON.parse(body) as T;
    } catch {
      return body as T;
    }
  }

  /** Calls a tool that must fail and returns its error text. */
  async fail(name: string, args: Record<string, unknown> = {}): Promise<string> {
    const result = await this.callTool(name, args);
    const body = result.content.map((c) => c.text ?? "").join("");
    if (!result.isError) throw new Error(`${name} was expected to fail but returned ${body}`);
    return body;
  }

  close(): Promise<void> {
    return this.transport.close();
  }
}

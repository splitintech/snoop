// A small MCP client over stdio, for tests and verify scripts only.
//
// It replaces @modelcontextprotocol/sdk's Client and StdioClientTransport in the upstream tests,
// with the same calls (connect, listTools, callTool, getInstructions, close), so Snoop needs no
// MCP client dependency. The server speaks newline-delimited JSON-RPC on stdio.
//
// The server names its tools lmms_<name>. Upstream tests call the bare names, so by default
// this client adds the prefix on callTool and removes it from listTools. Pass
// { toolPrefix: '' } to see the real names.
import { spawn } from 'node:child_process';

const PROTOCOL_VERSION = '2025-11-25';

export class StdioClientTransport {
  constructor({ command, args = [], cwd, env, stderr = 'inherit' }) {
    this.options = { command, args, cwd, env, stderr };
  }

  start(onMessage, onClose) {
    const { command, args, cwd, env, stderr } = this.options;
    this.child = spawn(command, args, { cwd, env: env ?? process.env, stdio: ['pipe', 'pipe', stderr] });
    this.stderr = this.child.stderr;
    let buffer = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', chunk => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (line) onMessage(JSON.parse(line));
      }
    });
    this.child.on('exit', (code, signal) => onClose(code, signal));
    this.child.on('error', error => onClose(null, null, error));
  }

  send(message) {
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }

  async close() {
    if (!this.child || this.child.exitCode !== null || this.child.signalCode !== null) return;
    const exited = new Promise(resolve => this.child.once('exit', resolve));
    this.child.stdin.end();
    const timer = setTimeout(() => this.child.kill('SIGTERM'), 2000);
    await exited;
    clearTimeout(timer);
  }
}

export class Client {
  constructor(info = { name: 'snoop-test', version: '0' }, { toolPrefix = 'lmms_' } = {}) {
    this.info = info;
    this.toolPrefix = toolPrefix;
    this.nextId = 1;
    this.pending = new Map();
  }

  async connect(transport) {
    this.transport = transport;
    transport.start(message => this.#receive(message), (code, signal, error) => {
      const reason = error ?? new Error(`MCP server exited (code ${code}, signal ${signal})`);
      for (const { reject, timer } of this.pending.values()) {
        clearTimeout(timer);
        reject(reason);
      }
      this.pending.clear();
      this.closed = true;
    });
    const result = await this.#request('initialize', {
      protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: this.info,
    }, 60000);
    this.serverInfo = result.serverInfo;
    this.instructions = result.instructions;
    this.capabilities = result.capabilities;
    transport.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  }

  #receive(message) {
    if (message.id === undefined || !this.pending.has(message.id)) return; // notifications and server requests are ignored
    const { resolve, reject, timer } = this.pending.get(message.id);
    clearTimeout(timer);
    this.pending.delete(message.id);
    if (message.error) {
      const error = new Error(message.error.message);
      error.code = message.error.code;
      error.data = message.error.data;
      reject(error);
    } else resolve(message.result);
  }

  #request(method, params, timeoutMs = 60000) {
    if (this.closed) return Promise.reject(new Error('MCP connection is closed'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request ${method} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.transport.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  getInstructions() {
    return this.instructions;
  }

  getServerVersion() {
    return this.serverInfo;
  }

  async listTools(params = {}, options = {}) {
    const tools = [];
    let cursor;
    do {
      const page = await this.#request('tools/list', cursor ? { ...params, cursor } : params, options.timeout);
      tools.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor);
    if (!this.toolPrefix) return { tools };
    return { tools: tools.map(tool => ({ ...tool, name: tool.name.startsWith(this.toolPrefix) ? tool.name.slice(this.toolPrefix.length) : tool.name })) };
  }

  async callTool({ name, arguments: args = {} }, _resultSchema, options = {}) {
    const full = this.toolPrefix && !name.startsWith(this.toolPrefix) ? this.toolPrefix + name : name;
    return this.#request('tools/call', { name: full, arguments: args }, options.timeout ?? 60000);
  }

  async close() {
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new Error('MCP connection closed'));
    }
    this.pending.clear();
    this.closed = true;
    await this.transport?.close();
  }
}

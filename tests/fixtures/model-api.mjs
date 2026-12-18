// Loopback fixtures implement the two different wire protocols. They only
// answer synthetic prompts and do not run any Snoop operations.
import { createServer } from "node:http";
import { once } from "node:events";

export function reply(claude, text = "", calls = []) {
  if (claude)
    return {
      type: "message",
      role: "assistant",
      stop_reason: calls.length ? "tool_use" : "end_turn",
      content: [
        ...(text ? [{ type: "text", text }] : []),
        ...calls.map((c) => ({ type: "tool_use", id: c.id, name: c.name, input: c.args })),
      ],
    };
  return {
    choices: [
      {
        finish_reason: calls.length ? "tool_calls" : "stop",
        message: {
          role: "assistant",
          content: text || null,
          ...(calls.length
            ? {
                tool_calls: calls.map((c) => ({
                  id: c.id,
                  type: "function",
                  function: { name: c.name, arguments: JSON.stringify(c.args) },
                })),
              }
            : {}),
        },
      },
    ],
  };
}

export async function fakeProvider() {
  const log = [];
  const config = { probe: "normal", answer: null };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    const claude = req.url === "/v1/messages";
    const record = { path: req.url, headers: req.headers, body, claude };
    log.push(record);
    const send = (result, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(result));
    };
    if (req.url === "/v1/models") return send({ data: [{ id: "test-model" }, { id: "music-model" }] });
    if (!claude && req.url !== "/v1/chat/completions") return send({}, 404);
    const tools = body.tools ?? [];
    const last = body.messages.at(-1);
    const lastResult = claude
      ? last.content?.[0]?.type === "tool_result" && last.content[0].content
      : last.role === "tool" && last.content;
    const probe = tools.some((t) => (t.function ?? t).name === "snoop_probe");
    const call = (name, args = {}, id = "call_1") => reply(claude, "", [{ id, name, args }]);
    if (probe) {
      if (config.probe === "unauthorized") return send({ error: "private provider error" }, 401);
      if (config.probe === "unsupported") return send({}, 400);
      if (config.probe === "text") return send(reply(claude, "I cannot call tools"));
      if (config.probe === "malformed") return send({ broken: true });
      if (lastResult)
        return send(reply(claude, config.probe === "wrong-result" ? "not the result" : JSON.parse(lastResult).answer));
      const nonce = last.content.match(/nonce ([0-9a-f]{24})/)?.[1];
      return send(call("snoop_probe", { nonce: config.probe === "wrong-argument" ? "wrong" : nonce }, "probe_id"));
    }
    if (last.content === "Reply with OK.") return send(reply(claude, "OK"));
    if (config.answer) return send(await config.answer({ body, last, lastResult, call, claude }));
    if (lastResult) return send(reply(claude, "Checked."));
    if (last.content === "What can Snoop do?") return send(call("snoop_capabilities"));
    if (last.content === "Launch GarageBand") return send(call("gb_launch"));
    return send(reply(claude, "Hello."));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    baseUrl: "http://127.0.0.1:" + server.address().port + "/v1",
    config,
    log,
    async close() {
      const done = once(server, "close");
      server.close();
      server.closeAllConnections();
      await done;
    },
  };
}

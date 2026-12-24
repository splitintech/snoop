# Models, chat and commands

Use the [desktop Studio](../README.md#desktop-app), terminal or local host API. The desktop settings sheet uses the same discovery, probe and profile operations as the CLI. A new session clears the local conversation and selection. External MCP clients continue to use their own models. Snoop never downloads a model or chooses a paid endpoint automatically.

## First run

Run `npm ci`, `npm run build:helper` and `npm run build` from the Snoop checkout. You can immediately run `npm run command -- /songs` or `npm run chat -- /help` without configuring a model.

For chat with owner approvals, start `npm run local` in a private terminal and keep it open. In a second trusted zsh terminal enter the port number and owner token printed at startup.

```zsh
read 'SNOOP_PORT?Host port > '
read -s 'SNOOP_LOCAL_TOKEN?Owner token > '
echo
export SNOOP_PORT SNOOP_LOCAL_TOKEN
```

Use this terminal only for trusted owner commands. Keep the token away from models and MCP clients. Unset both variables at the end of the session. Without these variables each CLI invocation starts its own host. A standalone host can save profiles and perform automatic actions, but its pending approvals will be cancelled at restart. See [reviewing receipts](host.md#inspect-and-decide).

### Local model

On a compatible Mac you can use the [optional Apple on-device endpoint](verification.md#on-device-inference). It runs in a separate process. Choose Custom with the OpenAI-compatible protocol and model ID `apple-on-device`. Use `npm run qualify:local-model` after building the helper to check discovery, tool capability and a real read against a disposable host.

Start the model server and load a model using its own application. Discover the identifiers that it advertises.

```sh
npm run models -- discover '{"provider":"lm-studio"}'
```

Replace `MODEL_ID` with an actual returned ID. Some compatible servers omit discovery. You can supply their model ID directly.

```sh
npm run models -- add '{"id":"home","provider":"lm-studio","model":"MODEL_ID"}'
npm run models -- list
npm run models -- select home
npm run chat -- "What can Snoop do?"
npm run chat
```

The interactive client accepts one message per line. Use `/new` to start a fresh conversation or `/exit` to quit. Use `npm run chat -- --profile home "List my songs"` to choose a profile for one invocation.

| Provider setting | Default API base | Protocol |
| --- | --- | --- |
| `lm-studio` | `http://127.0.0.1:1234/v1` | [LM Studio compatibility API](https://lmstudio.ai/docs/developer/openai-compat) |
| `ollama` | `http://127.0.0.1:11434/v1` | [Ollama compatibility API](https://docs.ollama.com/openai) |
| `llama.cpp` | `http://127.0.0.1:8080/v1` | [llama-server](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) |
| `openai` | `https://api.openai.com/v1` | [Chat Completions function calling](https://developers.openai.com/api/docs/guides/function-calling?api-mode=chat) |
| `openrouter` | `https://openrouter.ai/api/v1` | [OpenRouter Chat Completions](https://openrouter.ai/docs/api/reference/overview) |
| `anthropic` | `https://api.anthropic.com/v1` | [Messages and tool results](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls) |
| `custom` | Owner supplies `baseUrl` | `protocol` defaults to `openai`. Use `anthropic` for a compatible Messages gateway. |

Use an API base including its version prefix. The adapter appends `/models` for discovery and `/chat/completions` or `/messages` for a turn. A local preset can use a different loopback port. Use `custom` for other origins. Only HTTPS and loopback HTTP are accepted. Base URLs must exclude credentials, queries and fragments. Requests do not follow redirects.

### Cloud or authenticated server

Choosing a remote profile sends the messages, recent conversation and enabled tool definitions to that provider. Setup sends synthetic test prompts and may incur API charges. Each compatible server has its own data policies. Use a local profile for material you want to keep on the Mac.

Supply credentials via standard input. For example, in zsh replace `MODEL_ID` and run the following in the trusted owner terminal.

```zsh
read -s 'key?API key > '
echo
printf '%s' "$key" | npm run models -- add '{"id":"studio","provider":"anthropic","model":"MODEL_ID"}' --key-stdin
unset key
npm run models -- select studio
```

Use the same flag with `discover` when needed. API keys never belong in CLI arguments or a profile URL. Persistent profiles use a separate macOS Keychain entry per key. Settings and the credential reference are encrypted in the host vault. Ephemeral hosts keep both in memory. The first profile is selected automatically. To rotate a key or change the endpoint, create and test a new profile, select it, then remove the old profile with `npm run models -- remove studio`. Deleting the active profile leaves no active model.

## Capability and permissions

The setup probe requests a structured function call with a fresh random value. Snoop supplies a second random value as a mock tool result and checks that the model can read it. The probe never calls an app. A model with an unreliable tool exchange stays in `chat-only` mode. If the provider rejects tools, Snoop also checks that plain chat works. An unreachable endpoint or rejected key fails setup.

Run `npm run models -- probe home` after changing a loaded model or template. A new probe revokes previous tool permission before it runs. An invalid structured call during chat disables further model actions until a successful probe. Text that looks like JSON, a tool invocation or a slash command remains text. Only owner input can start a slash command.

Verified models start with the twelve song tools and a search function. A search makes up to six matching host tools available for the rest of that turn. The host's existing toolset and network switches still apply. For a narrow task send an explicit `tools` list to the owner chat API. Use `[]` for text only. Model settings, credentials, approvals and standing policies are never model tools.

Snoop validates each batch before executing it and submits each operation through the Phase 5 dispatcher. Plans, writes, destructive requests, pending or uncertain actions, errors and long jobs stop that turn for review. Check the returned `receipts`, then use the owner API or `/status`. The model cannot approve its own request or resume from a pending approval automatically.

A turn allows six model rounds, twelve calls, up to eight calls per response and 32 exposed tools. Requests time out after 90 seconds with a 180-second overall model deadline. Cancellation stops further dispatch. Already submitted actions and jobs have their own receipts and lifetimes.

By default remote profiles get compact receipt metadata and identifiers. Local profiles get bounded result content. Set `shareResults` explicitly to override this behavior when creating a profile. Snoop omits common secret fields, binary payload fields and oversized results. Tool outputs can contain private names, paths and app state, so enable remote sharing only for trusted providers. The host retains up to six recent message pairs per conversation in memory. Conversations are profile-specific, expire after 30 minutes of inactivity and end on host restart.

## Model-free commands

Use `npm run command -- '/call gb_status {}'` or enter commands directly in the chat terminal. All operation names use the host's enabled catalogue. The same schema and approval rules apply without a model.

| Command | Result |
| --- | --- |
| `/help`, `/tools [filter]`, `/schema TOOL` | List commands, find an operation or inspect its arguments |
| `/capabilities`, `/ports`, `/songs` | Check providers, MIDI ports or revision history |
| `/inspect {"songId":"first-take","revision":1}` | Verify and inspect a revision |
| `/plan JSON` | Preview a [full song proposal](host.md#use-the-tools) |
| `/apply PLAN_ID`, `/status RECEIPT_ID` | Write a new copy or check an action |
| `/export {"songId":"first-take","revision":1,"format":"midi"}` | Export MIDI, or change the format to `mix` or `stems` |
| `/capture JSON`, `/collect JSON` | Propose timed Akai capture or GarageBand stem collection |
| `/send lmms JSON` | Transfer a revision to `lmms`, `garageband` or `mpc` |
| `/call TOOL JSON` | Submit any enabled app or song tool by name |

## Owner API and qualification

The [OpenAPI contract](../contracts/host-api.json) defines `/v1/models`, `/v1/models/discover`, profile selection, re-probing and removal, `/v1/chat` and `/v1/commands`. All require the owner bearer. Chat accepts `message`, optional `profile`, `conversationId` and `tools`. Use the returned conversation ID on the next message. The command route takes an object with one `command` string. The scoped MCP credential has no access to these routes.

Run `npm run qualify:models` for a disposable local protocol check. To test an already running, unauthenticated local server, use `npm run qualify:models -- --local http://127.0.0.1:1234/v1 --model MODEL_ID`. This live check limits dispatch to the read-only capabilities tool. [Qualification results](qualification.md#phase-6-models) distinguish fixture evidence from live checks.

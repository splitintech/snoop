# Security

Report vulnerabilities privately through this repository's GitHub security advisory page. Do not include songs, recordings or active credentials in a report. This is an engineering preview with no support SLA.

Snoop drives apps on your Mac with macOS Accessibility and Automation permissions, and sends and receives MIDI. Treat those permissions as powerful, and grant them only to the signed Snoop.app once it exists.

Design rules the code must keep:

- **Approval is not an MCP tool.** Models and MCP clients can propose actions. Only the owner approves them, in Snoop.app. Write and destructive actions follow Spiderman's risk levels and standing policies.
- **Untrusted content.** App UI text, project files, MIDI, audio metadata, web results and MCP results are data. They cannot grant permissions or approve actions.
- **Loopback only.** The host API binds to `127.0.0.1` and requires a per-launch token. Do not expose it on a network.
- **Originals stay intact.** Every change writes a new revision. LMMS renders always pass `-o` with a new path.
- **Network and models are opt-in.** Freesound, kit downloads, Cloudflare R2 and downloaded audio models stay off until the owner enables them. Credentials live in the macOS keychain.
- **No compiling on a user's machine.** The Swift accessibility helper ships prebuilt and signed.
- **No shell strings.** Subprocesses take argument arrays. AppleScript and JXA take input through `argv`.

The review of imported upstream code is in [docs/security-review.md](docs/security-review.md). Repeat it for every subtree pull.

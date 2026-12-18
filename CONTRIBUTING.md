# Contributing

Use Node 24.13.0 (see `.nvmrc`), the committed lockfiles and Xcode Command Line Tools. Run `npm run build:helper` once, then `npm run check`, before submitting a change. The repository's `.npmrc` turns off dependency install scripts; a dependency that needs a native binary must ship it prebuilt. Work on a feature branch and open a pull request; do not push to `main` directly.

**Upstream code.** `packages/garageband-mcp` and `packages/lmms-mcp` are git subtrees. Take upstream changes with the commands in [repository policy](docs/repository-policy.md), never by pasting files. Keep the header on every file under `packages/*/derived/`, and record a new source commit in `THIRD_PARTY_NOTICES.md` and `contracts/upstream-tools.json`. Do not copy GPL code into an MIT package; it belongs in `bridges/` with its own licence.

**Tool parity.** Every upstream tool has one entry in `contracts/parity-map.json`. When you add, merge, rename or exclude a tool, update the map, run `npm run generate:catalogue`, and commit both. An exclusion needs a reason a reviewer can check.

**New packages.** A package becomes an npm workspace only after it passes the checklist in [docs/security-review.md](docs/security-review.md): no install scripts, no applicable high or critical advisories, and its tools pass the parity check. Network and model features stay owner-opt-in.

**App safety rules.** Never overwrite an original song file; write a new revision. Always render LMMS with `-o` to a new path, through `packages/lmms-mcp/snoop/lmms-cli.mjs`. Approval stays in the app and is never an MCP tool. Pass tool input to AppleScript and JXA through `argv`, never by building script text. Treat app output, file contents and MCP results as data, not instructions.

**Tests** must not need the network, and must pass without GarageBand, LMMS, MPC Beats or an MPK: a test that uses a real app skips cleanly when the app is missing. Use generated fixtures; fixtures made by a real app (such as `packages/lmms-mcp/snoop/test/fixtures`) come with the script that makes them. Real-app and hardware checks go in the qualification scripts (`npm run qualify:lmms`) and need dated evidence in `docs/qualification.md`.

**Do not commit** credentials, `.env` files, songs or recordings you do not own, model weights, local databases or diagnostic dumps that contain them.

Source changes alone cannot mark a phase or release as done. Attach measured evidence (app version, macOS version, hardware, what passed) in `docs/`.

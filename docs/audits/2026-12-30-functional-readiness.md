# snoop functional readiness audit

30 December 2026 · Reviewed `main` at [f6732c1ff9](https://github.com/splitintech/snoop/commit/f6732c1ff97e2c7479f794307e9d430259e7b828).

**Engineering preview. The application builds and session checks pass. Full physical studio and signed Mac acceptance remain open.**

The MCP backend and desktop app coordinate GarageBand, LMMS and Akai workflows. Sessions transfer editable material and rendered artifacts between hosts. Each participating DAW or physical controller needs its own installation and permissions.

## User workflows and backend coverage

| Workflow | Evidence at this revision | Remaining boundary |
| --- | --- | --- |
| Use a local session | The application built and the selected session/qualification suites passed. The repository records a real LMMS bridge run and disconnect recovery using synthetic input. | Continuous session synchronization and an end-to-end live return across both DAWs cannot be inferred from a transfer or one qualified host. |
| Control GarageBand and Akai | There are distinct adapters, readback and hardware qualification paths. The repository records pending GarageBand permissions and hardware sign-off. | Qualify an authorised GarageBand project, then check MPK instrument input and transport/control mappings independently on the specified device. |
| Install a release | The product page is published. Source builds and test fixtures are available. | Confirm clean-machine signing, notarization and the exact downloadable desktop artifact before advertising general release. |

## Verification record

| Check | Entry point | Observed result |
| --- | --- | --- |
| build | `npm run build` | Passed |
| host-fixtures | `node --test tests/session.test.mjs tests/qualification-gaps.test.mjs` | Passed · 13 pass, 0 fail, 0 skipped |

GitHub reported **success** on the reviewed commit.

- [check](https://github.com/splitintech/snoop/actions/runs/52639630420/job/162897908506) — success.

## Distribution and hosted evidence

GitHub listed no published release for this repository at the time of review. The source revision is identified above.

The [public engineering page](https://www.splitin.net/engineering/snoop) returned HTTP 200 with Vercel’s `react-request-ssr` response header and a heading in the original HTML. This checks the product page. The workflow results above describe the executable itself.

## Acceptance still open

Record both DAW round-trips, independently verified hardware mappings, and a signed installation on a clean Mac using original or synthetic user-authorised material.

## Reviewed source

- [docs/qualification.md](https://github.com/splitintech/snoop/blob/f6732c1ff97e2c7479f794307e9d430259e7b828/docs/qualification.md)
- [docs/garageband-production.md](https://github.com/splitintech/snoop/blob/f6732c1ff97e2c7479f794307e9d430259e7b828/docs/garageband-production.md)
- [docs/mpk-mini-iv.md](https://github.com/splitintech/snoop/blob/f6732c1ff97e2c7479f794307e9d430259e7b828/docs/mpk-mini-iv.md)
- [docs/release.md](https://github.com/splitintech/snoop/blob/f6732c1ff97e2c7479f794307e9d430259e7b828/docs/release.md)
- [tests/session.test.mjs](https://github.com/splitintech/snoop/blob/f6732c1ff97e2c7479f794307e9d430259e7b828/tests/session.test.mjs)
- [tests/qualification-gaps.test.mjs](https://github.com/splitintech/snoop/blob/f6732c1ff97e2c7479f794307e9d430259e7b828/tests/qualification-gaps.test.mjs)

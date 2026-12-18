# Repository policy

The supported ways to take this source are:

- `git clone https://github.com/splitintech/snoop.git`
- A GitHub **fork** of `splitintech/snoop`

Do not delete this upstream repository, its tags or its published branches. Do not force-push over published history. The software remains MIT-licensed; use a fork or clone so attribution and history stay attached.

## Taking upstream changes

The two subtrees keep their upstream history. Pull a new upstream commit into a feature branch:

```sh
git subtree pull --prefix=packages/garageband-mcp https://github.com/yuta-ron/garageband-mcp.git <commit-or-branch>
git subtree pull --prefix=packages/lmms-mcp https://github.com/SarutobiSasuke8/lmms-mcp.git <commit-or-branch>
```

Then:

1. Record the new full commit SHA in `contracts/upstream-tools.json` and `THIRD_PARTY_NOTICES.md`.
2. Run `npm run check:parity`. If it reports added or removed tools, update `contracts/upstream-tools.json` and `contracts/parity-map.json`, then `npm run generate:catalogue`.
3. Repeat the [security review](security-review.md) for the changed files and record the date.
4. Open a pull request that says what the upstream change brings.

Derived copies under `packages/*/derived/` are not subtrees. To update one, copy the files again from the new upstream commit, keep the header on each file (source repository and full SHA), update that folder's `UPSTREAM.md`, and follow steps 1 to 4.

Snoop's own changes to upstream code go in Snoop's packages, not in the subtree folders, so that later pulls stay clean. Where a fix belongs upstream, offer it to the upstream project as well.

## Pinned commits

| Upstream | Commit |
| --- | --- |
| yuta-ron/garageband-mcp | `3f2e8c80dee073b4aac0efeb0fb921d23f0c389b` |
| SarutobiSasuke8/lmms-mcp | `d79c646473716b6cdeeaabffb364a4bfdd4797fa` |
| visualfart/garageband-mcp | `832e59fbf7738a69da63c415b8bd77ba874f359f` |
| svedki/gb-mcp | `72acd9ed1059ebe95aa44fdcb84e5e656bc4f1da` |
| extao15/garageband-llm-bridge | `f3d12e8b24886964a488ab3db705b475d2e25bf1` |
| ZipseLu/lmms-mcp | `7ebc3f48eae57199a31e3a80a42904889879216f` |
| jeffwoods/mpc-mcp | `f8fbd594128842f7159476d1f1fda0d94a1646f9` |
| simply-audio/droplets | `e2cb7ebebab8edce46399e33a16819379b0ce81d` |
| splitintech/spiderman | `e1aba2b728db3d1321365f793fdce272d4b00e8e` (vendored tarballs) |

## Optional LMMS plugin

Keep the [Jx9x port](../bridges/lmms-bridge/README.md) and its licence under `bridges/lmms-bridge`. Its baseline is `5e6f57b1c3dc63c3330b559633b2a565a3557ceb`. Record upstream revisions and adapted files there and in [third-party notices](../THIRD_PARTY_NOTICES.md). Keep native builds, dependency archives and extracted headers in the ignored build directory. The plugin loads into LMMS and communicates with the MIT server only by local socket. Legal review is required before binary distribution.

# Snoop delivery checklist

Use this checklist alongside the [integrated preview results](qualification.md#december-24-integrated-preview), [shared-session workflow](shared-session-plan.md) and [release procedure](release.md). Track engineering, local verification, supervised acceptance and public release separately.

## Integrated engineering preview

The integration branch builds on completion commit `9ef1b05`. The 24 December rehearsal at `c13ad1f` includes the following work.

- **Phases 0–4.** Clean build checks, Inspector probes, expressive MIDI, controller identification and native DAW readback. Physical MPK, DIN, GarageBand and MPC qualification remain open.
- **Phases 5–9.** Revision-bound arrangement edits, reviewed transfers, drift monitoring and supervised re-cue, stem verification and final mastering. The native reconstruction series passed. Independent bridge review, release signing and three supervised workflows remain open.
- **Phases 10–16.** Guided inMusic setup, MPC 3 mapping checks, Studio Instrument Collection observation, GarageBand controller diagnostics, contextual preset ranking and six controller profiles. Complete a real-device compatibility record per supported app.
- **Phases 17–20.** Provider adapters, readiness and budget checks, a review queue, cancellation, comparison, favorites, usage and selection import. Compatible workers, account access, permitted outputs and actual placements must be qualified independently.

## Shared song and final master

1. Select a saved revision, inspect the two open projects and review each track link. Assign one playback owner per lane. Resolve conflicts before routing.
2. Exchange supported note regions or collect aligned audio for native instruments and effects. Save native edits before refreshing the collection. Recheck the arrangement and stale prints after each revision.
3. Review the chosen sources with `snoop_master_review`. Approve `snoop_master` for the same revision. Inspect the transfer manifest, measured output and `master.json` receipt.
4. Repeat with a physical performance through both live applications before performance acceptance. The two transports retain their own clocks.

## V1
1. Preserve the checkout, rebuild pinned dependencies and Swift helpers and verify all four MCP servers.
2. Check physical keys, pads, CC, sustain, bends, transport and an independent five-pin DIN return. Keep raw and quantized performances.
3. Verify GarageBand permissions, controller assignment, note identity, tempo, key, meter, AU replacement and metering, aligned stems and restored state.
4. Guide vendor setup, verify MPC 3 Beats edition, automatic controller mapping, placement, audible playback and XPJ reopen. Retain legacy map support.
5. Require 30 clean native render comparisons in three fresh sessions and test corruption, interruption and missing samples. Track the unresolved historical trigger separately.
6. Verify local and Gemini tools, temporary persistent Keychain lifecycle and Inspector. Report optional Atelier, Decent Sampler, audio worker and bridge checks individually. Distribute the bridge only with separate clearance.
7. Qualify bounded Studio Instrument Collection audition. Prove ACE-Step 1.5 and Lyria 4 full-song and clip workflows on disposable revisions.
8. Test packaged Studio. After separate authorization, sign, notarize and check the final image. Repeat the complete live workflow with local, Gemini and Claude Code. Verify six drills, nine private screenshots and owner review.
9. Deliver only with permission, qualifying the reviewed commit in hosted CI and checking public release and DMG hashes.

## Later releases
V1.1 adds local preset recommendation, favorites, recall and measured controller profiles for Live, Logic, FL Studio and Cubase. V1.2 adds YuE2, HeartMuLa, DiffRhythm 2, MusicGen, ElevenLabs Music, Stable Audio, Suno MCP and a guided Udio handoff. Report each actual capability and installation separately.

Never install vendor software, update firmware, authorize an account or spend money implicitly. Keep original songs and receipts private.

# Music Studio and controller setup

In Studio choose **Akai** to check MPK readiness or **Music** to produce and place audio. The [MPK guide](mpk-mini-iv.md) covers USB, transport and DIN separately. These workflows use the existing Akai and unified MCP servers.

## Prepare the instrument

1. Open the Studio Instrument Collection Audio Unit in a disposable GarageBand project. Arm one intended instrument track and isolate other MIDI listeners.
2. Search the exposed presets by text and musical context. A suggestion uses the visible labels. The recommendation cannot establish that a sound loaded or played.
3. Review a load proposal. Snoop checks the window identity and the selected name. An opaque or ambiguous panel requires manual selection. Save favorites on this Mac and verify the preset again when recalling one.
4. Approve the quiet, bounded audition only if other projects are closed. Check measured output and listen. Run `npm run qualify:sic -- --live` for the supervised test.

## Generate and place a take

1. Select the destination song and revision. In **Music**, choose an engine. Save settings through the owner interface. Requests to `/v1/music/settings` require the owner credential. MCP clients cannot submit keys.
2. Enter a prompt, duration and optional musical details. When supported, an existing generated clip up to 30 seconds can serve as a reference. Approve only the intended excerpt and provider. Remote jobs may disclose the prompt, lyrics and selected audio to the provider.
3. For paid services, set a conservative per-request estimate and upper limit in cents. The local check compares the declared values. Set a billing limit at the provider to enforce actual spending. Private GPU services can incur costs outside Snoop.
4. Review the proposed job. Every request has a UUID. A submitted job can continue upstream after cancellation or interruption. Inspect the provider before requesting another generation. An unknown outcome never triggers an automatic paid retry.
5. Select a completed take. Leave the end blank for the full remaining audio or choose start and end times in seconds. Listen to the first 30 seconds of the selection at reduced volume. Inspect the waveform before import.
6. Choose the destination bar and approve a new revision. The source audio and canonical WAV remain in the private music directory. Import checks the excerpt digest. A stale destination revision requires a fresh proposal.
7. For GarageBand, prepare a copy of an empty, matching 4/4 project with two consecutive mono audio tracks in the GarageBand workspace's `donors` directory. Enter its basename and first track number. Snoop dry-runs the placement, builds a new copy, reads back both tracks and verifies the source revision again. Open the resulting copy and listen before using it.

## Engine support

| Engine | Contract and limit |
| --- | --- |
| ACE-Step 1.5 | [Native API](https://github.com/ACE-Music/ACE-Step-1.5/blob/main/docs/en/API.md) with a loopback default of `http://127.0.0.1:8001`. Submit a task, poll its ID and retrieve audio from that origin. |
| Lyria 4 | [Gemini music generation](https://ai.google.dev/gemini-api/docs/music-generation?generate-content=true) with a separate music credential. Snoop requests 45–300 seconds. Chat configuration is independent. |
| ElevenLabs Music and Stable Audio | Provider-specific request adapters. These require their own credentials and live checks. |
| YuE2, HeartMuLa, DiffRhythm 2 and MusicGen | Bring an existing compatible worker. Snoop sends a JSON POST to `/v1/music` with `model`, `prompt`, `lyrics`, `seconds` and `requestId`. Return raw decodable audio. No model installation or weights are included. MusicGen requests are limited to 30 seconds. |
| Suno and Udio | A [Suno MCP connection](https://help.suno.com/en/articles/14551425) through the owner's assistant and a manual Udio handoff. Snoop does not retrieve generated files from these services. |

Worker origins must be plain loopback HTTP or authenticated HTTPS. Configure only trusted workers. Snoop refuses redirects. The origin, declared cost, request and optional excerpt must match the reviewed action. The verified output stays under `.music/<request UUID>/` inside the songs directory. Keep this directory private.

## Supervised verification

`npm run qualify:music` prints capability information and exits with a pending status. An installed engine requires a separate check. Use a private JSON settings file owned by the current user, mode 0600, outside the checkout. For the default local service its contents can be `{"provider":"ace-step"}`. For Lyria use `provider` set to `lyria-4`, an `apiKey`, positive integer `requestCents` and an integer `maxCents` at least as large. Supply a separate file for each run.

```sh
SNOOP_MUSIC_QUALIFICATION_SETTINGS="$PRIVATE_LOCAL_SETTINGS" npm run qualify:music:ace-step -- --live
SNOOP_MUSIC_QUALIFICATION_SETTINGS="$PRIVATE_CLOUD_SETTINGS" npm run qualify:music:lyria -- --live
```

Use an interactive terminal. Each command requires explicit approval for generation, playback and each import. It verifies a disposable full take, a 15-second excerpt, bar offsets and revision integrity. Retain private outputs for review. The [release procedure](release.md) records each check against the final candidate. Never check credentials or generated music into Git.

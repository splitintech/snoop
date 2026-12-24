# Music Studio and controller setup

In Studio choose **Akai** to check MPK readiness or **Music** to produce and place audio. The [MPK guide](mpk-mini-iv.md) covers USB, transport and DIN separately. These workflows use the existing Akai and unified MCP servers.

## Prepare the instrument

1. Open the Studio Instrument Collection Audio Unit in a disposable GarageBand project. Arm one intended instrument track and isolate other MIDI listeners.
2. Search the exposed presets by text and musical context. A suggestion uses the visible labels. The recommendation cannot establish that a sound loaded or played.
3. Review a load proposal. Snoop checks the window identity and the selected name. An opaque or ambiguous panel requires manual selection. Save favorites on this Mac and verify the preset again when recalling one.
4. Approve the quiet, bounded audition only if other projects are closed. Check measured output and listen. Run `npm run qualify:sic -- --live` for the supervised test.

## Generate and place a take

1. Select the destination song and revision. In **Music**, choose an engine. Save settings through the owner interface. Requests to `/v1/music/settings` require the owner credential. MCP clients cannot submit keys.
2. Check the provider terms, model, account and output permissions. Enter the conservative request estimate and ceiling in cents for any metered service, including a private GPU. Set the provider’s own billing limit too. Choose **Check connection**, approve the destination, then **Refresh status**. The observed scope may cover only an account. A connection check never earns live generation credit. Recheck after any configuration change or after 30 minutes.
3. Enter the description, duration, genre, mood and optional supported lyrics. An off-Mac audio reference has its own approval before the generation approval. Call `snoop_music_authorize_reference` with the destination, provider, request UUID, source take ID, start, end and exact SHA-256 in the reference object. Confirm an instrumental selection for Lyria. The separate consent expires after 15 minutes and authorizes one submission of up to 30 seconds. Check it with `snoop_music_reference_status`.
4. Approve each request individually. Up to ten approved jobs run serially. Cancel a queued item before dispatch or stop processing a running item. A remote task may still run. An interrupted request is never resubmitted automatically. Inspect the provider for possible charges before explicitly repeating an uncertain paid request. Use **Check all usage** for aggregate estimates and available provider receipts. Counts, reported charges and conservative estimates are separate.
5. Select a completed take. Save it as a favorite or compare A and B with the same start and end, capped at 30 seconds and the shorter take length. Leave the end blank for the full remaining audio or choose start and end times in seconds. Listen to the first 30 seconds of the selection at reduced volume. Inspect the waveform before import.
6. Choose the destination bar and approve a new revision. The source audio and canonical WAV remain in the private music directory. Import checks the excerpt digest. A stale destination revision requires a fresh proposal.
7. For GarageBand, prepare a copy of an empty, matching 4/4 project with two consecutive mono audio tracks in the GarageBand workspace's `donors` directory. Enter its basename and first track number. Snoop dry-runs the placement, builds a new copy, reads back both tracks and verifies the source revision again. Open the resulting copy and listen before using it.

## Engine support

| Engine | Contract and limit |
| --- | --- |
| ACE-Step 1.5 | [Native API](https://github.com/ACE-Music/ACE-Step-1.5/blob/main/docs/en/API.md) with a loopback default of `http://127.0.0.1:8001`. Submit a task, poll its ID and retrieve audio from that origin. |
| Lyria 4 | [Gemini music generation](https://ai.google.dev/gemini-api/docs/music-generation?generate-content=true) with a separate music credential. Snoop requests 45–300 seconds. Chat configuration is independent. |
| ElevenLabs Music and Stable Audio | [ElevenLabs](https://elevenlabs.io/docs/api-reference/music/compose/) uses a credential header and reports character usage when available. [Stability](https://stability.ai/explainers/ai-audio-generation-api-how-to-add-to-product) returns a job ID. Snoop polls that ID without repeating the submission. Account checks do not establish eligibility to generate. |
| YuE2, HeartMuLa, DiffRhythm 2 and MusicGen | Bring a compatible model worker with the contract below. Snoop does not bundle weights or licenses. MusicGen uses AudioCraft and accepts text-only requests up to 30 seconds. |
| Suno | Supply an authorized access token for the [official Suno MCP endpoint](https://help.suno.com/en/articles/14486145). Verify, select a discovered creation tool accepting a text prompt, save with the authorized token and verify again. A changed schema requires fresh review. Inline audio is validated locally. A submission-only result stays in the vendor library. No arbitrary download links are followed. |
| Udio | Use the private draft field for a [manual handoff](https://help.udio.com/en/articles/10756277-udio-public-api). There is no automated account action or retrieval. |

Worker origins must be plain loopback HTTP or authenticated HTTPS. Configure only trusted workers. Snoop refuses redirects. The origin, declared cost, request and optional excerpt must match the reviewed action. The verified output stays under `.music/<request UUID>/` inside the songs directory. Keep this directory private.

## Owner-hosted worker contract

Snoop performs a read-only GET to `/v1/music/capabilities?model=<id>`. Return JSON matching the installed worker, including measured resources and requirements. The following is an illustrative schema example. Each engine must report its own real license identifier and runtime.

```json
{
  "protocol": "snoop.music/1",
  "model": "musicgen",
  "runtime": "AudioCraft",
  "ready": true,
  "version": "1.0",
  "license": "replace-with-license-id",
  "inputs": ["text"],
  "output": "wav",
  "maxSeconds": 30,
  "cancellable": true,
  "hardware": {
    "acceleration": "cuda",
    "availableMemoryMiB": 16384,
    "requiredMemoryMiB": 8192,
    "availableStorageMiB": 40000,
    "requiredStorageMiB": 10000
  }
}
```

The other ID and runtime pairs are `yue2` and `YuE2`, `heartmula` and `HeartMuLa`, and `diffrhythm2` and `DiffRhythm2`. Their inputs must include `text` and `lyrics`. Supported acceleration labels are `cpu`, `cuda`, `mps`, `rocm` and `mlx`. Check the worker's actual local license and terms before granting processing rights.

Submit to `POST /v1/music` with JSON fields `requestId`, `model`, `runtime`, `version`, `prompt`, `seconds`, `costLimitCents`, `instrumental` and optional `lyrics`. The worker must reject over-budget requests, deduplicate the UUID and return raw WAV with `x-snoop-request-id` matching that UUID. Return `x-snoop-billed-cents` when metered. A worker advertising cancellation should accept `DELETE /v1/music/<uuid>` and acknowledge termination with a successful final status and matching `x-snoop-cancelled` header. No cancellation is inferred from merely closing the HTTP connection.

## Supervised verification

`npm run qualify:music` prints capability information and exits with a pending status. An installed engine requires a separate check. Use a private JSON settings file owned by the current user, mode 0600, outside the checkout. For the default local service its contents can be `{"provider":"ace-step","reviewedTerms":true}`. Set `reviewedTerms` to true only after checking terms and outputs. For Lyria use `provider` set to `lyria-4`, an `apiKey`, positive integer `requestCents` and an integer `maxCents` at least as large. Supply a separate file for each run.

```sh
SNOOP_MUSIC_QUALIFICATION_SETTINGS="$PRIVATE_LOCAL_SETTINGS" npm run qualify:music:ace-step -- --live
SNOOP_MUSIC_QUALIFICATION_SETTINGS="$PRIVATE_CLOUD_SETTINGS" npm run qualify:music:lyria -- --live
```

Use an interactive terminal. Provide your own approved disposable test description and lyric input. Each V1 engine requires two separately approved generation jobs, one instrumental and one with lyrics, with possible separate charges. Every audition and import also requires confirmation. Qualification checks duration and sample format, revision integrity, aligned WAV bytes and native LMMS project readback for both full and excerpt selections. Retain private outputs for review. The [release procedure](release.md) records each check against the final candidate. Never check credentials or generated music into Git.

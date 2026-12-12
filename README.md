# garageband-mcp

[日本語](README.ja.md)

![Claude Code composes a cafe track, opens it in GarageBand, mixes it and plays it](docs/demo.gif)

<sub>A recorded session. The terminal is redrawn from its log and waiting time is cut. The GIF has no sound.</sub>

An MCP server that lets an AI agent compose music, open it in GarageBand, mix, save and export it,
and search the Apple Loops installed on your Mac.

This is an unofficial project. It is not affiliated with or endorsed by Apple.

## Requirements

- macOS with GarageBand, started at least once with its first-run dialogs closed
- Node.js 22.13 or later
- Apple's Command Line Tools (`xcode-select --install`) for editing tracks and sounds. A small Swift helper is built on first use
- GarageBand shown in **English or Japanese** (its controls are found by name)

Tested only with GarageBand 10.4.15 on macOS 15.6.1. Reports from other versions are welcome.

## Setup

```sh
claude mcp add --transport stdio --scope user garageband -- npx -y garageband-mcp
```

From source:

```sh
git clone https://github.com/yuta-ron/garageband-mcp.git
cd garageband-mcp
npm install   # also builds
claude mcp add --transport stdio --scope user garageband -- node "$PWD/dist/src/index.js"
```

Other MCP clients can start `npx -y garageband-mcp` over stdio (only Claude Code has been considered so far).

### Permissions

In System Settings > Privacy & Security, allow the app that runs the server (usually your terminal):

- **Accessibility**: playback, mixing, editing, saving, exporting
- **Automation** (System Events and GarageBand): asked on first use

### Using the keyboard and mouse meanwhile

Playback, mixing, tempo, sounds, adding and deleting tracks, and recording are done with GarageBand in the background, without sending keystrokes or mouse events, so you can keep working in other apps. Note that:

- touching GarageBand's own window during an operation can make it fail or change the result
- while `add_track` records notes, anything played on a MIDI keyboard is recorded too
- saving and exporting (`save_project`, `close_project`, `export_song`) bring GarageBand to the front and use keystrokes. Wait until they finish

## Tools

| Tool | What it does | Needs GarageBand |
|---|---|---|
| `create_bgm` | 4/4 backing track from a chord progression and drum pattern, as MIDI | no |
| `create_midi` | MIDI file from notes, any number of tracks | no |
| `open_in_garageband` | Opens a MIDI file as a new project. Refuses while a project is open | yes |
| `garageband_status` | Running state and open project | no |
| `play` / `stop` | Plays from the beginning / stops | yes |
| `set_mix` | Track volume and pan | yes |
| `set_song` | Tempo and master volume | yes |
| `list_sounds` / `set_sound` | Browse the Library and apply a sound to a track | yes |
| `add_track` | Add a software instrument track, optionally with a sound and notes | yes |
| `delete_track` | Delete a track (its name must be given, to avoid deleting the wrong one) | yes |
| `save_project` | Saves to `~/Music/GarageBand/` (a title is required the first time) | yes |
| `close_project` | Saves and closes. Refuses a project that was never saved | yes |
| `export_song` | Exports to wav, m4a, mp3 or aiff | yes |
| `list_loop_categories` / `search_loops` | Searches installed Apple Loops and sound effects | no |
| `export_loops` | Writes loops as 48 kHz WAV with an `assets.json` | no |

MIDI and audio files go to `~/Music/garageband-mcp/`. Set `GARAGEBAND_MCP_DIR` to change it.
`GARAGEBAND_LOOP_DB` overrides the path of the loop database.

GarageBand has one window and one project. The tools that drive it take a lock, so a second agent
gets an error instead of interfering. Searching and exporting loops can run at any time.

## Editing an open song in plain language

With a song open you can ask things such as:

- "Set the tempo to 96 and make the bass a bit louder"
- "Make this track sparkle" or "give it a softer sound"
- "Add a glockenspiel melody track" or "delete the drum track"

For the character of a sound, the agent picks a fitting name from the Library. The server cannot hear it, so play it back to check.

`add_track` records notes from the start of the song in real time through a virtual MIDI keyboard. It takes as long as the notes last (180 s at most), and positions can be off by some tens of milliseconds. Notes of an existing track cannot be rewritten: delete the track and add it again.

## Apple Loops license

You may use Apple Loops royalty-free in your own music, video and audio projects. You may not
distribute a loop on its own or repackage it as a sample, sound effect or music bed
([Apple Support](https://support.apple.com/en-us/102034)). Do not commit exported loops to a repository.
The MIT license of this project covers its code only, not Apple's content.

## Notes on GarageBand's behavior

- Its AppleScript dictionary has only the standard commands, so playback, saving and export go through Accessibility.
- Opening a `.mid` file keeps tracks, tempo and General MIDI instruments, but ignores volume (CC7) and pan (CC10).
- Bass tracks are labelled "+12 semitones" after import; they still sound at the written pitch.
- A project that has not been named is reported as unmodified, yet its contents are deleted when it closes. The server never treats it as saved.

## Development

```sh
npm test   # unit tests; GarageBand is not needed
```

## License

[MIT](LICENSE)

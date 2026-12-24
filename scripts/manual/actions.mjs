// Natural language prompts are flexible. These are families of intent, not a command grammar.
export const actions = [
  [
    "Explore before you change anything",
    `
Discover|find, search, browse, locate, look up, filter, show, list, scan, inventory|Find installed lead sounds and group them by source.
Understand|explain, describe, define, summarize, teach, interpret, translate, break down|Explain what my selected synth’s controls do in plain English.
Inspect|read, get, check, probe, detect, identify, inspect, measure, analyze, report|Read the open project and report the selected track.
Compare|contrast, match, compare, rank, rate, recommend, suggest, prioritize, audition, A/B|Compare only the same time range of these two takes.
Verify|test, validate, confirm, recheck, lint, diagnose, troubleshoot, trace, verify|Check that every sample resolves before export.
Prepare|plan, outline, propose, preview, simulate, estimate, draft, review, demonstrate|Explain the transfer steps. Stop before calling a write tool.
Constrain|preserve, keep, retain, isolate, exclude, skip, limit, leave, avoid, ask, wait|Keep the original timing and leave all other tracks alone.
Recall|remember, retrieve, recall, revisit, reopen, refresh, read back, inspect history|Show the saved version before my latest edit.`,
  ],
  [
    "Shape an idea or an existing take",
    `
Develop|create, start, build, make, sketch, compose, develop, generate, write, vary, adapt|Show three ways to develop my own short idea in different styles.
Capture|listen, monitor, record, capture, play in, transcribe, convert, extract, import|Capture the next take from the exact keyboard port I select.
Arrange|arrange, move, shift, copy, repeat, duplicate, reorder, extend, replace, clear, shorten|Move the selected region only. Show the destination bar first.
Edit notes|add, insert, remove, transpose, tune, retune, harmonize, arpeggiate, resolve, lock|Transpose only the bass track and keep its rhythm.
Edit timing|quantize, tighten, loosen, humanize, swing, align, stretch, trim, crop, offset|Tighten my recorded timing while keeping an unedited copy.
Edit audio|slice, chop, split, layer, loop, separate, infill, blend, fade, reverse, resample|Find a clean loop point in my recording and explain your choice.
Choose tone|load, select, swap, choose, set, adjust, shape, brighten, soften, thicken, filter|Make the current sound less bright. Explain which control fits.
Mix|balance, route, boost, cut, mute, solo, pan, automate, modulate, compress, limit|Show the bus routing before changing the mix.`,
  ],
  [
    "Control, deliver and recover",
    `
Transport|launch, open, start, play, continue, pause, stop, seek, cue, rewind, cycle, resume|Cue the reviewed bar. Ask before starting playback.
Connect|map, bind, link, pair, connect, synchronize, match, resync, watch, disconnect|Link these two named tracks and choose a single playback source.
Transfer|send, collect, return, pull, push, copy, place, attach, import, export, insert|Pull a reviewed MIDI clip into a fresh shared revision.
Operate|click, drag, type, wait, dismiss, press, reveal, hide, choose, toggle, run|List visible menu choices before using the interface.
Organize|name, rename, tag, group, save, favorite, index, catalog, backfill, queue, schedule|Save a new copy and show the file location.
Deliver|render, bounce, mix down, master, encode, package, prepare, download, publish|Render a local WAV. Do not upload or publish anything.
Recover|cancel, silence, release, reset, retry, undo, redo, restore, reconnect, close, quit|Read the last receipt and inspect the file before retrying.
Review|approve, reject, authorize, revoke, discard, delete, overwrite, replace, confirm|Explain the consequences. Leave the final decision to me in Activity.`,
  ],
];

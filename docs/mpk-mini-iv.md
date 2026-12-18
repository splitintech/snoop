# MPK mini IV with Snoop

Connect the keyboard over USB. Call `akai_midi_ports` for the exact CoreMIDI names and `akai_detect_mpk` for the roles. In Studio, refresh the inputs after connecting or disconnecting a device. The MPK status becomes ready when Snoop sees exactly one matching music input. The capture picker also allows other musical controllers.

| Port role | What to do |
| --- | --- |
| MIDI Port | Choose this input for keys, pads, knobs, sustain and wheels. |
| DAW Port | Leave this to GarageBand's control script. |
| Plugin Port | Leave this to the instrument host. |
| Software Control Port | Use this to monitor or bind transport buttons. |
| Din Port | Use `akai_send_din` only after confirming the physical routing. |

## Capture and playback

1. For GarageBand control, install the [Akai control script](https://inmusic.to/mini4begin). Select the MPK mini IV under GarageBand Settings → Audio/MIDI and confirm Auto Assign. Use the DAW preset for that script. Use a User preset for custom MIDI mappings.
2. Check the PadCh setting on the unit. Run `akai_settings_guide` with `listenMs` and the intended `padChannel`, then tap a pad. The tool observes messages. Set the preset, channels, transpose, tempo, velocity curve and Trnspt on the keyboard.
3. Select a disposable song revision and choose Capture. Eight bars of 4/4 at 120 BPM take 16 seconds. The host saves a new revision with raw events and separate original and quantized MIDI. A disconnected or overflowing take needs inspection.
4. For external hardware, set DINsrc to USB and check the receiving channel. Use the exact DIN output and `confirmUSB`. Keep a loopback destination isolated from the transmitting device to avoid feedback. Use `akai_midi_panic` to release notes.

## Map the transport

First call `akai_listen_controls` with `{"ms":5000}` while pressing one button. Inspect its action, channel and data number. Standard MIDI Start, Continue and Stop map directly. For buttons that send control changes or notes, substitute the observed numbers in this example.

```json
{
  "ms": 10000,
  "dispatch": true,
  "bindings": [
    { "kind": "cc", "channel": 1, "number": 20, "action": "play" },
    { "kind": "note", "channel": 1, "number": 36, "action": "stop" }
  ]
}
```

The standalone server supports monitoring. For dispatch, use the unified Snoop host and review the listener proposal. The first recognized press ends the window and submits a separate GarageBand proposal. Inspect the job result's `proposal` and the owner review queue. The usual approval rules apply. The available actions are `play`, `continue`, `stop`, `rewind` and `panic`. Mapping ignores releases, held buttons and rapid duplicate messages. Arm the next window for the next action. Omitting `dispatch` keeps the listener in monitor mode.

## Hardware acceptance

Run `npm run qualify:akai -- --live` with one controller. Follow the prompts for an eight-bar performance and then Start and Stop. For the DIN check, add `--din-usb --return-port "exact input name"` only with the isolated return connected. Check the recorded notes and channel, both take files, the mapped actions and audible note release. Separately verify the active MPC Beats map, import and playback, and any installed Audio Units. A virtual port test cannot establish physical routing.

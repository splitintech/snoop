export const lessons = [
  [
    "First session",
    "Use Snoop as a shared workspace for your keyboard, songs and music apps. You can start with a local command before choosing an AI model.",
    `
Open Studio|Find the message box on the Studio page. Type /help and press Return. The reply lists commands you can use without a model. Try /songs for saved work or /ports for your MIDI connections.
Create a song|Choose Create a beat. Give it a title, set the tempo and choose 8 empty bars if you want a blank start. Choose Create song. Your first revision is saved locally. Open Songs to find it again.
Pick a sound|Use Instruments at the top right. Choose a source, browse a family or search by name. Choosing a result brings you to chat and preserves your draft. The chip above the message shows your preference. Remove it with the × button.
Choose a model|Open Model settings for everyday language. Pick a provider you have configured, discover or enter a model and test the profile. Choose a model with tool access for actions. A chat-only profile can explain the steps.
Check the result|For a first request, try “List my songs and tell me which revision is newest.” Compare the answer with Songs. Open Activity to inspect the result of a tool call.`,
    "Keep this guide handy",
    "Manual opens this PDF in Preview on the Mac. Use Command + F to find a phrase or tool name. Choose Contents at the foot of any page to jump back. The guide works offline.",
  ],
  [
    "Find your way around",
    "Choose a workspace in the left sidebar. The same Instruments button stays in the header as you move between pages.",
    `
Studio|Ask a question, enter a slash command or attach a song. The current song ID, revision and selected sound can travel with a chat message. Check those labels before sending.
Sessions|Connect saved GarageBand and LMMS projects to a shared revision. Compare tracks, review routing and inspect which side has changed.
Music|Configure supported audio services, review requests, track jobs, compare saved takes and place an approved clip.
Akai|Check the keyboard, software, controller profiles and instrument setup. An installation check cannot confirm that a particular knob works.
Songs|Choose a saved revision, open earlier versions and start edits from the appropriate version. A song name is for reading. A song ID is the exact identifier used by commands.
Tools|Search by action or app. Inspect the inputs and insert a command. Replace example values before sending. A tool can be listed even if a required app or device is absent.
Activity|Open receipts, review pending operations and check completed work. If the app lost a reply, first check what actually happened in the destination.`,
    "Keyboard shortcuts",
    "Command + N starts a new session. Command + K opens Commands. Command + comma opens Model settings. Return sends a message. Shift + Return inserts a line break. Escape closes an open sheet.",
  ],
  [
    "How to ask for a result",
    "Tell Snoop what you want to keep, what may change and how you will judge the result. The same goal can be expressed in everyday language or as an exact command.",
    `
Start with a verb|“Inspect”, “compare” and “explain” ask for information. “Apply”, “record” and “export” ask for an action. Say “explain only, without calling tools” if you want advice.
Point to the target|Name the app, song ID, revision, exact track and selection. Use “the selected track” only if you have checked which track is active. A saved LMMS file and the open LMMS project can differ.
Limit the scope|Add a bar range, duration, time unit, channel, or destination. Be explicit about which bar is first. A clip’s local start and the song’s start are different reference points.
Describe the boundary|“Use my own take. Keep the timing and velocity. Work on a copy. Keep everything else unchanged.” Ask Snoop to stop if the named track cannot be found.
Ask for evidence|Request a short preview, before-and-after values, a saved path or a job ID. For several operations, ask for one change at a time. Look at Activity before continuing.`,
    "A reusable pattern",
    "[Action] [my source] in [app and track], limited to [range]. Preserve [details]. Put the result in [destination]. Show me [evidence] and wait before [next step].",
  ],
  [
    "Keep your selected synth",
    "Suppose you have already chosen Synthesizer in GarageBand. The sound is ready, but the syllables “tun tun tun tu tu tu” leave the notes and timing open.",
    `
01   Choose the target|Open a disposable GarageBand project and select one software instrument track. Check that the patch sounds right with your keyboard. Leave that track selected.
02   Keep the sound|In Snoop choose Instruments → GarageBand → Current GarageBand track. This adds a request to preserve the existing sound. It does not identify the patch by listening.
03   Say what matters|For a loose interpretation, ask for a short preview and specify the mood, length and whether to ask about the rhythm first. For the exact tune in your head, play it on the MPK and capture your actual performance.
04   Review playback|A model with tool access can propose live MIDI playback. Confirm the project and routing. Grant only the Mac permissions needed for the operation. MIDI needs a listening instrument to make a sound.
05   Keep a take|A live preview leaves no recorded region. Ask separately for a recording on a new track or save your MIDI take. Verify the region or new revision before closing the project.`,
    "To change the sound instead",
    "Choose a named patch, then Review change. Verify the exact track and patch in the approval sheet. A catalog entry can still require a GarageBand download. Listen to confirm the change.",
  ],
  [
    "The instrument browser",
    "Search works within the selected source or family. Go back one level to broaden your search. Press Return for a single match, or use the down arrow to move into the results.",
    `
GarageBand|Browse keyboard, guitar, bass, drum, synth, orchestral and other families. Search includes nested categories. Factory and user patches can share names, so inspect the category before requesting a change.
LMMS|Find native plug-ins, built-in voices, factory presets, drum kits and available SoundFonts. The optional Atelier view requires its own installation. Use the exact target project and track when asking to apply a sound.
Audio Units|These are instruments registered with macOS. Registration alone cannot verify licensing or that a particular host will load a plug-in. Changing a visible slot in GarageBand requires a separate reviewed operation.
Akai|Check the local Studio Instrument Collection and related plug-ins. Open the instrument’s preset window first, then choose Read presets from the open instrument window. Snoop can review a change when the loaded preset is readable.
Change your mind|Click the selected sound chip to reopen the browser, or remove the chip. Refresh after installing content. Starting a new session clears the selection. An earlier message remains in its conversation history.`,
    "Portability",
    "A preset name is a preference. It cannot move the instrument between apps. Transfer the MIDI to edit the notes, or export the audio to keep the original sound. Native MPC preset browsing is separate.",
  ],
  [
    "Capture a keyboard performance",
    "The MPK can send musical events and control messages through different endpoints. A successful USB connection is only the first check.",
    `
Connect|Plug in the keyboard and run /ports. Choose the musical input for notes and pads. Use the DAW or software control port for mapped controls. Avoid routing the same input through two monitoring paths.
Test|Open Akai. Check the device and selected DAW profile. Move one control at a time and compare the incoming channel and number with the expected mapping. A profile describes the expected setup.
Record|Select the latest song revision and choose Record MIDI. Check the exact port and capture duration. The shared-song capture accepts 0.1 to 180 seconds. Review the request and play only after capture starts.
Inspect|Compare the saved performance with the raw input. Check sustain releases, timing and the start of the take. Keep the original before choosing any timing correction. Open Songs to verify the new revision.
Recover|If the keyboard disappears, stop input and playback, reconnect and list ports again. Confirm names and channels before trying again. Use panic on the intended output for stuck notes.`,
    "Know what you tested",
    "USB note input, DAW transport and five-pin DIN output are independent. DIN needs the appropriate physical connection and a receiving device. You can continue using USB without a DIN cable.",
  ],
  [
    "Share a song between apps",
    "Save the native projects separately. Snoop links named tracks and exchanges selected material. Each editor still owns its instruments, effects and project files.",
    `
Prepare copies|Start with matching tempo and meter, unique track names and saved test projects. Stop playback and recording. Clear solo and disable cycle. Keep GarageBand’s tempo and meter display visible.
Start the bridge|For paired live controls, use Shared Session.command beside a compatible local app and bridge. Quit the previous Snoop and LMMS sessions first after saving. The standalone disk image excludes the native bridge.
Inspect and link|Choose the latest revision in Songs. In Sessions select Inspect open projects. Pick the part, both native tracks, an optional LMMS clip and one playback app. Review Link tracks.
Check the pair|Match a single tempo and verify both readbacks. Check meter and key support before changing them. Cue a shared bar before playback. The apps have separate clocks. Measure drift before deciding to resync.
Choose a direction|Pulling a linked LMMS clip creates a revision. Pushing can replace unsaved LMMS notes. If both sides changed, choose the source to keep. Reinspect after every change to a project or revision.`,
    "Keep one copy audible",
    "If a part sounds doubled or hollow, stop both players. Check track routing, monitor paths and solos. Mute the duplicate, then audition one part before restarting the pair.",
  ],
  [
    "Move, verify and finish",
    "Choose the transfer based on what must survive. Notes carry performance information. Recorded audio preserves the sound of an instrument and its processing.",
    `
To GarageBand|Sending the song opens MIDI as a new GarageBand project. Audio parts are omitted from this route. For rendered stereo placement, the dedicated copy workflow needs a matching empty 4/4 donor with two consecutive mono tracks per stereo part.
To LMMS|Send a revision to create and inspect a new project with MIDI and committed audio. Confirm the start bar, tempo and track list. A supported saved-file workflow can work without a live bridge.
To MPC|Choose up to eight MIDI parts and two aligned audio clips. Inspect the transfer bundle and manifest. Import and playback are separate operations. Verify mapping and audio on the installed edition.
Back to Snoop|Collect the expected project’s mix and isolated tracks. Check alignment and the reconstruction report. Effects on a shared bus or master can make a sum of stems differ from the mix. Investigate failed checks before using them.
Final master|Review exactly which parts will be audible in the chosen revision. Resolve duplicates, missing files or stale stems. Review settings, request the master and check the saved WAV, loudness and measured peak. Listen before delivery.`,
    "After the export",
    "Save the song ID, revision, output path and receipt ID. A job ID only confirms that work was submitted. Wait for a successful result and check the exported file.",
  ],
  [
    "Models, music and privacy",
    "A chat model interprets your instructions. A music provider handles a separate audio job. The two have independent setup, availability and billing.",
    `
Chat profiles|Model settings can discover and test configured local or remote endpoints. Chat-only mode can explain an operation. Tool mode can propose one. Use settings for credentials. Keep keys and passwords out of chat.
Shared context|Typed text, song identifiers and selected instrument labels can reach your chosen model. Remote profiles normally receive compact results. Review sharing preferences and remove identifying labels before sending.
Music providers|The Music page includes paths for ACE-Step, Lyria, ElevenLabs Music, Stable Audio, YuE2, HeartMuLa, DiffRhythm 2, MusicGen, Suno and Udio. Support varies. Some require an installed worker, account or separate access. Udio uses manual handoff.
Before submission|Inspect readiness, provider, endpoint, duration, terms and cost ceiling. A connected endpoint may still charge. Use only audio you have permission to share. An off-device reference has a separate, time-limited approval.
After submission|Check the queue and job status. Compare takes, mark a favorite, then select a full take or an excerpt. Review the exact clip and bar before importing. Cancelling local work may leave an already submitted remote job billable.`,
    "Keep a private session local",
    "Use model-free commands for local tasks and check each tool’s destination. A slash command skips the chat model. It can still request a network tool, a write or a paid action.",
  ],
  [
    "Review and recovery",
    "Open Activity to check the exact target, arguments, output, risk and status. Approval belongs to the owner outside the model conversation.",
    `
Read|Looks up state or returns information. A tool may still inspect a screen, use the network or read a local file. Check the operation and the information involved.
Draft|May create an artifact, project copy or new revision immediately. Use fresh output names. A draft can produce a real file even when the original remains untouched.
Write|Can control a device, change an open project or submit a job. Check the current selection before approving. A narrow, pre-authorized policy can cover an eligible operation.
Destructive|Can replace or discard data or publish an external asset. Save a backup and verify the exact destination. Reject anything you did not intend. Changes to the input require another review.
Unknown outcome|If a reply is lost, inspect the target app and the output folder before retrying. A change may already have taken place. A rejected pending request cannot undo work already performed.
No response|Check Connections, then Activity. Reopen a saved project only after protecting unsaved work. If a required plug-in or service is absent, choose a supported alternative or continue with a local file.`,
    "Stop safely",
    "Stopping transport, cancelling a job and silencing stuck notes are separate operations. Identify which app or output is active. Wait for its readback before trying again.",
  ],
];

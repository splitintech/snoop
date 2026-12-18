// Ported from ZipseLu/lmms-mcp src/lmms_mcp/server.py at 7ebc3f48eae57199a31e3a80a42904889879216f (MIT).
// See THIRD_PARTY_NOTICES.md.
//
// Mixer channels and sends, effect chains on tracks and channels, automation clips and LFO controllers.
// Sarutobi's edit_effect, route_mixer_bus and automate_track cover the same ground with named buses and
// a curated effect list; these tools address channels by number and reach every built-in effect.
import * as catalog from '../zipselu/catalog.mjs';
import { ProjectError } from '../zipselu/model.mjs';
import { pluginAvailability } from '../zipselu/env.mjs';
import { helpers } from '../zipselu/tooling.mjs';

export function register(context) {
  const h = helpers(context);
  const { z, trackRef, mixerChannel, params } = h;
  const target = {
    track: trackRef.optional().describe('Track whose effect chain or parameter to use.'),
    mixerChannel: mixerChannel.optional().describe('Mixer channel number (0 = master). Give track or mixerChannel; neither means the master channel.'),
  };
  function chainOf(song, track, channel) {
    if (track !== undefined && channel !== undefined) throw new ProjectError('Give either track or mixerChannel, not both');
    return track !== undefined ? song.chain({ track: song.findTrack(track) }) : song.chain({ channel: channel ?? 0 });
  }
  function parameterOf(song, parameter, track, channel, effectIndex) {
    if (track !== undefined && channel !== undefined) throw new ProjectError('Give either track or mixerChannel, not both');
    return song.resolveParameter(parameter, { track: track !== undefined ? song.findTrack(track) : undefined, channel, effectIndex });
  }

  h.edit('add_mixer_channel', 'Create a mixer channel, sent to the master, and optionally route tracks to it.', {
    name: z.string().min(1).max(100), volume: z.number().min(0).max(200).default(100).describe('100 is 0 dB.'),
    tracks: z.array(trackRef).min(1).max(200).optional().describe('Tracks (names or indexes) to route to the new channel.'),
  }, (song, { name, volume, tracks }) => {
    const channel = song.addChannel(name, volume);
    const routed = (h.tracksOf(song, tracks) ?? []).map(track => {
      song.updateTrack(track, { mixerChannel: channel });
      return track.getAttribute('name');
    });
    return { mixerChannel: channel, name, routedTracks: routed };
  });

  h.edit('update_mixer_channel', 'Rename, level, mute, re-route or remove a mixer channel.', {
    mixerChannel, name: z.string().min(1).max(100).optional(), volume: z.number().min(0).max(200).optional(), muted: z.boolean().optional(),
    solo: z.boolean().optional(),
    sendTo: mixerChannel.optional().describe("Send this channel's signal to another channel, for example a lead to a reverb bus."),
    sendAmount: z.number().min(0).max(100).optional().describe('Send level in % (default 100); 0 removes the send.'),
    remove: z.boolean().default(false).describe('Delete the channel. Its tracks fall back to the master, and higher channels move down by one.'),
  }, (song, { mixerChannel: number, remove, sendTo, sendAmount, ...values }) => {
    if (remove) {
      song.removeChannel(number);
      return { removed: number, mixer: song.summary().mixer };
    }
    song.updateChannel(number, values);
    if (sendTo !== undefined) song.setSend(number, sendTo, sendAmount ?? 100);
    return song.summary().mixer.find(channel => channel.channel === number);
  });

  h.edit('add_effect', 'Insert any built-in LMMS effect on a track or a mixer channel (neither given means the master). Common choices: reverbsc (wet 0.2-0.4), delay, eq, bassbooster, stereoenhancer, flanger, bitcrush, dualfilter, amplifier, waveshaper, compressor.', {
    effect: z.enum(Object.keys(catalog.EFFECTS)), ...target,
    params: params.optional().describe('Effect parameters, such as {"size": 0.9, "color": 8000}; describe_plugin lists them.'),
    wet: z.number().min(-1).max(1).default(1), position: z.number().int().min(0).max(64).optional().describe('Slot in the chain (default: the end).'),
  }, (song, { effect, track, mixerChannel: channel, params: values, wet, position }) => {
    const chain = chainOf(song, track, channel);
    const { index, warnings } = song.addEffect(chain, effect, { params: values, wet, position });
    const [available, reason] = pluginAvailability(effect, h.installed());
    if (available !== true) warnings.push(reason);
    return { effect, index, chain: song.describeChain(chain), ...(warnings.length ? { warnings } : {}) };
  });

  h.edit('update_effect', 'Change the parameters or mix of an effect, bypass it, or remove it.', {
    effectIndex: z.number().int().min(0).max(64).describe('Position in the chain (get_track or inspect_project shows it).'), ...target,
    params: params.optional(), wet: z.number().min(-1).max(1).optional(), enabled: z.boolean().optional().describe('False bypasses the effect.'),
    remove: z.boolean().default(false),
  }, (song, { effectIndex, track, mixerChannel: channel, params: values, wet, enabled, remove }) => {
    const chain = chainOf(song, track, channel);
    const warnings = remove ? (song.removeEffect(chain, effectIndex), []) : song.updateEffect(chain, effectIndex, { params: values, wet, enabled });
    return { chain: song.describeChain(chain), ...(warnings.length ? { warnings } : {}) };
  });

  const parameterHelp = 'With nothing else: tempo, master_volume or master_pitch. With track: volume (0-200), pan, pitch (cents), cutoff (Hz), resonance, or an instrument parameter such as vcf_cut for lb302. With mixerChannel: volume (0-200). With effectIndex (and track or mixerChannel): an effect parameter or wet.';
  h.edit('add_automation', 'Make a value change over time: fades, filter sweeps, tempo changes, build-ups. Before the first point the normal value applies; after the last point the last value holds.', {
    parameter: z.string().min(1).max(60).describe(parameterHelp),
    points: z.array(z.union([z.object({ bar: z.number().min(0), value: z.number() }).strict(), z.tuple([z.number().min(0), z.number()])])).min(1).max(1000)
      .describe('[{"bar": 0, "value": 0}, {"bar": 4, "value": 100}] or [[0, 0], [4, 100]]. bar counts from 0 and may be fractional; value is in the parameter\'s own unit.'),
    ...target, effectIndex: z.number().int().min(0).max(64).optional(),
    progression: z.enum(['linear', 'discrete', 'smooth']).default('linear').describe('linear ramps, discrete steps, smooth curves.'),
  }, (song, { parameter, points, track, mixerChannel: channel, effectIndex, progression }) => {
    const parsed = points.map(point => (Array.isArray(point) ? point : [point.bar, point.value]));
    const [element, name, label, scale] = parameterOf(song, parameter, track, channel, effectIndex);
    return song.addAutomation(element, name, label, parsed, progression, scale);
  });

  h.edit('add_lfo', "Modulate a parameter continuously with an LFO controller: wobble bass, auto-pan, slow filter movement. The LFO sweeps the parameter's full range (0 its minimum, 1 its maximum).", {
    parameter: z.string().min(1).max(60).describe(parameterHelp), ...target, effectIndex: z.number().int().min(0).max(64).optional(),
    periodSeconds: z.number().min(0.01).max(20).default(2).describe('Length of one cycle; one beat is 60 / tempo seconds.'),
    amount: z.number().min(-1).max(1).default(0.5), base: z.number().min(0).max(1).default(0.5).describe('Centre of the modulation as a fraction of the range.'),
    wave: z.enum(['sine', 'triangle', 'saw', 'square', 'moog_saw', 'exponential', 'noise']).default('sine'),
    controller: z.number().int().min(0).max(255).optional().describe('Reuse an existing controller instead of adding a new LFO.'),
  }, (song, { parameter, track, mixerChannel: channel, effectIndex, periodSeconds, amount, base, wave, controller }) => {
    const [element, name, label] = parameterOf(song, parameter, track, channel, effectIndex);
    const index = controller ?? song.addLfoController(`LFO ${label}`, { speed: periodSeconds, amount, base, wave });
    song.connectController(element, name, index);
    return { controller: index, target: label };
  });
}

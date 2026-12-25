/**
 * The candidates of the listening page, each rendered to one mono sample array.
 * Development only: nothing here is imported by the game, which keeps its current sounds.
 */
import { playAudioAsset } from '../../game/presentation/audio/audioAssetPlayer';
import { PLACEHOLDER_CUE_ASSETS } from '../../game/presentation/audio/audioAssets';
import {
  DEFAULT_MASTER_VOLUME, MUSIC_BUS_LEVEL, MUSIC_SCENE_LEVELS, SFX_BUS_LEVEL,
} from '../../game/presentation/audio/mixLevels';
import { MUSIC_ARRANGEMENT, midiFrequency, musicStepSeconds } from '../../game/presentation/audio/musicArrangement';
import type { AudioCue } from '../../game/presentation/audio/cueBridge';
import { renderEffect, type EffectId } from './effects';
import { SONGS, renderSong } from './songs';
import { SAMPLE_RATE, levelGain, seconds } from './synthKit';

export type Clip = {
  readonly id: string;
  readonly group: EffectId | 'music';
  readonly option: string;
  readonly title: string;
  readonly detail: string;
  /** The samples as the source gives them; for option A this is the level of the game. */
  readonly render: () => Promise<Float32Array>;
};

export const EFFECTS: readonly { readonly id: EffectId; readonly title: string; readonly cue: AudioCue; readonly loudness: number }[] = [
  { id: 'punch', title: 'Lyönti', cue: 'hit', loudness: 0.22 },
  { id: 'heavy', title: 'Raskas osuma', cue: 'heavy-hit', loudness: 0.3 },
  { id: 'throw', title: 'Heitto', cue: 'body-throw', loudness: 0.17 },
  { id: 'ko', title: 'Tyrmäys', cue: 'ko', loudness: 0.3 },
];
const MUSIC_LOUDNESS = 0.14;

/** Gain that makes the options equally loud, so they are compared by character. */
export function matchingGain(clip: Clip, samples: Float32Array): number {
  return clip.group === 'music'
    ? levelGain(samples, MUSIC_LOUDNESS, samples.length / SAMPLE_RATE)
    : levelGain(samples, EFFECTS.find(effect => effect.id === clip.group)!.loudness);
}

async function renderOffline(length: number, level: number,
  schedule: (context: OfflineAudioContext, bus: AudioNode) => void): Promise<Float32Array> {
  const context = new OfflineAudioContext(1, seconds(length), SAMPLE_RATE);
  const bus = context.createGain();
  bus.gain.value = level;
  bus.connect(context.destination);
  schedule(context, bus);
  return (await context.startRendering()).getChannelData(0).slice();
}

/** The game's own definition and playback code, at the default mix of a fight. */
function currentEffect(cue: AudioCue): Promise<Float32Array> {
  const asset = PLACEHOLDER_CUE_ASSETS[cue];
  if (asset.kind !== 'synth') throw new Error(`Cue ${cue} is not synthesized`);
  const tail = Math.max(0, ...(asset.notes ?? []).map(note => note.offset));
  return renderOffline(asset.shape.duration + tail + 0.05, SFX_BUS_LEVEL * DEFAULT_MASTER_VOLUME,
    (context, bus) => playAudioAsset(context, bus, asset, () => undefined, 0));
}

function currentMusic(): Promise<Float32Array> {
  const level = MUSIC_BUS_LEVEL * MUSIC_SCENE_LEVELS.fight * DEFAULT_MASTER_VOLUME;
  return renderOffline(MUSIC_ARRANGEMENT.notes.length * musicStepSeconds, level, (context, bus) => {
    MUSIC_ARRANGEMENT.notes.forEach((note, step) => playAudioAsset(context, bus, { kind: 'synth', shape: {
      frequency: midiFrequency(note), duration: musicStepSeconds, waveform: MUSIC_ARRANGEMENT.waveform,
      peak: MUSIC_ARRANGEMENT.level, attack: 0.004, release: 0.035,
    } }, () => undefined, step * musicStepSeconds));
  });
}

/** A downloaded CC0 file, decoded and folded to mono. */
async function sample(name: string): Promise<Float32Array> {
  const response = await fetch(`./audio-lab/samples/${name}.ogg`);
  if (!response.ok) throw new Error(`Missing sample ${name}: ${response.status}`);
  const buffer = await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(await response.arrayBuffer());
  const out = new Float32Array(buffer.length);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < out.length; i++) out[i] += data[i] / buffer.numberOfChannels;
  }
  return out;
}

const SAMPLE_OPTIONS: Readonly<Record<EffectId, readonly (readonly [string, string])[]>> = {
  punch: [['Nauhoite 1', 'qubodup, Punch'], ['Nauhoite 2', 'Independent.nu, hit 28'], ['8-bit', 'Juhani Junkala, punch 1']],
  heavy: [['Nauhoite 1', 'Independent.nu, hit 35'], ['Nauhoite 2', 'Independent.nu, hit 37'], ['8-bit', 'Juhani Junkala, punch 4']],
  throw: [['Huitaisu 1', 'artisticdude, swish 7'], ['Huitaisu 2', 'artisticdude, swish 9'], ['8-bit', 'Juhani Junkala, falling 1']],
  ko: [['Nauhoite', 'Independent.nu, hit 36'], ['Huuto', 'Juhani Junkala, human scream 5'], ['8-bit räjähdys', 'Juhani Junkala, explosion 15']],
};

const effectClips: Clip[] = EFFECTS.flatMap(effect => [
  { id: `${effect.id}-a`, group: effect.id, option: 'A', title: 'Nykyinen', detail: `pelin ääni "${effect.cue}"`,
    render: () => currentEffect(effect.cue) },
  ...SAMPLE_OPTIONS[effect.id].map(([title, detail], index): Clip => ({
    id: `${effect.id}-b${index + 1}`, group: effect.id, option: `B${index + 1}`, title, detail,
    render: () => sample(`${effect.id}-b${index + 1}`),
  })),
  { id: `${effect.id}-c`, group: effect.id, option: 'C', title: 'Uusi generoitu', detail: 'kerrokset, kohina, suotimet',
    render: async () => renderEffect(effect.id) },
]);

const musicClips: Clip[] = [
  { id: 'music-a', group: 'music', option: 'A', title: 'Nykyinen', detail: '104 BPM, kahdeksan nuotin kierto', render: currentMusic },
  { id: 'music-cc0', group: 'music', option: 'B', title: 'CC0-raita', detail: 'Juhani Junkala, Retro Game Music Pack, Level 1',
    render: () => sample('music-cc0-level1') },
  ...SONGS.map((song, index): Clip => ({
    id: `music-${song.id}`, group: 'music', option: `C${index + 1}`, title: song.title, detail: song.description,
    render: async () => renderSong(song),
  })),
];

export const CLIPS: readonly Clip[] = [...effectClips, ...musicClips];

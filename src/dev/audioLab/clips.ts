/**
 * The candidates of the listening page, each rendered to one mono sample array. The owner chose
 * option C on 2026-12-25 and it is now the game's sound; B stays here for comparison.
 */
import type { AudioCue } from '../../game/presentation/audio/cueBridge';
import { CUE_SOUNDS } from '../../game/presentation/audio/soundBank';
import { SONG_LOUDNESS } from '../../game/presentation/audio/soundRenderer';
import { SONGS, renderSong } from '../../game/presentation/audio/songs';
import { SAMPLE_RATE, levelGain } from '../../game/presentation/audio/synthKit';
import { renderEffect, type EffectId } from './effects';

export type Clip = {
  readonly id: string;
  readonly group: EffectId | 'music';
  readonly option: string;
  readonly title: string;
  readonly detail: string;
  /** The samples as the source gives them. */
  readonly render: () => Promise<Float32Array>;
};

export const EFFECTS: readonly { readonly id: EffectId; readonly title: string; readonly cue: AudioCue }[] = [
  { id: 'punch', title: 'Lyönti', cue: 'hit' },
  { id: 'heavy', title: 'Raskas osuma', cue: 'heavy-hit' },
  { id: 'throw', title: 'Heitto', cue: 'body-throw' },
  { id: 'ko', title: 'Tyrmäys', cue: 'ko' },
];

/** Gain that makes the options equally loud, so they are compared by character. */
export function matchingGain(clip: Clip, samples: Float32Array): number {
  return clip.group === 'music'
    ? levelGain(samples, SONG_LOUDNESS, samples.length / SAMPLE_RATE)
    : levelGain(samples, CUE_SOUNDS[EFFECTS.find(effect => effect.id === clip.group)!.cue].level);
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
  ...SAMPLE_OPTIONS[effect.id].map(([title, detail], index): Clip => ({
    id: `${effect.id}-b${index + 1}`, group: effect.id, option: `B${index + 1}`, title, detail,
    render: () => sample(`${effect.id}-b${index + 1}`),
  })),
  { id: `${effect.id}-c`, group: effect.id, option: 'C', title: 'Käytössä', detail: `pelin ääni "${effect.cue}"`,
    render: async () => renderEffect(effect.id) },
]);

const musicClips: Clip[] = [
  { id: 'music-cc0', group: 'music', option: 'B', title: 'CC0-raita', detail: 'Juhani Junkala, Retro Game Music Pack, Level 1',
    render: () => sample('music-cc0-level1') },
  ...SONGS.map((song, index): Clip => ({
    id: `music-${song.id}`, group: 'music', option: `C${index + 1}`, title: song.title, detail: song.description,
    render: async () => renderSong(song),
  })),
];

export const CLIPS: readonly Clip[] = [...effectClips, ...musicClips];

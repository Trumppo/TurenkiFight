/** Development sound board (`sounds.html`): every cue through the real director and mix. */
import { createAudioPresentation } from './game/presentation/audio/audioControls';
import type { AudioCue } from './game/presentation/audio/cueBridge';
import type { MusicScene } from './game/presentation/audio/mixLevels';
import { AMBIENCE_IDS } from './game/presentation/audio/ambience';
import { SHOUT_KINDS, type ShoutKind } from './game/presentation/audio/shoutBank';
import { CUE_SOUNDS } from './game/presentation/audio/soundBank';
import { SONGS, type SongId } from './game/presentation/audio/songs';
import { LOOK_IDS, LOOK_NAMES, type LookId } from './game/session/playerIdentity';

const { director } = createAudioPresentation(document.querySelector('.page-header'));
const root = document.querySelector('#sounds')!;

function group(title: string, names: readonly string[], play: (name: string) => void, key = 'sound',
  label: (name: string) => string = name => name): HTMLElement {
  const section = document.createElement('section');
  const heading = document.createElement('h2');
  heading.textContent = title;
  section.append(heading, ...names.map(name => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset[key] = name;
    button.textContent = label(name);
    // The first press also creates the audio context, so wait for it before playing.
    button.addEventListener('click', () => void director.unlock().then(() => play(name)));
    return button;
  }));
  root.append(section);
  return section;
}

group('Effects', Object.keys(CUE_SOUNDS), name => director.playCue(name as AudioCue));
const CALLS: Readonly<Record<string, string>> = {
  'call-start': 'Match begins', 'time-warning': 'Last 10 seconds', victory: 'Winner',
};
group('Announcer', Object.keys(CALLS), name => director.playCue(name as AudioCue), 'call', name => CALLS[name]!);
for (const look of LOOK_IDS) {
  group(`Shouts: ${look} ${LOOK_NAMES[look]}`, SHOUT_KINDS.map(kind => `${look}-${kind}`), name => {
    const [who, kind] = name.split('-') as [LookId, ShoutKind];
    director.playShout(who, kind);
  }, 'shout', name => name.split('-')[1]!);
}
const ARENAS: Readonly<Record<string, string>> = {
  station: 'Asema', tyovaentalo: 'Työväentalo', kkauppa: 'K-kauppa', mesku: 'Mesku', koulu: 'Koulun piha', sokeritehdas: 'Sokeritehdas', off: 'Stop',
};
group('Arena background (with the song, if one has started)', [...AMBIENCE_IDS, 'off'],
  name => director.setAmbience(name), 'ambience', name => ARENAS[name]!);
const playing = document.createElement('p');
playing.id = 'song-playing';
const songs = group('Song', SONGS.map(song => song.id), name => {
  director.selectSong(name as SongId);
  const song = SONGS.find(each => each.id === name)!;
  playing.textContent = `Playing: ${song.title} (${song.description})`;
});
// Listed by name, so that the owner can say which ones to drop.
songs.querySelectorAll('button').forEach(button => {
  const song = SONGS.find(each => each.id === button.dataset.sound)!;
  button.dataset.song = song.id;
  button.textContent = song.title;
  button.title = song.description;
});
songs.append(playing);
group('Music level', ['lobby', 'fight', 'results'], name => director.setMusicScene(name as MusicScene));

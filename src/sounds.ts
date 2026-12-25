/** Development sound board (`sounds.html`): every cue through the real director and mix. */
import { createAudioPresentation } from './game/presentation/audio/audioControls';
import type { AudioCue } from './game/presentation/audio/cueBridge';
import type { MusicScene } from './game/presentation/audio/mixLevels';
import { CUE_SOUNDS } from './game/presentation/audio/soundBank';
import { SONG_IDS, type SongId } from './game/presentation/audio/songs';

const { director } = createAudioPresentation(document.querySelector('.page-header'));
const root = document.querySelector('#sounds')!;

function group(title: string, names: readonly string[], play: (name: string) => void): void {
  const section = document.createElement('section');
  const heading = document.createElement('h2');
  heading.textContent = title;
  section.append(heading, ...names.map(name => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.sound = name;
    button.textContent = name;
    // The first press also creates the audio context, so wait for it before playing.
    button.addEventListener('click', () => void director.unlock().then(() => play(name)));
    return button;
  }));
  root.append(section);
}

group('Effects', Object.keys(CUE_SOUNDS), name => director.playCue(name as AudioCue));
group('Song', SONG_IDS, name => director.selectSong(name as SongId));
group('Music level', ['lobby', 'fight', 'results'], name => director.setMusicScene(name as MusicScene));

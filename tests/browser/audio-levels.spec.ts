import { expect, test } from '@playwright/test';

/**
 * Renders the real director into an offline context, so the levels are measured through its
 * buses and limiter without a sound device. Nothing is played.
 */
test('the mix is audible at the default volume and never clips at full volume', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/sounds.html');
  const measured = await page.evaluate(async () => {
    const load = (name: string) => import(/* @vite-ignore */ `/src/game/presentation/audio/${name}.ts`);
    const { AudioDirector } = await load('audioDirector');
    const { CUE_SOUNDS } = await load('soundBank');
    const { renderSound } = await load('soundRenderer');
    const { SONG_IDS } = await load('songs');
    const rate = 44100;
    const songs = new Map<string, Float32Array>(SONG_IDS.map((id: string) => [id, renderSound({ kind: 'song', id })]));

    async function render(seconds: number, volume: number, scene: 'lobby' | 'fight', song: string | null,
      cues: readonly (readonly [string, number])[]): Promise<{ peak: number; rms: number }> {
      const offline = new OfflineAudioContext(1, Math.ceil(seconds * rate), rate);
      let now = 0;
      const context = new Proxy(offline, {
        get(target, key) {
          if (key === 'state') return 'running';
          if (key === 'currentTime') return now;
          if (key === 'resume' || key === 'close') return async () => undefined;
          const value = Reflect.get(target, key, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const director = new AudioDirector({
        contextFactory: () => context, storage: null, gestureTarget: null,
        songRenderer: (id: string) => song ? songs.get(id)! : new Float32Array(1),
      });
      director.setVolume(volume);
      if (scene === 'fight') director.setMusicScene('fight');
      if (song) director.selectSong(song);
      await director.unlock();
      for (const [cue, at] of cues) { now = at; director.playCue(cue); }
      const data = (await offline.startRendering()).getChannelData(0);
      let peak = 0, sum = 0;
      for (const value of data) { peak = Math.max(peak, Math.abs(value)); sum += value * value; }
      return { peak: 20 * Math.log10(peak), rms: 10 * Math.log10(sum / data.length) };
    }

    const cues: Record<string, number> = {};
    for (const cue of Object.keys(CUE_SOUNDS)) cues[cue] = (await render(2.5, 0.55, 'lobby', null, [[cue, 0.05]])).peak;
    const music: Record<string, { lobby: { peak: number; rms: number }; fight: { peak: number; rms: number } }> = {};
    for (const id of SONG_IDS) {
      music[id] = { lobby: await render(27, 0.55, 'lobby', id, []), fight: await render(27, 0.55, 'fight', id, []) };
    }
    // Far more at once than a match produces: the loudest song and a pile of blows.
    const pile = ['ko', 'heavy-hit', 'kick', 'hit', 'body-land', 'chair-crash', 'item-break', 'racket-hit',
      'match-start', 'broom-hit', 'knockdown', 'block'].map(cue => [cue, 1] as const);
    const worst = await render(3, 1, 'lobby', SONG_IDS[1], pile);
    return { cues, music, worst };
  });
  console.log(JSON.stringify(measured));

  for (const [cue, peak] of Object.entries(measured.cues)) {
    expect(peak, cue).toBeGreaterThan(-24);
    expect(peak, cue).toBeLessThan(-3);
  }
  for (const [song, level] of Object.entries(measured.music)) {
    expect(level.fight.rms, song).toBeGreaterThan(-31);
    expect(level.fight.rms, song).toBeLessThan(-22);
    expect(level.lobby.rms, song).toBeGreaterThan(level.fight.rms);
    expect(level.lobby.peak, song).toBeLessThan(-3);
  }
  expect(measured.worst.peak).toBeLessThan(-0.1);
});

test('songs render in a worker and a match changes the song', async ({ page }) => {
  const errors: string[] = [];
  const workers: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' || /TurenkiFight audio/.test(message.text())) errors.push(message.text()); });
  page.on('worker', worker => workers.push(worker.url()));
  await page.goto('/sounds.html');
  await page.evaluate(async () => {
    const { AudioDirector } = await import(/* @vite-ignore */ '/src/game/presentation/audio/audioDirector.ts' as string);
    const started: AudioBuffer[] = [];
    class Tracked extends AudioContext {
      createBufferSource(): AudioBufferSourceNode {
        const source = super.createBufferSource();
        const start = source.start.bind(source);
        source.start = (when?: number) => { if (source.loop) started.push(source.buffer!); start(when); };
        return source;
      }
    }
    const director = new AudioDirector({ contextFactory: () => new Tracked(), storage: null, gestureTarget: null });
    director.setVolume(0);
    Object.assign(window, { __director: director, __loops: started });
  });
  await page.locator('h1').click();
  await page.evaluate(() => (window as any).__director.unlock());
  await expect.poll(() => page.evaluate(() => (window as any).__loops.length), { timeout: 20_000 }).toBe(1);
  await page.evaluate(() => (window as any).__director.setMusicScene('fight'));
  await expect.poll(() => page.evaluate(() => (window as any).__loops.length), { timeout: 20_000 }).toBe(2);
  expect(await page.evaluate(() => {
    const [lobby, fight] = (window as any).__loops as AudioBuffer[];
    return lobby !== fight && lobby!.duration > 20 && fight!.duration > 20;
  })).toBe(true);
  expect(workers.some(url => url.includes('renderWorker'))).toBe(true);
  await page.evaluate(() => (window as any).__director.dispose());
  expect(errors).toEqual([]);
});

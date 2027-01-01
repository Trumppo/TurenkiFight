import { expect, test } from '@playwright/test';

import { enterLocalGame } from './titleFlow';
test('audio stays lazy before menu selection, remains active in a local fight, and mute persists', async ({ page }) => {
  const audioErrors: string[] = [];
  await page.addInitScript(() => {
    const Original = window.AudioContext;
    if (!Original) return;
    let creations = 0;
    class TrackedAudioContext extends Original {
      constructor(options?: AudioContextOptions) { super(options); creations++; }
    }
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: TrackedAudioContext });
    (window as typeof window & { __audioContextCreations?: () => number }).__audioContextCreations = () => creations;
  });
  page.on('console', message => {
    if (message.type() === 'error' && /audio|audiocontext|resume|webaudio/i.test(message.text())) audioErrors.push(message.text());
  });
  page.on('pageerror', error => {
    if (/audio|audiocontext|resume|webaudio/i.test(error.message)) audioErrors.push(error.message);
  });
  await page.goto('/');
  await expect(page.locator('#onboarding')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#audio-mute')).toHaveCount(0);
  await expect(page.locator('#audio-volume')).toHaveCount(0);
  await expect(page.locator('#audio-mute')).toBeHidden();
  expect(await page.evaluate(() => (window as typeof window & { __audioContextCreations?: () => number }).__audioContextCreations?.() ?? 0)).toBe(0);

  await page.locator('[data-route="online"]').click();
  await expect(page.locator('#onboarding')).toHaveAttribute('data-screen', 'online');
  await page.locator('[data-route="back"]').click();
  await expect(page.locator('#onboarding')).toHaveAttribute('data-screen', 'menu');
  await expect.poll(() => page.evaluate(() => (window as typeof window & { __audioContextCreations?: () => number }).__audioContextCreations?.() ?? 0)).toBeGreaterThan(0);
  await page.locator('[data-route="local"]').click();
  await expect(page.locator('#game canvas')).toBeVisible();
  await expect(page.locator('#audio-mute')).toHaveCount(1);
  await expect(page.locator('#audio-volume')).toHaveCount(1);
  expect(Number.parseFloat(await page.locator('#audio-mute').evaluate(element => getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(14);
  // The canvas appears before the scene wires the lobby; a click before that is lost (as in titleFlow).
  await expect(page.locator('#player-hud .is-lobby-slot').first()).toBeVisible({ timeout: 20_000 });
  await page.locator('#all-bots-match').click();
  await expect.poll(() => page.evaluate(() => {
    const game = (window as typeof window & { __turenkiGame?: { scene: { getScene: (key: string) => unknown } } }).__turenkiGame;
    const scene = game?.scene.getScene('StationScene') as { state?: { phase?: string } } | undefined;
    return scene?.state?.phase;
  }), { timeout: 10_000 }).toBe('fighting');
  await expect.poll(() => page.evaluate(() => {
    const game = (window as typeof window & { __turenkiGame?: { scene: { getScene: (key: string) => unknown } } }).__turenkiGame;
    const scene = game?.scene.getScene('StationScene') as { audioDiagnostics?: () => { state: string } } | undefined;
    return scene?.audioDiagnostics?.().state ?? 'not-ready';
  })).toBe('running');
  await page.keyboard.press('F');

  await page.locator('#audio-mute').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('turenkifight.audio.v1') ?? '{}').muted)).toBe(true);
  expect(audioErrors).toEqual([]);
});

test('online scene uses the same gesture unlock and audio controls', async ({ page }) => {
  await page.goto('/online.html');
  await expect(page.locator('#audio-mute')).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const api = (window as typeof window & { __turenkiOnline?: { audioDiagnostics?: () => { state: string } } }).__turenkiOnline;
    return api?.audioDiagnostics?.().state ?? 'not-ready';
  })).toBe('not-created');
  await page.keyboard.press('d');
  await expect.poll(() => page.evaluate(() => {
    const api = (window as typeof window & { __turenkiOnline?: { audioDiagnostics?: () => { state: string } } }).__turenkiOnline;
    return api?.audioDiagnostics?.().state ?? 'not-ready';
  })).toBe('running');
  await page.locator('#audio-mute').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('turenkifight.audio.v1') ?? '{}').muted)).toBe(true);
});

test('punch and kick cues flow through the unlocked audio director', async ({ page }) => {
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await page.keyboard.press('f');
  await expect.poll(() => page.evaluate(() => {
    const game = (window as typeof window & { __turenkiGame?: { scene: { getScene: (key: string) => unknown } } }).__turenkiGame;
    const scene = game?.scene.getScene('StationScene') as { audioDiagnostics?: () => { state: string } } | undefined;
    return scene?.audioDiagnostics?.().state ?? 'not-ready';
  })).toBe('running');

  const cues = await page.evaluate(async () => {
    const game = (window as typeof window & { __turenkiGame: { scene: { getScene: (key: string) => unknown } } }).__turenkiGame;
    const scene = game.scene.getScene('StationScene') as {
      playAudioCue: (cue: 'hit' | 'kick') => void;
      audioDiagnostics: () => { cueCounts: Record<string, number> };
    };
    scene.playAudioCue('hit');
    scene.playAudioCue('kick');
    return { counts: scene.audioDiagnostics().cueCounts };
  });
  expect(cues.counts).toMatchObject({ hit: 1, kick: 1 });
});

test('header audio controls stay outside the HUD and leave status readable on short and mobile views', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 360 });
  await enterLocalGame(page, '/');
  await expect(page.locator('#audio-mute')).toBeVisible();
  const native = await page.evaluate(() => {
    const status = document.querySelector<HTMLElement>('#match-status')!;
    const controls = document.querySelector<HTMLElement>('.audio-controls')!;
    return {
      text: status.textContent,
      scrollWidth: status.scrollWidth,
      clientWidth: status.clientWidth,
      outsideHud: !controls.closest('#fight-hud'),
      fontSize: Number.parseFloat(getComputedStyle(controls.querySelector('button')!).fontSize),
    };
  });
  expect(native.text).toMatch(/FILL.*1\/8/i);
  expect(native.scrollWidth).toBeLessThanOrEqual(native.clientWidth);
  expect(native.outsideHud).toBe(true);
  expect(native.fontSize).toBeGreaterThanOrEqual(14);

  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = await page.locator('#match-status').evaluate(element => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }));
  expect(mobile.scrollWidth).toBeLessThanOrEqual(mobile.clientWidth);
});

test('audio controls are tabbable and define no gameplay-key shortcuts', async ({ page }) => {
  await enterLocalGame(page, '/');
  await page.keyboard.press('Tab');
  await expect(page.locator('#audio-mute')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#audio-volume')).toBeFocused();
  // Focus is required to operate the slider; once focus returns to the page,
  // the normal gameplay key still reaches the audio gesture unlock path.
  await page.locator('#game canvas').click({ position: { x: 10, y: 10 } });
  await page.evaluate(() => {
    const game = (window as typeof window & { __turenkiGame?: { scene: { getScene: (key: string) => unknown } } }).__turenkiGame!;
    const scene = game.scene.getScene('StationScene') as { state: { phase: string } };
    scene.state.phase = 'fighting';
  });
  await page.keyboard.down('f');
  await expect.poll(() => page.evaluate(() => {
    const game = (window as typeof window & { __turenkiGame?: { scene: { getScene: (key: string) => unknown } } }).__turenkiGame;
    const scene = game?.scene.getScene('StationScene') as { state?: { fighters?: Array<{ attackMove?: string | null }> } } | undefined;
    return scene?.state?.fighters?.[0]?.attackMove ?? null;
  })).toBe('punch');
  await page.keyboard.up('f');
  await expect.poll(() => page.evaluate(() => {
    const game = (window as typeof window & { __turenkiGame?: { scene: { getScene: (key: string) => unknown } } }).__turenkiGame;
    const scene = game?.scene.getScene('StationScene') as { audioDiagnostics?: () => { state: string } } | undefined;
    return scene?.audioDiagnostics?.().state ?? 'not-ready';
  })).toBe('running');
});


test('local music level follows lobby and fight without restarting the loop', async ({ page }) => {
  await enterLocalGame(page, '/');
  const musicScene = () => page.evaluate(() => {
    const game = (window as typeof window & { __turenkiGame?: { scene: { getScene: (key: string) => unknown } } }).__turenkiGame;
    const scene = game?.scene.getScene('StationScene') as { audio?: { director: { musicScene: string; contextState: string } } } | undefined;
    const director = scene?.audio?.director;
    return director?.contextState === 'running' ? director.musicScene : 'not-ready';
  });
  await page.keyboard.press('Shift');
  await expect.poll(musicScene).toBe('lobby');
  await page.locator('#all-bots-match').click();
  await expect.poll(musicScene).toBe('fight');
});

test('the development sound board plays every cue without audio errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' || /TurenkiFight audio/.test(message.text())) errors.push(message.text()); });
  await page.goto('/sounds.html');
  await expect(page.locator('#audio-mute')).toBeVisible();
  const buttons = page.locator('#sounds button[data-sound]');
  await expect(page.locator('[data-sound="body-land"]')).toBeVisible();
  // Every song is listed by its name, so it can be auditioned and culled.
  await expect(page.locator('#sounds button[data-song]')).toHaveText([
    'Asemalaituri', 'Mopokuja', 'Torikahakka', 'Hiidenjoen humppa', 'Sokeritehtaan yövuoro', 'Kalpalinnan rinne',
    'Meskun shuffle', 'Välituntiryntäys', 'Työväentalon tango', 'Pomon jyrä',
  ]);
  await page.locator('[data-song="mesku"]').click();
  await expect(page.locator('#song-playing')).toContainText('Meskun shuffle');
  for (let index = 0; index < await buttons.count(); index++) await buttons.nth(index).click();
  expect(errors).toEqual([]);
});

test('a hidden tab suspends the audio and returns without a queued burst, mute kept', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (/TurenkiFight audio/.test(message.text())) errors.push(message.text()); });
  await enterLocalGame(page, '/');
  const audio = () => page.evaluate(() => {
    const director = (window as any).__turenkiGame.scene.getScene('StationScene').audio.director;
    const context = director['context'] as AudioContext | null;
    return { state: director.contextState as string, voices: director.activeVoiceCount as number,
      time: context?.currentTime ?? 0, master: (director['masterBus'] as GainNode | null)?.gain.value ?? -1,
      song: director.musicSong as string, muted: director.settings.muted as boolean };
  });
  // Headless pages are always visible; this is the state and the event a hidden tab gives.
  const turn = (state: 'hidden' | 'visible') => page.evaluate(value => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => value === 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
  await page.locator('#all-bots-match').click();
  await expect.poll(async () => (await audio()).state).toBe('running');
  await expect.poll(async () => (await audio()).master).toBeGreaterThan(0.5);
  const { song } = await audio();

  await turn('hidden');
  await expect.poll(async () => (await audio()).state).toBe('suspended');
  const frozen = await audio();
  await page.evaluate(() => {
    const director = (window as any).__turenkiGame.scene.getScene('StationScene').audio.director;
    for (const cue of ['hit', 'kick', 'ko', 'victory']) director.playCue(cue);
  });
  expect(await audio()).toMatchObject({ state: 'suspended', voices: 0, time: frozen.time });

  await turn('visible');
  await expect.poll(async () => (await audio()).state).toBe('running');
  await expect.poll(async () => (await audio()).time).toBeGreaterThan(frozen.time);
  await expect.poll(async () => (await audio()).master).toBeGreaterThan(0.5);
  expect((await audio()).song).toBe(song);

  await page.locator('#audio-mute').click();
  await turn('hidden');
  await expect.poll(async () => (await audio()).state).toBe('suspended');
  await turn('visible');
  await expect.poll(async () => (await audio()).state).toBe('running');
  const after = await audio();
  expect(after.muted).toBe(true);
  // The clock runs again; the muted level has to stay down.
  await expect.poll(async () => (await audio()).time).toBeGreaterThan(after.time + 0.2);
  expect((await audio()).master).toBeLessThan(0.01);
  expect(errors).toEqual([]);
});

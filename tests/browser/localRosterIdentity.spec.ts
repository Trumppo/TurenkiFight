import { expect, test } from '@playwright/test';
import { enterLocalGame } from './titleFlow';

test('local host can only start a full roster of ready players; editing identity revokes readiness', async ({ page }) => {
  await enterLocalGame(page);
  await page.locator('#player-count').selectOption('2');
  const host = page.locator('[data-player="P1"]');
  const guest = page.locator('[data-player="P2"]');
  const ready = host.locator('.hud-ready');
  const start = page.locator('#start-match');
  await ready.click();
  await expect(start).toBeDisabled(); // No opponent occupies slot two.
  await guest.locator('.hud-slot-action').click();
  await expect(guest.locator('.hud-ready')).toBeDisabled();
  await expect(guest.locator('.hud-ready')).toHaveAttribute('aria-pressed', 'true');
  await expect(ready).toHaveAttribute('aria-pressed', 'false'); // New roster.
  await ready.click();
  await expect(start).toBeEnabled();
  await host.locator('.hud-character-select').selectOption('P3');
  await expect(ready).toHaveAttribute('aria-pressed', 'false');
  await ready.click();
  await host.locator('.hud-alias').fill('Make');
  await expect(ready).toHaveAttribute('aria-pressed', 'false');
  await expect(start).toBeDisabled();
  await page.locator('#game canvas').focus();
  await page.keyboard.down('Enter');
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.keyboard.up('Enter');
  await expect(ready).toBeVisible();
  await ready.click();
  await start.click();
  await expect(host.locator('.hud-name')).toHaveText('Make · P1');
  await expect(host.locator('.hud-alias')).toBeHidden();
});

test('local fighters use distinct silhouettes, action poses and a consistent foot anchor', async ({ page }) => {
  await enterLocalGame(page);
  await page.waitForFunction(() => (window as any).__turenkiGame?.scene.getScene('StationScene')?.fighterSprites?.has('P1'));
  const poses = ['idle','walk','depth','punch','kick','jump','jumpkick','hit','ko','respawn'];
  const result = await page.evaluate(poses => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    function mask(id: string, pose: string, frame: number) {
      const key = `local-fighter-${id}-${pose}-${frame}`;
      if (!scene.textures.exists(key)) throw Error('Missing local pose ' + key);
      const canvas = scene.textures.get(key).getSourceImage() as HTMLCanvasElement;
      if (canvas.width !== 88 || canvas.height !== 112) throw Error('Unexpected image size: ' + key);
      const pixels = canvas.getContext('2d')!.getImageData(0,0,88,112).data;
      let hash = 2166136261, occupied = 0;
      for (let n=3; n<pixels.length; n+=4) { const bit = Number(pixels[n]>=128); hash = Math.imul(hash ^ bit,16777619); occupied += bit; }
      if (!occupied) throw Error('Invisible pose ' + key);
      return hash;
    }
    const ids = Array.from({length:8},(_,i) => 'P'+(i+1));
    for (const id of ids) for (const pose of poses) for (let f=0; f<4; f++) mask(id,pose,f);
    const sprite = scene.fighterSprites.get('P1');
    return { silhouettes: ids.map(id=>mask(id,'idle',0)), moves: ids.map(id=>new Set(['idle','punch','kick','ko'].map(p=>mask(id,p,2))).size),
      anchor:[sprite.originX,sprite.originY], size:[sprite.displayWidth,sprite.displayHeight], current:sprite.texture.key };
  }, poses);
  expect(new Set(result.silhouettes).size).toBe(8);
  expect(result.moves).toEqual(Array(8).fill(4));
  // P1 has a PNG sheet: a 160x112 cell, one texel per render pixel, feet on row 108.
  expect(result.anchor).toEqual([0.5, 108 / 112]);
  expect(result.size[0]).toBeCloseTo(96);
  expect(result.size[1]).toBeCloseTo(67.2);
  expect(result.current).toMatch(/^sheet-fighter-P1-idle-/);
});

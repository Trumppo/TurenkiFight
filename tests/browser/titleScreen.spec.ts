import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

// TITLE-SCREEN-POLISH: the start screen with its dusk train, fighters and spark (titleScreen.ts).
// LAYOUT_SIZES includes the short landscape viewports where the menu reaches lowest.
const LAYOUT_SIZES = [
  { name: '640x360', width: 640, height: 360 },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '390x844', width: 390, height: 844 },
  { name: '1200x600', width: 1200, height: 600 },
  { name: '1280x600', width: 1280, height: 600 },
  { name: '1280x650', width: 1280, height: 650 },
  { name: '1536x730', width: 1536, height: 730 },
  { name: '844x390', width: 844, height: 390 },
] as const;
// Review screenshots: the three sizes of the first review, and the 1536x730 landscape.
const SCREENSHOT_SIZES = [
  { name: '640x360', width: 640, height: 360, scale: 2 },
  { name: '1280x720', width: 1280, height: 720, scale: 1 },
  { name: '390x844', width: 390, height: 844, scale: 2 },
  { name: '1536x730', width: 1536, height: 730, scale: 1 },
] as const;

/** Animations still running on the start screen (CSS animations, pseudo-elements included). */
const runningAnimations = (page: Page): Promise<number> => page.evaluate(() => document.getAnimations()
  .filter(animation => animation.playState === 'running'
    && (animation.effect as KeyframeEffect | null)?.target?.closest?.('#onboarding')).length);

test.describe('start screen menu', () => {
  test.use({ viewport: { width: 640, height: 360 } });

  test('mouse, keyboard and pad reach LOCAL and ONLINE, and LOCAL starts the lobby', async ({ page }) => {
    await page.addInitScript(() => {
      const buttons = Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 }));
      const pad = { index: 0, id: 'QA virtual pad', connected: true, mapping: 'standard', axes: [], buttons, timestamp: 0 };
      Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
      (window as typeof window & { __qaMenuButtons?: typeof buttons }).__qaMenuButtons = buttons;
    });
    await page.goto('/');
    const onboarding = page.locator('#onboarding');
    await expect(onboarding).toHaveAttribute('data-screen', 'menu');

    // Keyboard: focus starts on LOCAL, Tab reaches ONLINE, Enter opens the online menu.
    await expect(page.locator('[data-route="local"]')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('[data-route="online"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(onboarding).toHaveAttribute('data-screen', 'online');
    await page.locator('[data-route="back"]').click();
    await expect(onboarding).toHaveAttribute('data-screen', 'menu');

    // Pad: BACK left focus on ONLINE; D-pad up moves to LOCAL, D-pad down returns to ONLINE, confirm opens it.
    const setButton = (index: number, pressed: boolean) => page.evaluate(async ({ index, pressed }) => {
      const buttons = (window as typeof window & { __qaMenuButtons: { pressed: boolean; value: number }[] }).__qaMenuButtons;
      buttons[index].pressed = pressed;
      buttons[index].value = Number(pressed);
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }, { index, pressed });
    await setButton(12, true);
    await setButton(12, false);
    await expect(page.locator('[data-route="local"]')).toBeFocused();
    await setButton(13, true);
    await setButton(13, false);
    await expect(page.locator('[data-route="online"]')).toBeFocused();
    await setButton(0, true);
    await setButton(0, false);
    await expect(onboarding).toHaveAttribute('data-screen', 'online');
    await page.locator('[data-route="back"]').click();
    await expect(onboarding).toHaveAttribute('data-screen', 'menu');

    // Mouse: LOCAL starts the playable lobby.
    await page.locator('[data-route="local"]').click();
    await expect(page.locator('#game canvas')).toBeVisible();
    await expect(page.locator('#player-hud .is-lobby-slot').first()).toBeVisible({ timeout: 20_000 });
  });
});

for (const size of LAYOUT_SIZES) {
  test.describe(`start screen at ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test('the decoration covers neither the title nor a button, and nothing scrolls', async ({ page }) => {
      await page.goto('/');
      await expect(page.locator('#onboarding')).toHaveAttribute('data-screen', 'menu');
      await expect(page.locator('.start-train')).toBeAttached();

      const layout = await page.evaluate(() => {
        const rect = (selector: string) => {
          const element = document.querySelector(selector);
          if (!element) throw new Error(`missing ${selector}`);
          return element.getBoundingClientRect();
        };
        const onboarding = document.getElementById('onboarding')!;
        const buttons = Array.from(document.querySelectorAll('#main-menu [data-route]'), element => element.getBoundingClientRect());
        return {
          width: window.innerWidth,
          height: window.innerHeight,
          fits: onboarding.scrollHeight <= onboarding.clientHeight + 1 && onboarding.scrollWidth <= onboarding.clientWidth + 1,
          titleBox: rect('.onboarding-title'),
          buttonBoxes: buttons,
          train: rect('.start-train'),
          fighters: [rect('.start-fighter-left'), rect('.start-fighter-right')],
          rails: rect('.start-rails'),
          // The box grows with rotation and scale, so its centre (fixed) is used, not its height.
          sparkCentreY: rect('.start-spark').top + rect('.start-spark').height / 2,
          sparkSize: parseFloat(getComputedStyle(document.querySelector('.start-spark')!).width),
        };
      });

      expect(layout.fits, 'the start screen scrolls').toBe(true);
      const textBottom = Math.max(layout.titleBox.bottom, ...layout.buttonBoxes.map(box => box.bottom));
      expect(layout.titleBox.top).toBeGreaterThanOrEqual(0);
      expect(textBottom).toBeLessThanOrEqual(layout.height);
      // The scenery sits entirely below the title and the buttons, so no motion can cover them.
      expect(layout.train.top, 'train overlaps the menu').toBeGreaterThanOrEqual(textBottom);
      expect(layout.rails.top, 'rails overlap the menu').toBeGreaterThanOrEqual(textBottom);
      for (const fighter of layout.fighters) {
        expect(fighter.top, 'a fighter overlaps the menu').toBeGreaterThanOrEqual(textBottom);
        expect(fighter.right - fighter.left, 'a fighter is wider than the screen').toBeLessThanOrEqual(layout.width);
      }
      // The spark is centred on its box, which does not move with its rotation or scale. Its rays
      // reach about 0.55 of the box at the largest scale, so 0.6 of the box is the margin used here.
      expect(layout.sparkCentreY - 0.6 * layout.sparkSize, 'the clash spark overlaps the menu').toBeGreaterThanOrEqual(textBottom);

      // Every button is still the element under its own centre, so the pointer reaches it.
      for (const route of ['local', 'online']) {
        const hit = await page.locator(`#main-menu [data-route="${route}"]`).evaluate(element => {
          const box = element.getBoundingClientRect();
          const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          return Boolean(top && (element === top || element.contains(top)));
        });
        expect(hit, `${route} is covered`).toBe(true);
      }
    });
  });
}

test.describe('start screen with reduced motion', () => {
  test.use({ viewport: { width: 640, height: 360 }, reducedMotion: 'reduce' });

  test('shows one still frame: no animation, train on its rails, fighters at idle frame 0', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('[data-route="local"]')).toBeFocused();
    expect(await runningAnimations(page)).toBe(0);

    const frame = await page.evaluate(() => {
      const train = document.querySelector<HTMLElement>('.start-train')!;
      const fighter = document.querySelector<HTMLElement>('.start-fighter-left')!;
      const onboarding = document.getElementById('onboarding')!;
      return {
        trainAnimation: getComputedStyle(train).animationName,
        trainLeft: train.getBoundingClientRect().left,
        width: onboarding.clientWidth,
        fighterFrame: getComputedStyle(fighter).backgroundPositionX,
        fighterAnimation: getComputedStyle(fighter).animationName,
        spark: getComputedStyle(document.querySelector<HTMLElement>('.start-spark')!).display,
        embers: getComputedStyle(document.querySelector<HTMLElement>('.start-ember')!).display,
      };
    });
    expect(frame.trainAnimation).toBe('none');
    expect(Math.abs(frame.trainLeft - 0.3 * frame.width)).toBeLessThan(2);
    expect(frame.fighterAnimation).toBe('none');
    expect(frame.fighterFrame).toBe('0px');
    expect(frame.spark).toBe('none');
    expect(frame.embers).toBe('none');
  });
});

// Writes the three review screenshots only when TITLE_SHOT_DIR is set; the normal run writes nothing.
test('write the review screenshots of the start screen', async ({ browser }) => {
  const dir = process.env.TITLE_SHOT_DIR;
  test.skip(!dir, 'set TITLE_SHOT_DIR to write the screenshots');
  mkdirSync(dir!, { recursive: true });
  // 7.7 s: the train is on the rails, the embers are falling and the spark is in its first frames.
  const MOMENT_MS = 7700;
  for (const size of SCREENSHOT_SIZES) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale });
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.locator('#onboarding')).toHaveAttribute('data-screen', 'menu');
    await expect.poll(() => runningAnimations(page)).toBeGreaterThan(0);
    await page.evaluate((time: number) => {
      for (const animation of document.getAnimations()) {
        if (!(animation.effect as KeyframeEffect | null)?.target?.closest?.('#onboarding')) continue;
        animation.pause();
        animation.currentTime = time;
      }
    }, MOMENT_MS);
    await page.screenshot({ path: join(dir!, `final-${size.name}.png`) });
    await context.close();
  }
});

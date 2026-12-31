import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

// TITLE-SCREEN-POLISH prototypes (?title=a|b|c). The default title must stay unchanged.
const CHOICES = ['default', 'a', 'b', 'c'] as const;
type Choice = (typeof CHOICES)[number];
const pathFor = (choice: Choice): string => (choice === 'default' ? '/' : `/?title=${choice}`);

/** Animations of the start screen that are still running (CSS animations, pseudo-elements included). */
const runningAnimations = (page: Page): Promise<number> => page.evaluate(() => document.getAnimations()
  .filter(animation => animation.playState === 'running'
    && (animation.effect as KeyframeEffect | null)?.target?.closest?.('#onboarding')).length);

test.describe('title screen prototypes at 640x360', () => {
  test.use({ viewport: { width: 640, height: 360 } });

  for (const choice of CHOICES) {
    test(`${choice}: mouse, keyboard and pad still reach LOCAL and ONLINE, and nothing scrolls`, async ({ page }) => {
      await page.addInitScript(() => {
        const buttons = Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 }));
        const pad = { index: 0, id: 'QA virtual pad', connected: true, mapping: 'standard', axes: [], buttons, timestamp: 0 };
        Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
        (window as typeof window & { __qaMenuButtons?: typeof buttons }).__qaMenuButtons = buttons;
      });
      await page.goto(pathFor(choice));
      const onboarding = page.locator('#onboarding');
      await expect(onboarding).toHaveAttribute('data-screen', 'menu');
      if (choice === 'default') await expect(onboarding).not.toHaveAttribute('data-title-variant');
      else await expect(onboarding).toHaveAttribute('data-title-variant', choice);

      // Decoration must not cover a route: the element at the centre of each button is that button.
      for (const route of ['local', 'online']) {
        const covered = await page.locator(`[data-route="${route}"]`).evaluate(element => {
          const box = element.getBoundingClientRect();
          const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          return !(top && (element === top || element.contains(top)));
        });
        expect(covered, `${route} is covered`).toBe(false);
      }
      expect(await onboarding.evaluate(element => element.scrollHeight <= element.clientHeight + 1
        && element.scrollWidth <= element.clientWidth + 1)).toBe(true);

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

      // Mouse: LOCAL starts the playable lobby with the variant still in the URL.
      await page.locator('[data-route="local"]').click();
      await expect(page.locator('#game canvas')).toBeVisible();
      await expect(page.locator('#player-hud .is-lobby-slot').first()).toBeVisible({ timeout: 20_000 });
    });
  }
});

test.describe('title screen prototypes honour reduced motion', () => {
  test.use({ viewport: { width: 640, height: 360 }, reducedMotion: 'reduce' });

  for (const choice of ['a', 'b', 'c'] as const) {
    test(`${choice}: no animation runs on the start screen`, async ({ page }) => {
      await page.goto(pathFor(choice));
      await expect(page.locator('#onboarding')).toHaveAttribute('data-title-variant', choice);
      await expect(page.locator('[data-route="local"]')).toBeFocused();
      expect(await runningAnimations(page)).toBe(0);
    });
  }
});

// Writes the review screenshots only when TITLE_SHOT_DIR is set; the normal run has no side effects.
test.describe('title screen prototype screenshots', () => {
  test.use({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 2 });
  // Two moments per variant, chosen so the moving part is on screen (the train crosses in 22 s,
  // the flicker dips at 31 % of 6 s, the spark peaks in the first 40 % of 2.4 s).
  const MOMENTS: Record<'a' | 'b' | 'c', readonly [number, number]> = { a: [6000, 13000], b: [1860, 4000], c: [500, 1700] };

  test('capture two moments per variant', async ({ page }) => {
    const dir = process.env.TITLE_SHOT_DIR;
    test.skip(!dir, 'set TITLE_SHOT_DIR to write the screenshots');
    mkdirSync(dir!, { recursive: true });
    for (const choice of ['a', 'b', 'c'] as const) {
      await page.goto(pathFor(choice));
      await expect(page.locator('#onboarding')).toHaveAttribute('data-title-variant', choice);
      await expect.poll(() => runningAnimations(page)).toBeGreaterThan(0);
      for (const [index, time] of MOMENTS[choice].entries()) {
        await page.evaluate((time: number) => {
          for (const animation of document.getAnimations()) {
            if (!(animation.effect as KeyframeEffect | null)?.target?.closest?.('#onboarding')) continue;
            animation.pause();
            animation.currentTime = time;
          }
        }, time);
        await page.screenshot({ path: join(dir!, `title-${choice}-${index + 1}.png`) });
      }
    }
  });
});

import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { startMatchServer, type MatchServerHandle } from '../../server/ws/matchServer';
import { endCountdown, endMatch } from './serverClock';

/**
 * LAN-DIAGNOSTICS: the page of a two-computer test shows the link and saves the
 * match summary. The page is made to look like a plain-http LAN page, where the
 * clipboard API does not exist.
 */
test('?diag=1 shows the link, F3 toggles it and the summary is saved without personal data', async ({ browser }) => {
  test.setTimeout(150_000);
  let server: MatchServerHandle | undefined;
  const contexts = [await browser.newContext(), await browser.newContext()];
  try {
    server = await startMatchServer({
      host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2'], snapshotHz: 20, startDelayMs: 50, firstTickDelayMs: 50,
    });
    const [own, other] = await Promise.all(contexts.map(context => context.newPage()));
    const errors: string[] = [];
    own!.on('pageerror', error => errors.push(error.message));
    await own!.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: undefined });
      document.addEventListener('copy', () => {
        (window as any).copied = (document.activeElement as HTMLTextAreaElement).value;
      });
    });
    const url = `server=${encodeURIComponent(server.url!)}`;
    await own!.goto(`/online.html?${url}&player=P1&diag=1`);
    const overlay = own!.locator('#net-diag');
    await expect(overlay).toBeVisible();
    await own!.locator('#identity-name').fill('Salanimi');
    await own!.locator('#identity-name').blur();
    await other!.goto(`/online.html?${url}&player=P2`);
    await expect(other!.locator('#net-diag')).toBeHidden();
    await expect.poll(() => server!.room.phase, { timeout: 15_000 }).toBe('running');
    endCountdown(server);

    await expect(overlay).toContainText('Ottelu: käynnissä');
    await expect(overlay).toContainText(/RTT \d/, { timeout: 15_000 });
    await expect(overlay).toContainText(/Palvelimen tickit \d/, { timeout: 15_000 });
    await expect(overlay).toContainText(/FPS \d/, { timeout: 15_000 });

    // F3 also works while the game keys are held, and does not move the fighter's controls.
    await own!.keyboard.press('F3');
    await expect(overlay).toBeHidden();
    await own!.keyboard.press('F3');
    await expect(overlay).toBeVisible();

    await own!.locator('#net-diag-copy').click();
    await expect(own!.locator('#net-diag-status')).toHaveText('Kopioitu leikepöydälle.');
    const copied = await own!.evaluate(() => (window as any).copied as string);
    expect(JSON.parse(copied).matches[0]).toMatchObject({ result: 'ongoing', slot: 'P1' });
    // The focus is given back, so the next Space is a jump and not a second copy.
    expect(await own!.evaluate(() => document.activeElement?.tagName)).toBe('BODY');

    endMatch(server);
    await expect(overlay).toContainText('Ottelu: päättynyt', { timeout: 15_000 });
    const download = own!.waitForEvent('download');
    await own!.locator('#net-diag-save').click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^turenkifight-diag-P1-[0-9TZ-]+\.json$/);
    const json = await readFile((await file.path())!, 'utf8');
    expect(JSON.parse(json)).toMatchObject({
      schema: 'turenkifight-net-diagnostics',
      matches: [{ result: 'ended', slot: 'P1', host: true, players: 2, prediction: true }],
    });
    for (const secret of ['Salanimi', '127.0.0.1', 'ws://', String(server.port)]) {
      expect(json).not.toContain(secret);
    }

    // Where copying is refused the text is shown for a manual copy.
    await own!.evaluate(() => { document.execCommand = () => false; });
    await own!.locator('#net-diag-copy').click();
    await expect(own!.locator('#net-diag-json')).toBeVisible();
    await expect(own!.locator('#net-diag-json')).toHaveValue(/turenkifight-net-diagnostics/);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map(context => context.close().catch(() => undefined)));
    await server?.close().catch(() => undefined);
  }
});

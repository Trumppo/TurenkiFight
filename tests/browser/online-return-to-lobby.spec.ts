import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { startLanHost } from '../../server/lan/lanHost';
import { ONLINE_CONNECT_TIMEOUT_MS } from '../../src/game/networking/onlineMatchController';
import type { MatchServerHandle } from '../../server/ws/matchServer';
import type { GameState } from '../../src/game/simulation/types';
import { endMatch } from './serverClock';

/** An evening of matches on two computers without ever reloading a page. */

let output: string;
let server: MatchServerHandle;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  output = await mkdtemp(join(tmpdir(), 'turenki-return-dist-'));
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', output, '--emptyOutDir'], {
    stdio: 'pipe',
  });
  server = await startLanHost(output, { host: '127.0.0.1', port: 0 });
});

test.afterAll(async () => {
  await server?.close();
  if (output) await rm(output, { recursive: true, force: true });
});

const PAGE_LOAD = { timeout: 30_000 };
const LINK = { timeout: ONLINE_CONNECT_TIMEOUT_MS };
const status = (page: Page) => page.locator('#online-status');
const summary = (page: Page) => page.locator('#online-lobby-summary');

async function openRoomForm(page: Page, action: 'CREATE ROOM' | 'JOIN ROOM'): Promise<void> {
  await page.goto(`http://127.0.0.1:${server.port}/`);
  await page.getByRole('button', { name: 'ONLINE' }).click();
  await page.getByRole('link', { name: action }).click();
  await expect(page.locator('#online-setup')).toBeVisible();
  await expect(page.locator('#room-code')).toBeHidden(PAGE_LOAD);
  // Gone if the page is ever loaded again.
  await page.evaluate(() => { (window as unknown as { loadedOnce: boolean }).loadedOnce = true; });
}

async function expectSamePage(...pages: Page[]): Promise<void> {
  for (const page of pages) {
    expect(await page.evaluate(() => (window as unknown as { loadedOnce?: boolean }).loadedOnce)).toBe(true);
  }
}

/** A pad whose buttons the test holds down. */
async function addPad(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
    const pad = { index: 0, id: 'test pad', connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons, timestamp: 0 };
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
    (window as unknown as { padButton(index: number, down: boolean): void }).padButton = (index, down) => {
      buttons[index]!.pressed = down;
    };
  });
}

async function pressPad(page: Page, index: number): Promise<void> {
  const set = (down: boolean) => page.evaluate(([i, d]) =>
    (window as unknown as { padButton(index: number, down: boolean): void }).padButton(i as number, d as boolean),
  [index, down] as const);
  // The page polls the pad once a frame, so wait for frames, not for time.
  const frames = () => page.evaluate(() => new Promise<void>(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }));
  await set(true);
  await frames();
  await set(false);
  await frames();
}

async function finishMatch(...pages: Page[]): Promise<void> {
  for (const page of pages) await expect(status(page)).toHaveAttribute('data-state', 'running', LINK);
  endMatch(server);
  for (const page of pages) {
    await expect(status(page)).toHaveAttribute('data-state', 'ended', LINK);
    await expect(page.locator('#online-result')).toBeVisible();
  }
}

async function readyAndStart(host: Page, ...guests: Page[]): Promise<void> {
  for (const page of [host, ...guests]) await page.click('#online-ready');
  await host.click('#online-host-start');
}

test('two browsers play several matches in a row and recover without a reload', async ({ browser }) => {
  test.setTimeout(180_000);
  const contexts = [await browser.newContext(), await browser.newContext()];
  const [host, guest] = await Promise.all(contexts.map(context => context.newPage())) as [Page, Page];
  const errors: string[] = [];
  for (const page of [host, guest]) page.on('pageerror', error => errors.push(error.message));
  try {
    await addPad(host);
    await openRoomForm(host, 'CREATE ROOM');
    await host.selectOption('#room-player-count', '2');
    await host.click('#online-connect');
    await expect(status(host)).toHaveAttribute('data-state', 'joined', LINK);
    await openRoomForm(guest, 'JOIN ROOM');
    await guest.fill('#identity-name', 'Liisa');
    await guest.selectOption('#identity-look', 'P7');
    await guest.click('#online-connect');
    await expect(status(guest)).toHaveAttribute('data-state', 'joined', LINK);

    // Match 1, then PLAY AGAIN.
    await readyAndStart(host, guest);
    await finishMatch(host, guest);
    await expect(host.getByRole('button', { name: 'PELAA UUDESTAAN' })).toBeVisible();
    await expect(host.getByRole('button', { name: 'TAKAISIN AULAAN' })).toBeVisible();
    await expect(guest.getByRole('button', { name: 'TAKAISIN AULAAN' })).toBeHidden();
    await expect(guest.locator('#online-result-next')).toContainText('room creator');
    await host.click('#online-rematch');

    // Match 2, then the host takes everyone back.
    await finishMatch(host, guest);
    await host.click('#online-to-lobby');
    for (const page of [host, guest]) {
      await expect(status(page)).toHaveAttribute('data-state', 'joined', LINK);
      await expect(page.locator('#online-result')).toBeHidden();
      await expect(page.locator('#online-lobby-roster')).toContainText('Liisa', LINK);
      await expect(page.locator('#online-lobby-roster')).toContainText('HOODED STUDENT');
    }
    await expect(summary(guest)).toContainText('2/2 JOINED · 0 READY');
    await expect(guest.locator('#online-lobby-wait')).toContainText('press READY');
    await expect(guest.locator('#online-lobby-config')).toBeHidden();
    await host.selectOption('#lobby-mode', 'deathmatch');
    await host.selectOption('#lobby-arena', 'mesku');
    await host.selectOption('#lobby-player-count', '4');
    await host.selectOption('#online-lobby-bots', '2');
    await expect(summary(guest)).toContainText('DEATHMATCH · MESKU · 2 MIN · 4/4 JOINED', LINK);
    await expect(summary(guest)).toContainText('2 BOTS');
    await guest.click('#online-ready');
    await expect(guest.locator('#online-lobby-wait')).toContainText('Waiting for', LINK);

    // Match 3 under the new rules, then back to the lobby from the keyboard.
    await readyAndStart(host);
    await finishMatch(host, guest);
    expect(server.room.snapshot().state.mode).toBe('deathmatch');
    await host.keyboard.press('Escape');
    for (const page of [host, guest]) await expect(status(page)).toHaveAttribute('data-state', 'joined', LINK);

    // Match 4 started with the pad alone, then PLAY AGAIN from the keyboard.
    await guest.click('#online-ready');
    await pressPad(host, 9); // READY
    await expect(summary(host)).toContainText('4 READY', LINK);
    await pressPad(host, 9); // HOST START
    await finishMatch(host, guest);
    await host.keyboard.press('Enter');

    // Match 5, then the pad's Back button returns to the lobby.
    await finishMatch(host, guest);
    await pressPad(host, 8);
    for (const page of [host, guest]) await expect(status(page)).toHaveAttribute('data-state', 'joined', LINK);
    await expectSamePage(host, guest);

    // A guest who leaves comes back with the join button.
    await guest.click('#online-leave');
    await guest.click('#online-connect');
    await expect(status(guest)).toHaveAttribute('data-state', 'joined', LINK);
    await expect(summary(host)).toContainText('4/4 JOINED', LINK);

    // The creator leaves: both continue with their one button.
    await host.click('#online-leave');
    await expect(status(guest)).toHaveAttribute('data-state', 'closed', LINK);
    await host.click('#online-connect');
    await expect(status(host)).toHaveAttribute('data-state', 'joined', LINK);
    await guest.click('#online-connect');
    await expect(status(guest)).toHaveAttribute('data-state', 'joined', LINK);

    // The server is restarted on the same address.
    const port = server.port;
    await server.close();
    for (const page of [host, guest]) await expect(status(page)).toHaveAttribute('data-state', 'closed', LINK);
    await guest.click('#online-connect');
    await expect(status(guest)).toHaveAttribute('data-state', 'error', LINK);
    server = await startLanHost(output, { host: '127.0.0.1', port });
    await host.click('#online-connect');
    await expect(status(host)).toHaveAttribute('data-state', 'joined', LINK);
    await guest.click('#online-connect');
    await expect(status(guest)).toHaveAttribute('data-state', 'joined', LINK);
    await expectSamePage(host, guest);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});

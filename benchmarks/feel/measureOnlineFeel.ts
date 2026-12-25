/**
 * How the own fighter feels online, before and after ONLINE-FEEL-N8, on ONE
 * machine: the real match server, a local TCP proxy adding delay and jitter,
 * and the real page in headless Chromium. Not a network measurement.
 *
 *   PLAYWRIGHT_PORT=4731 npx vite-node benchmarks/feel/measureOnlineFeel.ts
 *
 * "before" is `?predict=off&lead=fixed` with `--input-hold=0`. P2 is a client
 * without a page, so only one browser page is drawn. `fps` tells how well the
 * machine kept up; compare rows of the same run only.
 */
import { chromium, type Page } from '@playwright/test';
import { createServer } from 'vite';
import { startMatchServer } from '../../server/ws/matchServer';
import { OnlineMatchController } from '../../src/game/networking/onlineMatchController';
import { startDelayProxy, STALL_EVERY_MS } from '../../tests/browser/delayProxy';
import type { GameState } from '../../src/game/simulation/types';

const PORT = Number(process.env.PLAYWRIGHT_PORT ?? 4731);
/** One-way delay, jitter and the length of a periodic stall, in milliseconds. */
const SCENARIOS = [[0, 0, 0], [20, 10, 0], [40, 20, 0], [75, 30, 0], [20, 10, 150]] as const;
const TRIALS = 20;
const LEGS = 6;
const LEG_MS = 1200;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const percentile = (values: number[], p: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? NaN;
};

// Page code is passed as text, so no transpiler helper ends up inside it.
const press = (type: 'keydown' | 'keyup', code: string) =>
  `window.dispatchEvent(new KeyboardEvent('${type}', { code: '${code}' }))`;
const OWN_X = `window.__turenkiOnline.renderedFighters().find(f => f.id === 'P1').x`;

/** Milliseconds from a key press to the first frame that draws the fighter elsewhere. */
const response = (page: Page, code: string): Promise<number> => page.evaluate(`new Promise(resolve => {
  const from = ${OWN_X};
  const start = performance.now();
  ${press('keydown', code)};
  const frame = () => {
    const waited = performance.now() - start;
    if (${OWN_X} !== from || waited > 2000) resolve(waited);
    else requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})`);

/** The drawn x of every frame while a key is held, and a second after. */
const walk = (page: Page, code: string): Promise<number[]> => page.evaluate(`new Promise(resolve => {
  const xs = [];
  const start = performance.now();
  let held = true;
  ${press('keydown', code)};
  const frame = () => {
    const passed = performance.now() - start;
    if (held && passed >= ${LEG_MS}) { held = false; ${press('keyup', code)}; }
    xs.push(${OWN_X});
    if (passed < ${LEG_MS + 900}) requestAnimationFrame(frame);
    else resolve(xs);
  };
  requestAnimationFrame(frame);
})`);

async function main(): Promise<void> {
  const vite = await createServer({ server: { host: '127.0.0.1', port: PORT, strictPort: true }, logLevel: 'error' });
  await vite.listen();
  const browser = await chromium.launch();
  const rows: Record<string, string | number>[] = [];
  try {
    for (const [oneWay, jitter, stall] of SCENARIOS) {
      for (const variant of ['before', 'after'] as const) {
        const server = await startMatchServer({
          host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2'], snapshotHz: 20,
          startDelayMs: 100, firstTickDelayMs: 100, inputHoldTicks: variant === 'before' ? 0 : undefined,
        });
        const proxy = await startDelayProxy(server.port, oneWay, jitter, stall);
        const context = await browser.newContext();
        const other = new OnlineMatchController();
        try {
          const own = await context.newPage();
          const off = variant === 'before' ? '&predict=off&lead=fixed' : '';
          await own.goto(`http://127.0.0.1:${PORT}/online.html?server=ws://127.0.0.1:${proxy.port}&player=P1${off}`);
          await own.waitForFunction(`window.__turenkiOnline?.state === 'joined'`);
          other.connect({ url: `ws://127.0.0.1:${server.port}`, playerId: 'P2' });
          const state = () => (server.room as unknown as { state: GameState }).state;
          while (server.room.phase !== 'running') await sleep(50);
          // Nothing to pick up on the way, and no countdown to sit through.
          state().itemsOff = true;
          delete state().objects;
          state().countdownTicks = 1;
          await own.waitForFunction(`window.__turenkiOnline.latestSnapshot()?.phase === 'fighting'`);
          await sleep(2000);
          const rtt = await own.evaluate(`window.__turenkiOnline.rttMs`) as number;

          const serverX = () => state().fighters.find(fighter => fighter.id === 'P1')!.x;
          let ticks: number[] | null = null;
          const room = server.room;
          const stepOnce = room.stepOnce.bind(room);
          room.stepOnce = () => { const result = stepOnce(); ticks?.push(serverX()); return result; };

          const waits: number[] = [];
          for (let trial = 0; trial < TRIALS; trial += 1) {
            const code = trial % 2 ? 'KeyA' : 'KeyD';
            waits.push(await response(own, code));
            await sleep(150);
            await own.evaluate(press('keyup', code));
            await sleep(600);
          }

          let serverStill = 0;
          let serverMoving = 0;
          let travelled = 0;
          let backwards = 0;
          let frozen = 0;
          let frames = 0;
          let largest = 0;
          const settled: number[] = [];
          let samples = 0;
          for (let leg = 0; leg < LEGS; leg += 1) {
            const code = leg % 2 ? 'KeyA' : 'KeyD';
            const sign = leg % 2 ? -1 : 1;
            ticks = [];
            const xs = await walk(own, code);
            const moves = (values: number[]) => values.slice(1).map((x, i) => (x - values[i]!) * sign);
            const inside = (deltas: number[]) => {
              const first = deltas.findIndex(delta => delta > 0);
              const last = deltas.length - 1 - [...deltas].reverse().findIndex(delta => delta > 0);
              return first < 0 ? [] : deltas.slice(first, last + 1);
            };
            const onServer = inside(moves(ticks));
            serverStill += onServer.filter(delta => delta <= 0).length;
            serverMoving += onServer.length;
            travelled += Math.abs(ticks.at(-1)! - ticks[0]!);
            samples += xs.length;
            const drawn = moves(xs);
            backwards += drawn.filter(delta => delta < 0).length;
            const span = inside(drawn);
            frozen += span.filter(delta => delta === 0).length;
            frames += span.length;
            largest = Math.max(largest, ...drawn.map(Math.abs));
            settled.push(Math.abs(xs.at(-1)! - Math.round(serverX())));
          }
          const row = {
            'added one-way ms': `${oneWay}+0..${jitter}${stall ? `, ${stall} stall/${STALL_EVERY_MS}` : ''}`,
            variant,
            'RTT ms': Math.round(rtt),
            'key->drawn p50 ms': Math.round(percentile(waits, 0.5)),
            'p95': Math.round(percentile(waits, 0.95)),
            'server still ticks %': serverMoving ? Math.round((serverStill / serverMoving) * 100) : 100,
            'px/leg': Math.round(travelled / LEGS),
            'drawn frozen %': frames ? Math.round((frozen / frames) * 100) : 100,
            'backwards frames': backwards,
            'largest step px': largest,
            'settled error px': Math.max(...settled),
            fps: Math.round(samples / LEGS / ((LEG_MS + 900) / 1000)),
          };
          rows.push(row);
          process.stdout.write(`${JSON.stringify(row)}\n`);
        } finally {
          other.disconnect();
          await context.close();
          proxy.close();
          await server.close();
        }
      }
    }
  } finally {
    await browser.close();
    await vite.close();
  }
  console.table(rows);
}

await main().catch(error => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});

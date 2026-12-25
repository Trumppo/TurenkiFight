// Writes every candidate of audio-lab.html as a WAV file into artifacts/audio-candidates/.
// Run from the repository root: node scripts/audio/exportCandidates.mjs
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const port = Number(process.env.PLAYWRIGHT_PORT ?? 4741);
const out = resolve('artifacts/audio-candidates');
await mkdir(out, { recursive: true });

const server = await createServer({ server: { host: '127.0.0.1', port, strictPort: true } });
await server.listen();
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/audio-lab.html`);
  await page.waitForFunction(() => document.body.dataset.ready === 'true');
  const ids = await page.evaluate(() => window.__audioLab.ids);
  const jobs = ids.flatMap(id => [[id, false], ...(id.endsWith('-a') ? [[id, true]] : [])]);
  for (const [id, atGameLevel] of jobs) {
    const clip = await page.evaluate(([name, raw]) => window.__audioLab.wav(name, raw), [id, atGameLevel]);
    const file = `${id}${atGameLevel ? '-pelin-taso' : ''}.wav`;
    await writeFile(resolve(out, file), Buffer.from(clip.base64, 'base64'));
    console.log(`${file.padEnd(30)} ${clip.seconds.toFixed(2)} s  peak ${(20 * Math.log10(clip.peak)).toFixed(1)} dBFS`);
  }
} finally {
  await browser.close();
  await server.close();
}

import { mkdir, writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';

/** The rendered backbuffer itself, so no overlay or page layout gets into the picture. */
export async function shot(page: Page, hook: 'local' | 'online', folder: string, name: string): Promise<void> {
  const data = await page.evaluate(kind => new Promise<string>(resolve => {
    const game = kind === 'local' ? (window as any).__turenkiGame : (window as any).__turenkiOnlineScene.game;
    game.renderer.snapshot((image: HTMLImageElement) => resolve(image.src));
  }), hook);
  await mkdir(`artifacts/${folder}`, { recursive: true });
  await writeFile(`artifacts/${folder}/${hook}-${name}.png`, Buffer.from(data.split(',')[1]!, 'base64'));
}

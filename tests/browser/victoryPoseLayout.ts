import type { Page } from '@playwright/test';

/**
 * The text lines of a result card that the victory pose's box covers, and the
 * card's vertical overflow. Read in the page, on the layout as it is now.
 */
export async function coveredTextLines(page: Page, cardId: string): Promise<{ covered: string[]; overflowY: number }> {
  return page.evaluate((id: string) => {
    const panel = document.getElementById(id)!;
    const pose = document.getElementById('victory-pose');
    const poseBox = pose && !pose.hidden ? pose.getBoundingClientRect() : null;
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
    const covered: string[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim() || !poseBox) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const line of Array.from(range.getClientRects())) {
        const overlapX = Math.min(line.right, poseBox.right) - Math.max(line.left, poseBox.left);
        const overlapY = Math.min(line.bottom, poseBox.bottom) - Math.max(line.top, poseBox.top);
        if (overlapX > 1 && overlapY > 1) covered.push(node.textContent.trim());
      }
    }
    return { covered, overflowY: panel.scrollHeight - panel.clientHeight };
  }, cardId);
}

/**
 * Collects the "ResizeObserver loop" error events from now on, in
 * `window.__resizeObserverErrors`. A refit that changes the size it observes
 * during the observer callback raises them; the refit runs in a frame instead.
 */
export async function recordResizeObserverErrors(page: Page): Promise<void> {
  await page.evaluate(() => {
    const errors: string[] = [];
    (window as unknown as { __resizeObserverErrors: string[] }).__resizeObserverErrors = errors;
    window.addEventListener('error', event => {
      if (/ResizeObserver/.test(event.message)) errors.push(event.message);
    });
  });
}

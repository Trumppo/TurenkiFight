/**
 * The victory pose on the local result card: the winner of a decided match
 * strikes a short sequence of poses, cut from frames the fighter already has.
 * Presentation only; the result and the ranking are not changed.
 */

/** Time each pose frame is held while the pose plays. */
export const VICTORY_POSE_STEP_MS = 140;

/**
 * The single winner a pose is shown for. A draw has none, and a wave the
 * enemies win has none; a tie for first is a draw. `side` is the series side of
 * the match (`matchWinnerSide`), which the enemies' wave win marks.
 */
export function victoryPoseWinner(
  ranking: { readonly draw: boolean; readonly winners: readonly string[] },
  side: string | null,
): string | null {
  if (ranking.draw || ranking.winners.length !== 1 || side === null || side === 'enemies') return null;
  return ranking.winners[0] ?? null;
}

/**
 * The result card's pose image. `show` starts at the first frame; `advance`
 * moves on one frame and holds the last; `showLast` jumps to the final pose.
 */
export class VictoryPoseView {
  private readonly image: HTMLImageElement;
  private frames: readonly string[] = [];
  private index = 0;

  /** The image is placed before `before` in the card and starts hidden. */
  constructor(panel: HTMLElement, before: Element | null) {
    this.image = document.createElement('img');
    this.image.id = 'victory-pose';
    this.image.className = 'victory-pose';
    this.image.alt = '';
    this.image.hidden = true;
    panel.insertBefore(this.image, before);
  }

  get frameCount(): number {
    return this.frames.length;
  }

  get isLast(): boolean {
    return this.index >= this.frames.length - 1;
  }

  show(frames: readonly string[]): void {
    this.frames = frames;
    this.index = 0;
    this.render();
  }

  advance(): void {
    if (this.isLast) return;
    this.index++;
    this.render();
  }

  showLast(): void {
    this.index = Math.max(0, this.frames.length - 1);
    this.render();
  }

  hide(): void {
    this.frames = [];
    this.index = 0;
    this.image.hidden = true;
    this.image.removeAttribute('src');
  }

  private render(): void {
    const url = this.frames[this.index];
    if (!url) {
      this.hide();
      return;
    }
    if (this.image.getAttribute('src') !== url) this.image.src = url;
    this.image.hidden = false;
  }
}

/**
 * The victory pose on the local result card: the winner of a decided match
 * strikes a short sequence of poses, cut from frames the fighter already has.
 * Presentation only; the result and the ranking are not changed.
 */

/** Time each pose frame is held while the pose plays. */
export const VICTORY_POSE_STEP_MS = 140;

/** Least gap kept between the badge and the winner's name, in CSS pixels. */
const BADGE_GAP_PX = 6;
/** The name is never set smaller than this to make room for the badge. */
const MIN_TITLE_PX = 24;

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
 *
 * The badge is kept clear of the winner's name by `fitTitle`: the name is set
 * smaller only when its box would reach the badge, so the usual size is kept.
 * The fit is measured in the layout, so it holds in any font.
 */
export class VictoryPoseView {
  private readonly image: HTMLImageElement;
  private readonly title: HTMLElement | null;
  private frames: readonly string[] = [];
  private index = 0;
  private fitFrame = 0;
  /**
   * Refits in the next animation frame, not inside the observer callback: a refit
   * changes the size the observer is watching, and changing it during the callback
   * is what raises "ResizeObserver loop" errors. Several layout events in one frame
   * make one refit.
   */
  private readonly onLayout = (): void => {
    if (this.fitFrame) return;
    this.fitFrame = requestAnimationFrame(() => {
      this.fitFrame = 0;
      this.fitTitle();
    });
  };
  /**
   * Refits when the name's box or the badge changes size. That is the card being
   * shown again after stats (the name goes from hidden to laid out), a badge that
   * has loaded, or a window change. Refitting is idempotent, so it settles.
   */
  private readonly observer: ResizeObserver | null = typeof ResizeObserver === 'undefined'
    ? null : new ResizeObserver(this.onLayout);

  /** The image is placed before `title` in the card and starts hidden. */
  constructor(panel: HTMLElement, title: HTMLElement | null) {
    this.title = title;
    this.image = document.createElement('img');
    this.image.id = 'victory-pose';
    this.image.className = 'victory-pose';
    this.image.alt = '';
    this.image.hidden = true;
    panel.insertBefore(this.image, title);
    // The image's size is known once it loads; the window can change the card's layout at any time.
    this.image.addEventListener('load', this.onLayout);
    window.addEventListener('resize', this.onLayout);
    if (title) this.observer?.observe(title);
    this.observer?.observe(this.image);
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
    this.image.removeAttribute('data-stacked');
    this.resetTitle();
  }

  /** Removes the badge and its listeners when the scene shuts down. */
  destroy(): void {
    window.removeEventListener('resize', this.onLayout);
    this.image.removeEventListener('load', this.onLayout);
    this.observer?.disconnect();
    if (this.fitFrame) cancelAnimationFrame(this.fitFrame);
    this.fitFrame = 0;
    this.image.remove();
    this.resetTitle();
  }

  /**
   * Keeps the name clear of the badge. The name keeps its size unless its box
   * would reach the badge in the same rows; then it is set smaller, in steps,
   * down to MIN_TITLE_PX. If it still reaches the badge at that size (a long
   * name, such as CJK), the badge takes its own line above the name instead.
   * Does nothing while the card is hidden: it is called again once the card is
   * shown (see `observer`).
   */
  fitTitle(): void {
    const title = this.title;
    if (!title) return;
    title.style.fontSize = '';
    const badge = this.image;
    badge.removeAttribute('data-stacked');
    if (badge.hidden || badge.offsetParent === null || title.offsetParent === null) return;
    title.style.width = 'max-content';
    try {
      let size = parseFloat(getComputedStyle(title).fontSize);
      while (size > MIN_TITLE_PX && collidesWithBadge(badge, title)) {
        size = Math.max(MIN_TITLE_PX, size - 2);
        title.style.fontSize = `${size}px`;
      }
      if (collidesWithBadge(badge, title)) {
        title.style.fontSize = '';
        badge.setAttribute('data-stacked', '');
      }
    } finally {
      title.style.width = '';
    }
  }

  private resetTitle(): void {
    if (this.title) this.title.style.fontSize = '';
  }

  private render(): void {
    const url = this.frames[this.index];
    if (!url) {
      this.hide();
      return;
    }
    if (this.image.getAttribute('src') !== url) this.image.src = url;
    this.image.hidden = false;
    this.fitTitle();
  }
}

/**
 * Whether the name's box reaches the badge. Both are positioned in the card, so
 * their offsets share one origin. A badge above the name (narrow screens) never
 * overlaps it, because the rows do not share any height.
 */
function collidesWithBadge(badge: HTMLElement, title: HTMLElement): boolean {
  const sharesRows = title.offsetTop < badge.offsetTop + badge.offsetHeight
    && title.offsetTop + title.offsetHeight > badge.offsetTop;
  const reachesBadge = title.offsetLeft < badge.offsetLeft + badge.offsetWidth + BADGE_GAP_PX;
  return sharesRows && reachesBadge;
}

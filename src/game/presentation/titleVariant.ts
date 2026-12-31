/**
 * Title-screen prototypes for the owner to choose from (TITLE-SCREEN-POLISH). Chosen only
 * by `?title=a|b|c`; without a valid value the title screen is the unchanged default.
 *
 * Presentation only: the decoration is aria-hidden and ignores the pointer, and the menu
 * markup (routes, focus order, keyboard and gamepad handling) is left as it is. Styles live
 * in `src/titleVariants.css`; their animations run only when reduced motion is not requested.
 */
export type TitleVariant = 'a' | 'b' | 'c';
export type TitleChoice = 'default' | TitleVariant;

export function resolveTitleVariant(search: string): TitleChoice {
  const value = new URLSearchParams(search).get('title')?.toLowerCase();
  return value === 'a' || value === 'b' || value === 'c' ? value : 'default';
}

// Original pixel art drawn in code. Constant markup only, never user input.
const TRAIN = `<svg class="tv-train" viewBox="0 0 64 18" shape-rendering="crispEdges" aria-hidden="true">
  <path fill="#2b2034" d="M1 3h60v11H1z"/>
  <path fill="#5a3d52" d="M1 2h60v1H1z"/>
  <path fill="#ffd7a3" d="M5 6h6v5H5zm10 0h6v5h-6zm10 0h6v5h-6zm10 0h6v5h-6z"/>
  <path fill="#1d1626" d="M46 6h7v8h-7z"/>
  <path fill="#1d1626" d="M6 14h4v3H6zm12 0h4v3h-4zm26 0h4v3h-4zm12 0h4v3h-4z"/>
  <path fill="#fff0c8" d="M61 9h2v3h-2z"/>
</svg>`;

const SPARK = `<svg class="tv-spark" viewBox="0 0 8 8" shape-rendering="crispEdges" aria-hidden="true">
  <path fill="#ffd7a3" d="M3 0h2v8H3zM0 3h8v2H0z"/>
  <path fill="#ffc76d" d="M2 2h4v4H2z"/>
</svg>`;

const embers = Array.from({ length: 10 }, (_, i) =>
  `<i class="tv-ember" style="--x:${(i * 67 + 13) % 100}%;--d:${((i * 0.9) % 6).toFixed(1)}s;--c:${i % 2 ? '#ffc76d' : '#e68079'}"></i>`).join('');
const stars = Array.from({ length: 18 }, (_, i) =>
  `<i class="tv-star" style="--x:${(i * 37 + 11) % 100}%;--y:${(i * 53 + 7) % 60}%;--d:${((i * 0.7) % 4).toFixed(1)}s"></i>`).join('');

const DECOR: Record<TitleVariant, string> = {
  a: `${TRAIN}${embers}`,
  b: `${stars}<p class="tv-prompt" aria-hidden="true">&gt;&gt; PICK A MODE &lt;&lt;</p>`,
  c: `<i class="tv-fighter tv-fighter-left"></i><i class="tv-fighter tv-fighter-right"></i>${SPARK}`,
};

/** Adds the chosen prototype to the start screen. The default choice changes nothing. */
export function mountTitleVariant(root: HTMLElement, choice: TitleChoice): void {
  if (choice === 'default') return;
  root.dataset.titleVariant = choice;
  root.insertAdjacentHTML('afterbegin', `<div class="tv-decor" aria-hidden="true">${DECOR[choice]}</div>`);
}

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

// Rails along the bottom of the station scene: two rails and sleepers, drawn in CSS.
const RAILS = '<div class="tv-rails"></div>';

// A locomotive (right, facing the way it travels) pulling two passenger cars. One unit = 2 CSS px.
const TRAIN = `<svg class="tv-train" viewBox="0 0 84 20" shape-rendering="crispEdges" aria-hidden="true">
  <path fill="#5a3d52" d="M0 4h26v2H0zM28 4h26v2H28z"/>
  <path fill="#e6d3b0" d="M0 6h26v9H0zM28 6h26v9H28z"/>
  <path fill="#b64f51" d="M0 12h26v1H0zM28 12h26v1H28z"/>
  <path fill="#ffd7a3" d="M3 7h5v4H3zm7 0h5v4h-5zm7 0h5v4h-5zM31 7h5v4h-5zm7 0h5v4h-5zm7 0h5v4h-5z"/>
  <path fill="#1d1626" d="M26 13h2v2h-2z"/>
  <path fill="#1d1626" d="M3 15h4v3H3zm12 0h4v3h-4zM31 15h4v3h-4zm12 0h4v3h-4z"/>
  <path fill="#3a2a3e" d="M71 1h6v1h-6zM72 2h4v5h-4z"/>
  <path fill="#b64f51" d="M56 7h22v8H56zM78 9h6v6h-6zM60 2h11v13H60z"/>
  <path fill="#3a2a3e" d="M59 1h13v2H59z"/>
  <path fill="#ffd7a3" d="M63 4h5v4h-5z"/>
  <path fill="#ffc76d" d="M56 12h22v1H56z"/>
  <path fill="#fff0c8" d="M82 9h2v2h-2z"/>
  <path fill="#1d1626" d="M56 15h28v2H56z"/>
  <path fill="#1d1626" d="M58 16h4v3h-4zm7 0h4v3h-4zm7 0h4v3h-4zm7 0h4v3h-4z"/>
  <path fill="#9b8a68" d="M60 17h1v1h-1zm7 0h1v1h-1zm7 0h1v1h-1zm7 0h1v1h-1z"/>
</svg>`;

// Irregular starburst for the clash: uneven rays of different lengths and angles, a small
// bright core and a few stray sparks. Each ray is [dx, dy, length] from the centre; a ray steps
// along its major axis, so no two rays share an angle, and no ray is an axis-aligned plus.
const SPARK_SIZE = 13;
const SPARK_RAYS: readonly (readonly [number, number, number])[] = [
  [2, -5, 5], [5, -2, 4], [4, 2, 2], [2, 5, 4], [-1, 5, 3], [-4, 3, 5], [-5, -2, 3], [-3, -5, 2],
];
const SPARK_STRAYS: readonly (readonly [number, number])[] = [[1, 1], [11, 11], [10, 1], [2, 11]];

function sparkSvg(): string {
  const centre = Math.floor(SPARK_SIZE / 2);
  const pixels = new Map<string, string>();
  const put = (x: number, y: number, colour: string): void => {
    if (x >= 0 && y >= 0 && x < SPARK_SIZE && y < SPARK_SIZE) pixels.set(`${x},${y}`, colour);
  };
  for (const [dx, dy, length] of SPARK_RAYS) {
    const major = Math.max(Math.abs(dx), Math.abs(dy));
    for (let step = 1; step <= length; step++) {
      const colour = step === length ? '#f89770' : step === 1 ? '#ffd7a3' : '#ffc76d';
      put(centre + Math.round((dx * step) / major), centre + Math.round((dy * step) / major), colour);
    }
  }
  for (const [x, y] of SPARK_STRAYS) put(x, y, '#ffc76d');
  for (const [x, y] of [[centre - 1, centre - 1], [centre, centre - 1], [centre - 1, centre], [centre, centre]]) put(x, y, '#fff0c8');

  const byColour = new Map<string, string>();
  for (const [key, colour] of pixels) {
    const [x, y] = key.split(',').map(Number);
    byColour.set(colour, `${byColour.get(colour) ?? ''}M${x} ${y}h1v1h-1z`);
  }
  const paths = [...byColour].map(([colour, d]) => `<path fill="${colour}" d="${d}"/>`).join('');
  return `<svg class="tv-spark" viewBox="0 0 ${SPARK_SIZE} ${SPARK_SIZE}" shape-rendering="crispEdges" aria-hidden="true">${paths}</svg>`;
}
const SPARK = sparkSvg();

const embers = Array.from({ length: 10 }, (_, i) =>
  `<i class="tv-ember" style="--x:${(i * 67 + 13) % 100}%;--d:${((i * 0.9) % 6).toFixed(1)}s;--c:${i % 2 ? '#ffc76d' : '#e68079'}"></i>`).join('');
const stars = Array.from({ length: 18 }, (_, i) =>
  `<i class="tv-star" style="--x:${(i * 37 + 11) % 100}%;--y:${(i * 53 + 7) % 60}%;--d:${((i * 0.7) % 4).toFixed(1)}s"></i>`).join('');

const DECOR: Record<TitleVariant, string> = {
  a: `${RAILS}${TRAIN}${embers}`,
  b: `${stars}<p class="tv-prompt" aria-hidden="true">&gt;&gt; PICK A MODE &lt;&lt;</p>`,
  c: `<i class="tv-fighter tv-fighter-left"></i><i class="tv-fighter tv-fighter-right"></i>${SPARK}`,
};

/** Adds the chosen prototype to the start screen. The default choice changes nothing. */
export function mountTitleVariant(root: HTMLElement, choice: TitleChoice): void {
  if (choice === 'default') return;
  root.dataset.titleVariant = choice;
  root.insertAdjacentHTML('afterbegin', `<div class="tv-decor" aria-hidden="true">${DECOR[choice]}</div>`);
}

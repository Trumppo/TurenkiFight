/**
 * Start-screen decoration (TITLE-SCREEN-POLISH): a dusk train on rails behind two fighters,
 * falling embers and a clash spark, over the existing station-dusk background.
 *
 * Presentation only. The layer is aria-hidden, ignores the pointer and sits under the title and
 * menu (styles in `src/titleScreen.css`). Motion runs only when reduced motion is not requested;
 * otherwise the layer shows one still frame. The fighters are the existing idle sprites.
 */

// Original pixel art drawn in code. Constant markup only, never user input.

// Rails are drawn in CSS (see titleScreen.css) so that they scale with the background.
const RAILS = '<div class="start-rails"></div>';

// A locomotive (right, the way it travels) pulling two passenger cars. One unit = 2 CSS px at scale 1.
const TRAIN = `<svg class="start-train" viewBox="0 0 84 20" shape-rendering="crispEdges">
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

// Irregular starburst for the clash: uneven rays of different lengths and angles, a small bright
// core and a few stray sparks. A ray steps along its major axis from the centre, so no two rays
// share an angle and none is an axis-aligned plus.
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
  return `<svg class="start-spark" viewBox="0 0 ${SPARK_SIZE} ${SPARK_SIZE}" shape-rendering="crispEdges">${paths}</svg>`;
}
const SPARK = sparkSvg();

const EMBERS = Array.from({ length: 10 }, (_, i) =>
  `<i class="start-ember" style="--x:${(i * 67 + 13) % 100}%;--d:${((i * 0.9) % 6).toFixed(1)}s;--c:${i % 2 ? '#ffc76d' : '#e68079'}"></i>`).join('');

// The fighters are the existing idle sprites of slots P1 and P2; the right one faces left.
const FIGHTERS = '<i class="start-fighter start-fighter-left"></i><i class="start-fighter start-fighter-right"></i>';

/** Adds the start-screen decoration as the first child, under the title and menu. */
export function mountTitleScreen(root: HTMLElement): void {
  root.insertAdjacentHTML('afterbegin', `<div class="start-decor" aria-hidden="true">${RAILS}${TRAIN}${EMBERS}${FIGHTERS}${SPARK}</div>`);
}

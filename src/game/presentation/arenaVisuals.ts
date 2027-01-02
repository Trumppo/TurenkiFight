/**
 * Presentation-only arena art metadata. This module intentionally has no
 * imports: it must remain independent from simulation, input and networking.
 */
export type ArenaArtStyle = 'retro';
export type ArenaLayerId = 'sky' | 'architecture' | 'combat-surface' | 'foreground';

export interface ArenaVisualManifest {
  readonly id: string;
  readonly displayName: string;
  readonly logicalSize: { readonly width: 640; readonly height: 360 };
  /** 320x180 for SVG art; 640x360, one texel per render pixel, for PNG art. */
  readonly artSize: { readonly width: 320; readonly height: 180 } | { readonly width: 640; readonly height: 360 };
  readonly variants: {
    readonly retro: { readonly backdropPath: string };
  };
  readonly layers: readonly {
    readonly id: ArenaLayerId;
    readonly assetPath: string;
    readonly depth: number;
    readonly parallax?: number;
  }[];
  readonly hudContrast: 'dark' | 'light';
  /** Outdoor arenas may show the cosmetic weather of weather.ts; an interior never does. */
  readonly outdoor: boolean;
}

const STATION_RETRO = 'assets/station/turenki-station-retro.svg';

export const ARENA_MANIFESTS = {
  station: {
    id: 'station',
    outdoor: true,
    displayName: 'Turenki railway station',
    logicalSize: { width: 640, height: 360 },
    artSize: { width: 320, height: 180 },
    variants: {
      retro: { backdropPath: STATION_RETRO },
    },
    // The legacy station is a single composite backdrop, so it has no extra
    // overlay planes beyond the variant's backdropPath.
    layers: [],
    hudContrast: 'dark',
  },
  mesku: {
    id: 'mesku',
    outdoor: true,
    displayName: 'Ravintola Mesku',
    logicalSize: { width: 640, height: 360 },
    artSize: { width: 640, height: 360 },
    variants: {
      retro: { backdropPath: 'assets/mesku/backdrop.png' },
    },
    // Rendered from docs/visual/references/mesku/layout.tmj as one crisp, quiet
    // layer; the descriptor leaves room for future independent parallax planes.
    layers: [{ id: 'architecture', assetPath: 'assets/mesku/backdrop.png', depth: -100, parallax: 1 }],
    hudContrast: 'dark',
  },
  kkauppa: {
    id: 'kkauppa',
    outdoor: false,
    displayName: 'K-kauppa',
    logicalSize: { width: 640, height: 360 },
    artSize: { width: 640, height: 360 },
    variants: {
      retro: { backdropPath: 'assets/kkauppa/backdrop.png' },
    },
    // The entire shop is a single calm, composite backdrop; its optional
    // shelf-rattle telegraph is a separate presentation-only overlay.
    layers: [],
    hudContrast: 'dark',
  },
  tyovaentalo: {
    id: 'tyovaentalo',
    outdoor: true,
    displayName: 'Turengin työväentalo',
    logicalSize: { width: 640, height: 360 },
    artSize: { width: 640, height: 360 },
    variants: {
      // Hand-placed winter redraw, no photograph; see docs/ARENA_TYOVAENTALO.md.
      retro: { backdropPath: 'assets/tyovaentalo/backdrop.png' },
    },
    layers: [],
    hudContrast: 'dark',
  },
  koulu: {
    id: 'koulu',
    outdoor: true,
    displayName: 'Turengin koulun piha',
    logicalSize: { width: 640, height: 360 },
    artSize: { width: 640, height: 360 },
    variants: {
      // Own composition, not traced from a photograph; see docs/ARENA_SCHOOLYARD.md.
      retro: { backdropPath: 'assets/koulu/backdrop.png' },
    },
    layers: [],
    hudContrast: 'dark',
  },
  sokeritehdas: {
    id: 'sokeritehdas',
    outdoor: true,
    displayName: 'Turengin sokeritehdas',
    logicalSize: { width: 640, height: 360 },
    artSize: { width: 640, height: 360 },
    variants: {
      // Hand-placed redraw, no photograph traced; see docs/ARENA_SOKERITEHDAS.md.
      retro: { backdropPath: 'assets/sokeritehdas/backdrop.png' },
    },
    layers: [],
    hudContrast: 'dark',
  },
} as const satisfies Readonly<Record<string, ArenaVisualManifest>>;

export type ArenaId = keyof typeof ARENA_MANIFESTS;
export const DEFAULT_ARENA_ID = 'station' as const;

/** Keep the station's established Phaser texture key as a compatibility contract. */
export function arenaBackdropTextureKey(arenaId: string): string {
  return arenaId === DEFAULT_ARENA_ID ? 'station-backdrop' : `arena-${arenaId}-backdrop`;
}

/** SVG art is rasterised to the render size; PNG art is already that size. */
export function loadArenaBackdrop(
  loader: {
    image(key: string, url: string): unknown;
    svg(key: string, url: string, size: { width: number; height: number }): unknown;
  },
  key: string,
  url: string,
): void {
  if (url.endsWith('.png')) loader.image(key, url);
  else loader.svg(key, url, { width: 640, height: 360 });
}

type ResolvedArenaVisual = {
  readonly manifest: ArenaVisualManifest;
  readonly style: ArenaArtStyle;
  readonly backdropPath: string;
  readonly layers: ArenaVisualManifest['layers'];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertExactKeys(value: Record<string, unknown>, allowed: readonly string[], label: string): void {
  const extra = Object.keys(value).filter(key => !allowed.includes(key));
  if (extra.length) throw new Error(`${label} contains unsupported field(s): ${extra.join(', ')}`);
}

function assertAssetPath(path: unknown, label: string): asserts path is string {
  if (typeof path !== 'string' || path.trim() === '' || path.startsWith('/') || path.includes('..') || /^[a-z]+:/i.test(path)) {
    throw new Error(`${label} must be a non-empty relative public asset path`);
  }
}

/** Validate manifest input at registry boundaries and in tests. */
export function validateArenaManifest(input: unknown): asserts input is ArenaVisualManifest {
  if (!isRecord(input)) throw new Error('Arena manifest must be an object');
  assertExactKeys(input, ['id', 'displayName', 'logicalSize', 'artSize', 'variants', 'layers', 'hudContrast', 'outdoor'], 'Arena manifest');
  if (typeof input.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(input.id)) throw new Error('Arena manifest id must be a stable lowercase identifier');
  if (typeof input.displayName !== 'string' || input.displayName.trim() === '') throw new Error(`Arena "${input.id}" needs a displayName`);
  const checkSize = (size: unknown, label: string, width: number, height: number): void => {
    if (!isRecord(size)) throw new Error(`Arena "${input.id}" ${label} must be an object`);
    assertExactKeys(size, ['width', 'height'], `${label}`);
    if (size.width !== width || size.height !== height) throw new Error(`Arena "${input.id}" ${label} must be ${width}×${height}`);
  };
  checkSize(input.logicalSize, 'logicalSize', 640, 360);
  if (!isRecord(input.variants)) throw new Error(`Arena "${input.id}" variants must be an object`);
  assertExactKeys(input.variants, ['retro'], `Arena "${input.id}" variants`);
  if (!isRecord(input.variants.retro)) throw new Error(`Arena "${input.id}" needs a retro variant`);
  assertExactKeys(input.variants.retro, ['backdropPath'], `Arena "${input.id}" retro variant`);
  assertAssetPath(input.variants.retro.backdropPath, `Arena "${input.id}" retro backdropPath`);
  const png = input.variants.retro.backdropPath.endsWith('.png');
  checkSize(input.artSize, 'artSize', png ? 640 : 320, png ? 360 : 180);
  if (!Array.isArray(input.layers)) throw new Error(`Arena "${input.id}" layers must be an array`);
  for (const [index, layer] of input.layers.entries()) {
    if (!isRecord(layer)) throw new Error(`Arena "${input.id}" layer ${index} must be an object`);
    assertExactKeys(layer, ['id', 'assetPath', 'depth', 'parallax'], `Arena "${input.id}" layer ${index}`);
    if (!['sky', 'architecture', 'combat-surface', 'foreground'].includes(String(layer.id))) {
      throw new Error(`Arena "${input.id}" layer ${index} has an unknown id`);
    }
    assertAssetPath(layer.assetPath, `Arena "${input.id}" layer ${index} assetPath`);
    if (typeof layer.depth !== 'number' || !Number.isFinite(layer.depth)) throw new Error(`Arena "${input.id}" layer ${index} depth must be finite`);
    if (layer.parallax !== undefined && (typeof layer.parallax !== 'number' || !Number.isFinite(layer.parallax) || layer.parallax < 0 || layer.parallax > 1)) {
      throw new Error(`Arena "${input.id}" layer ${index} parallax must be between 0 and 1`);
    }
  }
  if (input.hudContrast !== 'dark' && input.hudContrast !== 'light') throw new Error(`Arena "${input.id}" hudContrast must be dark or light`);
  // Required, so a new arena states whether it is outdoors; weather never guesses from the id.
  if (typeof input.outdoor !== 'boolean') throw new Error(`Arena "${input.id}" outdoor must be true or false`);
}

for (const manifest of Object.values(ARENA_MANIFESTS)) validateArenaManifest(manifest);

/** Pure lookup: unknown IDs and unavailable visual variants fail descriptively. */
export function resolveArenaVisual(arenaId: string): ResolvedArenaVisual {
  const manifest = (ARENA_MANIFESTS as Readonly<Record<string, ArenaVisualManifest>>)[arenaId];
  if (!manifest) {
    throw new Error(`Unknown arena "${arenaId}". Available arenas: ${Object.keys(ARENA_MANIFESTS).join(', ')}`);
  }
  const variant = manifest.variants.retro;
  return { manifest, style: 'retro', backdropPath: variant.backdropPath, layers: manifest.layers };
}

export interface ArenaSelection extends ResolvedArenaVisual {
  readonly notice: string | null;
}

/** URL parsing and deliberate fallback policy are pure presentation behavior. */
export function resolveArenaSelection(search: string): ArenaSelection {
  const requestedId = new URLSearchParams(search).get('arena')?.trim() || DEFAULT_ARENA_ID;
  const requested = (ARENA_MANIFESTS as Readonly<Record<string, ArenaVisualManifest>>)[requestedId];
  if (!requested) {
    const station = resolveArenaVisual(DEFAULT_ARENA_ID);
    return { ...station, notice: `Unknown arena "${requestedId}"; showing ${station.manifest.displayName}.` };
  }
  try {
    return { ...resolveArenaVisual(requestedId), notice: null };
  } catch {
    const station = resolveArenaVisual(DEFAULT_ARENA_ID);
    return { ...station, notice: `Arena "${requested.displayName}" could not be loaded; showing ${station.manifest.displayName}.` };
  }
}

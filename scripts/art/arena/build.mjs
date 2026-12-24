// Builds an arena backdrop from a photo-traced layout.
//
//   node scripts/art/arena/build.mjs <layout.tmj> <outDir> [--debug]
//
// Writes <outDir>/backdrop.png. With --debug it also writes one PNG per layer and
// trace-check.svg, the traced outlines over the reference photo. overrides.png
// next to the layout, if present, is hand-drawn work: it is composited on top and
// never written.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { decodePng, encodePng } from '../pixelkit.mjs';
import { composite, outline, renderArena } from './kit.mjs';

const debug = process.argv.includes('--debug');
const [layoutPath, outDir] = process.argv.slice(2).filter(arg => arg !== '--debug');
if (!layoutPath || !outDir) {
  console.error('usage: node scripts/art/arena/build.mjs <layout.tmj> <outDir> [--debug]');
  process.exit(1);
}
const layout = JSON.parse(readFileSync(layoutPath, 'utf8'));
const overridesPath = join(dirname(layoutPath), 'overrides.png');
const layers = renderArena(layout, existsSync(overridesPath) ? decodePng(readFileSync(overridesPath)) : undefined);
mkdirSync(outDir, { recursive: true });
for (const [name, img] of debug ? Object.entries(layers) : []) {
  if (name !== 'overrides') writeFileSync(join(outDir, `${name}.png`), encodePng(img));
}
writeFileSync(join(outDir, 'backdrop.png'), encodePng(composite(layers)));

const photo = layout.layers.find(l => l.type === 'imagelayer');
if (debug && photo) {
  const source = resolve(dirname(layoutPath), photo.image);
  const href = relative(outDir, source).replaceAll('\\', '/');
  const shapes = layout.layers.filter(l => l.type === 'objectgroup').flatMap(l => l.objects).map(o => {
    const points = outline(o);
    const list = points.map(p => p.join(',')).join(' ');
    if (o.point) return `<circle cx="${points[0][0]}" cy="${points[0][1]}" r="6"/>`;
    return o.polyline ? `<polyline points="${list}"/>` : `<polygon points="${list}"/>`;
  });
  const { imagewidth: w, imageheight: h } = photo;
  writeFileSync(join(outDir, 'trace-check.svg'),
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">\n` +
    `<image href="${href}" width="${w}" height="${h}"/>\n<g fill="none" stroke="#00ffff" stroke-width="2">\n${shapes.join('\n')}\n</g>\n</svg>\n`);
}
console.log(`arena written to ${outDir}`);

// Dependency-free pixel-art toolkit for the TurenkiFight art generators.
// Everything here is deterministic: the same script writes the same bytes.
import { deflateSync, inflateSync } from 'node:zlib';

export function rgba(hex, a = 255) {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), a];
}

export class Img {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
  }
  inside(x, y) { return x >= 0 && y >= 0 && x < this.width && y < this.height; }
  get(x, y) {
    const i = (y * this.width + x) * 4;
    return [this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]];
  }
  alpha(x, y) { return this.inside(x, y) ? this.data[(y * this.width + x) * 4 + 3] : 0; }
  /** Source-over blend of one pixel; `c` is a hex string or an [r,g,b,a] tuple. */
  put(x, y, c, opacity = 1) {
    x = Math.floor(x); y = Math.floor(y);
    if (!this.inside(x, y)) return;
    const [r, g, b, a] = typeof c === 'string' ? rgba(c) : c;
    const i = (y * this.width + x) * 4;
    const sa = (a / 255) * opacity, da = this.data[i + 3] / 255;
    const out = sa + da * (1 - sa);
    if (out <= 0) return;
    const mix = (s, d) => Math.round((s * sa + d * da * (1 - sa)) / out);
    this.data[i] = mix(r, this.data[i]);
    this.data[i + 1] = mix(g, this.data[i + 1]);
    this.data[i + 2] = mix(b, this.data[i + 2]);
    this.data[i + 3] = Math.round(out * 255);
  }
  rect(x, y, w, h, c, opacity = 1) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.put(i, j, c, opacity);
  }
  /** Scanline polygon fill sampled at pixel centres. */
  poly(points, c, opacity = 1) {
    const ys = points.map(p => p[1]);
    for (let y = Math.floor(Math.min(...ys)); y <= Math.ceil(Math.max(...ys)); y++) {
      const cy = y + 0.5, hits = [];
      for (let k = 0; k < points.length; k++) {
        const [ax, ay] = points[k], [bx, by] = points[(k + 1) % points.length];
        if ((ay <= cy && by > cy) || (by <= cy && ay > cy)) hits.push(ax + (cy - ay) / (by - ay) * (bx - ax));
      }
      hits.sort((a, b) => a - b);
      for (let k = 0; k + 1 < hits.length; k += 2) {
        for (let x = Math.ceil(hits[k] - 0.5); x + 0.5 < hits[k + 1]; x++) this.put(x, y, c, opacity);
      }
    }
  }
  line(x0, y0, x1, y1, c, opacity = 1) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.put(x0, y0, c, opacity);
      if (x0 === x1 && y0 === y1) return;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }
  blit(src, dx, dy, scale = 1) {
    for (let y = 0; y < src.height; y++) for (let x = 0; x < src.width; x++) {
      const p = src.get(x, y);
      if (!p[3]) continue;
      for (let j = 0; j < scale; j++) for (let i = 0; i < scale; i++) this.put(dx + x * scale + i, dy + y * scale + j, p);
    }
  }
  crop(x, y, w, h) {
    const out = new Img(w, h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (this.inside(x + i, y + j)) out.put(i, j, this.get(x + i, y + j));
    return out;
  }
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

export function encodePng(img) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(img.width, 0);
  head.writeUInt32BE(img.height, 4);
  head[8] = 8; head[9] = 6;
  const stride = img.width * 4;
  const raw = Buffer.alloc((stride + 1) * img.height);
  for (let y = 0; y < img.height; y++) {
    Buffer.from(img.data.buffer, y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Reads the 8-bit RGB/RGBA, non-interlaced PNGs that browsers and this toolkit write. */
export function decodePng(buf) {
  let at = 8, width = 0, height = 0, channels = 4;
  const idat = [];
  while (at < buf.length) {
    const length = buf.readUInt32BE(at), type = buf.toString('ascii', at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      if (data[8] !== 8 || (data[9] !== 6 && data[9] !== 2) || data[12] !== 0) throw new Error('Unsupported PNG');
      channels = data[9] === 6 ? 4 : 3;
    } else if (type === 'IDAT') idat.push(data);
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x];
      const a = x >= channels ? rows[y * stride + x - channels] : 0;
      const b = y ? rows[(y - 1) * stride + x] : 0;
      const c = y && x >= channels ? rows[(y - 1) * stride + x - channels] : 0;
      let predict = 0;
      if (filter === 1) predict = a;
      else if (filter === 2) predict = b;
      else if (filter === 3) predict = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        predict = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      rows[y * stride + x] = (value + predict) & 0xff;
    }
  }
  const img = new Img(width, height);
  for (let i = 0; i < width * height; i++) {
    for (let k = 0; k < 3; k++) img.data[i * 4 + k] = rows[i * channels + k];
    img.data[i * 4 + 3] = channels === 4 ? rows[i * channels + 3] : 255;
  }
  return img;
}

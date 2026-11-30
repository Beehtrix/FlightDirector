// pnpm icons: draw the FlightDirector icon and write it to apps/desktop/assets.
//
// The icon is drawn in code so no image tools are needed: shapes are signed distance functions,
// rendered with 4x4 supersampling at each size, encoded as PNG with Node's zlib, and packed into
// a multi-size .ico (PNG entries, which Windows Vista and later read).
//
// Design (docs/BRAND.md): a wall of screens on a black tile, Ops Black palette. Six screens in a
// 3x2 grid: four live (white), one off, and one flagged red, the flight that needs you. From 128 px
// up the screens are dark displays in a bezel showing lit terminal lines; below that they are solid
// blocks, snapped to whole pixels at 16 to 32 px so they stay crisp in the taskbar and tray. The
// tray icon shows the red screen only while a flight needs you.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'apps', 'desktop', 'assets');

// Ops Black (docs/BRAND.md).
const GROUND = [10, 11, 13];
const BEZEL = [44, 49, 56];
const SCREEN = [27, 30, 34];
const LIVE = [233, 236, 239];
const FLAG = [255, 59, 48];

// Screen states, row by row: the flagged screen is top right, the dark one bottom middle.
const STATES = ['live', 'live', 'flag', 'live', 'off', 'live'];

/** Signed distance to a rounded box centered at (cx, cy) with half sizes hw, hh (negative inside). */
const sdBox = (x, y, cx, cy, hw, hh, r) => {
  const qx = Math.abs(x - cx) - hw + r;
  const qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};

/**
 * The wall's screens in a 0..1 square: { x, y, w, h } of each. At 16 to 32 px the layout is in
 * whole pixels so every edge lands on a pixel boundary.
 */
function screens(size) {
  const pixel = {
    16: [4, 3, 1, 1, 4],
    20: [4, 3, 2, 2, 6],
    24: [6, 4, 1, 2, 7],
    32: [8, 5, 2, 2, 10],
  };
  const list = [];
  if (pixel[size]) {
    const [w, h, gap, mx, my] = pixel[size];
    for (let i = 0; i < 6; i++) {
      const col = i % 3;
      const row = Math.floor(i / 3);
      list.push({
        x: (mx + col * (w + gap)) / size,
        y: (my + row * (h + gap)) / size,
        w: w / size,
        h: h / size,
      });
    }
    return list;
  }
  // Larger sizes: the wall spans 84% of the tile.
  const W = 0.84;
  const gap = W * 0.06;
  const w = (W - gap * 2) / 3;
  const h = w * 0.72;
  const x0 = (1 - W) / 2;
  const y0 = (1 - (h * 2 + gap)) / 2;
  for (let i = 0; i < 6; i++) {
    list.push({ x: x0 + (i % 3) * (w + gap), y: y0 + Math.floor(i / 3) * (h + gap), w, h });
  }
  return list;
}

/** Layers, painted bottom to top: each is a distance function and a color. */
function layers(size, alert) {
  const small = size <= 32;
  const list = [];
  // The tile: a bezel-colored rounded square with the black ground inside it.
  const half = small ? 0.5 : 0.47;
  const radius = small ? 0.16 : 0.2;
  list.push({ d: (x, y) => sdBox(x, y, 0.5, 0.5, half, half, radius), color: BEZEL });
  const rim = small ? 0 : 0.014;
  list.push({
    d: (x, y) => sdBox(x, y, 0.5, 0.5, half - rim, half - rim, radius - rim),
    color: GROUND,
  });

  const detail = size >= 128;
  screens(size).forEach((s, i) => {
    const state = STATES[i] === 'flag' && !alert ? 'live' : STATES[i];
    const cx = s.x + s.w / 2;
    const cy = s.y + s.h / 2;
    const r = small ? 0.2 / size : s.w * 0.06;
    if (!detail) {
      const color = state === 'flag' ? FLAG : state === 'live' ? LIVE : SCREEN;
      list.push({ d: (x, y) => sdBox(x, y, cx, cy, s.w / 2, s.h / 2, r), color });
      return;
    }
    // A dark display in a bezel (the flagged one framed in red), showing lit lines.
    const frame = state === 'flag' ? FLAG : BEZEL;
    const sw = s.w * (state === 'flag' ? 0.045 : 0.03);
    list.push({ d: (x, y) => sdBox(x, y, cx, cy, s.w / 2, s.h / 2, r), color: frame });
    list.push({
      d: (x, y) => sdBox(x, y, cx, cy, s.w / 2 - sw, s.h / 2 - sw, r - sw),
      color: SCREEN,
    });
    if (state === 'off') return;
    const ink = state === 'flag' ? FLAG : LIVE;
    const lens = state === 'flag' ? [0.24, 0.6, 0.42] : [0.6, 0.42, 0.68];
    const lh = s.h * 0.1;
    lens.forEach((len, k) => {
      const lx = s.x + s.w * 0.14;
      const ly = s.y + s.h * (0.24 + k * 0.22);
      const lw = s.w * len;
      list.push({
        d: (x, y) => sdBox(x, y, lx + lw / 2, ly + lh / 2, lw / 2, lh / 2, lh / 2),
        color: ink,
      });
    });
  });
  return list;
}

/** RGBA pixels for one size, each pixel the average of 4x4 samples. */
function render(size, alert) {
  const px = Buffer.alloc(size * size * 4);
  const ls = layers(size, alert);
  const n = 4;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sj = 0; sj < n; sj++) {
        for (let si = 0; si < n; si++) {
          const x = (i + (si + 0.5) / n) / size;
          const y = (j + (sj + 0.5) / n) / size;
          // Paint layers bottom to top into one sample.
          let sample = null;
          for (const layer of ls) if (layer.d(x, y) <= 0) sample = layer.color;
          if (!sample) continue;
          r += sample[0];
          g += sample[1];
          b += sample[2];
          a += 1;
        }
      }
      const o = (j * size + i) * 4;
      // Colors are summed over covered samples only; coverage becomes alpha.
      px[o] = a ? Math.round(r / a) : 0;
      px[o + 1] = a ? Math.round(g / a) : 0;
      px[o + 2] = a ? Math.round(b / a) : 0;
      px[o + 3] = Math.round((a / (n * n)) * 255);
    }
  }
  return px;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, k) => {
  let c = k;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    rows[y * (size * 4 + 1)] = 0; // no filter
    rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const entries = images.map(({ size, data }) => {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size;
    e[1] = size >= 256 ? 0 : size;
    e.writeUInt16LE(1, 4); // planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    return e;
  });
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

mkdirSync(out, { recursive: true });
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
// The app icon is the brand mark, red screen included; only the tray switches it on and off.
const pngs = sizes.map((size) => ({ size, data: png(size, render(size, true)) }));
writeFileSync(path.join(out, 'icon.ico'), ico(pngs));
writeFileSync(path.join(out, 'icon.png'), pngs.at(-1).data);
// Tray icons: 16 px plus @2x for high-DPI displays (Electron picks the @2x file by name).
for (const [name, alert] of [
  ['tray', false],
  ['tray-alert', true],
]) {
  writeFileSync(path.join(out, `${name}.png`), png(16, render(16, alert)));
  writeFileSync(path.join(out, `${name}@2x.png`), png(32, render(32, alert)));
}
console.log(`wrote icon.ico (${sizes.join(', ')} px), icon.png, and tray icons to ${out}`);

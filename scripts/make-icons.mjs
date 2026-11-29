// pnpm icons: draw the FlightDirector icon and write it to apps/desktop/assets.
//
// The icon is drawn in code so no image tools are needed: shapes are signed distance functions,
// rendered with 4x4 supersampling at each size, encoded as PNG with Node's zlib, and packed into
// a multi-size .ico (PNG entries, which Windows Vista and later read).
//
// Design: a rounded deep-navy square (mission control), a cyan arc sweeping up from the lower
// left (a flight path), and a white dot at its end (the flight). The tray alert variant adds a
// red dot, the Houston "needs you" color.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'apps', 'desktop', 'assets');

const NAVY_TOP = [17, 54, 92];
const NAVY_BOTTOM = [9, 30, 54];
const CYAN = [78, 201, 255];
const WHITE = [255, 255, 255];
const RED = [241, 76, 76];

// Shapes in a 0..1 square, y down. Each returns a signed distance (negative inside).
const sdRoundedSquare = (x, y, half, r) => {
  const qx = Math.abs(x - 0.5) - half + r;
  const qy = Math.abs(y - 0.5) - half + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const sdCircle = (x, y, cx, cy, r) => Math.hypot(x - cx, y - cy) - r;
// An arc of the circle centered (cx, cy) with radius rad, between angles a0 and a1 (radians),
// stroked with half-width w and round ends.
const sdArc = (x, y, cx, cy, rad, a0, a1, w) => {
  // atan2 gives -PI..PI; the arc's angles are in 0..2PI.
  const raw = Math.atan2(y - cy, x - cx);
  const a = raw < 0 ? raw + 2 * Math.PI : raw;
  if (a >= a0 && a <= a1) return Math.abs(Math.hypot(x - cx, y - cy) - rad) - w;
  const end = (t) => Math.hypot(x - (cx + rad * Math.cos(t)), y - (cy + rad * Math.sin(t)));
  return Math.min(end(a0), end(a1)) - w;
};

// The flight path: a quarter arc centered at the lower right, from the bottom (pointing left)
// to the top (pointing up), so it sweeps up and to the right.
const ARC = { cx: 0.8, cy: 0.8, rad: 0.5, a0: Math.PI, a1: 1.5 * Math.PI };
const FLIGHT = { x: ARC.cx + ARC.rad * Math.cos(ARC.a1), y: ARC.cy + ARC.rad * Math.sin(ARC.a1) };

function layers(alert, size) {
  // Strokes get a little heavier at small sizes so they stay visible.
  const small = size <= 24;
  const stroke = small ? 0.075 : 0.06;
  const dot = small ? 0.12 : 0.095;
  const list = [
    {
      d: (x, y) => sdRoundedSquare(x, y, 0.47, 0.2),
      color: (_x, y) => NAVY_TOP.map((c, i) => c + (NAVY_BOTTOM[i] - c) * y),
    },
    {
      d: (x, y) => sdArc(x, y, ARC.cx, ARC.cy, ARC.rad, ARC.a0, ARC.a1, stroke),
      color: () => CYAN,
    },
    { d: (x, y) => sdCircle(x, y, FLIGHT.x, FLIGHT.y, dot), color: () => WHITE },
  ];
  if (alert) {
    // A ring of the background color first, so the badge reads against the arc.
    list.push({ d: (x, y) => sdCircle(x, y, 0.76, 0.76, 0.24), color: () => NAVY_BOTTOM });
    list.push({ d: (x, y) => sdCircle(x, y, 0.76, 0.76, 0.18), color: () => RED });
  }
  return list;
}

/** RGBA pixels for one size, each pixel the average of 4x4 samples. */
function render(size, alert) {
  const px = Buffer.alloc(size * size * 4);
  const ls = layers(alert, size);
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
          let sr = 0;
          let sg = 0;
          let sb = 0;
          let sa = 0;
          for (const layer of ls) {
            if (layer.d(x, y) > 0) continue;
            const [cr, cg, cb] = layer.color(x, y);
            sr = cr;
            sg = cg;
            sb = cb;
            sa = 1;
          }
          r += sr * sa;
          g += sg * sa;
          b += sb * sa;
          a += sa;
        }
      }
      const o = (j * size + i) * 4;
      // Colors are premultiplied by coverage while summing; divide them back out.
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
const pngs = sizes.map((size) => ({ size, data: png(size, render(size, false)) }));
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

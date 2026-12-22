// Generates assets/notification-icon.png — a monochrome white/alpha speech-bubble
// glyph suitable for Android notification icons (which must be white/alpha only).
// Run: node .agents/tasks/call-fixes/make-notification-icon.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZE = 512;

// Rounded-rect speech bubble body (core rect inflated by r at corners/edges)
const CORE = { x0: 144, y0: 120, x1: 368, y1: 312 }; // 512-space
const R = 56;
// Tail triangle: starts at the bubble's bottom edge, points down-left
const TAIL = [
  { x: 200, y: 300 },
  { x: 268, y: 300 },
  { x: 176, y: 408 },
];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function inBubble(px, py) {
  const cx = clamp(px, CORE.x0, CORE.x1);
  const cy = clamp(py, CORE.y0, CORE.y1);
  const dx = px - cx, dy = py - cy;
  if (dx * dx + dy * dy > R * R) return false;
  if (px < CORE.x0 - R || px > CORE.x1 + R) return false;
  if (py < CORE.y0 - R || py > CORE.y1 + R) return false;
  return true;
}

function sign(p1, p2, p3) {
  return (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
}

function inTail(px, py) {
  const p = { x: px, y: py };
  const d1 = sign(p, TAIL[0], TAIL[1]);
  const d2 = sign(p, TAIL[1], TAIL[2]);
  const d3 = sign(p, TAIL[2], TAIL[0]);
  const hasNeg = (d1 < 0) || (d2 < 0) || (d3 < 0);
  const hasPos = (d1 > 0) || (d2 > 0) || (d3 > 0);
  return !(hasNeg && hasPos);
}

// 4x4 supersampling per pixel for smooth edges
const SS = 4;
const rgba = Buffer.alloc(SIZE * SIZE * 4);
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    let hits = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const px = x + (sx + 0.5) / SS;
        const py = y + (sy + 0.5) / SS;
        if (inBubble(px, py) || inTail(px, py)) hits++;
      }
    }
    const alpha = Math.round((hits / (SS * SS)) * 255);
    const i = (y * SIZE + x) * 4;
    rgba[i] = 255; rgba[i + 1] = 255; rgba[i + 2] = 255; rgba[i + 3] = alpha;
  }
}

// Encode RGBA buffer as a PNG (color type 6)
const crcTable = [];
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;   // bit depth
ihdr[9] = 6;   // color type RGBA
ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0; // filter: none
  rgba.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
}

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

const out = path.resolve(__dirname, '..', '..', '..', 'assets', 'notification-icon.png');
fs.writeFileSync(out, png);
console.log('wrote', out, png.length, 'bytes');

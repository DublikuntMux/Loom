'use strict';
// Procedural images, generated on first request and cached: a seeded gradient with shapes and mild
// noise, so every seed looks different and larger sizes cost real decode work. PNG, no dependencies.
const zlib = require('zlib');
const { hash, rng } = require('./data');

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

const cache = new Map();

function render(seed, width, height) {
  const r = rng('img', seed);
  const hue = (a, b) => [r.int(40, 230), r.int(40, 230), r.int(40, 230)].map((v, i) => (i === 0 ? v : v));
  const c0 = hue();
  const c1 = hue();
  const shapes = Array.from({ length: 5 }, () => ({ x: r() * width, y: r() * height, rad: (0.08 + r() * 0.25) * Math.max(width, height), col: hue() }));
  const noise = width >= 256 ? 10 : 0;
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  let n = hash('noise', seed);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < width; x++) {
      const t = (x / width + y / height) / 2;
      let px = [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t];
      for (const s of shapes) {
        const dx = x - s.x;
        const dy = y - s.y;
        if (dx * dx + dy * dy < s.rad * s.rad) px = s.col;
      }
      for (let k = 0; k < 3; k++) {
        let v = px[k];
        if (noise) {
          n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
          v += (n >>> 24) % noise;
        }
        raw[y * stride + 1 + x * 3 + k] = v > 255 ? 255 : v;
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 3 })), chunk('IEND', Buffer.alloc(0))]);
}

// seed: any string; size: width in px (64..1024); the aspect comes from `ratio`.
function image(seed, size, ratio = 1) {
  const w = Math.min(1024, Math.max(32, size));
  const h = Math.max(16, Math.round(w / ratio));
  const key = `${seed}/${w}x${h}`;
  let buf = cache.get(key);
  if (!buf) {
    buf = render(seed, w, h);
    if (cache.size > 400) cache.delete(cache.keys().next().value);
    cache.set(key, buf);
  }
  return buf;
}

module.exports = { image };

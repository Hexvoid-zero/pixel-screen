// Generates build/icon.png (256x256) and build/icon.ico for electron-builder
// from the Pixel Screen monitor logo. Pure Node, no dependencies.
// Keep the drawing in sync with drawMonitorLogo() in landing/index.html.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const GW = 36, GH = 24;          // logical pixel grid
const SCALE = 7;                  // 36*7 = 252 wide
const SIZE = 256;                 // output canvas (square, transparent padding)

// ---- tiny grid "canvas" ----
const grid = new Array(GW * GH).fill(null);
const P = (x, y, c) => { grid[y * GW + x] = c; };

// Gradient "PixelScreen" monitor: magenta->cyan screen dissolving into flying
// pixels on the left. Keep in sync with drawMonitorLogo() in landing/index.html.
const LOGO_RAMP = ['#ff2db8', '#ec38cc', '#c447e8', '#9457f4', '#6472f8', '#3f95f4', '#22bdf2', '#10ddf2'];
const LOGO_LIGHT = ['#ff9adc', '#f5a0e4', '#dfa5f3', '#c4aaf9', '#aab9fb', '#9ccaf9', '#8fdef8', '#87eef8'];
function drawMonitorLogo() {
  const ri = (x) => Math.max(0, Math.min(7, Math.floor(((x - 4) / 31) * 8)));
  const ramp = (x) => LOGO_RAMP[ri(x)];
  for (let x = 6; x <= 34; x++) { if (x > 8 || x % 2 === 0) P(x, 2, ramp(x)); if (x > 8 || (x + 1) % 2 === 0) P(x, 19, ramp(x)); }
  for (let y = 3; y <= 18; y++) { P(35, y, ramp(35)); }
  for (let y = 4; y <= 17; y++) {
    for (let x = 5; x <= 33; x++) {
      const solid = x >= 13 || (x >= 10 ? (x + y) % 3 !== 0 : x >= 7 ? (x + y) % 2 === 0 : (x + y) % 3 === 0);
      if (!solid) continue;
      const c = (x - y >= 12 && x - y <= 14) ? LOGO_LIGHT[ri(x)] : ramp(x);
      P(x, y, c);
    }
  }
  [[3, 4], [1, 6], [4, 8], [2, 10], [0, 12], [3, 13], [1, 16], [4, 17]].forEach(([x, y], i) => P(x, y, LOGO_RAMP[i % 3]));
  P(19, 20, '#9457f4'); P(20, 20, '#8fdef8'); P(21, 20, '#6472f8');
  for (let x = 12; x <= 28; x++) P(x, 21, LOGO_RAMP[Math.max(0, Math.min(7, Math.floor(((x - 12) / 16) * 8)))]);
  for (let x = 15; x <= 25; x++) P(x, 22, x >= 19 && x <= 21 ? '#e8f7ff' : LOGO_LIGHT[Math.max(0, Math.min(7, Math.floor(((x - 15) / 10) * 8)))]);
  for (let x = 17; x <= 23; x++) P(x, 23, LOGO_RAMP[Math.max(0, Math.min(7, Math.floor(((x - 17) / 6) * 8)))]);
}

// ---- rasterize to 256x256 RGBA, nearest-neighbour, centered, transparent bg ----
function rasterize() {
  const rgba = Buffer.alloc(SIZE * SIZE * 4); // zero-filled = transparent
  const offX = Math.floor((SIZE - GW * SCALE) / 2);
  const offY = Math.floor((SIZE - GH * SCALE) / 2);
  for (let gy = 0; gy < GH; gy++) {
    for (let gx = 0; gx < GW; gx++) {
      const c = grid[gy * GW + gx];
      if (!c) continue;
      const r = parseInt(c.slice(1, 3), 16), g = parseInt(c.slice(3, 5), 16), b = parseInt(c.slice(5, 7), 16);
      for (let sy = 0; sy < SCALE; sy++) {
        const py = offY + gy * SCALE + sy;
        for (let sx = 0; sx < SCALE; sx++) {
          const o = (py * SIZE + offX + gx * SCALE + sx) * 4;
          rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = 255;
        }
      }
    }
  }
  return rgba;
}

// ---- minimal PNG encoder ----
let crcTable;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function encodePNG(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0; // filter: none
    rgba.copy(raw, y * (1 + w * 4) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---- ICO container with one PNG-compressed 256x256 entry ----
function encodeICO(png) {
  const header = Buffer.alloc(6 + 16);
  header.writeUInt16LE(0, 0);  // reserved
  header.writeUInt16LE(1, 2);  // type: icon
  header.writeUInt16LE(1, 4);  // count
  header[6] = 0;               // width 256 -> 0
  header[7] = 0;               // height 256 -> 0
  header[8] = 0;               // palette
  header[9] = 0;               // reserved
  header.writeUInt16LE(1, 10); // planes
  header.writeUInt16LE(32, 12); // bpp
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(22, 18); // data offset
  return Buffer.concat([header, png]);
}

drawMonitorLogo();
const png = encodePNG(SIZE, SIZE, rasterize());
const outDir = path.join(__dirname, '..', 'build');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'icon.png'), png);
fs.writeFileSync(path.join(outDir, 'icon.ico'), encodeICO(png));
console.log('Wrote build/icon.png (' + png.length + ' bytes) and build/icon.ico');

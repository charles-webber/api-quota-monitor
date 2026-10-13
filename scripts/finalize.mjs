import { mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

mkdirSync('dist/icons', { recursive: true });
copyFileSync('manifest.json', 'dist/manifest.json');
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const name = Buffer.from(type); const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, crc]);
}
for (const size of [16, 32, 48, 128]) {
  const rows = Buffer.alloc((size * 4 + 1) * size);
  const segments = [[.20,.53,.34,.53],[.34,.53,.42,.29],[.42,.29,.53,.72],[.53,.72,.64,.43],[.64,.43,.80,.43]];
  for (let row = 0; row < size; row++) for (let column = 0; column < size; column++) {
    const horizontal = (column + .5) / size; const vertical = (row + .5) / size;
    const rounded = Math.hypot(Math.max(Math.abs(horizontal - .5) - .30, 0), Math.max(Math.abs(vertical - .5) - .30, 0));
    let distance = 1;
    for (const [startX, startY, endX, endY] of segments) {
      const deltaX = endX - startX; const deltaY = endY - startY;
      const along = Math.max(0, Math.min(1, ((horizontal - startX) * deltaX + (vertical - startY) * deltaY) / (deltaX * deltaX + deltaY * deltaY)));
      distance = Math.min(distance, Math.hypot(horizontal - startX - along * deltaX, vertical - startY - along * deltaY));
    }
    const wave = Math.max(0, Math.min(1, (.032 - distance) * size + .5));
    const offset = row * (size * 4 + 1) + column * 4 + 1;
    rows[offset] = Math.round(19 + wave * 91); rows[offset + 1] = Math.round(34 + wave * 197); rows[offset + 2] = Math.round(39 + wave * 144);
    rows[offset + 3] = Math.round(Math.max(0, Math.min(1, (.17 - rounded) * size + .5)) * 255);
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(size); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  writeFileSync(`dist/icons/${size}.png`, Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
}

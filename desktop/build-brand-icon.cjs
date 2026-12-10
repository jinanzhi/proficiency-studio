const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const sharp = require('sharp');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" fill="none">
  <defs>
    <linearGradient id="bg" x1="56" y1="24" x2="456" y2="488" gradientUnits="userSpaceOnUse">
      <stop stop-color="#20252f"/>
      <stop offset="0.55" stop-color="#14181f"/>
      <stop offset="1" stop-color="#0c0e13"/>
    </linearGradient>
    <radialGradient id="sparkGlow" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(349.3 162.7) scale(92)">
      <stop stop-color="#ff8c61" stop-opacity="0.42"/>
      <stop offset="0.55" stop-color="#e85d38" stop-opacity="0.14"/>
      <stop offset="1" stop-color="#e85d38" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ringGrad" x1="124" y1="124" x2="388" y2="388" gradientUnits="userSpaceOnUse">
      <stop stop-color="#faf8f3"/>
      <stop offset="1" stop-color="#dcd6ca"/>
    </linearGradient>
    <linearGradient id="sparkGrad" x1="316" y1="122" x2="384" y2="204" gradientUnits="userSpaceOnUse">
      <stop stop-color="#ffb088"/>
      <stop offset="0.5" stop-color="#ff7d52"/>
      <stop offset="1" stop-color="#d94e2a"/>
    </linearGradient>
  </defs>
  <rect x="20" y="20" width="472" height="472" rx="116" fill="url(#bg)"/>
  <rect x="20" y="20" width="472" height="472" rx="116" fill="url(#sparkGlow)"/>
  <rect x="23" y="23" width="466" height="466" rx="113" stroke="#ffffff" stroke-opacity="0.13" stroke-width="5"/>
  <path d="M 385.6 230.8 A 132 132 0 1 1 281.2 126.4" stroke="url(#ringGrad)" stroke-width="40" stroke-linecap="round"/>
  <path d="M 349.3 114.7 Q 353.8 158.2 397.3 162.7 Q 353.8 167.2 349.3 210.7 Q 344.8 167.2 301.3 162.7 Q 344.8 158.2 349.3 114.7 Z" fill="url(#sparkGrad)"/>
</svg>`;

const squircleMask = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><rect x="20" y="20" width="472" height="472" rx="116" fill="#fff"/></svg>`
);

function packIco(entries) {
  const header = Buffer.alloc(6 + entries.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  let offset = header.length;
  entries.forEach(({ size, png }, index) => {
    const pos = 6 + index * 16;
    header.writeUInt8(size === 256 ? 0 : size, pos);
    header.writeUInt8(size === 256 ? 0 : size, pos + 1);
    header.writeUInt8(0, pos + 2);
    header.writeUInt8(0, pos + 3);
    header.writeUInt16LE(1, pos + 4);
    header.writeUInt16LE(32, pos + 6);
    header.writeUInt32LE(png.length, pos + 8);
    header.writeUInt32LE(offset, pos + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...entries.map((entry) => entry.png)]);
}

async function loadMasterPng() {
  for (const name of ['custom-icon.png', 'custom-icon.jpg', 'custom-icon.jpeg', 'custom-icon.webp']) {
    const customPath = path.join(__dirname, name);
    if (fs.existsSync(customPath)) {
      console.log('Using custom icon:', customPath);
      return sharp(customPath)
        .resize(512, 512, { fit: 'cover', position: 'centre' })
        .composite([{ input: squircleMask, blend: 'dest-in' }])
        .png()
        .toBuffer();
    }
  }
  return sharp(Buffer.from(svg), { density: 300 }).resize(512, 512).png().toBuffer();
}

(async () => {
  const master = await loadMasterPng();
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const entries = [];
  for (const size of sizes) {
    const png = await sharp(master).resize(size, size).png().toBuffer();
    entries.push({ size, png });
  }
  const ico = packIco(entries);
  fs.writeFileSync(path.join(__dirname, 'proficiency.ico'), ico);
  const png256 = entries.find((entry) => entry.size === 256).png;
  fs.writeFileSync(path.join(__dirname, 'icon.png'), png256);
  console.log('Threshold Spark brand icons updated successfully.');
})();

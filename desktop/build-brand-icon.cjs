const fs = require('node:fs');
const path = require('node:path');

const sharp = require('sharp');

const svg = fs.readFileSync(path.join(__dirname,'proficiency.svg'));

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
  return sharp(svg, { density: 300 }).resize(512, 512).png().toBuffer();
}

(async () => {
  const master = await loadMasterPng();
  const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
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

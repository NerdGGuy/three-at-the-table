// Renders the app icons from one SVG mark: node tools/icons.mjs [folder]
import sharp from 'sharp';
const out = process.argv[2] || 'icons';
const svg = (k) => `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<rect width="512" height="512" fill="#12161F"/>
<g transform="translate(256 256) scale(${k}) translate(-60 -60.5)">
<polygon points="60,10 103.3,35 103.3,85 60,110 16.7,85 16.7,35" fill="#1B2130" stroke="#3A4359" stroke-width="3" stroke-linejoin="round"/>
<circle cx="60" cy="96" r="15" fill="#F2B544"/><circle cx="28.8" cy="42" r="15" fill="#6CB8F0"/><circle cx="91.2" cy="42" r="15" fill="#E5674F"/>
</g></svg>`;
const make = (k, size, name) => sharp(Buffer.from(svg(k))).resize(size, size).flatten({ background: '#12161F' }).png().toFile(`${out}/${name}`);
await make(3.7, 512, 'icon-512.png');
await make(3.7, 192, 'icon-192.png');
await make(2.9, 512, 'icon-maskable-512.png');   // mark kept inside the central safe zone
await make(3.5, 180, 'apple-touch-icon.png');
console.log('icons written');

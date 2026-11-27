// Builds the zip you upload to the Chrome Web Store and Edge Add-ons:
//   npm run package   ->   dist/prism-inbox-<version>.zip
// No dependencies. Only the files the extension needs go in.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const fail = (msg) => { console.error(`package: ${msg}`); process.exit(1); };

// ---- checks the stores would otherwise bounce ----
if (!/^\d+(\.\d+){0,3}$/.test(manifest.version)) fail(`bad manifest version ${manifest.version}`);
if (pkg.version !== manifest.version) fail(`package.json is ${pkg.version} but manifest.json is ${manifest.version}`);
if (manifest.key) fail('remove "key" from manifest.json before uploading');
if (manifest.name.length > 75) fail('name over 75 characters');
if (manifest.description.length > 132) fail('description over 132 characters');
const config = readFileSync(join(root, 'src/config.js'), 'utf8');
if (/CLIENT_ID\s*=\s*'[^']+'/.test(config)) fail('src/config.js has a built-in client ID. Store builds ship without one.');

const files = ['manifest.json', 'LICENSE'];
const walk = (dir, keep) => {
  for (const name of readdirSync(join(root, dir)).sort()) {
    const rel = join(dir, name);
    if (statSync(join(root, rel)).isDirectory()) walk(rel, keep);
    else if (keep(name)) files.push(rel.split(sep).join('/'));
  }
};
walk('src', () => true);
walk('icons', (n) => n.endsWith('.png'));

// Every file the manifest points at must be in the zip.
const referenced = [
  ...Object.values(manifest.icons || {}), ...Object.values(manifest.action?.default_icon || {}),
  manifest.options_page, manifest.background?.service_worker,
  ...(manifest.content_scripts || []).flatMap((c) => [...(c.js || []), ...(c.css || [])]),
].filter(Boolean);
for (const f of referenced) if (!files.includes(f)) fail(`manifest references missing file ${f}`);

// ---- minimal zip writer (deflate, no external tools) ----
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
// Fixed timestamp so the same source always gives the same zip.
const DOS_TIME = 0, DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

const locals = [], centrals = [];
let offset = 0;
for (const name of files) {
  const data = readFileSync(join(root, name));
  const packed = deflateRawSync(data, { level: 9 });
  const nameBuf = Buffer.from(name);
  const crc = crc32(data);
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6);
  head.writeUInt16LE(8, 8); head.writeUInt16LE(DOS_TIME, 10); head.writeUInt16LE(DOS_DATE, 12);
  head.writeUInt32LE(crc, 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22);
  head.writeUInt16LE(nameBuf.length, 26);
  locals.push(head, nameBuf, packed);
  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8);
  cen.writeUInt16LE(8, 10); cen.writeUInt16LE(DOS_TIME, 12); cen.writeUInt16LE(DOS_DATE, 14);
  cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(packed.length, 20); cen.writeUInt32LE(data.length, 24);
  cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42);
  centrals.push(cen, nameBuf);
  offset += head.length + nameBuf.length + packed.length;
}
const cenSize = centrals.reduce((n, b) => n + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(cenSize, 12); end.writeUInt32LE(offset, 16);

mkdirSync(join(root, 'dist'), { recursive: true });
const out = join(root, 'dist', `prism-inbox-${manifest.version}.zip`);
writeFileSync(out, Buffer.concat([...locals, ...centrals, end]));
console.log(`${relative(process.cwd(), out)}  (${files.length} files)`);
for (const f of files) console.log(`  ${f}`);

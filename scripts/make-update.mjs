// Packs the files the app can update without a new .ipk (webos/service/update.js) from build/ into dist/:
//   update-<version>.json.gz  the files      update.json  version, file name, SHA-256
// Upload both to the GitHub release, next to the .ipk.
//   node scripts/make-update.mjs   (scripts/build-tv.sh runs it)
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';

const ROOT = new URL('../', import.meta.url);
const { SHELL } = createRequire(import.meta.url)('../webos/service/update.js');
const APP = new URL('build/app/', ROOT);
const { version } = JSON.parse(await readFile(new URL('appinfo.json', APP), 'utf8'));

// boot.js is packed because the page refers to it; it is the .ipk's one that chooses the version
const files = {};
for (const f of (await readdir(APP)).sort())
  if (/\.(html|js|css|png|svg|jpg)$/.test(f) && !f.startsWith('app-icon')) files['app/' + f] = (await readFile(new URL(f, APP))).toString('base64');
files['service/core.cjs'] = (await readFile(new URL('build/service/core.cjs', ROOT))).toString('base64');

const pack = gzipSync(JSON.stringify({ version, files }), { level: 9 });
const file = `update-${version}.json.gz`;
await mkdir(new URL('dist/', ROOT), { recursive: true });
await writeFile(new URL('dist/' + file, ROOT), pack);
await writeFile(new URL('dist/update.json', ROOT), JSON.stringify({ version, file, sha256: createHash('sha256').update(pack).digest('hex'), shell: SHELL }, null, 2) + '\n');
console.log(`Update: dist/update.json + dist/${file} (${Math.round(pack.length / 1024)} KB; upload both to the release)`);

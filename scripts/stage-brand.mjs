// Copies the app and the service into build/ with the "Anyone TV" name, logo and app id, ready for packaging.
//   node scripts/stage-brand.mjs
import { cp, rm, readFile, writeFile, readdir } from 'node:fs/promises';

const ROOT = new URL('../', import.meta.url);
const b = { id: 'com.anyonetv.player', title: 'Anyone TV', assets: 'webos/brand/anyone/', bgColor: '#4a545e' };

const BUILD = new URL('build/', ROOT);
await rm(BUILD, { recursive: true, force: true });
await cp(new URL('webos/app/', ROOT), new URL('app/', BUILD), { recursive: true });
await cp(new URL('webos/service/', ROOT), new URL('service/', BUILD), { recursive: true });

for (const f of await readdir(new URL(b.assets, ROOT)))
  await cp(new URL(b.assets + f, ROOT), new URL('app/' + f, BUILD));

async function edit(rel, fn) {
  const u = new URL(rel, BUILD);
  await writeFile(u, fn(await readFile(u, 'utf8')));
}
// the sources use com.onetv.player; it is replaced with the real app id
const swapId = (s) => s.split('com.onetv.player').join(b.id);
await edit('app/appinfo.json', (s) => {
  const j = JSON.parse(swapId(s));
  j.title = b.title;
  j.vendor = 'Independent developer';
  j.bgColor = b.bgColor;
  return JSON.stringify(j, null, 2);
});
await edit('app/app.js', swapId);
await edit('app/index.html', (s) => s.replace(/<title>[^<]*<\/title>/, `<title>${b.title}</title>`).replace(/alt="[^"]*TV"/g, `alt="${b.title}"`));
for (const f of ['service/services.json', 'service/package.json', 'service/service.js']) await edit(f, swapId);

console.log(`${b.title} (${b.id}) -> build/`);

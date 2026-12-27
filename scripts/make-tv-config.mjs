// Writes the config.json of the TV background service.
// By default it contains NO personal data: no e-mail, no password, no device ID – you sign in
// on the TV, in the app's login screen, and the credentials are stored only there.
//   node scripts/make-tv-config.mjs        -> shareable package
//   node scripts/make-tv-config.mjs --my   -> also includes your own device ID (does not take a new device slot)
//   node scripts/make-tv-config.mjs --my --local-update  -> updates come from this computer (scripts/serve-update.mjs), not GitHub
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { localUrl } from './local-address.mjs';

const ROOT = new URL('../', import.meta.url);
const OWN = process.argv.includes('--my');
const LOCAL = process.argv.includes('--local-update');
if (LOCAL && !OWN) { console.error('--local-update only works together with --my'); process.exit(1); }
let session = {};
if (OWN) {
  try { session = JSON.parse(await readFile(new URL('.onetv-session.json', ROOT), 'utf8')); } catch {}
  if (!session.deviceId) console.warn('Warning: no saved device ID (.onetv-session.json), the TV will register as a new device.');
}

const extraCAs = [];
try {
  for (const f of await readdir(new URL('certs/', ROOT)))
    if (/\.(pem|crt)$/i.test(f)) extraCAs.push(await readFile(new URL(`certs/${f}`, ROOT), 'utf8'));
} catch {}

const config = {
  profile: 'android',
  // credentials are never written here; the device ID only with --my
  session: { deviceId: (OWN && session.deviceId) || '' },
  extraCAs,
  ...(LOCAL && { updateFrom: localUrl() }),
};
await writeFile(new URL('webos/service/config.json', ROOT), JSON.stringify(config, null, 2));
if (LOCAL) console.log(`Updates come from ${config.updateFrom}`);
console.log(`config.json written (profile: ${config.profile}, device ID: ${config.session.deviceId ? 'own, included' : 'none (shareable)'}, ${extraCAs.length} extra certificate(s))`);

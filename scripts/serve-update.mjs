// Serves the update in dist/my/ to a TV on the home network (package built with --my --local-update).
// Only update.json, update-<version>.json.gz and notes.json ({ "body": release notes }, optional) can be read.
//   node scripts/serve-update.mjs        (stop: Ctrl+C)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { localUrl, PORT } from './local-address.mjs';

const DIST = new URL('../dist/my/', import.meta.url);
createServer(async (req, res) => {
  const name = req.url.slice(1);
  let data = null;
  if (req.method === 'GET' && /^(update(-\d+\.\d+\.\d+\.json\.gz|\.json)|notes\.json)$/.test(name)) data = await readFile(new URL(name, DIST)).catch(() => null);
  console.log(`${new Date().toLocaleTimeString()}  ${req.socket.remoteAddress}  ${req.url}  ${data ? 200 : 404}`);
  res.writeHead(data ? 200 : 404).end(data || '');
}).listen(PORT, '0.0.0.0', () => console.log(`Update server: ${localUrl()}`));

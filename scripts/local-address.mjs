// This computer's address on the home network, for testing updates without a GitHub release.
import { networkInterfaces } from 'node:os';

export const PORT = 47810;
export function localUrl() {
  const all = Object.entries(networkInterfaces())
    .flatMap(([name, list]) => list.map((a) => ({ name, ...a })))
    .filter((a) => a.family === 'IPv4' && !a.internal && /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(a.address) && !/^(utun|bridge|vmnet|docker)/.test(a.name));
  if (!all.length) throw new Error('No home network address found');
  all.sort((a, b) => a.name.localeCompare(b.name));   // en0 first
  return `http://${all[0].address}:${PORT}/`;
}

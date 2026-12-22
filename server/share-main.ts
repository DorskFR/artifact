import { createServer } from 'node:http';
import { systemClock } from './clock.ts';
import { log } from './log.ts';
import { createShareServer } from './share-server.ts';
import { parsePasskeys } from './shares.ts';

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v.replace(/\/$/, '');
};
const passkeys = parsePasskeys(env.SHARE_PASSKEYS);
const server = createShareServer({
  origin: need('SHARE_ORIGIN'),
  publicOrigin: need('SHARE_PUBLIC_URL'),
  trust: { passkeys, origin: need('SHARE_ADMIN_URL') },
  now: systemClock,
  log,
});
createServer(server.handle).listen(8083, '0.0.0.0', () =>
  log('info', 'share server listening', { passkeys: passkeys.length }),
);
createServer((_req, res) => {
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(server.stats()));
}).listen(8085, '0.0.0.0');

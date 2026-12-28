import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { accessConfig } from './access.ts';
import { systemClock } from './clock.ts';
import { errorText, log } from './log.ts';
import { createAdminHandler, Shares } from './share-admin.ts';
import { parsePasskeys } from './shares.ts';

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v.replace(/\/$/, '');
};
const deps = {
  data: env.ARTIFACT_DATA ?? '/data',
  artifactOrigin: need('ARTIFACT_URL'),
  publicOrigin: need('SHARE_PUBLIC_URL'),
  trust: { passkeys: parsePasskeys(env.SHARE_PASSKEYS), origin: need('SHARE_ADMIN_URL') },
  page: readFileSync(new URL('./share-admin.html', import.meta.url), 'utf8'),
  // Without nginx in front a default name would be one that a client can send.
  access: accessConfig({ ...env, ARTIFACT_GROUPS_HEADER: need('ARTIFACT_GROUPS_HEADER') }),
  now: systemClock,
  log,
};
const shares = new Shares(deps);
const stats = env.SHARE_STATS_URL;

async function tick() {
  try {
    if (stats) {
      const res = await fetch(stats, { signal: AbortSignal.timeout(5000) }).catch(() => undefined);
      if (res?.ok) await shares.count(await res.json());
    }
    await shares.sweep();
  } catch (err) {
    log('error', 'share sweep failed', { error: errorText(err) });
  }
}

await tick();
setInterval(() => void tick(), 30_000).unref();
createServer(createAdminHandler(shares, deps)).listen(8082, '0.0.0.0', () =>
  log('info', 'share approval listening', { passkeys: deps.trust.passkeys.length }),
);

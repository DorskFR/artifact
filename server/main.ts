import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { accessConfig, isGroup } from './access.ts';
import { createHandler } from './app.ts';
import { systemClock } from './clock.ts';
import { Drawing } from './drawing.ts';
import { measureFit } from './fit.ts';
import { listArtifacts } from './index.ts';
import { Listing } from './listing.ts';
import { errorText, log } from './log.ts';
import { Store } from './store.ts';
import { Thumbnailer } from './thumbs.ts';

const env = process.env;
const ROOT = env.ARTIFACT_ROOT ?? '/data/a';
const PORT = Number(env.PORT ?? 8081);
const HOST = env.HOST ?? '127.0.0.1';
const WARM_MS = Number(env.ARTIFACT_WARM_MS ?? 60_000);
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const origin = env.ARTIFACT_ORIGIN ?? 'http://127.0.0.1:8080';
const chromium = env.CHROMIUM ?? '/usr/bin/chromium-headless-shell';
const drawing = new Drawing();
let measuring: Promise<unknown> = Promise.resolve();

const thumbs = new Thumbnailer({
  root: ROOT,
  cacheDir: env.ARTIFACT_CACHE ?? '/cache/thumbs',
  origin,
  chromium,
  pdftoppm: env.PDFTOPPM ?? '/usr/bin/pdftoppm',
  drawing,
});
const store = new Store({ data: dirname(resolve(ROOT)), now: systemClock, log });
await store.open();
const listing = new Listing(() => listArtifacts(ROOT, (id) => store.meta(id)), systemClock);

const access = accessConfig(env);
if (access.open) log('warn', 'ARTIFACT_OPEN is set: everybody sees every page');

const handle = createHandler({
  access,
  groups: (env.ARTIFACT_GROUPS ?? '').split(',').filter(isGroup),
  root: ROOT,
  dist: resolve(env.ARTIFACT_DIST ?? 'dist'),
  version,
  hmmEndpoint: env.ARTIFACT_HMM_ENDPOINT ?? '',
  tool: env.ARTIFACT_TOOL ?? '',
  guide: {
    site: (env.ARTIFACT_URL || `http://${HOST}:${PORT}`).replace(/\/$/, ''),
    cert: env.ARTIFACT_TOOL_CERT || 'client.crt',
    key: env.ARTIFACT_TOOL_KEY || 'client.key',
  },
  shareAdmin: env.SHARE_ADMIN_URL ?? '',
  artifacts: () => listing.get(),
  store,
  changed: () => listing.clear(),
  measure: (id) => {
    const next = measuring.then(() =>
      drawing.during(id, () => measureFit({ chromium, origin }, id)),
    );
    const settled = next.catch((err) => {
      log('warn', 'not measured', { id, error: errorText(err) });
      return undefined;
    });
    measuring = settled;
    return settled;
  },
  thumb: (a) => thumbs.get(a),
  drawing,
});

async function warm() {
  try {
    await store.sweep();
    listing.clear();
    for (const a of await listing.get()) await thumbs.get(a);
  } catch (err) {
    log('error', 'warm failed', { error: errorText(err) });
  }
}

createServer((req, res) => {
  handle(req, res).catch((err) => {
    log('error', 'request failed', { path: req.url, error: errorText(err) });
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end('{"error":"internal"}');
    } else res.destroy();
  });
}).listen(PORT, HOST, () => {
  log('info', 'listening', { host: HOST, port: PORT, root: ROOT, version });
  void warm();
  if (WARM_MS > 0) setInterval(() => void warm(), WARM_MS).unref();
});

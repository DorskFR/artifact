import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { createHandler } from './app.ts';
import { systemClock } from './clock.ts';
import { listArtifacts } from './index.ts';
import { Listing } from './listing.ts';
import { errorText, log } from './log.ts';
import { Thumbnailer } from './thumbs.ts';

const env = process.env;
const ROOT = env.ARTIFACT_ROOT ?? '/data/a';
const PORT = Number(env.PORT ?? 8081);
const HOST = env.HOST ?? '127.0.0.1';
const WARM_MS = Number(env.ARTIFACT_WARM_MS ?? 60_000);
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const thumbs = new Thumbnailer({
  root: ROOT,
  cacheDir: env.ARTIFACT_CACHE ?? '/cache/thumbs',
  origin: env.ARTIFACT_ORIGIN ?? 'http://127.0.0.1:8080',
  chromium: env.CHROMIUM ?? '/usr/bin/chromium-headless-shell',
  pdftoppm: env.PDFTOPPM ?? '/usr/bin/pdftoppm',
});
const listing = new Listing(() => listArtifacts(ROOT), systemClock);

const handle = createHandler({
  root: ROOT,
  dist: resolve(env.ARTIFACT_DIST ?? 'dist'),
  version,
  hmmEndpoint: env.ARTIFACT_HMM_ENDPOINT ?? '',
  artifacts: () => listing.get(),
  thumb: (a) => thumbs.get(a),
});

async function warm() {
  try {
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

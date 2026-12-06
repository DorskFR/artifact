import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { ID_RE, readArtifact } from './index.ts';
import type { ArtifactSummary } from './types.ts';

export interface AppDeps {
  root: string;
  dist: string;
  version: string;
  hmmEndpoint: string;
  artifacts: () => Promise<ArtifactSummary[]>;
  thumb: (a: ArtifactSummary) => Promise<string | undefined>;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function sendFile(res: ServerResponse, path: string, cache: string) {
  const st = await stat(path).catch(() => undefined);
  if (!st?.isFile()) return false;
  res.writeHead(200, {
    'content-type': MIME[extname(path)] ?? 'application/octet-stream',
    'content-length': st.size,
    'cache-control': cache,
    'x-content-type-options': 'nosniff',
  });
  createReadStream(path).pipe(res);
  return true;
}

const IMMUTABLE = 'public, max-age=31536000, immutable';

export function createHandler(deps: AppDeps) {
  const { root, dist, version, hmmEndpoint, artifacts, thumb } = deps;

  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://local');
    const path = url.pathname;
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'method' });

    if (path === '/healthz') return json(res, 200, { ok: true });
    if (path === '/version') return json(res, 200, { version });
    if (path === '/_api/meta') return json(res, 200, { version, hmmEndpoint });

    if (path === '/_api/artifacts') return json(res, 200, await artifacts());

    const detail = /^\/_api\/artifacts\/([^/]+)$/.exec(path)?.[1];
    if (detail) {
      const a = await readArtifact(root, detail);
      return a ? json(res, 200, a) : json(res, 404, { error: 'not found' });
    }

    const thumbId = /^\/_api\/thumbs\/([^/]+)$/.exec(path)?.[1];
    if (thumbId) {
      if (!ID_RE.test(thumbId)) return json(res, 404, { error: 'not found' });
      const a =
        (await artifacts()).find((x) => x.id === thumbId) ?? (await readArtifact(root, thumbId));
      const file = a && (await thumb(a));
      if (!file) return json(res, 404, { error: 'no thumbnail' });
      const versioned = url.searchParams.get('v') === String(a.updated);
      await sendFile(res, file, versioned ? IMMUTABLE : 'no-cache');
      return;
    }

    if (path.startsWith('/_ui/')) {
      const file = normalize(join(dist, path));
      const cache = path.startsWith('/_ui/immutable/') ? IMMUTABLE : 'no-cache';
      if (file.startsWith(`${dist}/`) && (await sendFile(res, file, cache))) return;
      return json(res, 404, { error: 'not found' });
    }

    if (path === '/' || path === '/index.html') {
      if (await sendFile(res, join(dist, 'index.html'), 'no-cache')) return;
    }
    return json(res, 404, { error: 'not found' });
  };
}

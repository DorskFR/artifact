import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { type Fit, fitPage } from './fit.ts';
import { describe, ID_RE, readArtifact } from './index.ts';
import { type Edit, type Publish, type Store, StoreError } from './store.ts';
import type { ArtifactSummary } from './types.ts';

export interface AppDeps {
  root: string;
  dist: string;
  version: string;
  hmmEndpoint: string;
  shareAdmin: string;
  artifacts: () => Promise<ArtifactSummary[]>;
  store: Store;
  changed: () => void;
  measure: (id: string) => Promise<Fit | undefined>;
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

const BODY_MAX = 4 * 1024 * 1024;

async function body(req: IncomingMessage): Promise<unknown> {
  if (!req.headers['content-type']?.startsWith('application/json'))
    throw new StoreError(415, 'expected JSON');
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > BODY_MAX) throw new StoreError(413, 'too large');
  }
  try {
    const v: unknown = JSON.parse(raw);
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch {}
  throw new StoreError(400, 'invalid JSON');
}

const IMMUTABLE = 'public, max-age=31536000, immutable';

export function createHandler(deps: AppDeps) {
  const {
    root,
    dist,
    version,
    hmmEndpoint,
    shareAdmin,
    artifacts,
    thumb,
    store,
    changed,
    measure,
  } = deps;

  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://local');
    const path = url.pathname;
    if (req.method === 'POST') {
      const action =
        /^\/_api\/(?:publish|artifacts\/([^/]+)\/(edit|remove|restore|star|move))$/.exec(path);
      // nginx sets this header from the verified client certificate and overwrites any sent value.
      const writer = req.headers['x-artifact-writer'] === '1';
      // Readers may star and change the folder, but only from our own pages: a published page has no origin, so it
      // counts as cross-site.
      const reader =
        /^(star|move)$/.test(action?.[2] ?? '') && req.headers['sec-fetch-site'] === 'same-origin';
      if (!writer && !reader) return json(res, 403, { error: 'forbidden' });
      if (!action) return json(res, 404, { error: 'not found' });
      try {
        const input = await body(req);
        const [, key = '', verb] = action;
        const out =
          verb === 'edit'
            ? await store.edit(key, input as Edit)
            : verb === 'remove'
              ? await store.remove(key)
              : verb === 'restore'
                ? await store.restore(key)
                : verb === 'star'
                  ? await store.star(key, (input as { on?: unknown }).on)
                  : verb === 'move'
                    ? await store.edit(key, { project: (input as Edit).project })
                    : await store.publish(input as Publish);
        changed();
        return json(res, 200, out);
      } catch (err) {
        if (err instanceof StoreError) return json(res, err.status, { error: err.message });
        throw err;
      }
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'method' });

    if (path === '/healthz') return json(res, 200, { ok: true });
    if (path === '/version') return json(res, 200, { version });
    if (path === '/_api/meta') return json(res, 200, { version, hmmEndpoint, shareAdmin });

    if (path === '/_api/artifacts') return json(res, 200, await artifacts());

    const detail = /^\/_api\/artifacts\/([^/]+)$/.exec(path)?.[1];
    if (detail) {
      const id = store.resolve(detail);
      const a = id && (await readArtifact(root, id));
      const meta = a ? store.meta(a.id) : undefined;
      return a
        ? json(res, 200, {
            ...describe(a, meta),
            history: meta?.versions ?? [],
            session: meta?.session,
            refs: meta?.refs ?? [],
            related: store.related(a.id),
          })
        : json(res, 404, { error: 'not found' });
    }

    const measured = /^\/_api\/(fit-page\/([^/]+)|artifacts\/([^/]+)\/fit)$/.exec(path);
    if (measured) {
      const id = store.resolve(measured[2] ?? measured[3] ?? '');
      const a = id && (await readArtifact(root, id));
      if (!a) return json(res, 404, { error: 'not found' });
      if (measured[3]) return json(res, 200, (await measure(a.id)) ?? { width: 0, screen: 0 });
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      });
      return res.end(fitPage(`/a/${a.id}/${a.entry.split('/').map(encodeURIComponent).join('/')}`));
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

    const page = /^\/p\/([^/]+)$/.exec(path)?.[1];
    if (page) {
      const id = store.resolve(page);
      if (!id || !(await stat(join(root, id)).catch(() => undefined)))
        return json(res, 404, { error: 'not found' });
      if (await sendFile(res, join(dist, 'index.html'), 'no-cache')) return;
    }

    if (path === '/' || path === '/index.html') {
      if (await sendFile(res, join(dist, 'index.html'), 'no-cache')) return;
    }
    return json(res, 404, { error: 'not found' });
  };
}

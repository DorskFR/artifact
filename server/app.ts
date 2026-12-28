import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { type AccessConfig, maySee, type Viewer, viewerOf } from './access.ts';
import { type Fit, fitPage } from './fit.ts';
import { describe, readArtifact } from './index.ts';
import { type Edit, type Publish, type Store, StoreError } from './store.ts';
import type { ArtifactSummary } from './types.ts';

export interface AppDeps {
  root: string;
  dist: string;
  version: string;
  hmmEndpoint: string;
  shareAdmin: string;
  access: AccessConfig;
  /** Offered in the menus. */
  groups: readonly string[];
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

const PRIVATE = 'private, no-cache';
const KEPT = 'private, max-age=31536000, immutable';
const IMMUTABLE = 'public, max-age=31536000, immutable';

/**
 * public: the same for everybody, says nothing about any page.
 * page: names one page in its address; who may not see it gets the answer for a missing one.
 * gate: the same question, asked by nginx, which takes 403 for a no and 404 for a fault.
 * filtered: answers with what the viewer sees, and nothing else.
 * The two for changes: from the site's own pages too, or by the uploader alone.
 */
export type Access = 'public' | 'page' | 'gate' | 'filtered' | 'own-page-change' | 'upload-change';

interface Call {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  viewer: Viewer;
  sees: (id: string) => boolean;
  /** First group of the address. */
  key: string;
  /** Set for `page` and `gate` routes: exists, and the viewer may see it. */
  id: string;
}

export interface Route {
  name: string;
  method: 'GET' | 'POST';
  path: RegExp;
  access: Access;
  run: (c: Call) => unknown;
}

const decoded = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return '';
  }
};

export function createRoutes(deps: AppDeps): Route[] {
  const { root, dist, version, hmmEndpoint, shareAdmin, artifacts, thumb, store, measure } = deps;

  const missing = (res: ServerResponse) => json(res, 404, { error: 'not found' });
  const shell = async ({ res }: Call) => {
    if (!(await sendFile(res, join(dist, 'index.html'), 'no-cache'))) missing(res);
  };
  /** Rights are the owner's business. */
  const rights = (id: string, viewer: Viewer) =>
    viewer.owner ? { visibleTo: store.meta(id)?.visibleTo, seenBy: store.seenBy(id) } : {};

  const change = (
    name: string,
    path: RegExp,
    access: 'own-page-change' | 'upload-change',
    save: (key: string, input: Record<string, unknown>) => Promise<unknown>,
  ): Route => ({
    name,
    method: 'POST',
    path,
    access,
    run: async ({ req, res, key }) => {
      const out = await save(key, (await body(req)) as Record<string, unknown>);
      deps.changed();
      json(res, 200, out);
    },
  });

  return [
    {
      name: 'health',
      method: 'GET',
      path: /^\/healthz$/,
      access: 'public',
      run: ({ res }) => json(res, 200, { ok: true }),
    },
    {
      name: 'version',
      method: 'GET',
      path: /^\/version$/,
      access: 'public',
      run: ({ res }) => json(res, 200, { version }),
    },
    {
      name: 'assets',
      method: 'GET',
      path: /^\/_ui\/./,
      access: 'public',
      run: async ({ res, url }) => {
        const file = normalize(join(dist, url.pathname));
        const cache = url.pathname.startsWith('/_ui/immutable/') ? IMMUTABLE : 'no-cache';
        if (!file.startsWith(`${dist}/_ui/`) || !(await sendFile(res, file, cache))) missing(res);
      },
    },
    { name: 'home', method: 'GET', path: /^\/(?:index\.html)?$/, access: 'public', run: shell },
    {
      name: 'meta',
      method: 'GET',
      path: /^\/_api\/meta$/,
      access: 'filtered',
      run: ({ res, viewer }) =>
        json(res, 200, {
          version,
          hmmEndpoint,
          owner: viewer.owner,
          ...(viewer.owner ? { shareAdmin, groups: deps.groups, folders: store.folders() } : {}),
        }),
    },
    {
      name: 'list',
      method: 'GET',
      path: /^\/_api\/artifacts$/,
      access: 'filtered',
      run: async ({ res, viewer, sees }) =>
        json(
          res,
          200,
          (await artifacts())
            .filter((a) => sees(a.id))
            .map((a) => ({ ...a, ...rights(a.id, viewer) })),
        ),
    },
    {
      // nginx lets nothing through to a version that does not know this address, because it knows no rights either.
      name: 'rights',
      method: 'GET',
      path: /^\/_rights$/,
      access: 'public',
      run: ({ res }) => {
        res.writeHead(204);
        res.end();
      },
    },
    {
      // Asked by nginx before it serves a file; not reachable from outside.
      name: 'visible',
      method: 'GET',
      path: /^\/_visible\/([^/]+)$/,
      access: 'gate',
      run: ({ res, id }) => {
        res.writeHead(204, store.seenBy(id).length ? { 'x-artifact-shared': '1' } : {});
        res.end();
      },
    },
    { name: 'page', method: 'GET', path: /^\/p\/([^/]+)$/, access: 'page', run: shell },
    {
      name: 'detail',
      method: 'GET',
      path: /^\/_api\/artifacts\/([^/]+)$/,
      access: 'page',
      run: async ({ res, id, viewer, sees }) => {
        const a = await readArtifact(root, id);
        if (!a) return missing(res);
        const meta = store.meta(id);
        json(res, 200, {
          ...describe(a, meta),
          ...rights(id, viewer),
          history: meta?.versions ?? [],
          session: viewer.owner ? meta?.session : undefined,
          refs: meta?.refs ?? [],
          related: store.related(id, sees),
        });
      },
    },
    {
      name: 'thumb',
      method: 'GET',
      path: /^\/_api\/thumbs\/([^/]+)$/,
      access: 'page',
      run: async ({ res, url, id }) => {
        const a = (await artifacts()).find((x) => x.id === id) ?? (await readArtifact(root, id));
        const file = a && (await thumb(a));
        if (!file) return json(res, 404, { error: 'no thumbnail' });
        const keep = url.searchParams.get('v') === String(a.updated) && !store.seenBy(id).length;
        await sendFile(res, file, keep ? KEPT : PRIVATE);
      },
    },
    {
      name: 'fit',
      method: 'GET',
      path: /^\/_api\/artifacts\/([^/]+)\/fit$/,
      access: 'page',
      run: async ({ res, id }) => json(res, 200, (await measure(id)) ?? { width: 0, screen: 0 }),
    },
    {
      name: 'fit-page',
      method: 'GET',
      path: /^\/_api\/fit-page\/([^/]+)$/,
      access: 'page',
      run: async ({ res, id }) => {
        const a = await readArtifact(root, id);
        if (!a) return missing(res);
        const type = 'text/html; charset=utf-8';
        res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
        res.end(fitPage(`/a/${id}/${a.entry.split('/').map(encodeURIComponent).join('/')}`));
      },
    },
    change('publish', /^\/_api\/publish$/, 'upload-change', (_, input) =>
      store.publish(input as unknown as Publish),
    ),
    change('edit', /^\/_api\/artifacts\/([^/]+)\/edit$/, 'upload-change', (key, input) =>
      store.edit(key, input as Edit),
    ),
    change('remove', /^\/_api\/artifacts\/([^/]+)\/remove$/, 'upload-change', (key) =>
      store.remove(key),
    ),
    change('restore', /^\/_api\/artifacts\/([^/]+)\/restore$/, 'upload-change', (key) =>
      store.restore(key),
    ),
    change('star', /^\/_api\/artifacts\/([^/]+)\/star$/, 'own-page-change', (key, input) =>
      store.star(key, input.on),
    ),
    change('move', /^\/_api\/artifacts\/([^/]+)\/move$/, 'own-page-change', (key, { project }) =>
      store.edit(key, { project } as Edit),
    ),
    change(
      'visibility',
      /^\/_api\/artifacts\/([^/]+)\/visibility$/,
      'own-page-change',
      async (key, { visibleTo }) => {
        // Left out, it must not mean null, which can open the page.
        if (visibleTo === undefined) throw new StoreError(400, 'invalid groups');
        return store.edit(key, { visibleTo } as Edit);
      },
    ),
    change(
      'folder-visibility',
      /^\/_api\/folders\/([^/]+)\/visibility$/,
      'own-page-change',
      (key, { visibleTo }) => store.setFolder(decoded(key), visibleTo),
    ),
  ];
}

export function createHandler(deps: AppDeps, routes = createRoutes(deps)) {
  const { store } = deps;
  const missing = (res: ServerResponse) => json(res, 404, { error: 'not found' });

  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://local');
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    if (method !== 'GET' && method !== 'POST') return json(res, 405, { error: 'method' });
    // nginx sets this header from the verified client certificate and overwrites any sent value.
    const uploader = req.headers['x-artifact-writer'] === '1';
    const viewer = viewerOf(req.headers, deps.access, uploader);
    const sees = (id: string) => maySee(viewer, store.seenBy(id));
    const forbidden = () => json(res, 403, { error: 'forbidden' });
    if (method === 'POST' && !viewer.owner) return forbidden();

    const route = routes.find((r) => r.method === method && r.path.test(url.pathname));
    if (!route) return missing(res);
    const key = route.path.exec(url.pathname)?.[1] ?? '';
    const call = { req, res, url, viewer, sees, key, id: '' };

    switch (route.access) {
      case 'public':
      case 'filtered':
        break;
      case 'gate':
      case 'page': {
        const id = store.resolve(key);
        if (!id || !store.meta(id) || !sees(id))
          return route.access === 'gate' ? forbidden() : missing(res);
        call.id = id;
        break;
      }
      case 'own-page-change':
        // A published page has no origin, so what its scripts send counts as cross-site.
        if (!viewer.owner || (!uploader && req.headers['sec-fetch-site'] !== 'same-origin'))
          return forbidden();
        break;
      case 'upload-change':
        if (!uploader) return forbidden();
        break;
      default:
        throw new Error(`no access rule: ${route.name}`);
    }
    try {
      await route.run(call);
    } catch (err) {
      if (!(err instanceof StoreError)) throw err;
      json(res, err.status, { error: err.message });
    }
  };
}

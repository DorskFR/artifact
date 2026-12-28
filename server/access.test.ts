import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accessConfig } from './access.ts';
import { type AppDeps, createHandler, createRoutes } from './app.ts';
import { listArtifacts } from './index.ts';
import { sha } from './store.test-util.ts';
import { Store } from './store.ts';

const id = (c: string) => c.repeat(32);
const SECRET = id('1');
const WORK = id('2');
const CLOSED = id('3');
const KIN = id('4');
const LOOSE = id('5');
const GONE = id('6');
const NOWHERE = id('f');
const PAGES = [SECRET, WORK, CLOSED, KIN, LOOSE];
const slugOf: Record<string, string> = {
  [SECRET]: 'secret-plan',
  [WORK]: 'work-plan',
  [CLOSED]: 'closed-plan',
  [KIN]: 'kin-plan',
  [LOOSE]: 'loose-plan',
  [GONE]: 'gone-plan',
  [NOWHERE]: 'no-such-plan',
};

const VIEWERS: Record<string, { headers: Record<string, string>; sees: string[] }> = {
  uploader: { headers: { 'x-artifact-writer': '1' }, sees: PAGES },
  admin: { headers: { 'x-artifact-groups': 'admin,everyone' }, sees: PAGES },
  work: { headers: { 'x-artifact-groups': 'lab, work' }, sees: [WORK] },
  family: { headers: { 'x-artifact-groups': 'everyone,family' }, sees: [KIN] },
  'no groups': { headers: { 'x-artifact-groups': '' }, sees: [] },
  'no header': { headers: {}, sees: [] },
  'forged headers': {
    headers: {
      'x-tegata-groups': 'admin',
      'x-artifact-writer': '0',
      'x-artifact-owner': '1',
      'x-artifact-groups': 'administrator,admin2,not admin,"admin",ADMIN',
    },
    sees: [],
  },
};

/** Every route by name. A new one fails here until somebody says who may use it. */
const EXPECTED: Record<string, { access: string; path: (key: string) => string }> = {
  health: { access: 'public', path: () => '/healthz' },
  version: { access: 'public', path: () => '/version' },
  assets: { access: 'public', path: () => '/_ui/app.js' },
  home: { access: 'public', path: () => '/' },
  rights: { access: 'public', path: () => '/_rights' },
  meta: { access: 'filtered', path: () => '/_api/meta' },
  list: { access: 'filtered', path: () => '/_api/artifacts' },
  visible: { access: 'gate', path: (k) => `/_visible/${k}` },
  page: { access: 'page', path: (k) => `/p/${k}` },
  detail: { access: 'page', path: (k) => `/_api/artifacts/${k}` },
  thumb: { access: 'page', path: (k) => `/_api/thumbs/${k}` },
  fit: { access: 'page', path: (k) => `/_api/artifacts/${k}/fit` },
  'fit-page': { access: 'page', path: (k) => `/_api/fit-page/${k}` },
  publish: { access: 'upload-change', path: () => '/_api/publish' },
  edit: { access: 'upload-change', path: (k) => `/_api/artifacts/${k}/edit` },
  remove: { access: 'upload-change', path: (k) => `/_api/artifacts/${k}/remove` },
  restore: { access: 'upload-change', path: (k) => `/_api/artifacts/${k}/restore` },
  star: { access: 'own-page-change', path: (k) => `/_api/artifacts/${k}/star` },
  move: { access: 'own-page-change', path: (k) => `/_api/artifacts/${k}/move` },
  visibility: { access: 'own-page-change', path: (k) => `/_api/artifacts/${k}/visibility` },
  'folder-visibility': {
    access: 'own-page-change',
    path: () => '/_api/folders/work/visibility',
  },
};

let dir: string;
let base: string;
let server: Server;
let store: Store;
let deps: AppDeps;

async function publish(page: string, project: string | undefined, more = {}) {
  await mkdir(join(dir, '_staging', page));
  await writeFile(join(dir, '_staging', page, 'index.html'), page);
  await store.publish({
    staging: page,
    files: { 'index.html': sha(page) },
    slug: slugOf[page],
    title: `Title of ${slugOf[page]}`,
    project,
    refs: [{ kind: 'link', title: 'shared', url: 'https://tickets.example/1' }],
    ...more,
  });
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'access-'));
  await mkdir(join(dir, 'dist', '_ui'), { recursive: true });
  await writeFile(join(dir, 'dist', 'index.html'), '<!doctype html>');
  await writeFile(join(dir, 'dist', '_ui', 'app.js'), '');
  await writeFile(join(dir, 'thumb.webp'), 'thumb');
  store = new Store({ data: dir, now: () => Date.now(), log: () => undefined });
  await store.open();
  await store.setFolder('work', ['work']);
  await publish(SECRET, 'plans');
  await publish(WORK, 'work');
  await publish(CLOSED, 'work', { visibleTo: [] });
  await publish(KIN, 'plans', { visibleTo: ['family'] });
  await publish(LOOSE, undefined);
  await publish(GONE, 'work');
  await store.remove(GONE);
  deps = {
    store,
    access: accessConfig({}),
    groups: ['work', 'family'],
    changed: () => undefined,
    measure: async () => ({ width: 390, screen: 390 }),
    root: join(dir, 'a'),
    dist: join(dir, 'dist'),
    version: '1.2.3',
    hmmEndpoint: '',
    shareAdmin: 'https://approve.example',
    artifacts: () => listArtifacts(join(dir, 'a'), (x) => store.meta(x)),
    thumb: async () => join(dir, 'thumb.webp'),
  };
  const handle = createHandler(deps);
  server = createServer((req, res) => void handle(req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((r) => server.close(r));
  await rm(dir, { recursive: true, force: true });
});

const get = async (path: string, headers: Record<string, string>) => {
  const res = await fetch(base + path, { headers });
  const kept = [...res.headers].filter(([name]) => name !== 'date');
  return { status: res.status, body: await res.text(), headers: kept };
};
const post = (path: string, headers: Record<string, string>, body: unknown = {}) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

describe('every route', () => {
  it('is in the table with its access', () => {
    const routes = Object.fromEntries(createRoutes(deps).map((r) => [r.name, r.access]));
    expect(routes).toEqual(
      Object.fromEntries(Object.entries(EXPECTED).map(([name, e]) => [name, e.access])),
    );
  });

  it('is reached by the address in the table', () => {
    const routes = createRoutes(deps);
    for (const [name, e] of Object.entries(EXPECTED))
      expect(routes.find((r) => r.path.test(e.path(WORK)))?.name).toBe(name);
  });
});

const pageRoutes = Object.entries(EXPECTED).filter(([, e]) => /^(page|gate)$/.test(e.access));
const changes = Object.entries(EXPECTED).filter(([, e]) => e.access.endsWith('-change'));

for (const [who, { headers, sees }] of Object.entries(VIEWERS)) {
  const owner = sees.length === PAGES.length;

  describe(who, () => {
    it.each(pageRoutes)('%s: sees its pages, the rest is like nothing there', async (name, e) => {
      for (const form of [(x: string) => x, (x: string) => slugOf[x] ?? '']) {
        const nothing = await get(e.path(form(NOWHERE)), headers);
        expect(nothing.status).toBe(name === 'visible' ? 403 : 404);
        for (const page of [...PAGES, GONE]) {
          const seen = await get(e.path(form(page)), headers);
          if (sees.includes(page)) expect(seen.status).toBeLessThan(300);
          else expect(seen).toEqual(nothing);
        }
      }
    });

    it('lists its pages only', async () => {
      const { body } = await get('/_api/artifacts', headers);
      const ids = JSON.parse(body).map((a: { id: string }) => a.id);
      expect(ids.sort()).toEqual([...sees].sort());
      for (const page of PAGES) if (!sees.includes(page)) expect(body).not.toContain(slugOf[page]);
      if (!owner) expect(body).not.toMatch(/visibleTo|seenBy/);
    });

    it('learns about related pages, rights and the approval page only what it may', async () => {
      for (const page of sees) {
        const { body } = await get(`/_api/artifacts/${page}`, headers);
        const related = JSON.parse(body).related.map((r: { id: string }) => r.id);
        expect(related.sort()).toEqual(sees.filter((x) => x !== page).sort());
        if (!owner) expect(body).not.toMatch(/visibleTo|seenBy/);
      }
      const meta = JSON.parse((await get('/_api/meta', headers)).body);
      expect(meta.owner).toBe(owner);
      if (!owner) expect(Object.keys(meta).sort()).toEqual(['hmmEndpoint', 'owner', 'version']);
    });

    it('is sent no name of a page or folder it does not see, on any route', async () => {
      const folderOf: Record<string, string> = {
        [SECRET]: 'plans',
        [WORK]: 'work',
        [CLOSED]: 'work',
        [KIN]: 'plans',
      };
      const own = new Set(sees.flatMap((x) => [slugOf[x], folderOf[x]]));
      const foreign = [...Object.values(slugOf), 'plans', 'work'].filter((x) => !own.has(x));
      for (const [name, e] of Object.entries(EXPECTED))
        for (const page of [...PAGES, GONE, NOWHERE]) {
          const all = [await get(e.path(page), headers)];
          if (!owner)
            all.push(
              await post(e.path(page), headers).then(async (r) => ({
                status: r.status,
                body: await r.text(),
                headers: [...r.headers],
              })),
            );
          const sent = JSON.stringify(all);
          if (!owner) for (const x of foreign) expect(sent, `${name}: ${x}`).not.toContain(x);
        }
    });

    if (!owner)
      it.each(changes)('%s: refused alike, whatever is there', async (_, e) => {
        for (const page of [...PAGES, GONE, NOWHERE]) {
          const own = { ...headers, 'sec-fetch-site': 'same-origin' };
          const res = await post(e.path(page), own, { visibleTo: ['work'], project: 'work' });
          expect(res.status).toBe(403);
          expect(await res.text()).toBe('{"error":"forbidden"}');
        }
      });
  });
}

describe('the owner', () => {
  const admin = { 'x-artifact-groups': 'admin' };
  const own = { ...admin, 'sec-fetch-site': 'same-origin' };

  it('changes rights from the own pages, not from a published one', async () => {
    const path = `/_api/artifacts/${LOOSE}/visibility`;
    for (const site of ['cross-site', 'same-site', 'none', undefined]) {
      const from: Record<string, string> = site ? { ...admin, 'sec-fetch-site': site } : admin;
      for (const p of [path, '/_api/folders/plans/visibility'])
        expect((await post(p, from, { visibleTo: ['family'] })).status).toBe(403);
    }
    expect((await post(path, own, { visibleTo: ['family'] })).status).toBe(200);
    expect(store.seenBy(LOOSE)).toEqual(['family']);
    expect((await post(path, own, { visibleTo: null })).status).toBe(200);
    expect(store.seenBy(LOOSE)).toEqual([]);
  });

  it('does not open a page by an unclear request', async () => {
    for (const visibleTo of [undefined, 'work', ['a b'], [''], [1], {}])
      expect((await post(`/_api/artifacts/${CLOSED}/visibility`, own, { visibleTo })).status).toBe(
        400,
      );
    expect(store.seenBy(CLOSED)).toEqual([]);
  });

  it('keeps edit, remove, restore and publish to the uploader', async () => {
    for (const [name, e] of changes.filter(([, x]) => x.access === 'upload-change'))
      expect((await post(e.path(SECRET), own)).status, name).toBe(403);
  });
});

describe('rights over time', () => {
  const work = { 'x-artifact-groups': 'work' };
  const status = async (page: string) => (await get(`/p/${page}`, work)).status;

  it('follow the folder, a move, a new version, a removal and a restart', async () => {
    await store.edit(SECRET, { project: 'work' });
    expect(await status(SECRET)).toBe(200);
    await store.edit(SECRET, { project: 'plans' });
    expect(await status(SECRET)).toBe(404);

    await publish(CLOSED, undefined, { note: 'again' });
    expect(await status(CLOSED)).toBe(404);
    await store.remove(CLOSED);
    await store.restore(CLOSED);
    expect(await status(CLOSED)).toBe(404);

    await store.setFolder('work', []);
    expect(await status(WORK)).toBe(404);
    await store.setFolder('work', ['work']);

    const again = new Store({ data: dir, now: () => Date.now(), log: () => undefined });
    await again.open();
    expect([WORK, CLOSED, KIN, SECRET].map((x) => again.seenBy(x))).toEqual([
      ['work'],
      [],
      ['family'],
      [],
    ]);
    expect(JSON.parse(await readFile(join(dir, 'folders.json'), 'utf8'))).toEqual({
      work: ['work'],
    });
  });

  it('are asked anew for pages others see', async () => {
    const admin = { 'x-artifact-groups': 'admin' };
    const cache = async (page: string) => {
      const list = JSON.parse((await get('/_api/artifacts', admin)).body);
      const { updated } = list.find((a: { id: string }) => a.id === page);
      const { headers } = await get(`/_api/thumbs/${page}?v=${updated}`, admin);
      return Object.fromEntries(headers)['cache-control'];
    };
    expect(await cache(WORK)).toBe('private, no-cache');
    expect(await cache(SECRET)).toContain('private, max-age');
    const shared = async (page: string) =>
      Object.fromEntries((await get(`/_visible/${page}`, admin)).headers)['x-artifact-shared'];
    expect(await shared(WORK)).toBe('1');
    expect(await shared(SECRET)).toBeUndefined();
  });
});

describe('a store without a proxy', () => {
  it('is closed unless told to be open', () => {
    expect(accessConfig({}).open).toBe(false);
    expect(accessConfig({ ARTIFACT_OPEN: 'true' }).open).toBe(false);
    expect(accessConfig({ ARTIFACT_OPEN: '1' }).open).toBe(true);
  });
});

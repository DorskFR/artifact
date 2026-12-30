import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accessConfig } from './access.ts';
import { type AppDeps, createHandler, createRoutes } from './app.ts';
import { Drawing } from './drawing.ts';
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
const BIN = id('7');
const LAB = id('8');
/** Lies in a folder of the owner, who shows it to `work`: seen, never changed. */
const SHOWN = id('d');
const NOWHERE = id('f');
const PAGES = [SECRET, WORK, CLOSED, KIN, LOOSE, LAB, SHOWN];
const slugOf: Record<string, string> = {
  [SECRET]: 'secret-plan',
  [WORK]: 'work-plan',
  [CLOSED]: 'closed-plan',
  [KIN]: 'kin-plan',
  [LOOSE]: 'loose-plan',
  [GONE]: 'gone-plan',
  [BIN]: 'binned-plan',
  [LAB]: 'attic-notes',
  [SHOWN]: 'shown-plan',
  [NOWHERE]: 'no-such-plan',
};

interface Who {
  headers: Record<string, string>;
  sees: string[];
  /** Pages it may change, of the ones there and of the removed ones. */
  changes?: string[];
}

// `attic` is a group and a folder of the same name that nobody gave it: names alone must never open or lend a folder.
const VIEWERS: Record<string, Who> = {
  uploader: { headers: { 'x-artifact-writer': '1' }, sees: PAGES, changes: [...PAGES, GONE, BIN] },
  admin: {
    headers: { 'x-artifact-groups': 'admin,everyone' },
    sees: PAGES,
    changes: [...PAGES, GONE, BIN],
  },
  work: {
    headers: { 'x-artifact-groups': 'attic, work' },
    sees: [WORK, SHOWN],
    changes: [WORK, GONE],
  },
  attic: { headers: { 'x-artifact-groups': 'attic' }, sees: [] },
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
  'upload-page': { access: 'writer', path: () => '/upload' },
  guide: { access: 'writer', path: () => '/_api/guide' },
  tool: { access: 'writer', path: () => '/_api/tool' },
  removed: { access: 'writer', path: () => '/_api/removed' },
  staging: { access: 'public', path: () => `/_may-upload/work.${NOWHERE}` },
  drawing: { access: 'public', path: (k) => `/_drawing/${k}` },
  publish: { access: 'manage-change', path: () => '/_api/publish' },
  edit: { access: 'manage-change', path: (k) => `/_api/artifacts/${k}/edit` },
  remove: { access: 'manage-change', path: (k) => `/_api/artifacts/${k}/remove` },
  restore: { access: 'manage-change', path: (k) => `/_api/artifacts/${k}/restore` },
  star: { access: 'own-page-change', path: (k) => `/_api/artifacts/${k}/star` },
  move: { access: 'own-page-change', path: (k) => `/_api/artifacts/${k}/move` },
  visibility: { access: 'own-page-change', path: (k) => `/_api/artifacts/${k}/visibility` },
  'folder-visibility': {
    access: 'own-page-change',
    path: () => '/_api/folders/work/visibility',
  },
  'folder-managers': { access: 'own-page-change', path: () => '/_api/folders/work/managers' },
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
  await writeFile(join(dir, 'tool'), '#!/bin/sh\nVERSION = "7"\n');
  store = new Store({ data: dir, now: () => Date.now(), log: () => undefined });
  await store.open();
  await store.setFolder('work', ['work']);
  await store.setManagers('work', ['work']);
  await publish(LAB, 'attic');
  await publish(SECRET, 'plans');
  await publish(WORK, 'work');
  await publish(CLOSED, 'work', { visibleTo: [] });
  await publish(SHOWN, 'plans', { visibleTo: ['work'] });
  await publish(KIN, 'plans', { visibleTo: ['family'] });
  await publish(LOOSE, undefined);
  await publish(GONE, 'work');
  await store.remove(GONE);
  await publish(BIN, 'plans');
  await store.remove(BIN);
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
    tool: join(dir, 'tool'),
    guide: { site: 'https://pages.example', cert: 'c.crt', key: 'c.key' },
    thumb: async () => join(dir, 'thumb.webp'),
    drawing: new Drawing(),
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

for (const [who, { headers, sees, changes: own = [] }] of Object.entries(VIEWERS)) {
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
      if (!owner)
        expect(Object.keys(meta).sort()).toEqual(
          ['hmmEndpoint', 'owner', 'version', ...(own.length ? ['manages', 'tool'] : [])].sort(),
        );
    });

    it('is sent no name of a page or folder it does not see, on any route', async () => {
      const folderOf: Record<string, string> = {
        [SECRET]: 'plans',
        [WORK]: 'work',
        [CLOSED]: 'work',
        [KIN]: 'plans',
        [SHOWN]: 'plans',
        [LAB]: 'attic',
      };
      const known = new Set(sees.flatMap((x) => [slugOf[x], folderOf[x]]));
      const foreign = [...Object.values(slugOf), 'plans', 'work', 'attic'].filter(
        (x) => !known.has(x) && !own.some((p) => slugOf[p] === x),
      );
      for (const [name, e] of Object.entries(EXPECTED))
        for (const page of [...PAGES, GONE, NOWHERE]) {
          const all = [await get(e.path(page), headers)];
          if (!owner)
            all.push(
              // Of another page of this site: nothing is changed.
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

    if (!owner && !own.length)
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

const manage = changes.filter(([, x]) => x.access === 'manage-change').map(([name]) => name);
const ownPage = { 'sec-fetch-site': 'same-origin' };

describe('pages for whoever may upload', () => {
  it.each(Object.entries(VIEWERS))('%s', async (_, { headers, changes: own = [] }) => {
    for (const path of ['/upload', '/_api/removed', '/_api/tool', '/_api/guide']) {
      const seen = await get(path, headers);
      if (own.length) expect(seen.status).toBe(200);
      else expect(seen).toEqual(await get(`${path}x`, headers));
    }
    if (own.length) {
      expect(JSON.parse((await get('/_api/meta', headers)).body).tool).toEqual({ version: '7' });
      const list = JSON.parse((await get('/_api/removed', headers)).body);
      const there = list.map((a: { id: string }) => a.id).sort();
      expect(there).toEqual([GONE, BIN].filter((x) => own.includes(x)).sort());
    }
  });
});

describe('a group with a folder of its own', () => {
  const work = { 'x-artifact-groups': 'attic,work', ...ownPage };
  const OUTSIDE = [SHOWN, SECRET, CLOSED, KIN, LOOSE, LAB, BIN, id('9')];
  const say = async (path: string, body: unknown, headers: Record<string, string> = work) => {
    const res = await post(path, headers, body);
    return { status: res.status, body: await res.json() };
  };
  let n = 0;
  /** What nginx lets through into the staging area. */
  async function stage(content: string, group = 'work') {
    const staging = `${group ? `${group}.` : ''}${String(++n).padStart(32, '0')}`;
    await mkdir(join(dir, '_staging', staging));
    await writeFile(join(dir, '_staging', staging, 'index.html'), content);
    return { staging, files: { 'index.html': sha(content) } };
  }

  it.each(['edit', 'remove', 'restore'])('%s: a page outside is like no page', async (verb) => {
    const answers = new Set<string>();
    for (const page of OUTSIDE) {
      for (const key of [page, slugOf[page] ?? 'nothing-here'])
        answers.add(JSON.stringify(await say(`/_api/artifacts/${key}/${verb}`, { title: 'mine' })));
    }
    expect([...answers]).toHaveLength(1);
    expect([...answers][0]).toContain('"status":404');
    for (const page of PAGES) expect(store.meta(page)?.title).toBe(`Title of ${slugOf[page]}`);
  });

  it('publish: another page by `to`, by its id or by a staging id is like no page', async () => {
    const answers = new Set<string>();
    for (const page of OUTSIDE)
      for (const target of [{ to: page }, { to: slugOf[page] ?? 'nothing-here' }, { id: page }])
        answers.add(
          JSON.stringify(await say('/_api/publish', { ...(await stage('new')), ...target })),
        );
    expect([...answers]).toHaveLength(1);
    expect([...answers][0]).toContain('"status":404');
    for (const page of PAGES) expect(store.meta(page)?.versions).toHaveLength(1);
  });

  it('publish: takes files from its own staging area only', async () => {
    for (const group of ['', 'attic', 'family', 'admin']) {
      const res = await say('/_api/publish', { ...(await stage('x', group)), title: 'x' });
      expect(res.status).toBe(400);
    }
    for (const staging of [`work.${id('1')}/../${id('1')}`, '../a', `work.work.${id('1')}`])
      expect((await say('/_api/publish', { ...(await stage('x')), staging })).status).toBe(400);
  });

  it('another folder is refused alike, whether it exists or not', async () => {
    for (const project of ['plans', 'attic', 'no-such-folder', 'Work', 'work ']) {
      const made = await say('/_api/publish', { ...(await stage('x')), project });
      const moved = await say(`/_api/artifacts/${WORK}/edit`, { project });
      if (project.trim() === 'work') continue;
      for (const res of [made, moved])
        expect(res).toEqual({ status: 403, body: { error: 'you cannot write to this folder' } });
    }
    expect(store.meta(WORK)?.project).toBe('work');
  });

  it('cannot say who sees a page, star it or change a folder', async () => {
    for (const visibleTo of [null, [], ['work'], ['family']]) {
      expect((await say(`/_api/artifacts/${WORK}/edit`, { visibleTo })).status).toBe(403);
      const made = { ...(await stage('x')), visibleTo };
      expect((await say('/_api/publish', made)).status).toBe(403);
    }
    for (const [name, e] of changes)
      if (!manage.includes(name))
        expect(await say(e.path(WORK), { on: true, managedBy: ['attic'] }), name).toEqual({
          status: 403,
          body: { error: 'forbidden' },
        });
    expect(store.managers()).toEqual({ work: ['work'] });
  });

  it('is refused from a published page and without a browser that names its own', async () => {
    for (const site of ['cross-site', 'same-site', 'none', ''])
      for (const name of manage)
        expect(
          (await say(EXPECTED[name]?.path(WORK) ?? '', {}, { ...work, 'sec-fetch-site': site }))
            .status,
        ).toBe(403);
  });

  it('learns nothing from related pages', async () => {
    const tell = (x: string) => say(`/_api/artifacts/${WORK}/edit`, { related: [x] });
    for (const page of [SECRET, CLOSED, LAB]) {
      const { status, body } = await tell(page);
      expect({ status, error: body.error.replace(page, 'x') }).toEqual({
        status: 400,
        error: 'unknown artifact: x',
      });
      expect((await tell(id('9'))).status).toBe(400);
    }
  });

  it('gets addresses of its own, so a taken one tells nothing', async () => {
    const edit = (slug: string) => say(`/_api/artifacts/${WORK}/edit`, { slug });
    expect((await edit('secret-plan')).body.slug).toBe('work--secret-plan');
    expect((await edit('work--other')).body.slug).toBe('work--other');
    await store.edit(WORK, { slug: 'work-plan' });
    const made = await say('/_api/publish', { ...(await stage('x')), title: 'Secret plan' });
    expect(made.body.slug).toBe('work--secret-plan');
    await expect(store.edit(SECRET, { slug: 'work--mine' })).rejects.toMatchObject({ status: 400 });
    await store.remove(made.body.id);
  });

  it('uploads, renames, replaces, removes and brings back', async () => {
    const made = await say('/_api/publish', {
      ...(await stage('<title>First</title>')),
      session: { url: 'https://sessions.example/1' },
    });
    const { id: page } = made.body;
    expect(made).toEqual({ status: 200, body: { id: page, slug: 'work--first', version: 1 } });
    expect(store.meta(page)).toMatchObject({ project: 'work' });
    expect(store.meta(page)?.session).toBeUndefined();
    expect(store.seenBy(page)).toEqual(['work']);
    const next = await say('/_api/publish', { ...(await stage('second')), to: 'work--first' });
    expect(next.body.version).toBe(2);
    expect((await say(`/_api/artifacts/${page}/edit`, { title: 'Better' })).status).toBe(200);
    expect((await say(`/_api/artifacts/${page}/remove`, {})).status).toBe(200);
    expect((await get(`/p/${page}`, work)).status).toBe(404);
    expect((await say(`/_api/artifacts/${page}/restore`, {})).status).toBe(200);
    expect((await get(`/p/${page}`, work)).status).toBe(200);
    await store.edit(page, { visibleTo: [] });
    expect((await say(`/_api/artifacts/${page}/remove`, {})).status).toBe(404);
    await store.remove(page);
  });

  it('sees its new page although the folder is closed to it', async () => {
    await store.setFolder('work', []);
    const { body } = await say('/_api/publish', { ...(await stage('x')), title: 'New' });
    expect((await get(`/p/${body.id}`, work)).status).toBe(200);
    await store.setFolder('work', ['work']);
    await store.remove(body.id);
  });

  it('ends when the owner takes the folder back', async () => {
    const admin = { 'x-artifact-groups': 'admin', ...ownPage };
    const set = (managedBy: string[]) =>
      say('/_api/folders/work/managers', { managedBy }, admin).then((r) => r.status);
    expect(await set([])).toBe(200);
    expect((await say(`/_api/artifacts/${WORK}/edit`, { title: 'x' })).status).toBe(403);
    expect((await get('/upload', work)).status).toBe(404);
    expect(await set(['work'])).toBe(200);
    const again = new Store({ data: dir, now: () => Date.now(), log: () => undefined });
    await again.open();
    expect(again.managers()).toEqual({ work: ['work'] });
  });
});

describe('the guide', () => {
  const read = async (groups: string) =>
    (await get('/_api/guide', { 'x-artifact-groups': groups })).body;

  it('names the group of its reader and no other folder', async () => {
    await store.setManagers('work', ['crew', 'work']);
    for (const group of ['work', 'crew']) {
      const text = await read(`attic,${group}`);
      expect(text).toContain(`id=${group}.$(openssl`);
      expect(text).toContain('folder "work"');
      expect(text).not.toMatch(/plans|attic|--visible-to|--project/);
    }
    expect(await read('crew')).not.toContain('work.$(');
    await store.setManagers('work', ['work']);
  });

  it('shows the owner the plain staging area and the folders option', async () => {
    const text = await read('admin');
    expect(text).toContain('id=$(openssl');
    expect(text).toContain('--visible-to');
    expect(text).toContain('https://pages.example/_api/tool');
  });

  it.each(['admin', 'work'])('tells %s about the keychain of a Mac', async (groups) => {
    const text = await read(groups);
    expect(text).toContain('in the keychain when there is no file: the key stays there');
    expect(text).toContain('artifact login --keychain NAME');
    expect(text).toContain('/usr/bin/curl -fsS --cert NAME https://pages.example/_api/tool');
    expect(text).toContain('/usr/bin/curl -sS --fail-with-body --cert NAME -H');
  });
});

describe('a file on its way in', () => {
  const ask = async (name: string, headers: Record<string, string>, size = '5') => {
    const res = await fetch(`${base}/_may-upload/${name}`, {
      headers: { 'x-upload-size': size, ...headers },
    });
    return res.headers.get('x-refused') ?? res.status;
  };
  it.each(Object.entries(VIEWERS))('%s', async (_, { headers, sees, changes: own = [] }) => {
    const owner = sees.length === PAGES.length;
    const from = { ...headers, ...ownPage };
    expect(await ask(id('a'), from)).toBe(owner ? 204 : 'hidden');
    expect(await ask(`work.${id('a')}`, from)).toBe(!owner && own.length ? 204 : 'hidden');
    for (const name of [`attic.${id('a')}`, `family.${id('a')}`, 'work.x', 'x', `.${id('a')}`])
      expect(await ask(name, from)).toBe('hidden');
    if (!headers['x-artifact-writer'])
      expect(await ask(`work.${id('a')}`, { ...headers, 'sec-fetch-site': 'cross-site' })).toBe(
        'hidden',
      );
  });

  it('stops a group at its limit, counting what it never published', async () => {
    const by = { owner: false, groups: ['work'] };
    const MB = 1024 * 1024;
    let free = 3000 * MB;
    const small = new Store({
      data: dir,
      now: () => Date.now() + 2 * 3_600_000,
      log: () => undefined,
      free: async () => free,
    });
    await small.open();
    await small.sweep();
    const name = `work.${id('b')}`;
    expect(await small.refuses(by, name, 200 * MB)).toBeUndefined();
    expect(await small.refuses(by, name, 201 * MB)).toBe('much');
    await mkdir(join(dir, '_staging', `work.${id('c')}`));
    await writeFile(join(dir, '_staging', `work.${id('c')}`, 'left'), Buffer.alloc(2 * MB));
    expect(await small.refuses(by, name, 199 * MB)).toBe('much');
    await small.sweep();
    expect(await small.refuses(by, name, 199 * MB)).toBeUndefined();
    free = 1025 * MB;
    expect(await small.refuses(by, name, 2 * MB)).toBe('full');
    expect(await small.refuses(by, name, Number.NaN)).toBe('full');
    expect(await small.refuses({ owner: true, groups: [] }, id('b'), 2 * MB)).toBeUndefined();
  });
});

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

  it('uploads from the own pages, not from a published one', async () => {
    for (const name of manage)
      expect((await post(EXPECTED[name]?.path(SECRET) ?? '', admin)).status, name).toBe(403);
    expect((await post(`/_api/artifacts/${SECRET}/edit`, own)).status).toBe(200);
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

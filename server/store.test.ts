import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { walk } from './index.ts';
import { sha } from './store.test-util.ts';
import { Store, slugify } from './store.ts';

const id = (c: string) => c.repeat(32);
const A = id('a');
const B = id('b');
const DAY = 86_400_000;
let dir: string;
let now: number;
let store: Store;

const make = async () => {
  const s = new Store({ data: dir, now: () => now, log: () => undefined });
  await s.open();
  return s;
};
const read = (...p: string[]) => readFile(join(dir, ...p), 'utf8');
const ino = async (...p: string[]) => (await stat(join(dir, ...p))).ino;

async function write(root: string, files: Record<string, string>, ageMs = 0) {
  for (const [path, body] of Object.entries(files)) {
    const abs = join(dir, root, path);
    await mkdir(dirname(abs), { recursive: true });
    // Uploads land by rename, which leaves the old inode to earlier versions.
    await writeFile(`${abs}.part`, body);
    await utimes(`${abs}.part`, (now - ageMs) / 1000, (now - ageMs) / 1000);
    await rename(`${abs}.part`, abs);
  }
}
const hashes = (files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([path, body]) => [path, sha(body)]));
const publish = async (staging: string, files: Record<string, string>, more = {}) => {
  await write(`_staging/${staging}`, files);
  return store.publish({ staging, files: hashes(files), ...more });
};
const everything = async () =>
  (await readdir(dir, { recursive: true })).filter((p) => !p.startsWith('_staging')).sort();

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'store-'));
  now = Date.now();
  store = await make();
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('slugify', () => {
  it('makes short readable addresses', () => {
    expect(slugify('Post-mortem: node-2 update outage, 2026-01-20')).toBe(
      'post-mortem-node-2-update-outage-2026-01-20',
    );
    expect(slugify('Ōya: Réseau')).toBe('oya-reseau');
    expect(slugify('日本語')).toBe('');
    expect(slugify('word '.repeat(40)).length).toBeLessThanOrEqual(60);
  });
});

describe('publish', () => {
  it('keeps the id and every earlier version on update', async () => {
    const first = await publish(A, {
      'index.html': '<title>Plan</title>one',
      'img/x.png': 'pixels',
      'old.txt': 'x',
    });
    expect(first).toEqual({ id: A, slug: 'plan', version: 1 });
    now += 1000;
    const second = await publish(
      B,
      { 'index.html': '<title>Plan two</title>two', 'img/x.png': 'pixels' },
      { to: 'plan', note: 'shorter' },
    );
    expect(second).toEqual({ id: A, slug: 'plan', version: 2 });
    expect(await read('a', A, 'index.html')).toContain('two');
    expect(await read('v', A, '1', 'index.html')).toContain('one');
    expect(await read('v', A, '2', 'index.html')).toContain('two');
    expect(await readdir(join(dir, 'a', A))).toEqual(['.sandbox', 'img', 'index.html']);
    expect(await ino('v', A, '1', 'img/x.png')).toBe(await ino('v', A, '2', 'img/x.png'));
    expect(store.meta(A)?.versions.map((v) => v.note)).toEqual([undefined, 'shorter']);
    expect(await readdir(join(dir, '.swap'))).toEqual([]);
  });

  it('adds no version when nothing changed', async () => {
    await publish(A, { 'index.html': 'same' });
    now += 5000;
    expect((await publish(B, { 'index.html': 'same' }, { to: A })).version).toBe(1);
  });

  it('marks new versions for the sandbox, leaves earlier ones alone and hides the mark', async () => {
    await write(`a/${A}`, { 'index.html': 'old' });
    store = await make();
    await publish(B, { 'index.html': 'new' }, { to: A });
    await expect(read('v', A, '1', '.sandbox')).rejects.toThrow();
    expect(await read('a', A, '.sandbox')).toBe('');
    expect((await walk(join(dir, 'v', A, '2'))).map((f) => f.path)).toEqual(['index.html']);
    await write(`_staging/${B}`, { 'index.html': 'x', '.sandbox': 'y' });
    await expect(
      store.publish({ staging: B, files: hashes({ 'index.html': 'x', '.sandbox': 'y' }) }),
    ).rejects.toThrow('incomplete');
  });
  it('gives each artifact its own address and refuses a taken one', async () => {
    await publish(A, { 'index.html': '<title>Plan</title>' });
    expect((await publish(B, { 'index.html': '<title>Plan</title>' })).slug).toBe('plan-2');
    await expect(store.edit(B, { slug: 'plan' })).rejects.toMatchObject({ status: 409 });
    await expect(store.edit(B, { slug: '../x' })).rejects.toMatchObject({ status: 400 });
  });

  it('refuses unknown targets, traversal and script links without touching the live copy', async () => {
    await publish(A, { 'index.html': 'one' });
    await expect(publish(B, { 'index.html': 'two' }, { to: 'nope' })).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      store.publish({ staging: '../a', files: hashes({ x: '' }) }),
    ).rejects.toMatchObject({ status: 400 });
    const refs = [{ kind: 'pr', title: 'x', url: 'javascript:alert(1)' }];
    await expect(
      store.publish({ staging: B, files: hashes({ 'index.html': 'two' }), to: A, refs }),
    ).rejects.toMatchObject({ status: 400 });
    expect(await read('a', A, 'index.html')).toBe('one');
  });

  it('relates artifacts both ways and through a shared link', async () => {
    const refs = [{ kind: 'ticket', title: 'T', url: 'https://t.example/1' }];
    await publish(A, { 'index.html': '<title>One</title>' }, { refs });
    await publish(B, { 'index.html': '<title>Two</title>' }, { refs });
    await publish(id('c'), { 'index.html': '<title>Three</title>' }, { related: ['one'] });
    expect(
      store
        .related(A, () => true)
        .map((r) => r.slug)
        .sort(),
    ).toEqual(['three', 'two']);
    expect(store.related(id('c'), () => true).map((r) => r.slug)).toEqual(['one']);
  });
});

describe('atomic publish', () => {
  it('keeps every version when publishes run at the same time', async () => {
    await publish(A, { 'index.html': 'v1' });
    const ids = Array.from({ length: 12 }, (_, i) => (i + 16).toString(16).padStart(32, '0'));
    const done = await Promise.all(
      ids.map((s, i) => publish(s, { 'index.html': `body ${i}`, [`f${i}`]: 'x' }, { to: A })),
    );
    expect(done.map((d) => d.version).sort((a, b) => a - b)).toEqual(ids.map((_, i) => i + 2));
    for (const [i, d] of done.entries()) {
      expect(await read('v', A, String(d.version), 'index.html')).toBe(`body ${i}`);
      expect((await readdir(join(dir, 'v', A, String(d.version)))).sort()).toEqual([
        '.sandbox',
        `f${i}`,
        'index.html',
      ]);
    }
    const last = done.find((d) => d.version === 13);
    expect(await read('a', A, 'index.html')).toBe(`body ${done.indexOf(last as never)}`);
  });

  it('gives a reader the old version or the new one, never a mix', async () => {
    const pair = (n: number) => ({ 'index.html': `n${n}`, 'data.txt': `n${n}` });
    await publish(A, pair(0));
    let running = true;
    const seen = new Set<string>();
    const reader = (async () => {
      while (running) {
        const at = await realpath(join(dir, 'a', A));
        const [x, y] = await Promise.all([
          readFile(join(at, 'index.html'), 'utf8'),
          readFile(join(at, 'data.txt'), 'utf8'),
        ]);
        expect(x).toBe(y);
        seen.add(x);
      }
    })();
    for (let n = 1; n <= 25; n++)
      await publish(n.toString(16).padStart(32, '0'), pair(n), { to: A });
    running = false;
    await reader;
    expect(seen.size).toBeGreaterThan(1);
  });

  it('shows nothing of an interrupted upload', async () => {
    await publish(A, { 'index.html': 'one', 'b.txt': 'b' });
    const before = await everything();
    const files = hashes({ 'index.html': 'two, complete', 'b.txt': 'b' });
    await write(`_staging/${B}`, { 'index.html': 'two, complete' });
    await expect(store.publish({ staging: B, files, to: A })).rejects.toMatchObject({
      status: 400,
    });
    await write(`_staging/${B}`, { 'index.html': 'two, comp', 'b.txt': 'b' });
    await expect(store.publish({ staging: B, files, to: A })).rejects.toMatchObject({
      status: 400,
    });
    expect(await everything()).toEqual(before);
    expect(await read('a', A, 'index.html')).toBe('one');
    expect(store.meta(A)?.versions).toHaveLength(1);
    await write(`_staging/${B}`, { 'index.html': 'two, complete' });
    expect((await store.publish({ staging: B, files, to: A })).version).toBe(2);
  });

  it('is unaffected by uploads that arrive after publishing', async () => {
    await publish(A, { 'index.html': 'one' });
    await write(`_staging/${A}`, { 'index.html': 'late', 'extra.txt': 'late' });
    expect(await read('v', A, '1', 'index.html')).toBe('one');
    expect(await readdir(join(dir, 'v', A, '1'))).toEqual(['.sandbox', 'index.html']);
  });

  it('recovers from a crash before or after the version was saved', async () => {
    await publish(A, { 'index.html': 'one' });
    await write(`v/${A}/2`, { 'index.html': 'half' });
    store = await make();
    expect(await readdir(join(dir, 'v', A))).toEqual(['1']);
    await publish(B, { 'index.html': 'two' }, { to: A });
    await rm(join(dir, 'a', A));
    await symlink(join('..', 'v', A, '1'), join(dir, 'a', A));
    store = await make();
    expect(await read('a', A, 'index.html')).toBe('two');
  });

  it('creates or updates a fixed id', async () => {
    expect(await publish(B, { 'index.html': 'one' }, { id: A })).toMatchObject({
      id: A,
      version: 1,
    });
    expect(await publish(B, { 'index.html': 'two' }, { id: A })).toMatchObject({
      id: A,
      version: 2,
    });
    await expect(publish(B, { 'index.html': 'x' }, { id: '../../x' })).rejects.toMatchObject({
      status: 400,
    });
  });
});

describe('remove', () => {
  it('keeps removed artifacts and all their versions for 30 days', async () => {
    await publish(A, { 'index.html': '<title>Gone</title>' });
    await publish(B, { 'index.html': '<title>Gone</title>2' }, { to: A });
    await store.remove('gone');
    expect(store.resolve('gone')).toBeUndefined();
    expect(await readdir(join(dir, 'a'))).toEqual([]);
    await expect(publish(B, { 'index.html': 'new' }, { id: A })).rejects.toMatchObject({
      status: 409,
    });
    expect(await store.restore(A)).toEqual({ id: A, slug: 'gone' });
    expect(await read('a', A, 'index.html')).toContain('2');
    expect(store.meta(A)?.versions).toHaveLength(2);
    await store.remove(A);
    now += 29 * DAY;
    await store.sweep();
    expect(await readdir(join(dir, '.trash'))).toEqual([A]);
    now += 2 * DAY;
    await store.sweep();
    await expect(store.restore(A)).rejects.toMatchObject({ status: 404 });
  });
});

describe('open', () => {
  it('turns plain directories into versions once, without losing anything', async () => {
    await write(`a/${A}`, { 'index.html': '<title>Old page</title>', 'img/x.png': 'p' }, DAY);
    store = await make();
    expect((await lstat(join(dir, 'a', A))).isSymbolicLink()).toBe(true);
    expect(await read('a', A, 'img/x.png')).toBe('p');
    expect(store.meta(A)).toMatchObject({ slug: 'old-page', versions: [{ n: 1 }] });
    store = await make();
    expect(store.meta(A)?.versions).toHaveLength(1);
  });

  it('keeps a last direct edit as its own version', async () => {
    await publish(A, { 'index.html': 'one' });
    await rm(join(dir, 'a', A));
    await write(`a/${A}`, { 'index.html': 'edited' });
    store = await make();
    expect(store.meta(A)?.versions).toHaveLength(2);
    expect(await read('v', A, '1', 'index.html')).toBe('one');
    expect(await read('a', A, 'index.html')).toBe('edited');
  });

  it('finishes an interrupted conversion', async () => {
    await write(`.swap/${A}`, { 'index.html': '<title>Kept</title>' });
    store = await make();
    expect(await read('a', A, 'index.html')).toContain('Kept');
    expect(store.resolve('kept')).toBe(A);
  });

  it('keeps a star over a restart and a new version', async () => {
    await publish(A, { 'index.html': 'one' });
    await store.star(A, true);
    await publish(B, { 'index.html': 'two' }, { to: A });
    store = await make();
    expect(store.meta(A)?.starred).toBe(now);
    expect(store.meta(A)?.versions).toHaveLength(2);
  });
});

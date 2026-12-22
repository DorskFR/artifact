import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
const publish = async (staging: string, files: Record<string, string>, more = {}) => {
  await write(`_staging/${staging}`, files);
  return store.publish({ staging, ...more });
};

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
    expect(await readdir(join(dir, 'a', A))).toEqual(['img', 'index.html']);
    expect(await ino('v', A, '1', 'img/x.png')).toBe(await ino('a', A, 'img/x.png'));
    expect(store.meta(A)?.versions.map((v) => v.note)).toEqual([undefined, 'shorter']);
    expect(await readdir(join(dir, '.swap'))).toEqual([]);
  });

  it('adds no version when nothing changed', async () => {
    await publish(A, { 'index.html': 'same' });
    now += 5000;
    expect((await publish(B, { 'index.html': 'same' }, { to: A })).version).toBe(1);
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
    await expect(store.publish({ staging: '../a' })).rejects.toMatchObject({ status: 400 });
    const refs = [{ kind: 'pr', title: 'x', url: 'javascript:alert(1)' }];
    await expect(store.publish({ staging: B, to: A, refs })).rejects.toMatchObject({ status: 400 });
    expect(await read('a', A, 'index.html')).toBe('one');
  });

  it('relates artifacts both ways and through a shared link', async () => {
    const refs = [{ kind: 'ticket', title: 'T', url: 'https://t.example/1' }];
    await publish(A, { 'index.html': '<title>One</title>' }, { refs });
    await publish(B, { 'index.html': '<title>Two</title>' }, { refs });
    await publish(id('c'), { 'index.html': '<title>Three</title>' }, { related: ['one'] });
    expect(
      store
        .related(A)
        .map((r) => r.slug)
        .sort(),
    ).toEqual(['three', 'two']);
    expect(store.related(id('c')).map((r) => r.slug)).toEqual(['one']);
  });
});

describe('sweep', () => {
  it('records direct uploads once they settle and keeps what they replace', async () => {
    await write(`a/${A}`, { 'index.html': '<title>Journal</title>one' }, 60_000);
    await store.sweep();
    expect(store.meta(A)).toBeUndefined();
    now += 10 * 60_000;
    await store.sweep();
    expect(store.meta(A)).toMatchObject({ slug: 'journal', versions: [{ n: 1 }] });
    await write(`a/${A}`, { 'index.html': '<title>Journal</title>two' });
    now += 10 * 60_000;
    await store.sweep();
    await store.sweep();
    expect(store.meta(A)?.versions).toHaveLength(2);
    expect(await read('v', A, '1', 'index.html')).toContain('one');
  });

  it('keeps removed artifacts for 30 days', async () => {
    await publish(A, { 'index.html': '<title>Gone</title>' });
    await rm(join(dir, 'a', A), { recursive: true });
    await store.sweep();
    expect(store.resolve('gone')).toBeUndefined();
    expect(await store.restore(A)).toEqual({ id: A, slug: 'gone' });
    expect(await read('a', A, 'index.html')).toContain('Gone');
    await store.sweep();
    expect(store.meta(A)?.versions).toHaveLength(1);
    await rm(join(dir, 'a', A), { recursive: true });
    await store.sweep();
    now += 29 * DAY;
    await store.sweep();
    expect(await readdir(join(dir, '.trash'))).toEqual([A]);
    now += 2 * DAY;
    await store.sweep();
    await expect(store.restore(A)).rejects.toMatchObject({ status: 404 });
  });

  it('does not retire everything when the volume looks empty', async () => {
    for (let i = 0; i < 12; i++)
      await write(`a/${i.toString(16).padStart(32, '0')}`, { 'a.txt': 'x' }, DAY);
    await store.sweep();
    await rename(join(dir, 'a'), join(dir, 'gone'));
    await mkdir(join(dir, 'a'));
    await store.sweep();
    expect(await readdir(join(dir, '.trash'))).toEqual([]);
  });
});

describe('open', () => {
  it('reloads what was saved and finishes an interrupted swap', async () => {
    await publish(A, { 'index.html': '<title>Kept</title>' });
    await rename(join(dir, 'a', A), join(dir, '.swap', A));
    store = await make();
    expect(await read('a', A, 'index.html')).toContain('Kept');
    expect(store.resolve('kept')).toBe(A);
  });
});

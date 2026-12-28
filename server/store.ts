import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  link,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isGroup } from './access.ts';
import type { Clock } from './clock.ts';
import { ID_RE, inspect, SANDBOX, walk } from './index.ts';
import { errorText, type Log } from './log.ts';
import type {
  ArtifactFile,
  ArtifactMeta,
  ArtifactRef,
  ArtifactVersion,
  RelatedArtifact,
} from './types.ts';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SLUG_MAX = 60;
const DAY = 86_400_000;

export class StoreError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface Edit {
  title?: string;
  slug?: string;
  project?: string;
  session?: ArtifactRef;
  refs?: ArtifactRef[];
  related?: string[];
  /** null hands the decision back to the folder. */
  visibleTo?: string[] | null;
}

export interface Publish extends Edit {
  staging: string;
  /** SHA-256 of every uploaded file, by path. */
  files: Record<string, string>;
  to?: string;
  /** Fixed id: updated when it exists, created otherwise. */
  id?: string;
  note?: string;
}

export interface StoreConfig {
  data: string;
  now: Clock;
  log: Log;
  trashMs?: number;
}

export function slugify(title: string): string {
  const words = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  let out = '';
  for (const w of words) {
    const next = out ? `${out}-${w}` : w;
    if (next.length > SLUG_MAX) break;
    out = next;
  }
  return out;
}

const text = (v: unknown, name: string, max: number): string | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || v.length > max) throw new StoreError(400, `invalid ${name}`);
  return v.trim() || undefined;
};

function parseRef(v: unknown): ArtifactRef {
  const r = (v ?? {}) as Record<string, unknown>;
  const url = text(r.url, 'link', 2000) ?? '';
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) throw new StoreError(400, 'invalid link');
  return {
    kind: text(r.kind, 'link kind', 20) ?? 'link',
    title: text(r.title, 'link title', 300) ?? url,
    url,
  };
}

function list<T>(v: unknown, name: string, each: (x: unknown) => T): T[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length > 50) throw new StoreError(400, `invalid ${name}`);
  return v.map(each);
}

function groupList(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > 20 || !v.every(isGroup))
    throw new StoreError(400, 'invalid groups');
  return [...new Set(v)].sort();
}

const signature = (tree: readonly ArtifactFile[]) => {
  const h = createHash('sha256');
  for (const f of [...tree].sort((a, b) => (a.path < b.path ? -1 : 1)))
    h.update(`${f.path}\0${f.size}\0${f.mtime}\n`);
  return h.digest('hex');
};

function manifest(v: unknown): Map<string, string> {
  const files = Object.entries((v ?? {}) as Record<string, unknown>);
  if (!files.length || !files.every(([, h]) => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h)))
    throw new StoreError(400, 'invalid file list');
  return new Map(files as [string, string][]);
}

async function digest(path: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer);
  return h.digest('hex');
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

const present = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );

/** `v/<id>/<n>` are complete, unchanging versions; `a/<id>` links to the latest; `meta/<id>.json` describes them. */
export class Store {
  readonly #c: StoreConfig;
  readonly #trash: number;
  readonly #meta = new Map<string, ArtifactMeta>();
  readonly #slugs = new Map<string, string>();
  readonly #folders = new Map<string, string[]>();
  #queue: Promise<unknown> = Promise.resolve();

  constructor(config: StoreConfig) {
    this.#c = config;
    this.#trash = config.trashMs ?? 30 * DAY;
  }

  #dir(...parts: string[]) {
    return join(this.#c.data, ...parts);
  }

  #serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(run);
    this.#queue = next.catch(() => undefined);
    return next;
  }

  async open() {
    for (const d of ['a', 'v', 'meta', '_staging', '.swap', '.trash'])
      await mkdir(this.#dir(d), { recursive: true });
    for (const name of await readdir(this.#dir('.swap'))) {
      const from = this.#dir('.swap', name);
      if (ID_RE.test(name) && !(await present(this.#dir('a', name))))
        await rename(from, this.#dir('a', name));
      else await rm(from, { recursive: true, force: true });
    }
    for (const name of await readdir(this.#dir('meta'))) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -5);
      if (ID_RE.test(id))
        this.#index(id, JSON.parse(await readFile(this.#dir('meta', name), 'utf8')));
    }
    const folders = await readFile(this.#dir('folders.json'), 'utf8').catch((err) => {
      if (err.code === 'ENOENT') return '{}';
      throw err;
    });
    for (const [name, groups] of Object.entries(JSON.parse(folders)))
      this.#folders.set(name, groupList(groups));
    for (const ent of await readdir(this.#dir('a'), { withFileTypes: true }))
      if (ent.isDirectory() && ID_RE.test(ent.name))
        await this.#adopt(ent.name).catch((err) =>
          this.#c.log('error', 'not adopted', { id: ent.name, error: errorText(err) }),
        );
    for (const [id, meta] of this.#meta) await this.#repair(id, meta);
  }

  async #repair(id: string, meta: ArtifactMeta) {
    const last = meta.versions.at(-1)?.n ?? 0;
    for (const n of await readdir(this.#dir('v', id)).catch(() => []))
      if (Number(n) > last) await rm(this.#dir('v', id, n), { recursive: true });
    if (!(await exists(this.#dir('v', id, String(last)))))
      return this.#c.log('error', 'latest version missing', { id, version: last });
    const to = await readlink(this.#dir('a', id)).catch(() => '');
    if (to !== join('..', 'v', id, String(last))) await this.#switch(id, last);
  }

  meta(id: string): ArtifactMeta | undefined {
    return this.#meta.get(id);
  }

  /** Groups that see it besides the owner. Whatever is not known is the owner's alone. */
  seenBy(id: string): readonly string[] {
    const meta = this.#meta.get(id);
    return meta?.visibleTo ?? this.#folders.get(meta?.project ?? '') ?? [];
  }

  folders(): Record<string, string[]> {
    return Object.fromEntries(this.#folders);
  }

  setFolder(name: string, visibleTo: unknown): Promise<{ visibleTo: string[] }> {
    return this.#serial(async () => {
      const folder = text(name, 'folder', 80);
      if (!folder) throw new StoreError(400, 'invalid folder');
      const groups = groupList(visibleTo);
      const next = new Map(this.#folders).set(folder, groups);
      const path = this.#dir('folders.json');
      await writeFile(`${path}.tmp`, JSON.stringify(Object.fromEntries(next)));
      await rename(`${path}.tmp`, path);
      this.#folders.set(folder, groups);
      this.#c.log('info', 'folder visibility', { folder, visibleTo: groups });
      return { visibleTo: groups };
    });
  }

  resolve(key: string): string | undefined {
    return ID_RE.test(key) ? key : this.#slugs.get(key);
  }

  related(id: string, sees: (id: string) => boolean): RelatedArtifact[] {
    const own = this.#meta.get(id);
    if (!own) return [];
    const urls = new Set(own.refs.map((r) => r.url));
    const out: RelatedArtifact[] = [];
    for (const [other, m] of this.#meta) {
      if (other === id || !sees(other)) continue;
      const linked = own.related.includes(other) || m.related.includes(id);
      if (linked || m.refs.some((r) => urls.has(r.url)))
        out.push({ id: other, slug: m.slug, title: m.title ?? m.pageTitle });
    }
    return out.slice(0, 20);
  }

  #index(id: string, meta: ArtifactMeta) {
    const old = this.#meta.get(id);
    if (old) this.#slugs.delete(old.slug);
    this.#meta.set(id, meta);
    this.#slugs.set(meta.slug, id);
  }

  async #save(id: string, meta: ArtifactMeta) {
    const path = this.#dir('meta', `${id}.json`);
    await writeFile(`${path}.tmp`, JSON.stringify(meta));
    await rename(`${path}.tmp`, path);
    this.#index(id, meta);
  }

  #freeSlug(wanted: string, id: string): string {
    const base = wanted || `artifact-${id.slice(0, 8)}`;
    for (let n = 1; ; n++) {
      const slug = n === 1 ? base : `${base}-${n}`;
      const owner = this.#slugs.get(slug);
      if (!ID_RE.test(slug) && (!owner || owner === id)) return slug;
    }
  }

  #edited(id: string, meta: ArtifactMeta, e: Edit): ArtifactMeta {
    const next = { ...meta };
    const title = text(e.title, 'title', 300);
    if (title) next.title = title;
    const project = text(e.project, 'project', 80);
    if (project) next.project = project;
    if (e.session) next.session = parseRef(e.session);
    const refs = list(e.refs, 'links', parseRef);
    if (refs) next.refs = [...meta.refs.filter((r) => !refs.some((n) => n.url === r.url)), ...refs];
    const related = list(e.related, 'related artifacts', (x) => {
      const other = this.resolve(String(x));
      if (!other || !this.#meta.has(other)) throw new StoreError(400, `unknown artifact: ${x}`);
      return other;
    });
    if (related) next.related = [...new Set([...meta.related, ...related])].filter((x) => x !== id);
    if (e.visibleTo === null) delete next.visibleTo;
    else if (e.visibleTo !== undefined) next.visibleTo = groupList(e.visibleTo);
    const slug = text(e.slug, 'address', SLUG_MAX);
    if (slug) {
      if (!SLUG_RE.test(slug) || ID_RE.test(slug)) throw new StoreError(400, 'invalid address');
      const owner = this.#slugs.get(slug);
      if (owner && owner !== id) throw new StoreError(409, 'address already used');
      next.slug = slug;
    }
    return next;
  }

  async #switch(id: string, n: number) {
    const tmp = this.#dir('.swap', `link-${randomBytes(8).toString('hex')}`);
    await symlink(join('..', 'v', id, String(n)), tmp);
    await rename(tmp, this.#dir('a', id));
  }

  async #version(id: string, n: number, dir: string, at?: number, note?: string) {
    const seen = await inspect(dir, id);
    if (!seen) throw new StoreError(500, 'version not readable');
    const version: ArtifactVersion = {
      n,
      at: at ?? seen.updated,
      size: seen.size,
      entry: seen.entry,
      ...(note ? { note } : {}),
    };
    return { version, title: seen.title };
  }

  /** Turns a plain directory in `a/` into versions. Only done at startup, when nothing else writes. */
  async #adopt(id: string) {
    const live = this.#dir('a', id);
    const tree = await walk(live);
    if (!tree.length) return;
    const old = this.#meta.get(id);
    const last = old?.versions.at(-1);
    const kept = last ? await walk(this.#dir('v', id, String(last.n))).catch(() => []) : [];
    let n = last?.n ?? 0;
    if (!last || signature(kept) !== signature(tree)) {
      n += 1;
      const tmp = this.#dir('.swap', `new-${randomBytes(8).toString('hex')}`);
      for (const f of tree) await this.#link(live, tmp, f.path);
      const { version, title } = await this.#version(id, n, tmp);
      await this.#place(tmp, id, n);
      await this.#save(id, {
        ...(old ?? this.#blank(this.#freeSlug(slugify(title === id ? '' : title), id))),
        pageTitle: title,
        versions: [...(old?.versions ?? []), version],
      });
    }
    await rename(live, this.#dir('.swap', id));
    await this.#switch(id, n);
    await rm(this.#dir('.swap', id), { recursive: true });
  }

  #blank(slug: string): ArtifactMeta {
    return { slug, pageTitle: '', refs: [], related: [], versions: [] };
  }

  async #link(from: string, to: string, path: string) {
    await mkdir(dirname(join(to, path)), { recursive: true });
    await link(join(from, path), join(to, path));
  }

  async #place(tmp: string, id: string, n: number) {
    const to = this.#dir('v', id, String(n));
    if (this.#meta.get(id)?.versions.some((v) => v.n >= n)) throw new Error('version exists');
    await mkdir(dirname(to), { recursive: true });
    // Only an interrupted publish can have left something here.
    await rm(to, { recursive: true, force: true });
    await rename(tmp, to);
  }

  /** Drops uploads never published and removed artifacts past their time. */
  sweep(): Promise<void> {
    return this.#serial(async () => {
      await this.#expire('.trash', this.#trash);
      await this.#expire('_staging', DAY);
    });
  }

  async #expire(dir: string, ageMs: number) {
    for (const name of await readdir(this.#dir(dir))) {
      const path = this.#dir(dir, name);
      const st = await stat(path).catch(() => undefined);
      if (st && this.#c.now() - st.mtimeMs > ageMs)
        await rm(path, { recursive: true, force: true });
    }
  }

  #target(p: Publish): { id: string; fresh: boolean } {
    if (p.to !== undefined) {
      const id = this.resolve(String(p.to));
      if (!id || !this.#meta.has(id)) throw new StoreError(404, 'no such artifact');
      return { id, fresh: false };
    }
    const id = p.id ?? p.staging;
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new StoreError(400, 'invalid id');
    return { id, fresh: !this.#meta.has(id) };
  }

  /** Builds the whole version aside, then shows it by replacing one link. */
  publish(p: Publish): Promise<{ id: string; slug: string; version: number }> {
    return this.#serial(async () => {
      if (typeof p.staging !== 'string' || !ID_RE.test(p.staging))
        throw new StoreError(400, 'invalid staging id');
      const wanted = manifest(p.files);
      const note = text(p.note, 'note', 300);
      const { id, fresh } = this.#target(p);
      if (fresh && (await exists(this.#dir('.trash', id))))
        throw new StoreError(409, 'this artifact was removed: restore it first');
      const old = this.#meta.get(id) ?? this.#blank('');
      this.#edited(id, old, p);

      const staged = this.#dir('_staging', p.staging);
      const present = new Set((await walk(staged).catch(() => [])).map((f) => f.path));
      if (present.size !== wanted.size || [...wanted.keys()].some((path) => !present.has(path)))
        throw new StoreError(400, 'upload incomplete: files are missing or unexpected');

      const last = old.versions.at(-1);
      const before = last && this.#dir('v', id, String(last.n));
      const had = new Set(before ? (await walk(before)).map((f) => f.path) : []);
      const tmp = this.#dir('.swap', `new-${randomBytes(8).toString('hex')}`);
      let same = had.size === wanted.size;
      try {
        for (const [path, hash] of wanted) {
          if (before && had.has(path) && (await digest(join(before, path))) === hash) {
            await this.#link(before, tmp, path);
            continue;
          }
          same = false;
          await this.#link(staged, tmp, path);
          if ((await digest(join(tmp, path))) !== hash)
            throw new StoreError(400, `upload incomplete: ${path} does not match its checksum`);
        }
        if (!same) {
          const n = (last?.n ?? 0) + 1;
          const { version, title } = await this.#version(id, n, tmp, this.#c.now(), note);
          const slug =
            old.slug || this.#freeSlug(slugify(p.title ?? (title === id ? '' : title)), id);
          const next = { ...old, slug, pageTitle: title, versions: [...old.versions, version] };
          await writeFile(join(tmp, SANDBOX), '');
          await this.#place(tmp, id, n);
          await this.#save(id, this.#edited(id, next, p));
          await this.#switch(id, n);
        } else await this.#save(id, this.#edited(id, old, p));
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
      await rm(staged, { recursive: true, force: true });
      const meta = this.#meta.get(id) ?? old;
      return { id, slug: meta.slug, version: meta.versions.at(-1)?.n ?? 1 };
    });
  }

  edit(key: string, e: Edit): Promise<{ id: string; slug: string }> {
    return this.#serial(async () => {
      const { id, meta } = this.#known(key);
      const next = this.#edited(id, meta, e);
      await this.#save(id, next);
      return { id, slug: next.slug };
    });
  }

  star(key: string, on: unknown): Promise<{ id: string; starred?: number }> {
    return this.#serial(async () => {
      if (typeof on !== 'boolean') throw new StoreError(400, 'invalid star');
      const { id, meta } = this.#known(key);
      const { starred, ...rest } = meta;
      const next: ArtifactMeta = on ? { ...rest, starred: starred ?? this.#c.now() } : rest;
      await this.#save(id, next);
      return { id, starred: next.starred };
    });
  }

  #known(key: string): { id: string; meta: ArtifactMeta } {
    const id = this.resolve(key);
    const meta = id && this.#meta.get(id);
    if (!id || !meta) throw new StoreError(404, 'no such artifact');
    return { id, meta };
  }

  remove(key: string): Promise<{ id: string; slug: string }> {
    return this.#serial(async () => {
      const { id, meta } = this.#known(key);
      const bin = this.#dir('.trash', id);
      await mkdir(bin, { recursive: true });
      await rm(this.#dir('a', id), { force: true });
      await rename(this.#dir('v', id), join(bin, 'v'));
      await rename(this.#dir('meta', `${id}.json`), join(bin, 'meta.json'));
      this.#meta.delete(id);
      this.#slugs.delete(meta.slug);
      this.#c.log('info', 'artifact removed', { id, slug: meta.slug });
      return { id, slug: meta.slug };
    });
  }

  restore(id: string): Promise<{ id: string; slug: string }> {
    return this.#serial(async () => {
      const bin = this.#dir('.trash', id);
      if (!ID_RE.test(id) || !(await exists(join(bin, 'meta.json'))))
        throw new StoreError(404, 'not in the trash');
      const meta: ArtifactMeta = JSON.parse(await readFile(join(bin, 'meta.json'), 'utf8'));
      const slug = this.#freeSlug(meta.slug, id);
      await rename(join(bin, 'v'), this.#dir('v', id));
      await this.#save(id, { ...meta, slug });
      await this.#switch(id, meta.versions.at(-1)?.n ?? 1);
      await rm(bin, { recursive: true });
      return { id, slug };
    });
  }
}

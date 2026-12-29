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
  statfs,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isGroup, maySee, OWNER, type Viewer } from './access.ts';
import type { Clock } from './clock.ts';
import { ID_RE, inspect, SANDBOX, walk } from './index.ts';
import { errorText, type Log } from './log.ts';
import type {
  ArtifactFile,
  ArtifactMeta,
  ArtifactRef,
  ArtifactVersion,
  RelatedArtifact,
  RemovedArtifact,
} from './types.ts';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SLUG_MAX = 60;
const DAY = 86_400_000;
const HOUR = 3_600_000;
const MB = 1024 * 1024;
/** What the groups together may never use up, and what one of them may have uploaded without publishing. */
const KEEP_FREE = 1024 * MB;
const STAGED_MAX = 200 * MB;
/** Uploads of a group carry its name: `<group>.<id>`. A group never holds a dot. */
const STAGING_RE = /^(?:([a-z0-9_-]{1,64})\.)?([0-9a-f]{32})$/;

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
  /** Free bytes where the data is. */
  free?: () => Promise<number>;
}

/** A folder somebody besides the owner may write to, and the group that lets them. */
export interface Managed {
  folder: string;
  group: string;
}

/** Why an upload is not taken. `hidden` is answered like an address that does not exist. */
export type Refusal = 'hidden' | 'full' | 'much';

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
  readonly #managers = new Map<string, string[]>();
  readonly #free: () => Promise<number>;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(config: StoreConfig) {
    this.#c = config;
    this.#trash = config.trashMs ?? 30 * DAY;
    this.#free =
      config.free ?? (() => statfs(config.data).then((s) => Number(s.bavail) * Number(s.bsize)));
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
    await this.#load('folders.json', this.#folders);
    await this.#load('managers.json', this.#managers);
    for (const ent of await readdir(this.#dir('a'), { withFileTypes: true }))
      if (ent.isDirectory() && ID_RE.test(ent.name))
        await this.#adopt(ent.name).catch((err) =>
          this.#c.log('error', 'not adopted', { id: ent.name, error: errorText(err) }),
        );
    for (const [id, meta] of this.#meta) await this.#repair(id, meta);
  }

  async #load(file: string, into: Map<string, string[]>) {
    const saved = await readFile(this.#dir(file), 'utf8').catch((err) => {
      if (err.code === 'ENOENT') return '{}';
      throw err;
    });
    for (const [name, groups] of Object.entries(JSON.parse(saved)))
      into.set(name, groupList(groups));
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
    return this.#audience(this.#meta.get(id));
  }

  #audience(meta: ArtifactMeta | undefined): readonly string[] {
    return meta?.visibleTo ?? this.#folders.get(meta?.project ?? '') ?? [];
  }

  /** The folders the groups of a viewer may write to. Reaches nobody without a setting by the owner. */
  managedBy(viewer: Viewer): Managed[] {
    return [...this.#managers].flatMap(([folder, groups]) => {
      const group = groups.find((g) => viewer.groups.includes(g));
      return group ? [{ folder, group }] : [];
    });
  }

  /** A page the owner closed inside a managed folder is closed for changes too. */
  #mayChange(by: Viewer, meta: ArtifactMeta): boolean {
    return (
      by.owner ||
      (maySee(by, this.#audience(meta)) &&
        this.managedBy(by).some((m) => m.folder === meta.project))
    );
  }

  /** What a group may not say about a page, whatever the page is. */
  #confined(by: Viewer, e: Edit): Edit {
    if (by.owner) return e;
    if (e.visibleTo !== undefined)
      throw new StoreError(403, 'only the owner decides who sees a page');
    const project = text(e.project, 'project', 80);
    if (project && !this.managedBy(by).some((m) => m.folder === project))
      throw new StoreError(403, 'you cannot write to this folder');
    return { ...e, session: undefined };
  }

  /** Asked before a file is taken into `_staging/<name>/`. */
  async refuses(by: Viewer, name: string, size: number): Promise<Refusal | undefined> {
    const [, group, id] = STAGING_RE.exec(name) ?? [];
    if (!id) return 'hidden';
    if (!group) return by.owner ? undefined : 'hidden';
    if (!this.managedBy(by).some((m) => m.group === group)) return 'hidden';
    if (!(size >= 0) || (await this.#free()) - size < KEEP_FREE) return 'full';
    let staged = size;
    for (const dir of await readdir(this.#dir('_staging')))
      if (dir.startsWith(`${group}.`))
        for (const f of await walk(this.#dir('_staging', dir)).catch(() => [])) staged += f.size;
    return staged > STAGED_MAX ? 'much' : undefined;
  }

  folders(): Record<string, string[]> {
    return Object.fromEntries(this.#folders);
  }

  managers(): Record<string, string[]> {
    return Object.fromEntries(this.#managers);
  }

  async setFolder(name: string, visibleTo: unknown): Promise<{ visibleTo: string[] }> {
    return { visibleTo: await this.#setGroups('folders.json', this.#folders, name, visibleTo) };
  }

  async setManagers(name: string, managedBy: unknown): Promise<{ managedBy: string[] }> {
    return { managedBy: await this.#setGroups('managers.json', this.#managers, name, managedBy) };
  }

  #setGroups(
    file: string,
    all: Map<string, string[]>,
    name: string,
    value: unknown,
  ): Promise<string[]> {
    return this.#serial(async () => {
      const folder = text(name, 'folder', 80);
      if (!folder) throw new StoreError(400, 'invalid folder');
      const groups = groupList(value);
      const path = this.#dir(file);
      const next = new Map(all).set(folder, groups);
      await writeFile(`${path}.tmp`, JSON.stringify(Object.fromEntries(next)));
      await rename(`${path}.tmp`, path);
      all.set(folder, groups);
      this.#c.log('info', 'folder groups', { file, folder, groups });
      return groups;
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

  /**
   * Addresses are shared by everybody, so "already used" would tell a group about pages it does not see. Theirs start
   * with the folder and two dashes, which no address of the owner can have.
   */
  #space(by: Viewer, project: string | undefined): string {
    return by.owner ? '' : `${slugify(project ?? '') || 'folder'}--`;
  }

  #edited(id: string, meta: ArtifactMeta, e: Edit, by: Viewer): ArtifactMeta {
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
      if (!other || !this.#meta.has(other) || !maySee(by, this.seenBy(other)))
        throw new StoreError(400, `unknown artifact: ${x}`);
      return other;
    });
    if (related) next.related = [...new Set([...meta.related, ...related])].filter((x) => x !== id);
    if (e.visibleTo === null) delete next.visibleTo;
    else if (e.visibleTo !== undefined) next.visibleTo = groupList(e.visibleTo);
    const asked = text(e.slug, 'address', 2 * SLUG_MAX);
    if (asked && asked !== meta.slug) {
      const space = this.#space(by, next.project);
      const own = asked.startsWith(space) ? asked.slice(space.length) : asked;
      if (own.length > SLUG_MAX || !SLUG_RE.test(own) || ID_RE.test(own))
        throw new StoreError(400, 'invalid address');
      const slug = space + own;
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
      await this.#expire('.trash', () => this.#trash);
      // What a group left behind counts against its limit, so it goes sooner.
      await this.#expire('_staging', (name) => (name.includes('.') ? HOUR : DAY));
    });
  }

  async #expire(dir: string, ageMs: (name: string) => number) {
    for (const name of await readdir(this.#dir(dir))) {
      const path = this.#dir(dir, name);
      const st = await stat(path).catch(() => undefined);
      if (st && this.#c.now() - st.mtimeMs > ageMs(name))
        await rm(path, { recursive: true, force: true });
    }
  }

  #target(p: Publish, by: Viewer): { id: string; fresh: boolean } {
    // A new id is made here for a group: a wish that fails would tell that the id is taken.
    const to = p.to ?? (by.owner ? undefined : p.id);
    if (to !== undefined) return { id: this.#known(String(to), by).id, fresh: false };
    if (!by.owner) return { id: randomBytes(16).toString('hex'), fresh: true };
    const id = p.id ?? p.staging;
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new StoreError(400, 'invalid id');
    return { id, fresh: !this.#meta.has(id) };
  }

  /** Builds the whole version aside, then shows it by replacing one link. */
  publish(
    asked: Publish,
    by: Viewer = OWNER,
  ): Promise<{ id: string; slug: string; version: number }> {
    return this.#serial(async () => {
      const p: Publish = { ...asked, ...this.#confined(by, asked) };
      const [, group] = STAGING_RE.exec(String(p.staging)) ?? [];
      if (
        by.owner
          ? !ID_RE.test(String(p.staging))
          : !this.managedBy(by).some((m) => m.group === group)
      )
        throw new StoreError(400, 'invalid staging id');
      const wanted = manifest(p.files);
      const note = text(p.note, 'note', 300);
      const { id, fresh } = this.#target(p, by);
      if (fresh && (await exists(this.#dir('.trash', id))))
        throw new StoreError(409, 'this artifact was removed: restore it first');
      const old = this.#meta.get(id) ?? this.#blank('');
      if (fresh && !by.owner) {
        const own = this.managedBy(by);
        if (!p.project && own.length !== 1) throw new StoreError(400, 'say which folder');
        const project = p.project ?? own[0]?.folder;
        p.project = project;
        // Closed to its own uploaders, the page would be gone for them the moment it is there.
        if (!maySee(by, this.#folders.get(project ?? '') ?? []))
          p.visibleTo = own.filter((m) => m.folder === project).map((m) => m.group);
      }
      this.#edited(id, old, p, by);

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
          const name = slugify(p.title ?? (title === id ? '' : title));
          const space = this.#space(by, p.project);
          const slug = old.slug || this.#freeSlug(space ? space + (name || 'page') : name, id);
          const next = { ...old, slug, pageTitle: title, versions: [...old.versions, version] };
          await writeFile(join(tmp, SANDBOX), '');
          await this.#place(tmp, id, n);
          await this.#save(id, this.#edited(id, next, p, by));
          await this.#switch(id, n);
        } else await this.#save(id, this.#edited(id, old, p, by));
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
      await rm(staged, { recursive: true, force: true });
      const meta = this.#meta.get(id) ?? old;
      return { id, slug: meta.slug, version: meta.versions.at(-1)?.n ?? 1 };
    });
  }

  edit(key: string, e: Edit, by: Viewer = OWNER): Promise<{ id: string; slug: string }> {
    return this.#serial(async () => {
      const { id, meta } = this.#known(key, by);
      const next = this.#edited(id, meta, this.#confined(by, e), by);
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

  /** What the caller may not change answers like nothing there. */
  #known(key: string, by: Viewer = OWNER): { id: string; meta: ArtifactMeta } {
    const id = this.resolve(key);
    const meta = id && this.#meta.get(id);
    if (!id || !meta || !this.#mayChange(by, meta)) throw new StoreError(404, 'no such artifact');
    return { id, meta };
  }

  remove(key: string, by: Viewer = OWNER): Promise<{ id: string; slug: string }> {
    return this.#serial(async () => {
      const { id, meta } = this.#known(key, by);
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

  async #binned(id: string): Promise<ArtifactMeta | undefined> {
    const saved = await readFile(this.#dir('.trash', id, 'meta.json'), 'utf8').catch(() => '');
    return saved ? JSON.parse(saved) : undefined;
  }

  /** The removed artifacts the viewer may bring back, last one first. */
  async removed(by: Viewer): Promise<RemovedArtifact[]> {
    const out: RemovedArtifact[] = [];
    for (const id of await readdir(this.#dir('.trash'))) {
      const meta = await this.#binned(id);
      const st = await stat(this.#dir('.trash', id)).catch(() => undefined);
      if (meta && st && this.#mayChange(by, meta))
        out.push({
          id,
          title: meta.title ?? meta.pageTitle,
          project: meta.project,
          removed: Math.floor(st.mtimeMs),
          until: Math.floor(st.mtimeMs) + this.#trash,
        });
    }
    return out.sort((a, b) => b.removed - a.removed);
  }

  restore(id: string, by: Viewer = OWNER): Promise<{ id: string; slug: string }> {
    return this.#serial(async () => {
      const bin = this.#dir('.trash', id);
      const meta = ID_RE.test(id) ? await this.#binned(id) : undefined;
      if (!meta || !this.#mayChange(by, meta)) throw new StoreError(404, 'not in the trash');
      const slug = this.#freeSlug(meta.slug, id);
      await rename(join(bin, 'v'), this.#dir('v', id));
      await this.#save(id, { ...meta, slug });
      await this.#switch(id, meta.versions.at(-1)?.n ?? 1);
      await rm(bin, { recursive: true });
      return { id, slug };
    });
  }
}

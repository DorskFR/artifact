import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  link,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Clock } from './clock.ts';
import { ID_RE, readArtifact, walk } from './index.ts';
import { errorText, type Log } from './log.ts';
import type { ArtifactFile, ArtifactMeta, ArtifactRef, RelatedArtifact } from './types.ts';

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
}

export interface Publish extends Edit {
  staging: string;
  to?: string;
  note?: string;
}

export interface StoreConfig {
  data: string;
  now: Clock;
  log: Log;
  settleMs?: number;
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

const signature = (tree: readonly ArtifactFile[]) => {
  const h = createHash('sha256');
  for (const f of [...tree].sort((a, b) => (a.path < b.path ? -1 : 1)))
    h.update(`${f.path}\0${f.size}\0${f.mtime}\n`);
  return h.digest('hex');
};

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

/** Artifact history: `a/<id>` is live, `v/<id>/<n>` are hard-linked snapshots, `meta/<id>.json` describes both. */
export class Store {
  readonly #c: StoreConfig;
  readonly #settle: number;
  readonly #trash: number;
  readonly #meta = new Map<string, ArtifactMeta>();
  readonly #slugs = new Map<string, string>();
  #queue: Promise<unknown> = Promise.resolve();

  constructor(config: StoreConfig) {
    this.#c = config;
    this.#settle = config.settleMs ?? 5 * 60_000;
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
    for (const id of await readdir(this.#dir('.swap'))) {
      if (!ID_RE.test(id)) await rm(this.#dir('.swap', id), { recursive: true });
      else if (await exists(this.#dir('a', id)))
        await rm(this.#dir('.swap', id), { recursive: true });
      else await rename(this.#dir('.swap', id), this.#dir('a', id));
    }
    for (const name of await readdir(this.#dir('meta'))) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -5);
      if (ID_RE.test(id))
        this.#index(id, JSON.parse(await readFile(this.#dir('meta', name), 'utf8')));
    }
  }

  meta(id: string): ArtifactMeta | undefined {
    return this.#meta.get(id);
  }

  resolve(key: string): string | undefined {
    return ID_RE.test(key) ? key : this.#slugs.get(key);
  }

  related(id: string): RelatedArtifact[] {
    const own = this.#meta.get(id);
    if (!own) return [];
    const urls = new Set(own.refs.map((r) => r.url));
    const out: RelatedArtifact[] = [];
    for (const [other, m] of this.#meta) {
      if (other === id) continue;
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
    const slug = text(e.slug, 'address', SLUG_MAX);
    if (slug) {
      if (!SLUG_RE.test(slug) || ID_RE.test(slug)) throw new StoreError(400, 'invalid address');
      const owner = this.#slugs.get(slug);
      if (owner && owner !== id) throw new StoreError(409, 'address already used');
      next.slug = slug;
    }
    return next;
  }

  async #linkTree(from: string, to: string, tree: readonly ArtifactFile[]) {
    const tmp = this.#dir('.swap', `snap-${randomBytes(8).toString('hex')}`);
    await mkdir(tmp, { recursive: true });
    for (const f of tree) {
      await mkdir(dirname(join(tmp, f.path)), { recursive: true });
      await link(join(from, f.path), join(tmp, f.path));
    }
    await mkdir(dirname(to), { recursive: true });
    await rm(to, { recursive: true, force: true });
    await rename(tmp, to);
  }

  async #record(id: string, opts: { note?: string; force?: boolean } = {}) {
    const live = await readArtifact(this.#dir('a'), id);
    if (!live?.tree.length) return this.#meta.get(id);
    const sig = signature(live.tree);
    const old = this.#meta.get(id);
    if (old?.signature === sig) return old;
    if (!opts.force && this.#c.now() - live.updated < this.#settle) return old;
    const n = (old?.versions.at(-1)?.n ?? 0) + 1;
    await this.#linkTree(this.#dir('a', id), this.#dir('v', id, String(n)), live.tree);
    const meta: ArtifactMeta = {
      ...(old ?? {
        slug: this.#freeSlug(slugify(live.title === id ? '' : live.title), id),
        refs: [],
        related: [],
      }),
      pageTitle: live.title,
      signature: sig,
      versions: [
        ...(old?.versions ?? []),
        {
          n,
          at: live.updated,
          size: live.size,
          entry: live.entry,
          ...(opts.note ? { note: opts.note } : {}),
        },
      ],
    };
    await this.#save(id, meta);
    return meta;
  }

  /** Records settled changes made by direct uploads, retires removed artifacts and drops leftovers. */
  sweep(): Promise<void> {
    return this.#serial(async () => {
      const root = this.#dir('a');
      const live = (await readdir(root, { withFileTypes: true }))
        .filter((d) => d.isDirectory() && ID_RE.test(d.name))
        .map((d) => d.name);
      for (const id of live) {
        try {
          await this.#record(id);
        } catch (err) {
          this.#c.log('error', 'record failed', { id, error: errorText(err) });
        }
      }
      const present = new Set(live);
      const gone = [...this.#meta.keys()].filter((id) => !present.has(id));
      // A broken or half-mounted volume looks like a mass removal.
      if (gone.length > 10 && gone.length > this.#meta.size / 4)
        this.#c.log('error', 'too many artifacts missing, removal skipped', { count: gone.length });
      else for (const id of gone) await this.#retire(id);
      await this.#expire('.trash', this.#trash);
      await this.#expire('_staging', DAY);
    });
  }

  async #retire(id: string) {
    const meta = this.#meta.get(id);
    if (!meta) return;
    const bin = this.#dir('.trash', id);
    await rm(bin, { recursive: true, force: true });
    await mkdir(bin, { recursive: true });
    if (await exists(this.#dir('v', id))) await rename(this.#dir('v', id), join(bin, 'v'));
    await rename(this.#dir('meta', `${id}.json`), join(bin, 'meta.json'));
    this.#meta.delete(id);
    this.#slugs.delete(meta.slug);
    this.#c.log('info', 'artifact removed', { id, slug: meta.slug });
  }

  async #expire(dir: string, ageMs: number) {
    for (const name of await readdir(this.#dir(dir))) {
      const path = this.#dir(dir, name);
      const st = await stat(path).catch(() => undefined);
      if (st && this.#c.now() - st.mtimeMs > ageMs)
        await rm(path, { recursive: true, force: true });
    }
  }

  publish(p: Publish): Promise<{ id: string; slug: string; version: number }> {
    return this.#serial(async () => {
      if (typeof p.staging !== 'string' || !ID_RE.test(p.staging))
        throw new StoreError(400, 'invalid staging id');
      const staged = this.#dir('_staging', p.staging);
      const tree = await walk(staged).catch(() => []);
      if (!tree.length) throw new StoreError(400, 'nothing was uploaded');
      const note = text(p.note, 'note', 300);
      const id = p.to === undefined ? p.staging : this.resolve(String(p.to));
      const live = id && this.#dir('a', id);
      if (!id || !live || (p.to !== undefined && !(await exists(live))))
        throw new StoreError(404, 'no such artifact');
      if (p.to === undefined && (await exists(live))) throw new StoreError(409, 'id already used');

      const before = p.to === undefined ? undefined : await this.#record(id, { force: true });
      const blank: ArtifactMeta = {
        slug: '',
        pageTitle: '',
        signature: '',
        refs: [],
        related: [],
        versions: [],
      };
      this.#edited(id, before ?? blank, p);

      if (before) {
        const old = new Map((await walk(live)).map((f) => [f.path, f]));
        let same = old.size === tree.length;
        for (const f of tree) {
          const a = join(live, f.path);
          const b = join(staged, f.path);
          if (old.get(f.path)?.size === f.size && (await digest(a)) === (await digest(b))) {
            await unlink(b);
            await link(a, b);
          } else same = false;
        }
        if (same) await rm(staged, { recursive: true });
        else {
          await rename(live, this.#dir('.swap', id));
          await rename(staged, live);
          await rm(this.#dir('.swap', id), { recursive: true });
        }
      } else await rename(staged, live);

      const recorded = await this.#record(id, { force: true, ...(note ? { note } : {}) });
      if (!recorded) throw new StoreError(500, 'not recorded');
      const named =
        !before && !p.slug && p.title ? this.#freeSlug(slugify(p.title), id) : recorded.slug;
      const meta = this.#edited(id, { ...recorded, slug: named }, p);
      await this.#save(id, meta);
      return { id, slug: meta.slug, version: meta.versions.at(-1)?.n ?? 1 };
    });
  }

  edit(key: string, e: Edit): Promise<{ id: string; slug: string }> {
    return this.#serial(async () => {
      const id = this.resolve(key);
      const meta = id && this.#meta.get(id);
      if (!id || !meta) throw new StoreError(404, 'no such artifact');
      const next = this.#edited(id, meta, e);
      await this.#save(id, next);
      return { id, slug: next.slug };
    });
  }

  restore(id: string): Promise<{ id: string; slug: string }> {
    return this.#serial(async () => {
      const bin = this.#dir('.trash', id);
      if (!ID_RE.test(id) || !(await exists(join(bin, 'meta.json'))))
        throw new StoreError(404, 'not in the trash');
      if (await exists(this.#dir('a', id))) throw new StoreError(409, 'artifact exists');
      const meta: ArtifactMeta = JSON.parse(await readFile(join(bin, 'meta.json'), 'utf8'));
      const last = join(bin, 'v', String(meta.versions.at(-1)?.n));
      await this.#linkTree(last, this.#dir('a', id), await walk(last));
      await rename(join(bin, 'v'), this.#dir('v', id));
      await this.#save(id, { ...meta, slug: this.#freeSlug(meta.slug, id) });
      await rm(bin, { recursive: true });
      return { id, slug: this.#meta.get(id)?.slug ?? meta.slug };
    });
  }
}

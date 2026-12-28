import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { link, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { type AccessConfig, viewerOf } from './access.ts';
import type { Clock } from './clock.ts';
import { ID_RE, walk } from './index.ts';
import { errorText, type Log } from './log.ts';
import {
  type Approval,
  challengeFor,
  DEFAULT_HOURS,
  HASH_RE,
  HOUR,
  hashToken,
  isApproved,
  MAX_HOURS,
  openShare,
  type ShareFile,
  type ShareRecord,
  type Trust,
} from './shares.ts';
import type { ArtifactMeta } from './types.ts';

export interface AdminDeps {
  data: string;
  artifactOrigin: string;
  publicOrigin: string;
  trust: Trust;
  access: AccessConfig;
  page: string;
  now: Clock;
  log: Log;
}

interface Pending {
  token: string;
  record: string;
  share: ShareRecord;
  until: number;
}

interface Views {
  opens: number;
  last: number;
}

export class Refused extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const PENDING_MS = 5 * 60_000;
const HOLDS = 50;

export class Shares {
  readonly #d: AdminDeps;
  readonly #pending = new Map<string, Pending>();
  readonly #seen = new Map<string, { boot: string; opens: number }>();

  constructor(deps: AdminDeps) {
    this.#d = deps;
  }

  #dir(...parts: string[]) {
    return join(this.#d.data, 'shares', ...parts);
  }

  async #artifact(key: string): Promise<{ id: string; meta: ArtifactMeta }> {
    const read = async (id: string): Promise<ArtifactMeta> =>
      JSON.parse(await readFile(join(this.#d.data, 'meta', `${id}.json`), 'utf8'));
    if (ID_RE.test(key)) {
      const meta = await read(key).catch(() => undefined);
      if (meta) return { id: key, meta };
    } else {
      for (const name of await readdir(join(this.#d.data, 'meta'))) {
        const id = name.replace(/\.json$/, '');
        if (!ID_RE.test(id)) continue;
        const meta = await read(id).catch(() => undefined);
        if (meta?.slug === key) return { id, meta };
      }
    }
    throw new Refused(404, 'No such artifact');
  }

  async describe(key: string) {
    const { id, meta } = await this.#artifact(key);
    return {
      id,
      slug: meta.slug,
      title: meta.title ?? meta.pageTitle,
      versions: meta.versions.map(({ n, at, note, entry }) => ({ n, at, note, entry })),
    };
  }

  async prepare(input: Record<string, unknown>) {
    const { artifact, version, hours = DEFAULT_HOURS } = input;
    if (typeof hours !== 'number' || !Number.isInteger(hours) || hours < 1 || hours > MAX_HOURS)
      throw new Refused(400, `The time must be 1 to ${MAX_HOURS} hours`);
    const { id, meta } = await this.#artifact(String(artifact));
    const v = meta.versions.find((x) => x.n === version);
    if (!v) throw new Refused(404, 'No such version');
    const now = this.#d.now();
    for (const [key, p] of this.#pending) if (p.until < now) this.#pending.delete(key);
    if (this.#pending.size >= HOLDS) throw new Refused(429, 'Too many open requests');
    const token = randomBytes(32).toString('base64url');
    const share: ShareRecord = {
      hash: hashToken(token),
      artifact: id,
      version: v.n,
      title: meta.title ?? meta.pageTitle,
      entry: v.entry,
      created: now,
      expires: now + hours * HOUR,
    };
    const record = JSON.stringify(share);
    const request = randomUUID();
    this.#pending.set(request, { token, record, share, until: now + PENDING_MS });
    return {
      request,
      challenge: challengeFor(record),
      passkeys: this.#d.trust.passkeys.map((p) => p.id),
      expires: share.expires,
    };
  }

  async approve(input: Record<string, unknown>) {
    const request = String(input.request);
    const pending = this.#pending.get(request);
    this.#pending.delete(request);
    if (!pending || pending.until < this.#d.now())
      throw new Refused(410, 'This request is over. Start again');
    const approval = input.approval as Approval;
    if (!isApproved(pending.record, approval, this.#d.trust)) {
      this.#d.log('warn', 'share not approved', { artifact: pending.share.artifact });
      throw new Refused(403, 'Not approved by a known passkey');
    }
    const { hash, artifact, version, title, expires } = pending.share;
    const from = join(this.#d.data, 'v', artifact, String(version));
    const tmp = this.#dir(`.new-${hash}`);
    try {
      for (const f of await walk(from)) {
        await mkdir(dirname(join(tmp, 'files', f.path)), { recursive: true });
        await link(join(from, f.path), join(tmp, 'files', f.path));
      }
      const { credential, clientData, authData, signature } = approval;
      const file: ShareFile = {
        record: pending.record,
        approval: { credential, clientData, authData, signature },
      };
      await writeFile(join(tmp, 'share.json'), JSON.stringify(file));
      await rename(tmp, this.#dir(hash));
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
    this.#d.log('info', 'share approved', {
      share: hash.slice(0, 8),
      artifact,
      version,
      title,
      expires: new Date(expires).toISOString(),
    });
    return { url: `${this.#d.publicOrigin}/${pending.token}/`, expires };
  }

  async #each(): Promise<{ hash: string; share: ShareRecord | string }[]> {
    const names = await readdir(this.#dir()).catch(() => []);
    return Promise.all(
      names
        .filter((n) => HASH_RE.test(n))
        .map(async (hash) => {
          const raw = await readFile(this.#dir(hash, 'share.json'), 'utf8').catch(() => '');
          return { hash, share: openShare(raw, hash, this.#d.trust, this.#d.now()) };
        }),
    );
  }

  async #views(hash: string): Promise<Views> {
    const none = { opens: 0, last: 0 };
    return readFile(this.#dir(hash, 'views.json'), 'utf8').then(JSON.parse, () => none);
  }

  async list() {
    const all = await this.#each();
    const live = all.filter(
      (x): x is { hash: string; share: ShareRecord } => typeof x.share !== 'string',
    );
    const out = live.map(async ({ hash, share }) => ({
      hash,
      artifact: share.artifact,
      title: share.title,
      version: share.version,
      created: share.created,
      expires: share.expires,
      ...(await this.#views(hash)),
    }));
    return (await Promise.all(out)).sort((a, b) => a.expires - b.expires);
  }

  async revoke(input: Record<string, unknown>) {
    const hash = String(input.hash);
    if (!HASH_RE.test(hash)) throw new Refused(400, 'Invalid share');
    await rm(this.#dir(hash), { recursive: true, force: true });
    this.#d.log('info', 'share revoked', { share: hash.slice(0, 8) });
    return { ok: true };
  }

  /** Removes shares that are over, not approved, or whose artifact was removed. */
  async sweep() {
    await mkdir(this.#dir(), { recursive: true });
    for (const { hash, share } of await this.#each()) {
      let why = typeof share === 'string' ? share : '';
      if (typeof share !== 'string')
        await readFile(join(this.#d.data, 'meta', `${share.artifact}.json`)).catch((err) => {
          if (err.code === 'ENOENT') why = 'artifact removed';
        });
      if (!why) continue;
      await rm(this.#dir(hash), { recursive: true, force: true });
      this.#d.log('info', 'share ended', { share: hash.slice(0, 8), reason: why });
    }
  }

  async count(stats: { boot: string; shares: Record<string, Views> }) {
    for (const [hash, now] of Object.entries(stats.shares)) {
      if (!HASH_RE.test(hash)) continue;
      const before = this.#seen.get(hash);
      const fresh = before?.boot === stats.boot ? now.opens - before.opens : now.opens;
      this.#seen.set(hash, { boot: stats.boot, opens: now.opens });
      if (fresh <= 0) continue;
      const total = await this.#views(hash);
      const next = { opens: total.opens + fresh, last: Math.max(total.last, now.last) };
      await writeFile(this.#dir(hash, 'views.json'), JSON.stringify(next)).catch(() => undefined);
    }
  }
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 65_536) throw new Refused(413, 'Too large');
  }
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch {}
  throw new Refused(400, 'Invalid request');
}

const inline = (page: string, tag: string) => {
  const text = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(page)?.[1] ?? '';
  return `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
};

export function createAdminHandler(shares: Shares, deps: AdminDeps) {
  const { page, artifactOrigin, trust, log } = deps;
  const csp = [
    "default-src 'none'",
    `script-src ${inline(page, 'script')}`,
    `style-src ${inline(page, 'style')}`,
    "connect-src 'self'",
    `frame-src ${artifactOrigin}`,
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');

  async function answer(req: IncomingMessage, url: URL): Promise<unknown> {
    if (req.method === 'GET' && url.pathname === '/api/state') {
      const key = url.searchParams.get('artifact');
      return {
        artifactOrigin,
        passkeys: trust.passkeys.length,
        artifact: key ? await shares.describe(key) : undefined,
        shares: await shares.list(),
      };
    }
    if (req.method !== 'POST') throw new Refused(404, 'Not found');
    if (req.headers.origin !== trust.origin) throw new Refused(403, 'Wrong origin');
    if (!req.headers['content-type']?.startsWith('application/json'))
      throw new Refused(415, 'Expected JSON');
    const input = await body(req);
    if (url.pathname === '/api/prepare') return shares.prepare(input);
    if (url.pathname === '/api/approve') return shares.approve(input);
    if (url.pathname === '/api/revoke') return shares.revoke(input);
    throw new Refused(404, 'Not found');
  }

  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://local');
    if (url.pathname === '/healthz') return void res.end('ok');
    // It names pages and ends shares without a passkey.
    if (!viewerOf(req.headers, deps.access).owner) {
      res.writeHead(404, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return void res.end('{"error":"not found"}');
    }
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cross-origin-opener-policy', 'same-origin');
    res.setHeader('x-frame-options', 'DENY');
    if (url.pathname === '/' && req.method === 'GET') {
      res.setHeader('content-security-policy', csp);
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return void res.end(page);
    }
    let status = 200;
    let out: unknown;
    try {
      out = await answer(req, url);
    } catch (err) {
      status = err instanceof Refused ? err.status : 500;
      if (status === 500)
        log('error', 'request failed', { path: url.pathname, error: errorText(err) });
      out = { error: err instanceof Refused ? err.message : 'Something failed' };
    }
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(out));
  };
}

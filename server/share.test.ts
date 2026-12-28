import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { accessConfig } from './access.ts';
import { softPasskey } from './share.test-util.ts';
import { type AdminDeps, createAdminHandler, Shares } from './share-admin.ts';
import { banner, createShareServer, safePath } from './share-server.ts';
import {
  type Approval,
  challengeFor,
  HOUR,
  hashToken,
  openShare,
  type ShareRecord,
} from './shares.ts';

const access = accessConfig({ ARTIFACT_GROUPS_HEADER: 'x-gate-groups' });
const OWNER = { 'x-gate-groups': 'admin' };
const ADMIN = 'https://approve.example';
const PUBLIC = 'https://share.example';
const A = 'a'.repeat(32);
const B = 'b'.repeat(32);
const owner = softPasskey('owner');
const stranger = softPasskey('stranger');
const trust = { passkeys: [owner.passkey], origin: ADMIN };

let dir: string;
let now: number;
let servers: Server[];
let logs: { msg: string; [k: string]: unknown }[];
let shares: Shares;
let deps: AdminDeps;
let pub: string;
let admin: string;
let stats: () => { boot: string; shares: Record<string, { opens: number; last: number }> };

const listen = async (handler: Parameters<typeof createServer>[1]) => {
  const s = createServer(handler);
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};
const put = async (path: string, body: string) => {
  await mkdir(join(dir, path, '..'), { recursive: true });
  await writeFile(join(dir, path), body);
};
/** Sends the path untouched; fetch() would normalise it. */
const raw = (path: string, method = 'GET', headers = {}) =>
  new Promise<{ status: number; body: string; headers: Record<string, unknown> }>(
    (resolve, reject) => {
      const u = new URL(pub);
      const body = method === 'GET' || method === 'HEAD' ? '' : 'x';
      const sized = body ? { ...headers, 'content-length': body.length } : headers;
      const at = { host: u.hostname, port: u.port, path, method, headers: sized };
      const req = request(at, (res) => {
        let text = '';
        res.on('data', (d) => {
          text += d;
        });
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: text, headers: res.headers }),
        );
      });
      req.on('error', reject);
      req.end(body);
    },
  );
const share = async (input: Record<string, unknown> = {}) => {
  const p = await shares.prepare({ artifact: A, version: 1, ...input });
  const out = await shares.approve({
    request: p.request,
    approval: owner.approve(p.challenge, ADMIN),
  });
  const token = new URL(out.url).pathname.split('/')[1] ?? '';
  return { ...out, token, hash: hashToken(token), path: `/${token}/` };
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'share-'));
  now = Date.now();
  servers = [];
  logs = [];
  const log = (_: string, msg: string, fields = {}) => void logs.push({ msg, ...fields });
  const version = { at: now, size: 1, entry: 'index.html' };
  const meta = {
    slug: 'plan',
    pageTitle: 'Plan',
    refs: [],
    related: [],
    versions: [
      { n: 1, ...version },
      { n: 2, ...version },
    ],
  };
  await put(`meta/${A}.json`, JSON.stringify(meta));
  await put(`meta/${B}.json`, JSON.stringify({ ...meta, slug: 'secret', pageTitle: 'Secret' }));
  await put(`v/${A}/1/index.html`, '<html><body class="x"><h1>one</h1></body></html>');
  await put(`v/${A}/1/img/a b.svg`, '<svg/>');
  await put(`v/${A}/2/index.html`, 'two');
  await put(`v/${B}/1/index.html`, 'secret');
  await mkdir(join(dir, 'shares'));
  const origin = await listen(async (req, res) => {
    const path = decodeURIComponent(req.url ?? '');
    const file = join(dir, 'shares', path);
    const ok =
      /^\/[0-9a-f]{64}\/(share\.json$|files\/)/.test(path) &&
      (await stat(file).catch(() => undefined))?.isFile();
    if (!ok) return void res.writeHead(404).end();
    const body = await readFile(file);
    const type = file.endsWith('.html') ? 'text/html' : 'image/svg+xml';
    res
      .writeHead(200, { 'content-type': type, 'content-length': body.length, 'x-inner': 'no' })
      .end(body);
  });
  const server = createShareServer({
    origin,
    publicOrigin: PUBLIC,
    trust,
    now: () => now,
    log: log as never,
  });
  stats = server.stats;
  pub = await listen(server.handle);
  deps = {
    data: dir,
    artifactOrigin: 'https://a.example',
    publicOrigin: PUBLIC,
    trust,
    access,
    page: '<style></style><script></script>',
    now: () => now,
    log: log as never,
  };
  shares = new Shares(deps);
  admin = await listen(createAdminHandler(shares, deps));
});
afterEach(async () => {
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
  await rm(dir, { recursive: true, force: true });
});

describe('a working share', () => {
  it('serves the approved version with its files and says when it ends', async () => {
    const s = await share();
    const page = await raw(s.path);
    expect(page.status).toBe(200);
    expect(page.body).toContain('<h1>one</h1>');
    expect(page.body).toContain('stops working on');
    expect((await raw(`${s.path}img/a%20b.svg`)).body).toBe('<svg/>');
    expect((await raw(s.path.slice(0, -1))).headers.location).toBe(s.path);
    expect((await raw(s.path, 'HEAD')).body).toBe('');
  });

  it('is private, unlisted, sandboxed and never cached, on every file', async () => {
    const s = await share();
    for (const path of [s.path, `${s.path}img/a%20b.svg`, '/nope']) {
      const { headers } = await raw(path);
      expect(headers['cache-control']).toBe('private, no-store');
      expect(headers['x-robots-tag']).toContain('noindex');
      expect(headers['referrer-policy']).toBe('no-referrer');
      const csp = String(headers['content-security-policy']);
      expect(csp).toMatch(/^sandbox allow-scripts/);
      expect(csp).not.toContain('allow-same-origin');
      expect(csp).toContain("connect-src 'none'");
      expect(headers['x-inner']).toBeUndefined();
    }
  });

  it('stays on its version when the artifact changes', async () => {
    const s = await share();
    await rm(join(dir, 'v', A, '1', 'index.html'));
    await put(`v/${A}/1/index.html`, 'changed');
    expect((await raw(s.path)).body).toContain('one');
  });

  it('logs who read what, never the link', async () => {
    const s = await share();
    await raw(s.path, 'GET', { 'user-agent': 'test', 'x-forwarded-for': '6.6.6.6, 9.9.9.9' });
    expect(logs).toContainEqual(
      expect.objectContaining({
        msg: 'share read',
        ip: '9.9.9.9',
        agent: 'test',
        file: 'index.html',
      }),
    );
    expect(JSON.stringify(logs)).not.toContain(s.token);
    expect(JSON.stringify(await readdir(join(dir, 'shares'), { recursive: true }))).not.toContain(
      s.token,
    );
    expect(await readFile(join(dir, 'shares', s.hash, 'share.json'), 'utf8')).not.toContain(
      s.token,
    );
  });

  it('counts opens across restarts of the public server', async () => {
    const s = await share();
    await raw(s.path);
    await raw(s.path);
    await shares.count(stats());
    await shares.count(stats());
    await shares.count({ boot: 'next', shares: { [s.hash]: { opens: 1, last: now } } });
    expect((await shares.list())[0]).toMatchObject({ opens: 3, version: 1 });
  });
});

describe('refused, always with the same answer', () => {
  const same = async (path: string) => {
    const r = await raw(path);
    expect([path, r.status, r.body]).toEqual([
      path,
      404,
      'This link does not work or has expired.\n',
    ]);
  };

  it('expired', async () => {
    const s = await share({ hours: 1 });
    now += HOUR - 1;
    expect((await raw(s.path)).status).toBe(200);
    now += 1;
    await same(s.path);
    await same(`${s.path}img/a%20b.svg`);
    await shares.sweep();
    expect(await readdir(join(dir, 'shares'))).toEqual([]);
  });

  it('revoked', async () => {
    const s = await share();
    await shares.revoke({ hash: s.hash });
    await same(s.path);
  });

  it('tampered or guessed links', async () => {
    const s = await share();
    const flip = s.token[0] === 'A' ? 'B' : 'A';
    await same(`/${flip}${s.token.slice(1)}/`);
    await same(`/${s.token.slice(0, -1)}/`);
    await same(`/${s.token}x/`);
    await same(`/${s.hash}/`);
    await same(`/${'A'.repeat(43)}/`);
    await same('/');
    await same('/robots.txt');
  });

  it('path traversal', async () => {
    const s = await share();
    for (const p of [
      '../share.json',
      '%2e%2e/share.json',
      '..%2fshare.json',
      '%252e%252e/share.json',
      '..\\share.json',
      '%5c..%5cshare.json',
      './index.html',
      'img/../../share.json',
      '//etc/passwd',
      '%00',
      'index.html%00.svg',
      'img',
      'img/',
      '%zz',
      '.hidden',
      `../../${hashToken('x')}/files/index.html`,
    ])
      await same(s.path + p);
  });

  it('another artifact, another version, the listing and management addresses', async () => {
    const s = await share();
    for (const p of [
      `/a/${B}/`,
      `/v/${B}/1/`,
      `/v/${A}/2/index.html`,
      '/_api/artifacts',
      '/_api/publish',
      '/_ls/',
      '/_browse/',
      '/p/secret',
      '/api/state',
      '/stats',
    ])
      await same(p);
    for (const p of [
      `a/${B}/index.html`,
      `v/${B}/1/index.html`,
      '_api/artifacts',
      'share.json',
      'views.json',
    ])
      await same(s.path + p);
  });

  it('writing through a share', async () => {
    const s = await share();
    for (const m of ['PUT', 'POST', 'DELETE', 'PATCH', 'MKCOL', 'OPTIONS'])
      for (const p of [s.path, `${s.path}index.html`, '/_api/publish', '/api/approve'])
        expect((await raw(p, m)).status).toBe(405);
    expect((await raw(s.path)).body).toContain('one');
  });
});

describe('approval', () => {
  const prepared = () => shares.prepare({ artifact: 'plan', version: 1 });
  const refused = async (approval: Approval | undefined, request: string, status = 403) => {
    await expect(shares.approve({ request, approval })).rejects.toMatchObject({ status });
    expect(await readdir(join(dir, 'shares'))).toEqual([]);
  };

  it('needs the owner passkey, on the approval page, with the user verified', async () => {
    for (const make of [
      () => undefined,
      (c: string) => stranger.approve(c, ADMIN),
      (c: string) => ({ ...stranger.approve(c, ADMIN), credential: 'owner' }),
      (c: string) => owner.approve(c, 'https://artifact.example'),
      (c: string) => owner.approve(c, ADMIN, { rp: 'artifact.example' }),
      (c: string) => owner.approve(c, 'https://artifact.example', { rp: new URL(ADMIN).hostname }),
      (c: string) => owner.approve(c, ADMIN, { flags: 0x01 }),
      (c: string) => owner.approve(c, ADMIN, { type: 'webauthn.create' }),
      (c: string) => owner.approve(c, ADMIN, { crossOrigin: true }),
      () => owner.approve(challengeFor('something else'), ADMIN),
    ]) {
      const p = await prepared();
      await refused(make(p.challenge), p.request);
    }
  });

  it('works once and not for long', async () => {
    const p = await prepared();
    const approval = owner.approve(p.challenge, ADMIN);
    await shares.approve({ request: p.request, approval });
    await expect(shares.approve({ request: p.request, approval })).rejects.toMatchObject({
      status: 410,
    });
    const late = await prepared();
    now += 6 * 60_000;
    await expect(
      shares.approve({ request: late.request, approval: owner.approve(late.challenge, ADMIN) }),
    ).rejects.toMatchObject({ status: 410 });
  });

  it('never lasts more than 7 days', async () => {
    for (const hours of [0, -1, 169, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '24', null])
      await expect(shares.prepare({ artifact: A, version: 1, hours })).rejects.toMatchObject({
        status: 400,
      });
    const p = await shares.prepare({ artifact: A, version: 1 });
    expect(p.expires - now).toBe(24 * HOUR);
    expect((await shares.prepare({ artifact: A, version: 1, hours: 168 })).expires - now).toBe(
      168 * HOUR,
    );
  });

  it('is checked again by the public server: files written by hand do not work', async () => {
    const s = await share({ hours: 1 });
    const path = join(dir, 'shares', s.hash, 'share.json');
    const file = JSON.parse(await readFile(path, 'utf8'));
    const record: ShareRecord = JSON.parse(file.record);
    const edited = async (next: ShareRecord, approval = file.approval) => {
      await writeFile(path, JSON.stringify({ record: JSON.stringify(next), approval }));
      return (await raw(s.path)).status;
    };
    expect(await edited({ ...record, expires: record.expires + HOUR })).toBe(404);
    expect(await edited({ ...record, artifact: B })).toBe(404);
    const long = { ...record, expires: record.created + 169 * HOUR };
    expect(await edited(long, owner.approve(challengeFor(JSON.stringify(long)), ADMIN))).toBe(404);
    expect(openShare(await readFile(path, 'utf8'), s.hash, trust, now)).toBe('too long');
    await shares.sweep();
    expect(await readdir(join(dir, 'shares'))).toEqual([]);
  });

  it('cannot be moved to another link', async () => {
    const s = await share();
    const other = await share();
    const file = await readFile(join(dir, 'shares', s.hash, 'share.json'), 'utf8');
    await writeFile(join(dir, 'shares', other.hash, 'share.json'), file);
    expect((await raw(other.path)).status).toBe(404);
  });

  it('ends with the artifact', async () => {
    const s = await share();
    await rm(join(dir, 'meta', `${A}.json`));
    await shares.sweep();
    expect((await raw(s.path)).status).toBe(404);
  });

  it('trusts nobody when no passkey is registered', async () => {
    const none = new Shares({ ...deps, trust: { passkeys: [], origin: ADMIN } });
    const p = await none.prepare({ artifact: A, version: 1 });
    await expect(
      none.approve({ request: p.request, approval: owner.approve(p.challenge, ADMIN) }),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe('approval page', () => {
  const post = (path: string, headers: Record<string, string>) =>
    fetch(admin + path, {
      method: 'POST',
      headers: { ...OWNER, ...headers },
      body: JSON.stringify({ artifact: A, version: 1, hash: 'f'.repeat(64) }),
    });

  it('takes requests only from itself', async () => {
    const json = { 'content-type': 'application/json' };
    for (const path of ['/api/prepare', '/api/approve', '/api/revoke']) {
      expect((await post(path, json)).status).toBe(403);
      expect((await post(path, { ...json, origin: 'https://artifact.example' })).status).toBe(403);
      expect((await post(path, { ...json, origin: 'null' })).status).toBe(403);
      expect((await post(path, { 'content-type': 'text/plain', origin: ADMIN })).status).toBe(415);
    }
    expect((await post('/api/prepare', { ...json, origin: ADMIN })).status).toBe(200);
  });

  it('answers nobody but the owner', async () => {
    const json = { 'content-type': 'application/json', origin: ADMIN };
    const gone = { status: 404, body: '{"error":"not found"}' };
    const others: Record<string, string>[] = [
      {},
      { 'x-gate-groups': 'work,everyone' },
      { 'x-artifact-groups': 'admin', 'x-artifact-writer': '1' },
    ];
    for (const other of others) {
      const headers = { ...json, ...other };
      for (const path of ['/', '/api/state', '/api/state?artifact=plan', '/nothing']) {
        const res = await fetch(admin + path, { headers });
        expect({ status: res.status, body: await res.text() }).toEqual(gone);
      }
      for (const path of ['/api/prepare', '/api/approve', '/api/revoke']) {
        const res = await fetch(admin + path, { method: 'POST', headers, body: '{}' });
        expect({ status: res.status, body: await res.text() }).toEqual(gone);
      }
    }
    expect((await fetch(`${admin}/healthz`)).status).toBe(200);
  });

  it('cannot be framed and runs only its own script', async () => {
    const { headers } = await fetch(admin, { headers: OWNER });
    expect(headers.get('content-security-policy')).toMatch(/script-src 'sha256-[^']+';/);
    expect(headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(headers.get('cross-origin-opener-policy')).toBe('same-origin');
  });

  it('lists shares without their links', async () => {
    const s = await share();
    const text = await (await fetch(`${admin}/api/state?artifact=plan`, { headers: OWNER })).text();
    expect(JSON.parse(text).shares).toHaveLength(1);
    expect(text).not.toContain(s.token);
  });
});

it('accepts plain names only', () => {
  expect(safePath('img/a%20b.svg')).toBe('img/a b.svg');
  expect(safePath('')).toBe('');
  for (const p of ['..', 'a//b', '/a', 'a/', 'a/%2e%2e/b', '%0a', 'a%5cb'])
    expect(safePath(p)).toBeUndefined();
});

it('adds the notice inside the page', () => {
  expect(banner('<!doctype html><title>x</title><h1>y</h1>', 0)).toMatch(
    /<\/title><div [^>]*>Shared page.*<h1>y/,
  );
});

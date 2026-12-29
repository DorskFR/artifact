import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { accessConfig } from './access.ts';
import { createHandler } from './app.ts';
import { Drawing } from './drawing.ts';
import { sha } from './store.test-util.ts';
import { Store } from './store.ts';

let dir: string;
let server: Server;
let base: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'app-'));
  await mkdir(join(dir, 'dist', '_ui', 'immutable'), { recursive: true });
  await writeFile(join(dir, 'dist', 'index.html'), '<!doctype html>');
  await writeFile(join(dir, 'dist', '_ui', 'favicon.svg'), '<svg/>');
  await writeFile(join(dir, 'dist', '_ui', 'immutable', 'app.js'), '');
  const store = new Store({ data: dir, now: () => Date.now(), log: () => undefined });
  await store.open();
  const handle = createHandler({
    store,
    access: accessConfig({ ARTIFACT_OPEN: '1' }),
    groups: ['work'],
    changed: () => undefined,
    measure: async () => undefined,
    root: join(dir, 'a'),
    dist: join(dir, 'dist'),
    version: '1.2.3',
    hmmEndpoint: 'https://feedback.example',
    shareAdmin: 'https://approve.example',
    artifacts: async () => [],
    tool: '',
    guide: { site: 'https://pages.example', cert: 'c.crt', key: 'c.key' },
    thumb: async () => undefined,
    drawing: new Drawing(),
  });
  server = createServer((req, res) => void handle(req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise((r) => server.close(r));
  await rm(dir, { recursive: true, force: true });
});

describe('createHandler', () => {
  it('reports the version and health', async () => {
    expect(await (await fetch(`${base}/version`)).json()).toEqual({ version: '1.2.3' });
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
  });

  it('exposes runtime config to the UI', async () => {
    expect(await (await fetch(`${base}/_api/meta`)).json()).toEqual({
      version: '1.2.3',
      hmmEndpoint: 'https://feedback.example',
      shareAdmin: 'https://approve.example',
      owner: true,
      groups: ['work'],
      folders: {},
      managers: {},
    });
  });

  it('offers no tool when there is none', async () => {
    expect((await fetch(`${base}/_api/tool`)).status).toBe(404);
  });

  it('serves the shell and assets with the right caching', async () => {
    const index = await fetch(`${base}/`);
    expect(index.headers.get('cache-control')).toBe('no-cache');
    const icon = await fetch(`${base}/_ui/favicon.svg`);
    expect(icon.headers.get('content-type')).toBe('image/svg+xml');
    expect(icon.headers.get('cache-control')).toBe('no-cache');
    const js = await fetch(`${base}/_ui/immutable/app.js`);
    expect(js.headers.get('cache-control')).toContain('immutable');
  });

  it('refuses traversal and writes', async () => {
    expect((await fetch(`${base}/_ui/..%2f..%2fetc/passwd`)).status).toBe(404);
    expect((await fetch(`${base}/version`, { method: 'PUT' })).status).toBe(405);
  });

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const writer = { 'x-artifact-writer': '1' };
  const ID = 'c'.repeat(32);

  it('refuses management calls without the writer header', async () => {
    for (const path of [
      '/_api/publish',
      `/_api/artifacts/${ID}/edit`,
      `/_api/artifacts/${ID}/remove`,
      `/_api/artifacts/${ID}/restore`,
    ]) {
      expect((await post(path, {})).status).toBe(403);
      expect((await post(path, {}, { 'x-artifact-writer': '0' })).status).toBe(403);
    }
  });

  it('publishes and serves the readable address', async () => {
    await mkdir(join(dir, '_staging', ID));
    await writeFile(join(dir, '_staging', ID, 'index.html'), '<title>Disk plan</title>');
    const made = await post(
      '/_api/publish',
      { staging: ID, files: { 'index.html': sha('<title>Disk plan</title>') }, project: 'infra' },
      writer,
    );
    expect(await made.json()).toEqual({ id: ID, slug: 'disk-plan', version: 1 });
    expect((await fetch(`${base}/p/disk-plan`)).status).toBe(200);
    expect((await fetch(`${base}/p/${ID}`)).status).toBe(200);
    expect((await fetch(`${base}/p/nope`)).status).toBe(404);
    expect((await fetch(`${base}/p/${'d'.repeat(32)}`)).status).toBe(404);
    const a = await (await fetch(`${base}/_api/artifacts/disk-plan`)).json();
    expect(a).toMatchObject({ id: ID, title: 'Disk plan', project: 'infra', versions: 1 });
    expect(a.history).toHaveLength(1);
  });

  it('lets a reader star and move from our own pages only', async () => {
    await mkdir(join(dir, '_staging', ID));
    await writeFile(join(dir, '_staging', ID, 'index.html'), 'x');
    const made = { staging: ID, files: { 'index.html': sha('x') }, slug: 'disk-plan' };
    expect((await post('/_api/publish', made, writer)).status).toBe(200);
    const path = '/_api/artifacts/disk-plan/star';
    const move = '/_api/artifacts/disk-plan/move';
    for (const site of ['cross-site', 'same-site', 'none'])
      for (const p of [path, move])
        expect((await post(p, { on: true }, { 'sec-fetch-site': site })).status).toBe(403);
    expect((await post(path, { on: true })).status).toBe(403);
    const own = { 'sec-fetch-site': 'same-origin' };
    expect((await post('/_api/artifacts/disk-plan/edit', {}, own)).status).toBe(200);
    expect((await post('/_api/artifacts/disk-plan/edit', {})).status).toBe(403);
    expect((await post(path, { on: 'yes' }, own)).status).toBe(400);
    expect((await post(path, { on: true }, own)).status).toBe(200);
    const get = async () => (await fetch(`${base}/_api/artifacts/disk-plan`)).json();
    expect((await get()).starred).toBeGreaterThan(0);
    await post(path, { on: false }, own);
    await post(move, { project: 'web', title: 'Mine now' }, own);
    expect(await get()).toMatchObject({ project: 'web', title: ID });
    expect((await get()).starred).toBeUndefined();
  });

  it('answers bad input with a client error', async () => {
    expect((await post('/_api/publish', { staging: '../a' }, writer)).status).toBe(400);
    expect((await post('/_api/publish', [], writer)).status).toBe(400);
    const plain = await fetch(`${base}/_api/publish`, {
      method: 'POST',
      headers: writer,
      body: '{}',
    });
    expect(plain.status).toBe(415);
  });
});

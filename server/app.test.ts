import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHandler } from './app.ts';

let dir: string;
let server: Server;
let base: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'app-'));
  await mkdir(join(dir, 'dist', '_ui', 'immutable'), { recursive: true });
  await writeFile(join(dir, 'dist', 'index.html'), '<!doctype html>');
  await writeFile(join(dir, 'dist', '_ui', 'favicon.svg'), '<svg/>');
  await writeFile(join(dir, 'dist', '_ui', 'immutable', 'app.js'), '');
  const handle = createHandler({
    root: join(dir, 'a'),
    dist: join(dir, 'dist'),
    version: '1.2.3',
    hmmEndpoint: 'https://feedback.example',
    artifacts: async () => [],
    thumb: async () => undefined,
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
    });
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
});

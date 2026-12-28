import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const repo = resolve(import.meta.dirname, '..');
const out = resolve(process.argv[2] ?? join(repo, 'docs/assets'));
const work = join(repo, 'tmp/demo');
const ORIGIN_PORT = 18080;
const UI_PORT = 18081;
const HOUR = 3_600_000;
const now = Date.now();

const bars = (values) =>
  values
    .map(
      (v, i) =>
        `<rect x="${20 + i * 46}" y="${200 - v}" width="30" height="${v}" rx="4" fill="#5b8def"/>`,
    )
    .join('');

const demo = [
  {
    name: 'latency',
    age: 1,
    files: {
      'index.html': `<!doctype html><html><head><title>Checkout latency review</title></head><body style="margin:0;padding:48px;font:18px system-ui;background:#101418;color:#e6e9ef"><h1 style="margin:0 0 8px">Checkout latency review</h1><p style="color:#8b93a1">p95 by region, last 14 days</p><svg width="700" height="220">${bars([80, 120, 95, 160, 140, 110, 180, 130, 90, 150, 170, 100, 125, 140])}</svg></body></html>`,
    },
  },
  {
    name: 'checklist',
    age: 3,
    files: {
      'release.md': `# Release checklist 4.2\n\n- [x] Changelog drafted\n- [x] Migrations reviewed\n- [ ] Staging soak 24 h\n- [ ] Tag and publish\n\n## Rollback\n\nRevert the tag and redeploy the previous image.\n`,
    },
  },
  {
    name: 'palette',
    age: 6,
    files: {
      'palette.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" fill="#f4efe6"/>${['#264653', '#2a9d8f', '#e9c46a', '#f4a261', '#e76f51'].map((c, i) => `<rect x="${20 + i * 58}" y="40" width="48" height="120" rx="8" fill="${c}"/>`).join('')}</svg>`,
    },
  },
  {
    name: 'deploy-log',
    age: 26,
    files: {
      'deploy.log': Array.from(
        { length: 30 },
        (_, i) =>
          `2026-03-14T09:${String(i).padStart(2, '0')}:00Z info rollout step=${i} ready=${Math.min(i, 3)}/3`,
      ).join('\n'),
    },
  },
  {
    name: 'onboarding',
    age: 28,
    files: {
      'index.html': `<!doctype html><html><head><title>Onboarding flow audit</title></head><body style="margin:0;padding:48px;font:18px system-ui;background:#fafafa;color:#1d2430"><h1>Onboarding flow audit</h1><ol><li>Sign-up form: 6 fields, 2 optional</li><li>Email confirmation: 41 s median</li><li>First project: template picker</li></ol></body></html>`,
      'notes/raw.md': '# Raw notes\n',
    },
  },
  {
    name: 'voice',
    age: 50,
    files: { 'standup.ogg': 'OggS demo' },
  },
];

const id = (name) => createHash('md5').update(name).digest('hex');

await rm(work, { recursive: true, force: true });
for (const a of demo) {
  const dir = join(work, 'a', id(a.name));
  const at = new Date(now - a.age * HOUR);
  for (const [path, body] of Object.entries(a.files)) {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), body);
    await utimes(join(dir, path), at, at);
  }
}

const origin = createServer(async (req, res) => {
  const path = join(work, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  const file = (await stat(path).catch(() => undefined))?.isDirectory()
    ? join(path, 'index.html')
    : path;
  if (!file.startsWith(work) || !(await stat(file).catch(() => undefined))) {
    res.writeHead(404).end();
    return;
  }
  const type = file.endsWith('.svg') ? 'image/svg+xml' : 'text/html; charset=utf-8';
  res.writeHead(200, { 'content-type': type });
  createReadStream(file).pipe(res);
}).listen(ORIGIN_PORT, '127.0.0.1');

const ui = spawn('node', ['server/main.ts'], {
  cwd: repo,
  stdio: 'inherit',
  env: {
    ...process.env,
    PORT: String(UI_PORT),
    ARTIFACT_ROOT: join(work, 'a'),
    ARTIFACT_CACHE: join(work, 'cache'),
    ARTIFACT_ORIGIN: `http://127.0.0.1:${ORIGIN_PORT}`,
    ARTIFACT_DIST: join(repo, 'dist'),
    ARTIFACT_WARM_MS: '0',
    ARTIFACT_OPEN: '1',
  },
});

const base = `http://127.0.0.1:${UI_PORT}`;
try {
  for (let i = 0; ; i++) {
    if (
      await fetch(`${base}/healthz`).then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    if (i > 50) throw new Error('server did not start');
    await new Promise((r) => setTimeout(r, 100));
  }
  for (const a of demo) await fetch(`${base}/_api/thumbs/${id(a.name)}`);

  await mkdir(out, { recursive: true });
  const browser = await chromium.launch();
  const shots = [
    ['hero-dark.png', 'dark', { width: 1280, height: 760 }],
    ['hero-light.png', 'light', { width: 1280, height: 760 }],
    ['mobile-dark.png', 'dark', { width: 390, height: 844 }],
  ];
  for (const [file, theme, viewport] of shots) {
    const page = await browser.newPage({ viewport });
    await page.addInitScript((t) => localStorage.setItem('tsumikit-theme', t), theme);
    await page.goto(base);
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: join(out, file) });
    await page.close();
  }
  await browser.close();
} finally {
  ui.kill();
  origin.close();
}

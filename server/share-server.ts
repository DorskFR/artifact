import { randomUUID } from 'node:crypto';
import { type IncomingMessage, request, type ServerResponse } from 'node:http';
import type { Clock } from './clock.ts';
import type { Log } from './log.ts';
import { hashToken, openShare, type ShareRecord, TOKEN_RE, type Trust } from './shares.ts';

export interface ShareDeps {
  /** Read-only server that holds nothing but approved copies: `/<hash>/share.json` and `/<hash>/files/…`. */
  origin: string;
  publicOrigin: string;
  trust: Trust;
  now: Clock;
  log: Log;
}

const BODY_MAX = 64 * 1024;
const RECORD_MAX = 64 * 1024;
const BANNER_MAX = 8 * 1024 * 1024;
const PASS = ['content-type', 'content-length', 'content-range', 'accept-ranges'] as const;

export function policy(publicOrigin: string): string {
  const own = `${publicOrigin} data: blob:`;
  return [
    'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox',
    "default-src 'none'",
    `script-src ${own} 'unsafe-inline' 'unsafe-eval'`,
    `style-src ${own} 'unsafe-inline'`,
    `img-src ${own}`,
    `media-src ${own}`,
    `font-src ${own}`,
    "connect-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** Path below the share, or undefined when it is anything but plain names. */
export function safePath(raw: string): string | undefined {
  let path: string;
  try {
    path = decodeURIComponent(raw);
  } catch {
    return undefined;
  }
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is refused
  if (/[\u0000-\u001f\\%]/.test(path)) return undefined;
  if (path === '') return '';
  return path.split('/').every((s) => s !== '' && !s.startsWith('.')) ? path : undefined;
}

export function banner(html: string, expires: number): string {
  const until = new Date(expires).toISOString().slice(0, 16).replace('T', ' ');
  const bar = `<div style="all:initial;display:block;box-sizing:border-box;width:100%;padding:8px 16px;background:#171a21;color:#a2abba;font:13px/1.4 system-ui,sans-serif;text-align:center">Shared page. This link stops working on ${until} UTC.</div>`;
  const body = /<body\b[^>]*>/i.exec(html);
  if (body)
    return (
      html.slice(0, body.index + body[0].length) + bar + html.slice(body.index + body[0].length)
    );
  const main = /<(?:main|h1|div|p)\b/i.exec(html);
  return main ? html.slice(0, main.index) + bar + html.slice(main.index) : html + bar;
}

const fetchOrigin = (url: string, headers: Record<string, string>) =>
  new Promise<IncomingMessage>((resolve, reject) => {
    const req = request(url, { headers, timeout: 15_000 }, resolve);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });

async function readAll(res: IncomingMessage, max: number): Promise<Buffer | undefined> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of res as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > max) {
      res.destroy();
      return undefined;
    }
    parts.push(part);
  }
  return Buffer.concat(parts);
}

const client = (req: IncomingMessage) => {
  const via = String(req.headers['x-forwarded-for'] ?? '')
    .split(',')
    .at(-1)
    ?.trim();
  return via || req.socket.remoteAddress || '';
};

export function createShareServer(deps: ShareDeps) {
  const { origin, publicOrigin, trust, now, log } = deps;
  const boot = randomUUID();
  const opens = new Map<string, { opens: number; last: number }>();
  const csp = policy(publicOrigin);

  function headers(res: ServerResponse) {
    res.setHeader('content-security-policy', csp);
    res.setHeader('cache-control', 'private, no-store');
    res.setHeader('x-robots-tag', 'noindex, nofollow, noarchive, nosnippet, noimageindex');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('cross-origin-resource-policy', 'cross-origin');
    res.setHeader(
      'permissions-policy',
      'camera=(), microphone=(), geolocation=(), publickey-credentials-get=()',
    );
  }

  /** One answer for every failure, so it says nothing about why. */
  function refuse(res: ServerResponse) {
    if (res.headersSent) return void res.destroy();
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('This link does not work or has expired.\n');
  }

  async function lookup(hash: string): Promise<ShareRecord | string> {
    const res = await fetchOrigin(`${origin}/${hash}/share.json`, {});
    if (res.statusCode !== 200) {
      res.resume();
      return 'unknown';
    }
    const raw = await readAll(res, RECORD_MAX);
    return raw ? openShare(raw.toString('utf8'), hash, trust, now()) : 'unreadable';
  }

  async function serve(req: IncomingMessage, res: ServerResponse) {
    headers(res);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (!(await readAll(req, BODY_MAX))) return;
      res.writeHead(405, { allow: 'GET, HEAD' });
      return void res.end();
    }
    const [path = ''] = (req.url ?? '').split('?');
    const [, token = '', rest] = /^\/([^/]*)(\/.*)?$/.exec(path) ?? [];
    if (!TOKEN_RE.test(token)) return refuse(res);
    const hash = hashToken(token);
    const seen = {
      share: hash.slice(0, 8),
      ip: client(req),
      agent: req.headers['user-agent'] ?? '',
    };
    const share = await lookup(hash);
    if (typeof share === 'string') {
      log('warn', 'share refused', { ...seen, reason: share });
      return refuse(res);
    }
    if (rest === undefined) {
      res.writeHead(302, { location: `/${token}/` });
      return void res.end();
    }
    const asked = safePath(rest.slice(1));
    if (asked === undefined) {
      log('warn', 'share refused', { ...seen, reason: 'path' });
      return refuse(res);
    }
    const file = asked || share.entry;
    const range = req.headers.range;
    const from = await fetchOrigin(
      `${origin}/${hash}/files/${file.split('/').map(encodeURIComponent).join('/')}`,
      range ? { range } : {},
    );
    const status = from.statusCode ?? 502;
    if (status !== 200 && status !== 206) {
      from.resume();
      log('warn', 'share refused', { ...seen, reason: `file ${status}`, file });
      return refuse(res);
    }
    log('info', 'share read', {
      ...seen,
      artifact: share.artifact,
      version: share.version,
      file,
      status,
    });
    for (const name of PASS) {
      const value = from.headers[name];
      if (value) res.setHeader(name, value);
    }
    const page = file === share.entry && /^text\/html/.test(String(from.headers['content-type']));
    if (page && req.method === 'GET') {
      const count = opens.get(hash) ?? { opens: 0, last: 0 };
      opens.set(hash, { opens: count.opens + 1, last: now() });
    }
    if (
      page &&
      status === 200 &&
      Number(from.headers['content-length'] ?? Infinity) <= BANNER_MAX
    ) {
      const html = await readAll(from, BANNER_MAX);
      if (!html) return refuse(res);
      const out = Buffer.from(banner(html.toString('utf8'), share.expires));
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-length': out.length,
      });
      return void res.end(req.method === 'HEAD' ? undefined : out);
    }
    res.writeHead(status);
    if (req.method === 'HEAD') {
      from.destroy();
      return void res.end();
    }
    from.on('error', () => res.destroy());
    res.on('close', () => from.destroy());
    from.pipe(res);
  }

  return {
    handle(req: IncomingMessage, res: ServerResponse) {
      if (req.url === '/healthz') return void res.end('ok');
      serve(req, res).catch((err: unknown) => {
        log('error', 'share failed', { error: err instanceof Error ? err.message : String(err) });
        refuse(res);
      });
    },
    stats: () => ({ boot, shares: Object.fromEntries(opens) }),
  };
}

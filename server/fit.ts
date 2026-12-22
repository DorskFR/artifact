import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface Fit {
  width: number;
  screen: number;
}

export type Dump = (cmd: string, args: string[], timeoutMs: number) => Promise<string>;

const SCREEN = 390;

const dumpProcess: Dump = (cmd, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'], timeout: timeoutMs });
    let out = '';
    child.stdout.on('data', (d: Buffer) => {
      if (out.length < 1_000_000) out += d.toString();
    });
    child.on('error', reject);
    child.on('close', () => resolve(out));
  });

export function fitPage(src: string): string {
  return `<!doctype html><title>measuring</title><style>body{margin:0}</style><iframe id="f" style="width:${SCREEN}px;height:844px;border:0"></iframe><script>
const f=document.getElementById('f');f.onload=()=>setTimeout(()=>{document.body.replaceChildren('width='+f.contentDocument.documentElement.scrollWidth+';')},500);f.src=${JSON.stringify(src).replace(/</g, '\\u003c')};</script>`;
}

export async function measureFit(
  opts: { chromium: string; origin: string; run?: Dump },
  id: string,
): Promise<Fit | undefined> {
  const work = await mkdtemp(join(tmpdir(), 'fit-'));
  try {
    const html = await (opts.run ?? dumpProcess)(
      opts.chromium,
      [
        '--headless',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--hide-scrollbars',
        `--user-data-dir=${work}`,
        '--window-size=800,900',
        '--virtual-time-budget=5000',
        '--dump-dom',
        `${opts.origin}/_api/fit-page/${id}`,
      ],
      25_000,
    );
    const width = Number(/width=(\d+);/.exec(html)?.[1]);
    return width ? { width, screen: SCREEN } : undefined;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

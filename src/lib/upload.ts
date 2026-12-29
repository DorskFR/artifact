import { publish } from './api.ts';

export interface Item {
  path: string;
  file: File;
}

/** A group's share of the volume, as the server counts it. */
export const GROUP_MAX = 200 * 1024 * 1024;

const hidden = (path: string) => path.split('/').some((part) => part.startsWith('.'));

/** Without what the system leaves in folders, and without the chosen folder itself: its content is the artifact. */
export function tidy(items: readonly Item[]): Item[] {
  const kept = items.filter((i) => !hidden(i.path));
  const top = kept[0]?.path.split('/')[0];
  const inOne = kept.every((i) => i.path.startsWith(`${top}/`));
  return inOne ? kept.map((i) => ({ ...i, path: i.path.slice(`${top}/`.length) })) : kept;
}

export const chosen = (files: readonly File[]): Item[] =>
  tidy(files.map((file) => ({ path: file.webkitRelativePath || file.name, file })));

async function inside(entry: FileSystemEntry, before: string): Promise<Item[]> {
  const path = before + entry.name;
  if (entry.isFile)
    return new Promise((done, fail) =>
      (entry as FileSystemFileEntry).file((file) => done([{ path, file }]), fail),
    );
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const out: Item[] = [];
  // Hands over about a hundred at a time.
  for (;;) {
    const some = await new Promise<FileSystemEntry[]>((done, fail) =>
      reader.readEntries(done, fail),
    );
    if (!some.length) return out;
    for (const e of some) out.push(...(await inside(e, `${path}/`)));
  }
}

/** Files and whole folders; a plain list of dropped files leaves folders out. */
export async function dropped(data: DataTransfer): Promise<Item[]> {
  const entries = [...data.items].flatMap((i) => i.webkitGetAsEntry() ?? []);
  const all = await Promise.all(entries.map((e) => inside(e, '')));
  return tidy(all.flat());
}

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

export interface Wish {
  title?: string;
  project?: string;
  to?: string;
  note?: string;
}

export async function upload(
  items: readonly Item[],
  wish: Wish,
  group: string | undefined,
  sent: (count: number) => void,
) {
  const id = hex(crypto.getRandomValues(new Uint8Array(16)));
  const staging = group ? `${group}.${id}` : id;
  const files: Record<string, string> = {};
  for (const [n, { path, file }] of items.entries()) {
    sent(n);
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    const to = path.split('/').map(encodeURIComponent).join('/');
    const res = await fetch(`/_staging/${staging}/${to}`, { method: 'PUT', body: file });
    if (!res.ok) {
      const why = res.headers.get('content-type')?.startsWith('text/plain') && (await res.text());
      throw new Error(why || `${path}: ${res.status}`);
    }
    files[path] = hex(new Uint8Array(digest));
  }
  sent(items.length);
  return publish({ ...wish, staging, files });
}

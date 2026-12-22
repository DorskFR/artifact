import type { ArtifactSummary, ArtifactVersion, Kind } from '../../server/types.ts';
import { m } from './paraglide/messages.js';

export type {
  ArtifactDetail,
  ArtifactFile,
  ArtifactRef,
  ArtifactSummary,
  ArtifactVersion,
  Kind,
} from '../../server/types.ts';

export type Sort = 'newest' | 'oldest' | 'updated' | 'largest' | 'title';
export type KindFilter = Kind | 'all';

export const SORT_LABEL: Record<Sort, () => string> = {
  newest: m.sort_newest,
  oldest: m.sort_oldest,
  updated: m.sort_updated,
  largest: m.sort_largest,
  title: m.sort_title,
};

export const SORTS = Object.keys(SORT_LABEL) as Sort[];

const KIND_MESSAGE: Record<Kind, () => string> = {
  html: m.kind_html,
  image: m.kind_image,
  pdf: m.kind_pdf,
  markdown: m.kind_markdown,
  text: m.kind_text,
  audio: m.kind_audio,
  video: m.kind_video,
  other: m.kind_other,
};

export const kindLabel = (kind: Kind) => KIND_MESSAGE[kind]();

export const KIND_ICON = {
  html: 'file-text',
  image: 'image',
  pdf: 'book',
  markdown: 'markdown',
  text: 'file',
  audio: 'music',
  video: 'film',
  other: 'folder',
} as const satisfies Record<Kind, string>;

export function pageUrl(a: Pick<ArtifactSummary, 'id' | 'slug'>, version?: number): string {
  return `/p/${a.slug ?? a.id}${version ? `?v=${version}` : ''}`;
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

export function frameUrl(
  a: Pick<ArtifactSummary, 'id' | 'entry'>,
  shown: ArtifactVersion | undefined,
): string {
  if (!shown) return entryUrl(a);
  return `/v/${a.id}/${shown.n}/${shown.entry === 'index.html' ? '' : encodePath(shown.entry)}`;
}

export function versionLabel(v: ArtifactVersion, latest: number | undefined): string {
  const when = new Date(v.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const name = v.n === latest ? m.version_latest({ n: v.n }) : m.version_n({ n: v.n });
  return `${name} · ${v.note ?? when}`;
}

export function entryUrl(a: Pick<ArtifactSummary, 'id' | 'entry'>): string {
  const entry =
    a.entry === 'index.html' ? '' : a.entry.split('/').map(encodeURIComponent).join('/');
  return `/a/${a.id}/${entry}`;
}

export function fileUrl(id: string, path: string): string {
  return `/a/${id}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

export function thumbUrl(a: Pick<ArtifactSummary, 'id' | 'updated'>): string {
  return `/_api/thumbs/${a.id}?v=${a.updated}`;
}

export function matches(
  a: ArtifactSummary,
  query: string,
  kind: KindFilter,
  project = '',
): boolean {
  if (project && a.project !== project) return false;
  if (kind !== 'all' && a.kind !== kind) return false;
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const hay =
    `${a.title} ${a.id} ${a.entry} ${a.kind} ${a.slug ?? ''} ${a.project ?? ''}`.toLowerCase();
  return terms.every((t) => hay.includes(t));
}

const COMPARE: Record<Sort, (a: ArtifactSummary, b: ArtifactSummary) => number> = {
  newest: (a, b) => b.created - a.created,
  oldest: (a, b) => a.created - b.created,
  updated: (a, b) => b.updated - a.updated,
  largest: (a, b) => b.size - a.size,
  title: (a, b) => a.title.localeCompare(b.title),
};

export function arrange(
  items: readonly ArtifactSummary[],
  query: string,
  kind: KindFilter,
  sort: Sort,
  project = '',
): ArtifactSummary[] {
  return items.filter((a) => matches(a, query, kind, project)).sort(COMPARE[sort]);
}

export interface Group {
  key: string;
  label: string;
  items: ArtifactSummary[];
}

function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dayLabel(ms: number, now: number): string {
  const key = dayKey(ms);
  if (key === dayKey(now)) return m.day_today();
  if (key === dayKey(now - 86_400_000)) return m.day_yesterday();
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

export function groupByDay(items: readonly ArtifactSummary[], sort: Sort, now: number): Group[] {
  if (sort === 'largest' || sort === 'title') return [{ key: 'all', label: '', items: [...items] }];
  const field = sort === 'updated' ? 'updated' : 'created';
  const groups: Group[] = [];
  for (const a of items) {
    const key = dayKey(a[field]);
    const last = groups.at(-1);
    if (last?.key === key) last.items.push(a);
    else groups.push({ key, label: dayLabel(a[field], now), items: [a] });
  }
  return groups;
}

export function kindCounts(items: readonly ArtifactSummary[]): Map<Kind, number> {
  const out = new Map<Kind, number>();
  for (const a of items) out.set(a.kind, (out.get(a.kind) ?? 0) + 1);
  return out;
}

export function projectCounts(items: readonly ArtifactSummary[]): [string, number][] {
  const out = new Map<string, number>();
  for (const { project } of items) if (project) out.set(project, (out.get(project) ?? 0) + 1);
  return [...out].sort(([a], [b]) => a.localeCompare(b));
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

import { describe, expect, it } from 'vitest';
import {
  type ArtifactSummary,
  arrange,
  entryUrl,
  firstCards,
  folders,
  formatBytes,
  groupByDay,
  kindCounts,
  NO_FOLDER,
  neighbours,
  shortWhen,
  starred,
} from './view.ts';

const DAY = 86_400_000;
const NOW = new Date(2026, 10, 5, 12).getTime();

const art = (id: string, over: Partial<ArtifactSummary> = {}): ArtifactSummary => ({
  id: id.padEnd(32, '0'),
  title: id,
  entry: 'index.html',
  kind: 'html',
  created: NOW,
  updated: NOW,
  size: 1,
  files: 1,
  thumbnailable: true,
  ...over,
});

describe('arrange', () => {
  const items = [
    art('alpha', { created: NOW - 2 * DAY, size: 50, title: 'Kusaritoi review' }),
    art('beta', { created: NOW, kind: 'image', title: 'theme-preview.png' }),
    art('gamma', { created: NOW - DAY, size: 900, title: 'Agent skill stacks' }),
  ];

  it('sorts newest first by default', () => {
    expect(arrange(items, '', 'all', 'newest').map((a) => a.title)).toEqual([
      'theme-preview.png',
      'Agent skill stacks',
      'Kusaritoi review',
    ]);
  });

  it('filters by every search term and by kind', () => {
    expect(arrange(items, 'skill AGENT', 'all', 'newest').map((a) => a.title)).toEqual([
      'Agent skill stacks',
    ]);
    expect(arrange(items, '', 'image', 'newest')).toHaveLength(1);
    expect(arrange(items, 'gamma', 'all', 'newest')).toHaveLength(1);
  });

  it('sorts by size and title', () => {
    expect(arrange(items, '', 'all', 'largest')[0]?.title).toBe('Agent skill stacks');
    expect(arrange(items, '', 'all', 'title')[0]?.title).toBe('Agent skill stacks');
  });
});

describe('groupByDay', () => {
  it('buckets consecutive items under day labels', () => {
    const groups = groupByDay(
      [art('a'), art('b', { created: NOW - 3_600_000 }), art('c', { created: NOW - DAY })],
      'newest',
      NOW,
    );
    expect(groups.map((g) => [g.label, g.items.length])).toEqual([
      ['Today', 2],
      ['Yesterday', 1],
    ]);
  });

  it('uses one flat group for non-date sorts', () => {
    expect(groupByDay([art('a'), art('b', { created: 0 })], 'title', NOW)).toHaveLength(1);
  });
});

describe('helpers', () => {
  it('links to the directory for index.html and to the file otherwise', () => {
    expect(entryUrl({ id: 'x', entry: 'index.html' })).toBe('/a/x/');
    expect(entryUrl({ id: 'x', entry: 'my file.png' })).toBe('/a/x/my%20file.png');
  });
  it('formats bytes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(83 * 1024 * 1024)).toBe('83 MB');
  });
  it('counts kinds', () => {
    expect(kindCounts([art('a'), art('b'), art('c', { kind: 'pdf' })]).get('html')).toBe(2);
  });
});

describe('projects', () => {
  const items = [
    art('a', { project: 'web' }),
    art('b', { project: 'api' }),
    art('c', { project: 'web' }),
    art('d'),
  ];

  it('filters by no folder', () => {
    expect(arrange(items, '', 'all', 'title', NO_FOLDER).map((a) => a.title)).toEqual(['d']);
  });
  it('filters by project', () => {
    expect(arrange(items, '', 'all', 'title', 'web').map((a) => a.title)).toEqual(['a', 'c']);
  });
});

describe('folders', () => {
  const items = [
    art('a', { project: 'web', created: NOW - 3 * DAY, updated: NOW - 3 * DAY }),
    art('b', { project: 'api', created: NOW - 2 * DAY, updated: NOW - 2 * DAY }),
    art('c', { project: 'web', created: NOW - DAY, updated: NOW - DAY, starred: 2 }),
    art('d', { project: 'api', created: NOW - 9 * DAY, updated: NOW, starred: 1 }),
    art('e', { project: 'one' }),
    art('f'),
  ];

  it('sorts by name, puts small ones apart and counts the rest', () => {
    const { main, more, none } = folders(items, 2);
    expect(main.map((f) => [f.name, f.count])).toEqual([
      ['api', 2],
      ['web', 2],
    ]);
    expect(more.map((f) => f.name)).toEqual(['one']);
    expect(none).toBe(1);
  });
  it('lists the starred ones by their latest change', () => {
    expect(starred(items).map((a) => a.title)).toEqual(['d', 'c']);
    const other = items.map((a) => (a.title === 'c' ? { ...a, updated: NOW + DAY } : a));
    expect(starred(other).map((a) => a.title)).toEqual(['c', 'd']);
  });
  it('lists a folder by the latest change, however old an artifact is', () => {
    const { all } = neighbours(items, items[1]?.id ?? '');
    expect(all.map((a) => a.title)).toEqual(['d', 'b']);
  });
  it('groups a folder by month', () => {
    const groups = groupByDay(arrange(items, '', 'all', 'newest', 'web'), 'newest', NOW, 'month');
    expect(groups.map((g) => g.key)).toEqual(['2026-11']);
  });
  it('cuts the cards but not the counts', () => {
    const groups = groupByDay(arrange(items, '', 'all', 'newest'), 'newest', NOW);
    expect(groups.map((g) => g.items.length)).toEqual([2, 1, 1, 1, 1]);
    expect(firstCards(groups, 1).map((g) => [g.items.length, g.total])).toEqual([[1, 2]]);
    expect(firstCards(groups, 3).map((g) => g.items.length)).toEqual([2, 1]);
    expect(firstCards(groups, 99).flatMap((g) => g.items)).toHaveLength(items.length);
  });
  it('finds the neighbours in the same folder', () => {
    expect(neighbours(items, items[0]?.id ?? '')).toMatchObject({
      newer: { title: 'c' },
      older: undefined,
    });
    expect(neighbours(items, 'gone').all).toEqual([]);
  });
});

describe('shortWhen', () => {
  it('says the time today, the day this year, the month before that', () => {
    expect(shortWhen(NOW, NOW)).toMatch(/12.00/);
    expect(shortWhen(NOW - 2 * DAY, NOW)).toMatch(/3/);
    expect(shortWhen(NOW - 400 * DAY, NOW)).toMatch(/2025/);
  });
});

import { expect, it } from 'vitest';
import { leavesFrame, savedView, saveView } from './frame.ts';

const at = `https://x.dev/a/${'a'.repeat(32)}/index.html`;

it('keeps links within the artifact in the frame', () => {
  expect(leavesFrame('#part', at)).toBe(false);
  expect(leavesFrame('img/big.png', at)).toBe(false);
  expect(leavesFrame('mailto:a@b.c', at)).toBe(false);
});

it('opens other sites and other artifacts outside it', () => {
  expect(leavesFrame('https://github.com/x', at)).toBe(true);
  expect(leavesFrame(`/a/${'b'.repeat(32)}/`, at)).toBe(true);
  expect(leavesFrame('/p/other', at)).toBe(true);
});

it("gives a page's view back, per page, and takes nothing but a short fragment", () => {
  const kept = new Map<string, string>();
  const store = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
  };
  saveView(store, 'one', { view: '#graph=auto&part=steps' });
  expect(savedView(store, 'one')).toBe('#graph=auto&part=steps');
  expect(savedView(store, 'two')).toBe('');
  for (const bad of ['graph', '#<img>', `#${'a'.repeat(300)}`, '?v=1#x', 7, null])
    saveView(store, 'two', { view: bad });
  saveView(store, 'two', null);
  expect(kept.size).toBe(1);
  kept.set('artifact.view.two', 'javascript:alert(1)');
  expect(savedView(store, 'two')).toBe('');
});

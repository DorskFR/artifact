import { expect, it } from 'vitest';
import { changesOnly, diffLines } from './diff.ts';

it('lists what was added and removed, in reading order', () => {
  expect(changesOnly(diffLines(['a', 'b', 'c'], ['a', 'x', 'c', 'd']))).toEqual([
    { kind: 'removed', text: 'b' },
    { kind: 'added', text: 'x' },
    { kind: 'added', text: 'd' },
  ]);
});

it('finds nothing between equal texts and copes with empty ones', () => {
  expect(changesOnly(diffLines(['a', 'b'], ['a', 'b']))).toEqual([]);
  expect(diffLines([], ['a'])).toEqual([{ kind: 'added', text: 'a' }]);
  expect(diffLines(['a'], [])).toEqual([{ kind: 'removed', text: 'a' }]);
});

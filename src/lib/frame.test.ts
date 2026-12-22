import { expect, it } from 'vitest';
import { leavesFrame } from './frame.ts';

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

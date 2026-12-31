import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';

test('the page is never drawn under the clock of a phone: nothing in it keeps that space free', () => {
  const page = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
  assert.match(page, /name="viewport"/);
  assert.doesNotMatch(page, /viewport-fit/);
});

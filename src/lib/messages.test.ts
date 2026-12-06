import { describe, expect, it } from 'vitest';
import { m } from './paraglide/messages.js';
import { kindLabel, SORT_LABEL } from './view.ts';

describe('messages', () => {
  it('pluralises counts', () => {
    expect(m.size_and_files({ size: '2 KB', count: 1 })).toBe('2 KB · 1 file');
    expect(m.size_and_files({ size: '2 KB', count: 3 })).toBe('2 KB · 3 files');
    expect(m.header_total({ size: '1 MB', count: 1 })).toBe('1 artifact · 1 MB');
    expect(m.size_in_files({ size: '1 MB', count: 2 })).toBe('1 MB in 2 files');
  });

  it('labels kinds and sorts', () => {
    expect(kindLabel('html')).toBe('Page');
    expect(SORT_LABEL.updated()).toBe('Recently updated');
  });
});

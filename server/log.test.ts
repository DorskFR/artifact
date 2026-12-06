import { describe, expect, it } from 'vitest';
import { logger } from './log.ts';

describe('logger', () => {
  it('writes one JSON object per line', () => {
    const lines: string[] = [];
    logger((l) => lines.push(l))('warn', 'thumbnail failed', { id: 'x' });
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0] ?? '');
    expect(entry).toMatchObject({ level: 'warn', msg: 'thumbnail failed', id: 'x' });
    expect(Number.isNaN(Date.parse(entry.time))).toBe(false);
  });
});

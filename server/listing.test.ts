import { describe, expect, it } from 'vitest';
import { Listing } from './listing.ts';

describe('Listing', () => {
  it('reuses a load within the ttl and reloads after it', async () => {
    let now = 0;
    let loads = 0;
    const listing = new Listing(
      async () => {
        loads++;
        return [];
      },
      () => now,
      3000,
    );
    await listing.get();
    now = 3000;
    await listing.get();
    expect(loads).toBe(1);
    now = 3001;
    await listing.get();
    expect(loads).toBe(2);
  });

  it('drops a failed load', async () => {
    let fail = true;
    const listing = new Listing(
      async () => {
        if (fail) throw new Error('boom');
        return [];
      },
      () => 0,
    );
    await expect(listing.get()).rejects.toThrow('boom');
    fail = false;
    await expect(listing.get()).resolves.toEqual([]);
  });
});

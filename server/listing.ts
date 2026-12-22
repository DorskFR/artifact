import type { Clock } from './clock.ts';
import type { ArtifactSummary } from './types.ts';

export class Listing {
  readonly #load: () => Promise<ArtifactSummary[]>;
  readonly #now: Clock;
  readonly #ttlMs: number;
  #cached: { at: number; items: Promise<ArtifactSummary[]> } | undefined;

  constructor(load: () => Promise<ArtifactSummary[]>, now: Clock, ttlMs = 3000) {
    this.#load = load;
    this.#now = now;
    this.#ttlMs = ttlMs;
  }

  clear() {
    this.#cached = undefined;
  }

  get(): Promise<ArtifactSummary[]> {
    const now = this.#now();
    if (!this.#cached || now - this.#cached.at > this.#ttlMs) {
      const items = this.#load();
      this.#cached = { at: now, items };
      items.catch(() => {
        this.#cached = undefined;
      });
    }
    return this.#cached.items;
  }
}

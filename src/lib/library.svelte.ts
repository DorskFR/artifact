import { listArtifacts, setFolder, setStar } from './api.ts';
import type { ArtifactSummary } from './view.ts';

/** Outlives the pages, so going back shows the list at once and at the same place. */
class Library {
  items = $state.raw<ArtifactSummary[]>([]);
  loaded = $state(false);
  error = $state<string>();
  now = $state(Date.now());
  /** The entry before this one in the browser's history is the list. */
  fromList = $state(false);
  /** How many cards of which list are drawn; going back needs the same height again. */
  drawn = $state.raw({ list: '', count: 0 });
  #writing = 0;

  async refresh() {
    try {
      const items = await listArtifacts();
      if (!this.#writing) this.items = items;
      this.now = Date.now();
      this.error = undefined;
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
    } finally {
      this.loaded = true;
    }
  }

  async #change(id: string, now: Partial<ArtifactSummary>, save: () => Promise<unknown>) {
    const before = this.items.find((a) => a.id === id);
    const put = (to: Partial<ArtifactSummary>) => {
      this.items = this.items.map((a) => (a.id === id ? { ...a, ...to } : a));
    };
    this.#writing++;
    put(now);
    try {
      await save();
    } catch {
      if (before) put({ starred: before.starred, project: before.project });
    } finally {
      this.#writing--;
    }
  }

  star(id: string, on: boolean) {
    return this.#change(id, { starred: on ? Date.now() : undefined }, () => setStar(id, on));
  }

  move(id: string, project: string) {
    return this.#change(id, { project }, () => setFolder(id, project));
  }

  watch() {
    const look = () => {
      if (document.visibilityState === 'visible') void this.refresh();
    };
    look();
    const timer = setInterval(look, 60_000);
    document.addEventListener('visibilitychange', look);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }
}

export const library = new Library();

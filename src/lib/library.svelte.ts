import {
  getMeta,
  listArtifacts,
  setFolder,
  setFolderVisible,
  setManagers,
  setStar,
  setVisible,
} from './api.ts';
import type { ArtifactSummary } from './view.ts';

/** Outlives the pages, so going back shows the list at once and at the same place. */
class Library {
  items = $state.raw<ArtifactSummary[]>([]);
  loaded = $state(false);
  error = $state<string>();
  now = $state(Date.now());
  owner = $state(false);
  groups = $state.raw<readonly string[]>([]);
  folders = $state.raw<Record<string, readonly string[]>>({});
  managers = $state.raw<Record<string, readonly string[]>>({});
  manages = $state.raw<readonly { folder: string; group: string }[]>([]);
  tool = $state.raw<{ version: string }>();
  canUpload = $derived(this.owner || this.manages.length > 0);
  /** The entry before this one in the browser's history is the list. */
  fromList = $state(false);
  /** How many cards of which list are drawn; going back needs the same height again. */
  drawn = $state.raw({ list: '', count: 0 });
  #writing = 0;
  #last: Promise<unknown> = Promise.resolve();

  async refresh() {
    try {
      const [items, meta] = await Promise.all([listArtifacts(), getMeta()]);
      this.owner = meta.owner;
      this.groups = meta.groups ?? [];
      if (!this.#writing) {
        this.items = items;
        this.folders = meta.folders ?? {};
        this.managers = meta.managers ?? {};
      }
      this.manages = meta.manages ?? [];
      this.tool = meta.tool;
      this.now = Date.now();
      this.error = undefined;
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
    } finally {
      this.loaded = true;
    }
  }

  /** One after the other: of two quick clicks the second has to win. */
  #inTurn(save: () => Promise<unknown>) {
    const next = this.#last.then(save);
    this.#last = next.catch(() => undefined);
    return next;
  }

  async #change(id: string, now: Partial<ArtifactSummary>, save: () => Promise<unknown>) {
    const before = this.items.find((a) => a.id === id);
    const put = (to: Partial<ArtifactSummary>) => {
      this.items = this.items.map((a) => (a.id === id ? { ...a, ...to } : a));
    };
    this.#writing++;
    put(now);
    try {
      await this.#inTurn(save);
    } catch {
      if (before) {
        const { starred, project, visibleTo, seenBy } = before;
        put({ starred, project, visibleTo, seenBy });
      }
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

  /** The server decides; this only leaves out what it would refuse. */
  mayChange(a: Pick<ArtifactSummary, 'project'>) {
    return this.owner || this.manages.some((x) => x.folder === a.project);
  }

  open(id: string, visibleTo: string[] | null, seenBy: readonly string[]) {
    return this.#change(id, { visibleTo: visibleTo ?? undefined, seenBy }, () =>
      setVisible(id, visibleTo),
    );
  }

  async openFolder(folder: string, visibleTo: string[]) {
    const before = this.folders;
    this.#writing++;
    this.folders = { ...before, [folder]: visibleTo };
    try {
      await this.#inTurn(() => setFolderVisible(folder, visibleTo));
    } catch {
      this.folders = before;
    } finally {
      this.#writing--;
    }
    await this.refresh();
  }

  /** Who changes a folder also has to see it. */
  async giveFolder(folder: string, managedBy: string[]) {
    const before = this.managers;
    const seen = this.folders[folder] ?? [];
    this.#writing++;
    this.managers = { ...before, [folder]: managedBy };
    try {
      await this.#inTurn(() => setManagers(folder, managedBy));
    } catch {
      this.managers = before;
      return;
    } finally {
      this.#writing--;
    }
    const blind = managedBy.filter((g) => !seen.includes(g));
    if (blind.length) await this.openFolder(folder, [...seen, ...blind]);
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

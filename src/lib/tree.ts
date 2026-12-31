/** Which folders are open in the sidebar. One is open because it was selected, others because somebody opened them. */
export type Tree = {
  /** The folder selected last, so that a reload or a step inside it opens nothing that was closed. */
  at: string;
  selected: string;
  kept: readonly string[];
  /** The group of small folders. */
  more: boolean;
};

export const CLOSED: Tree = { at: '', selected: '', kept: [], more: false };

export const isOpen = (tree: Tree, folder: string) =>
  tree.selected === folder || tree.kept.includes(folder);

/** `folder` is '' where none is selected. */
export const select = (tree: Tree, folder: string): Tree =>
  tree.at === folder ? tree : { ...tree, at: folder, selected: folder };

export function toggle(tree: Tree, folder: string): Tree {
  if (!isOpen(tree, folder)) return { ...tree, kept: [...tree.kept, folder] };
  return {
    ...tree,
    selected: tree.selected === folder ? '' : tree.selected,
    kept: tree.kept.filter((name) => name !== folder),
  };
}

const KEY = 'artifact.folders';

export function savedTree(store: Pick<Storage, 'getItem'>): Tree {
  try {
    const { at, selected, kept, more } = JSON.parse(store.getItem(KEY) ?? '{}');
    return {
      at: typeof at === 'string' ? at : '',
      selected: typeof selected === 'string' ? selected : '',
      kept: Array.isArray(kept) ? kept.filter((name) => typeof name === 'string') : [],
      more: more === true,
    };
  } catch {
    return CLOSED;
  }
}

export const saveTree = (store: Pick<Storage, 'setItem'>, tree: Tree) =>
  store.setItem(KEY, JSON.stringify(tree));

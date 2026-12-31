import assert from 'node:assert/strict';
import { test } from 'vitest';
import { CLOSED, isOpen, savedTree, saveTree, select, type Tree, toggle } from './tree.ts';

const open = (tree: Tree) => ['work', 'plans', 'notes'].filter((name) => isOpen(tree, name));

test('selecting a folder opens it, and closes the one selected before', () => {
  const work = select(CLOSED, 'work');
  assert.deepEqual(open(work), ['work']);
  assert.deepEqual(open(select(work, 'plans')), ['plans']);
  assert.deepEqual(open(select(work, '')), []);
});

test('what the chevron opened stays open until it is closed', () => {
  const tree = select(toggle(CLOSED, 'notes'), 'work');
  assert.deepEqual(open(tree), ['work', 'notes']);
  assert.deepEqual(open(select(tree, 'plans')), ['plans', 'notes']);
  assert.deepEqual(open(toggle(tree, 'notes')), ['work']);
});

test('the open folder closes when it is selected again, and opens the next time', () => {
  const closed = toggle(select(CLOSED, 'work'), 'work');
  assert.deepEqual(open(closed), []);
  assert.deepEqual(open(toggle(closed, 'work')), ['work']);
});

test('a folder that was opened both ways closes at once', () => {
  assert.deepEqual(open(toggle(select(toggle(CLOSED, 'work'), 'work'), 'work')), []);
});

test('a closed folder stays closed from page to page in it; a page in another folder opens that one', () => {
  const closed = toggle(select(CLOSED, 'work'), 'work');
  assert.deepEqual(open(select(closed, 'work')), []);
  assert.deepEqual(open(select(closed, 'plans')), ['plans']);
  assert.deepEqual(open(select(select(closed, 'plans'), 'work')), ['work']);
});

test('a reload changes nothing, and what cannot be read is closed', () => {
  const kept = new Map<string, string>();
  const store = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  assert.deepEqual(savedTree(store), CLOSED);
  const tree = { ...toggle(toggle(select(CLOSED, 'work'), 'notes'), 'work'), more: true };
  saveTree(store, tree);
  assert.deepEqual(select(savedTree(store), 'work'), tree);
  for (const broken of ['{', 'null', '{"kept":[1],"selected":2}'])
    assert.deepEqual(savedTree({ getItem: () => broken }), CLOSED);
});

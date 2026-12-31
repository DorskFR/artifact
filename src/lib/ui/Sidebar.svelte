<script lang="ts" module>
  import { type Tree, isOpen, savedTree, saveTree, select, toggle } from '../tree.ts';

  // One for all pages: each has a sidebar of its own.
  let tree = $state.raw(savedTree(localStorage));
  function change(to: Tree) {
    if (to === tree) return;
    tree = to;
    saveTree(localStorage, to);
  }
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import { Icon, IconButton } from '@dorsk/tsumikit';
  import { page } from '$app/state';
  import { library } from '../library.svelte.ts';
  import { m } from '../paraglide/messages.js';
  import {
    type ArtifactSummary,
    arrange,
    folderName,
    folders,
    folderUrl,
    NO_FOLDER,
    pageUrl,
    shortWhen,
    starred,
  } from '../view.ts';

  let {
    folder,
    openId,
    onnavigate,
  }: {
    /** Open folder; '' for all. */
    folder: string;
    /** The artifact shown, when a page is open. */
    openId?: string;
    /** Only where the sidebar goes away after a choice. */
    onnavigate?: () => void;
  } = $props();

  const uploading = $derived(page.route.id === '/upload');
  const marked = $derived(starred(library.items));
  const list = $derived(folders(library.items));
  const onPage = $derived(page.route.id === '/p/[key]');
  // A page knows its folder only once it is loaded.
  $effect.pre(() => {
    if (folder || !onPage) change(select(untrack(() => tree), folder));
  });

  function again(e: MouseEvent, name: string) {
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || onnavigate) return onnavigate?.();
    if (name !== folder || page.route.id !== '/') return;
    e.preventDefault();
    change(toggle(tree, name));
  }

  const inSight = (el: HTMLElement) => {
    if (!openId) return;
    const open = el.querySelector<HTMLElement>('[aria-current]');
    if (open) el.scrollTop += open.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight / 2;
  };
  // The open folder stays in sight even when it is a small one.
  const inMore = $derived(list.more.find((f) => f.name === folder));
</script>

{#snippet when(a: ArtifactSummary)}
  <time class="count" datetime={new Date(a.updated).toISOString()}>{shortWhen(a.updated, library.now)}</time>
{/snippet}

{#snippet item(name: string, count: number)}
  {@const open = isOpen(tree, name)}
  <div class="row" class:active={folder === name}>
    <IconButton icon={open ? 'chevron-down' : 'chevron-right'} label={folderName(name)} aria-expanded={open} size={14} box="xs" variant="ghost" onclick={() => change(toggle(tree, name))} />
    <a class="item" href={folderUrl(name)} aria-current={folder === name ? 'page' : undefined} onclick={(e) => again(e, name)}>
      <Icon name="folder" size={14} />
      <span class="label">{folderName(name)}</span>
      <span class="count">{count}</span>
    </a>
  </div>
  {#if open}
    <div class="inside" {@attach inSight}>
      {#each arrange(library.items, '', 'all', 'updated', name) as a (a.id)}
        <a
          class="item"
          href={pageUrl(a)}
          title={a.title}
          class:active={a.id === openId}
          aria-current={a.id === openId ? 'page' : undefined}
          onclick={onnavigate}
        >
          <span class="label">{a.title}</span>
          {@render when(a)}
        </a>
      {/each}
    </div>
  {/if}
{/snippet}

<nav aria-label={m.sidebar_label()}>
  {#if marked.length}
    <h2>{m.starred()}</h2>
    {#each marked as a (a.id)}
      <a class="item" href={pageUrl(a)} title={a.title} class:active={a.id === openId} onclick={onnavigate}>
        <Icon name="star" size={14} />
        <span class="label">{a.title}</span>
        {@render when(a)}
      </a>
    {/each}
    <hr />
  {/if}
  <a class="item" href="/" class:active={!folder && !uploading} aria-current={folder || uploading ? undefined : 'page'} onclick={onnavigate}>
    <Icon name="clock" size={14} />
    <span class="label">{m.recent()}</span>
    <span class="count">{library.items.length}</span>
  </a>
  <h2>{m.folders()}</h2>
  {#each list.main as f (f.name)}
    {@render item(f.name, f.count)}
  {/each}
  {#if inMore && !tree.more}
    {@render item(inMore.name, inMore.count)}
  {/if}
  {#if list.more.length}
    <details bind:open={() => tree.more, (more) => change({ ...tree, more })}>
      <summary class="item">
        <Icon name={tree.more ? 'chevron-down' : 'chevron-right'} size={14} />
        <span class="label">{m.folders_more()}</span>
        <span class="count">{list.more.length}</span>
      </summary>
      {#each list.more as f (f.name)}
        {@render item(f.name, f.count)}
      {/each}
    </details>
  {/if}
  {#if list.none}
    {@render item(NO_FOLDER, list.none)}
  {/if}
  {#if library.canUpload}
    <hr />
    <a class="item" href={folder && folder !== NO_FOLDER ? `/upload?project=${encodeURIComponent(folder)}` : '/upload'} class:active={uploading} aria-current={uploading ? 'page' : undefined} onclick={onnavigate}>
      <Icon name="upload" size={14} />
      <span class="label">{m.upload()}</span>
    </a>
  {/if}
</nav>

<style>
  nav {
    display: flex;
    flex-direction: column;
    padding: var(--sp-2);
    min-width: 0;
  }
  h2 {
    margin: var(--sp-2) 0 var(--sp-1);
    padding-inline: var(--sp-2);
    color: var(--text-muted);
    font-size: var(--fs-xs);
    font-weight: var(--fw-semibold);
  }
  h2:first-child {
    margin-top: 0;
  }
  hr {
    width: 100%;
    margin: var(--sp-2) 0;
    border: 0;
    border-top: var(--edge-width) solid var(--surface-edge);
  }
  .item {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    min-width: 0;
    min-height: var(--sp-6);
    padding: 0 var(--sp-2);
    border-radius: var(--r-sm);
    color: var(--text-muted);
    font-size: var(--fs-sm);
    text-decoration: none;
    cursor: pointer;
  }
  .row {
    display: flex;
    align-items: center;
    border-radius: var(--r-sm);
  }
  /* As high as the rows, its sign in line with the other icons. */
  .row > :global(button) {
    flex: none;
    justify-content: flex-start;
    width: var(--sp-6);
    min-width: 0;
    height: var(--sp-6);
    min-height: 0;
    padding: 0 0 0 var(--sp-2);
    color: inherit;
  }
  .row {
    color: var(--text-muted);
  }
  .row .item {
    flex: 1;
    padding-inline-start: 0;
  }
  .row .item:hover {
    background: none;
  }
  .item:hover,
  .row:hover {
    background: var(--surface-fill);
    color: var(--text);
  }
  .item.active,
  .row.active {
    background: var(--surface-fill-2);
  }
  .item.active,
  .row.active .item {
    color: var(--text);
  }
  .item :global(svg) {
    flex: none;
  }
  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .count {
    color: var(--text-faint);
    font-size: var(--fs-xs);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .inside {
    display: flex;
    flex-direction: column;
    max-height: 40vh;
    overflow-y: auto;
    margin-inline-start: var(--sp-3);
    padding-inline-start: var(--sp-1);
    border-inline-start: var(--edge-width) solid var(--surface-edge);
  }
  @media (pointer: coarse), (max-width: 63.99rem) {
    .item {
      min-height: 44px;
    }
    .row > :global(button) {
      width: 40px;
      height: 44px;
    }
  }
</style>

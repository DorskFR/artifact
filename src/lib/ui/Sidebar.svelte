<script lang="ts">
  import { Icon } from '@dorsk/tsumikit';
  import { page } from '$app/state';
  import { library } from '../library.svelte.ts';
  import { m } from '../paraglide/messages.js';
  import {
    type ArtifactSummary,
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
    inFolder = [],
    onnavigate,
  }: {
    /** Open folder; '' for all. */
    folder: string;
    /** The artifact shown, when a page is open. */
    openId?: string;
    /** Its folder's artifacts, listed below the folder. */
    inFolder?: ArtifactSummary[];
    onnavigate?: () => void;
  } = $props();

  const uploading = $derived(page.route.id === '/upload');
  const marked = $derived(starred(library.items));
  const list = $derived(folders(library.items));
  let more = $state(false);
  const inSight = (el: HTMLElement) => {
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
  <a
    class="item"
    href={folderUrl(name)}
    class:active={folder === name}
    aria-current={folder === name ? 'page' : undefined}
    onclick={onnavigate}
  >
    <Icon name="folder" size={14} />
    <span class="label">{folderName(name)}</span>
    <span class="count">{count}</span>
  </a>
  {#if folder === name && inFolder.length > 1}
    {#key openId}
    <div class="inside" {@attach inSight}>
      {#each inFolder as a (a.id)}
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
    {/key}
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
  {#if inMore && !more}
    {@render item(inMore.name, inMore.count)}
  {/if}
  {#if list.more.length}
    <details bind:open={more}>
      <summary class="item">
        <Icon name={more ? 'chevron-down' : 'chevron-right'} size={14} />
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
  .item:hover {
    background: var(--surface-fill);
    color: var(--text);
  }
  .item.active {
    background: var(--surface-fill-2);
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
  }
</style>

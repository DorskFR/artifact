<script lang="ts" module>
  const KEY = 'artifact.sidebar';
  export const pane = $state({ folded: localStorage.getItem(KEY) === 'folded', drawer: false });
</script>

<script lang="ts">
  import { Drawer, Icon, IconButton } from '@dorsk/tsumikit';
  import type { ComponentProps, Snippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { library } from '../library.svelte.ts';
  import { m } from '../paraglide/messages.js';
  import { pageUrl, starred } from '../view.ts';
  import Sidebar from './Sidebar.svelte';

  let {
    header,
    children,
    fill = false,
    starRow = false,
    ...nav
  }: {
    header: Snippet<[Snippet]>;
    children: Snippet;
    /** The content takes exactly the rest of the screen and scrolls by itself. */
    fill?: boolean;
    /** Shows the starred ones in a row while the sidebar is away. */
    starRow?: boolean;
  } & Omit<
    ComponentProps<typeof Sidebar>,
    'onnavigate'
  > = $props();

  const marked = $derived(starRow ? starred(library.items) : []);
  const wide = new MediaQuery('min-width: 64rem');
  const shown = $derived(wide.current ? !pane.folded : pane.drawer);

  function toggle() {
    if (!wide.current) {
      pane.drawer = !pane.drawer;
      return;
    }
    pane.folded = !pane.folded;
    localStorage.setItem(KEY, pane.folded ? 'folded' : 'open');
  }
</script>

{#snippet toggler()}
  <IconButton label={shown ? m.sidebar_hide() : m.sidebar_show()} aria-expanded={shown} box="sm" variant="ghost" onclick={toggle}>
    <rect width="18" height="18" x="3" y="3" rx="2" /><path d="M9 3v18" />
  </IconButton>
{/snippet}

<div class="frame">
  {#if wide.current && !pane.folded}
    <aside><Sidebar {...nav} /></aside>
  {/if}
  <div class="main" class:fill>
    {@render header(toggler)}
    {#if marked.length && !(wide.current && shown)}
      <nav class="stars" aria-label={m.starred()}>
        {#each marked as a (a.id)}
          <a href={pageUrl(a)}><Icon name="star" size={14} />{a.title}</a>
        {/each}
      </nav>
    {/if}
    {@render children()}
  </div>
</div>
{#if !wide.current}
  <Drawer bind:open={pane.drawer} side="left" width="320px" title={m.app_name()} flush>
    <Sidebar {...nav} onnavigate={() => (pane.drawer = false)} />
  </Drawer>
{/if}

<style>
  .frame {
    display: flex;
    align-items: flex-start;
  }
  aside {
    position: sticky;
    top: 0;
    flex: none;
    width: 14rem;
    height: 100dvh;
    overflow-y: auto;
    border-inline-end: var(--edge-width) solid var(--surface-edge);
  }
  .main {
    flex: 1;
    min-width: 0;
  }
  .fill {
    display: flex;
    flex-direction: column;
    height: 100dvh;
  }
  .stars {
    display: flex;
    gap: var(--sp-4);
    padding-inline: var(--sp-4);
    overflow-x: auto;
    scrollbar-width: none;
    border-bottom: var(--edge-width) solid var(--surface-edge);
  }
  .stars a {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--sp-1);
    min-height: 44px;
    color: var(--text-muted);
    font-size: var(--fs-sm);
    text-decoration: none;
  }
  .stars a:hover {
    color: var(--text);
  }
</style>

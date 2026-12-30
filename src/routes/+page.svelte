<script lang="ts">
  import { Hmm } from '@dorsk/hmm';
  import {
    AutoGrid,
    Callout,
    Container,
    EmptyState,
    Heading,
    IconButton,
    Input,
    SectionHeader,
    SelectButton,
    Skeleton,
    Text,
    ThemePicker,
  } from '@dorsk/tsumikit';
  import { afterNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import { untrack } from 'svelte';
  import { getMeta, type Meta } from '#lib/api.ts';
  import { whenNear } from '#lib/ahead.ts';
  import { library } from '#lib/library.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import ArtifactCard from '#lib/ui/ArtifactCard.svelte';
  import ArtifactDrawer from '#lib/ui/ArtifactDrawer.svelte';
  import ArtifactRow from '#lib/ui/ArtifactRow.svelte';
  import VisibilityMenu from '#lib/ui/VisibilityMenu.svelte';
  import Frame, { pane } from '#lib/ui/Frame.svelte';
  import {
    arrange,
    formatBytes,
    firstCards,
    folderName,
    groupByDay,
    type KindFilter,
    kindCounts,
    kindLabel,
    NO_FOLDER,
    SORT_LABEL,
    SORTS,
    type Sort,
  } from '#lib/view.ts';

  /** Enough for the first screen; the rest is drawn while scrolling, a few hundred cards at once take seconds. */
  const FIRST = 12;
  const STEP = 36;

  type Layout = 'grid' | 'list';
  const params = new URLSearchParams(location.search);
  const stored = <T extends string>(key: string, allowed: readonly T[], dflt: T): T => {
    const v = localStorage.getItem(key);
    return allowed.includes(v as T) ? (v as T) : dflt;
  };

  const { items, loaded, error, now } = $derived(library);
  const project = $derived(page.url.searchParams.get('project') ?? '');
  let query = $state(params.get('q') ?? '');
  let kind = $state<KindFilter>((params.get('kind') as KindFilter | null) ?? 'all');
  let sort = $state<Sort>(stored('artifact.order', SORTS, 'updated'));
  let layout = $state<Layout>(stored('artifact.layout', ['grid', 'list'] as const, 'grid'));
  let selectedId = $state<string | undefined>(params.get('id') ?? undefined);
  let search = $state<HTMLInputElement | null>(null);
  let meta = $state<Meta>();
  let headerHeight = $state(0);

  const visible = $derived(arrange(items, query, kind, sort, project));
  const groups = $derived(groupByDay(visible, sort, now, project ? 'month' : 'day'));
  const list = $derived(JSON.stringify([project, query, kind, sort, layout]));
  const limit = $derived(library.drawn.list === list ? library.drawn.count : FIRST);
  const drawn = $derived(firstCards(groups, limit));
  const firstIds = $derived(new Set(visible.slice(0, FIRST).map((a) => a.id)));
  const inFolder = $derived(project ? arrange(items, '', 'all', sort, project) : items);
  const everywhere = $derived(project && query ? arrange(items, query, kind, sort).length : 0);
  const counts = $derived(kindCounts(inFolder));
  const total = $derived(inFolder.reduce((n, a) => n + a.size, 0));
  const selected = $derived(items.find((a) => a.id === selectedId));
  const kindOptions = $derived([
    { value: 'all', label: m.filter_all_kinds({ count: inFolder.length }) },
    ...[...counts].map(([k, n]) => ({
      value: k,
      label: m.filter_kind_option({ label: kindLabel(k), count: n }),
    })),
  ]);
  const sortOptions = SORTS.map((value) => ({ value, label: SORT_LABEL[value]() }));
  const versions = $derived(
    m.app_versions({ ui: __UI_VERSION__, server: meta?.version ?? '…' }),
  );
  const feedbackContext = () => ({
    app: 'artifact',
    appVersion: __UI_VERSION__,
    serverVersion: meta?.version,
  });

  getMeta().then(
    (v) => (meta = v),
    () => undefined,
  );

  // Another folder is another address with its own search.
  afterNavigate(() => {
    const p = new URLSearchParams(location.search);
    query = p.get('q') ?? '';
    kind = (p.get('kind') as KindFilter | null) ?? 'all';
    selectedId = p.get('id') ?? undefined;
  });

  $effect(() => {
    const p = new URLSearchParams();
    if (query) p.set('q', query);
    if (kind !== 'all') p.set('kind', kind);
    // Opening a folder must not write the search of the one before into its address.
    const folder = untrack(() => project);
    if (folder) p.set('project', folder);
    if (selectedId) p.set('id', selectedId);
    const qs = p.toString();
    // Kit keeps the scroll place of each entry under this state.
    history.replaceState(history.state, '', qs ? `?${qs}` : location.pathname);
  });

  $effect(() => {
    localStorage.setItem('artifact.order', sort);
    localStorage.setItem('artifact.layout', layout);
  });

  function onkeydown(e: KeyboardEvent) {
    const t = e.target as HTMLElement | null;
    if (t?.closest('input, textarea, [contenteditable]')) return;
    if (e.key === '/' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      search?.focus();
    }
  }

  const select = (id: string) => {
    selectedId = id;
  };
</script>

<svelte:window {onkeydown} />

<Frame folder={project} starRow={!query}>
{#snippet header(toggler)}
<header class="top" bind:offsetHeight={headerHeight}>
    <div class="bar">
      {@render toggler()}
      <div class="brand">
        <img src="/_ui/favicon.svg" alt="" width="28" height="28" />
        <div class="name">
          <Heading level={1} size="md">{m.app_name()}</Heading>
          <Text size="xs" tone="faint" numeric>{versions}</Text>
        </div>
      </div>
      {#if loaded && !error}
        <Text size="xs" tone="muted" numeric class="total">{m.header_total({ count: inFolder.length, size: formatBytes(total) })}</Text>
      {/if}
      <div class="controls">
        <div class="search">
          <Input
            bind:value={query}
            bind:el={search}
            icon="search"
            placeholder={project ? m.search_in({ folder: folderName(project) }) : m.search_placeholder()}
            clearable
            size="sm"
            width="min(100%, 420px)"
            aria-label={m.search_label()}
          />
        </div>
        <SelectButton label={m.filter_kind()} icon="filter" value={kind} options={kindOptions} onchange={(v) => (kind = v as KindFilter)} box="sm" />
        <SelectButton label={m.sort_label()} icon="arrow-down" value={sort} options={sortOptions} onchange={(v) => (sort = v as Sort)} box="sm" />
        <IconButton
          icon={layout === 'grid' ? 'list' : 'layout-grid'}
          label={layout === 'grid' ? m.view_list() : m.view_grid()}
          variant="ghost"
          box="sm"
          onclick={() => (layout = layout === 'grid' ? 'list' : 'grid')}
        />
        <ThemePicker auto variant="ghost" size="sm" />
      </div>
    </div>
</header>
{/snippet}

  <Container size="none" pad>
    {#if error}
      <Callout tone="danger" title={m.load_error_title()}>{error}</Callout>
    {/if}
    {#if project}
      <div class="folder">
        <Heading level={2} size="lg">{folderName(project)}</Heading>
        {#if project !== NO_FOLDER}<VisibilityMenu folder={project} />{/if}
        {#if query && everywhere > visible.length}
          <a href={`/?q=${encodeURIComponent(query)}`}>{m.search_all({ count: everywhere })}</a>
        {/if}
      </div>
    {/if}
    {#if !loaded}
      <AutoGrid min="260px" gap="var(--sp-4)">
        {#each { length: 8 }, i (i)}
          <Skeleton height="220px" radius="var(--r-md)" />
        {/each}
      </AutoGrid>
    {:else if !visible.length}
      <EmptyState
        icon="search"
        title={items.length ? m.empty_no_match_title() : m.empty_none_title()}
        description={items.length ? m.empty_no_match_description() : m.empty_none_description()}
        actionLabel={items.length ? m.empty_clear_filters() : undefined}
        onAction={() => {
          query = '';
          kind = 'all';
          if (project) void goto('/');
        }}
      />
    {:else}
      {#each drawn as g (g.key)}
        <section class="group" style:--sticky-offset="{headerHeight}px">
          {#if g.label}
            <SectionHeader title={g.label} count={g.total} sticky />
          {/if}
          {#if layout === 'grid'}
            <AutoGrid min="280px" max="352px" fill gap="var(--sp-4)">
              {#each g.items as a (a.id)}
                <ArtifactCard {a} first={firstIds.has(a.id)} onselect={select} />
              {/each}
            </AutoGrid>
          {:else}
            <ul class="rows">
              {#each g.items as a (a.id)}
                <ArtifactRow {a} first={firstIds.has(a.id)} onselect={select} />
              {/each}
            </ul>
          {/if}
        </section>
      {/each}
      {#if limit < visible.length}
        {#key limit}
          <div {@attach (el) => whenNear(el, () => (library.drawn = { list, count: limit + STEP }))}></div>
        {/key}
      {/if}
    {/if}
  </Container>
</Frame>

<ArtifactDrawer summary={selected} onclose={() => (selectedId = undefined)} />

<!-- The button would lie over an open drawer. -->
{#if !pane.drawer && !selected}
  <Hmm projectKey="artifact" endpoint={meta?.hmmEndpoint ?? ''} context={feedbackContext} />
{/if}

<style>
  .top {
    position: sticky;
    top: 0;
    z-index: 10;
    background: var(--bg);
    border-bottom: var(--edge-width) solid var(--surface-edge);
    padding-block: var(--sp-2);
  }
  .bar {
    display: flex;
    padding-inline: var(--sp-3);
    align-items: center;
    gap: var(--sp-3);
    width: 100%;
    min-width: 0;
    flex-wrap: wrap;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    min-width: 0;
  }
  .brand img {
    flex: none;
  }
  .name {
    display: flex;
    flex-direction: column;
    min-width: 0;
    line-height: 1.1;
  }
  .controls {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    flex: 1;
    min-width: min(100%, 320px);
    justify-content: flex-end;
  }
  .search {
    display: flex;
    flex: 1 1 0;
    min-width: 0;
  }
  .folder {
    display: flex;
    align-items: baseline;
    gap: var(--sp-3);
    margin-bottom: var(--sp-3);
    font-size: var(--fs-sm);
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    margin-bottom: var(--sp-6);
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  @media (max-width: 640px) {
    .bar :global(.total) {
      display: none;
    }
  }
</style>

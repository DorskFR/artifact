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
  import { onMount } from 'svelte';
  import { getMeta, listArtifacts, type Meta } from '#lib/api.ts';
  import { m } from '#lib/paraglide/messages.js';
  import ArtifactCard from '#lib/ui/ArtifactCard.svelte';
  import ArtifactDrawer from '#lib/ui/ArtifactDrawer.svelte';
  import ArtifactRow from '#lib/ui/ArtifactRow.svelte';
  import {
    type ArtifactSummary,
    arrange,
    formatBytes,
    groupByDay,
    type KindFilter,
    kindCounts,
    kindLabel,
    projectCounts,
    SORT_LABEL,
    SORTS,
    type Sort,
  } from '#lib/view.ts';

  type Layout = 'grid' | 'list';
  const params = new URLSearchParams(location.search);
  const stored = <T extends string>(key: string, allowed: readonly T[], dflt: T): T => {
    const v = localStorage.getItem(key);
    return allowed.includes(v as T) ? (v as T) : dflt;
  };

  let items = $state<ArtifactSummary[]>([]);
  let loaded = $state(false);
  let error = $state<string>();
  let query = $state(params.get('q') ?? '');
  let kind = $state<KindFilter>((params.get('kind') as KindFilter | null) ?? 'all');
  let project = $state(params.get('project') ?? '');
  let sort = $state<Sort>(stored('artifact.sort', SORTS, 'newest'));
  let layout = $state<Layout>(stored('artifact.layout', ['grid', 'list'] as const, 'grid'));
  let selectedId = $state<string | undefined>(params.get('id') ?? undefined);
  let search = $state<HTMLInputElement | null>(null);
  let now = $state(Date.now());
  let meta = $state<Meta>();
  let headerHeight = $state(0);

  const visible = $derived(arrange(items, query, kind, sort, project));
  const groups = $derived(groupByDay(visible, sort, now));
  const counts = $derived(kindCounts(items));
  const total = $derived(items.reduce((n, a) => n + a.size, 0));
  const selected = $derived(items.find((a) => a.id === selectedId));
  const kindOptions = $derived([
    { value: 'all', label: m.filter_all_kinds({ count: items.length }) },
    ...[...counts].map(([k, n]) => ({
      value: k,
      label: m.filter_kind_option({ label: kindLabel(k), count: n }),
    })),
  ]);
  const projectOptions = $derived([
    { value: '', label: m.filter_all_projects() },
    ...projectCounts(items).map(([value, count]) => ({
      value,
      label: m.filter_kind_option({ label: value, count }),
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

  async function refresh() {
    try {
      items = await listArtifacts();
      now = Date.now();
      error = undefined;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loaded = true;
    }
  }

  onMount(() => {
    getMeta().then(
      (v) => (meta = v),
      () => undefined,
    );
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  });

  $effect(() => {
    const p = new URLSearchParams();
    if (query) p.set('q', query);
    if (kind !== 'all') p.set('kind', kind);
    if (project) p.set('project', project);
    if (selectedId) p.set('id', selectedId);
    const qs = p.toString();
    history.replaceState(null, '', qs ? `?${qs}` : location.pathname);
  });

  $effect(() => {
    localStorage.setItem('artifact.sort', sort);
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

<header class="top" bind:offsetHeight={headerHeight}>
    <div class="bar">
      <div class="brand">
        <img src="/_ui/favicon.svg" alt="" width="28" height="28" />
        <div class="name">
          <Heading level={1} size="md">{m.app_name()}</Heading>
          <Text size="xs" tone="faint" numeric>{versions}</Text>
        </div>
      </div>
      {#if loaded && !error}
        <Text size="xs" tone="muted" numeric class="total">{m.header_total({ count: items.length, size: formatBytes(total) })}</Text>
      {/if}
      <div class="controls">
        <div class="search">
          <Input
            bind:value={query}
            bind:el={search}
            icon="search"
            placeholder={m.search_placeholder()}
            clearable
            size="sm"
            width="min(100%, 420px)"
            aria-label={m.search_label()}
          />
        </div>
        <SelectButton label={m.filter_kind()} icon="filter" value={kind} options={kindOptions} onchange={(v) => (kind = v as KindFilter)} box="sm" />
        {#if projectOptions.length > 1}
          <SelectButton label={m.filter_project()} icon="folder" active={!!project} value={project} options={projectOptions} onchange={(v) => (project = v)} box="sm" />
        {/if}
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

  <Container size="none" pad>
    {#if error}
      <Callout tone="danger" title={m.load_error_title()}>{error}</Callout>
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
          project = '';
        }}
      />
    {:else}
      {#each groups as g (g.key)}
        <section class="group" style:--sticky-offset="{headerHeight}px">
          {#if g.label}
            <SectionHeader title={g.label} count={g.items.length} sticky />
          {/if}
          {#if layout === 'grid'}
            <AutoGrid min="280px" max="360px" fill gap="var(--sp-4)">
              {#each g.items as a (a.id)}
                <ArtifactCard {a} onselect={select} />
              {/each}
            </AutoGrid>
          {:else}
            <ul class="rows">
              {#each g.items as a (a.id)}
                <ArtifactRow {a} onselect={select} />
              {/each}
            </ul>
          {/if}
        </section>
      {/each}
    {/if}
  </Container>

<ArtifactDrawer summary={selected} onclose={() => (selectedId = undefined)} />

<Hmm projectKey="artifact" endpoint={meta?.hmmEndpoint ?? ''} context={feedbackContext} />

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

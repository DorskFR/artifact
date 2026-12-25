<script lang="ts">
  import { Badge, EmptyState, Heading, IconButton, Select, Spinner } from '@dorsk/tsumikit';
  import { page } from '$app/state';
  import { getArtifact, getMeta } from '#lib/api.ts';
  import { m } from '#lib/paraglide/messages.js';
  import ArtifactDrawer from '#lib/ui/ArtifactDrawer.svelte';
  import VersionCompare from '#lib/ui/VersionCompare.svelte';
  import { openOutside, savedView, saveView } from '#lib/frame.ts';
  import { type ArtifactDetail, frameUrl, versionLabel } from '#lib/view.ts';

  const key = $derived(page.params.key ?? '');
  const wanted = $derived(Number(page.url.searchParams.get('v')) || undefined);

  let a = $state<ArtifactDetail>();
  let failed = $state(false);
  let details = $state(false);
  let shareAdmin = $state('');

  getMeta().then(
    (meta) => (shareAdmin = meta.shareAdmin),
    () => undefined,
  );

  $effect(() => {
    const k = key;
    a = undefined;
    failed = false;
    getArtifact(k).then(
      (d) => {
        if (k === key) a = d;
      },
      () => {
        if (k === key) failed = true;
      },
    );
  });

  const history = $derived([...(a?.history ?? [])].reverse());
  const latest = $derived(history[0]?.n);
  const shown = $derived(history.find((v) => v.n === wanted) ?? history[0]);
  const other = $derived(
    history.find((v) => v.n === Number(page.url.searchParams.get('with')) && v.n !== shown?.n),
  );
  const previous = $derived(history.find((v) => v.n < (shown?.n ?? 0)) ?? history[0]);
  const compareUrl = $derived(
    other ? `/p/${key}?v=${shown?.n}` : `/p/${key}?v=${shown?.n}&with=${previous?.n}`,
  );
  const src = $derived(a ? frameUrl(a, shown) + (page.url.hash || savedView(localStorage, a.id)) : '');
  let frame = $state<HTMLIFrameElement>();

  function onmessage(e: MessageEvent) {
    if (a && frame && e.source === frame.contentWindow) saveView(localStorage, a.id, e.data);
  }

  function pick(n: string) {
    const keep = other && other.n !== Number(n) ? `&with=${other.n}` : '';
    location.assign(Number(n) === latest && !keep ? `/p/${key}` : `/p/${key}?v=${n}${keep}`);
  }
</script>

<svelte:window {onmessage} />
<svelte:head><title>{a?.title ?? m.app_name()}</title></svelte:head>

<div class="view">
  <header>
    <IconButton as="a" href="/" icon="layout-grid" label={m.view_all()} box="sm" variant="ghost" />
    <div class="title"><Heading level={1} size="sm" truncate>{a?.title ?? ''}</Heading></div>
    {#if a?.project}<span class="project"><Badge size="sm">{a.project}</Badge></span>{/if}
    {#if history.length > 1}
      <span class="versions"><Select
        size="sm"
        width="auto"
        aria-label={m.versions_heading()}
        value={String(shown?.n)}
        options={history.map((v) => ({ value: String(v.n), label: versionLabel(v, latest) }))}
        onchange={(e: Event) => pick((e.currentTarget as HTMLSelectElement).value)}
      /></span>
      <IconButton as="a" href={compareUrl} icon="git-commit" label={other ? m.compare_stop() : m.compare_start()} pressed={!!other} box="sm" variant="ghost" />
    {/if}
    {#if a && shareAdmin}
      <IconButton as="a" href={`${shareAdmin}/?artifact=${a.slug ?? a.id}&v=${shown?.n ?? 1}`} icon="link" label={m.share_outside()} box="sm" variant="ghost" />
    {/if}
    {#if a}<IconButton icon="info" label={m.details()} box="sm" variant="ghost" onclick={() => (details = true)} />{/if}
  </header>
  {#if failed}
    <EmptyState icon="search" title={m.missing_title()} description={m.missing_description()} />
  {:else if a && other && shown}
    <VersionCompare {a} before={other.n < shown.n ? other : shown} after={other.n < shown.n ? shown : other} />
  {:else if a}
    <iframe bind:this={frame} {src} title={a.title} allow="autoplay *; clipboard-read; clipboard-write *; fullscreen *; microphone" onload={(e) => openOutside(e.currentTarget as HTMLIFrameElement)}></iframe>
  {:else}
    <Spinner />
  {/if}
</div>

<ArtifactDrawer summary={details ? a : undefined} onclose={() => (details = false)} />

<style>
  .view {
    display: flex;
    flex-direction: column;
    height: 100dvh;
  }
  header {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    padding: var(--sp-1) var(--sp-3);
    border-bottom: var(--edge-width) solid var(--surface-edge);
    background: var(--bg);
  }
  .title {
    flex: 1;
    min-width: 0;
  }
  .versions {
    flex: none;
    max-width: 45%;
  }
  iframe {
    flex: 1;
    width: 100%;
    min-height: 0;
    border: 0;
  }
  @media (max-width: 40rem) {
    .project {
      display: none;
    }
  }
</style>

<script lang="ts">
  import { Badge, Button, EmptyState, Heading, IconButton, Select, Spinner } from '@dorsk/tsumikit';
  import { afterNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import { getArtifact, getMeta } from '#lib/api.ts';
  import { library } from '#lib/library.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import ArtifactDrawer from '#lib/ui/ArtifactDrawer.svelte';
  import Frame from '#lib/ui/Frame.svelte';
  import StarButton from '#lib/ui/StarButton.svelte';
  import VisibilityMenu from '#lib/ui/VisibilityMenu.svelte';
  import VersionCompare from '#lib/ui/VersionCompare.svelte';
  import { openOutside, savedView, saveView } from '#lib/frame.ts';
  import {
    type ArtifactDetail,
    folderName,
    folderOf,
    folderUrl,
    frameUrl,
    neighbours,
    pageUrl,
    versionLabel,
  } from '#lib/view.ts';

  const key = $derived(page.params.key ?? '');
  const wanted = $derived(Number(page.url.searchParams.get('v')) || undefined);

  let a = $state<ArtifactDetail>();
  let failed = $state(false);
  let details = $state(false);
  let shareAdmin = $state('');

  getMeta().then(
    (meta) => (shareAdmin = meta.shareAdmin ?? ''),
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
  // A phone shows no PDF inside a page: the frame would stay empty, with the file in another app.
  const elsewhere = $derived(/\.pdf(#|$)/i.test(src) && !navigator.pdfViewerEnabled);
  let frame = $state<HTMLIFrameElement>();

  const listed = $derived(library.items.find((x) => x.id === a?.id) ?? a);
  const folder = $derived(listed ? folderOf(listed) : '');
  const near = $derived(a ? neighbours(library.items, a.id) : undefined);
  const starredNow = $derived(listed?.starred);

  // Steps between pages replace each other, so the list is always one step back.
  afterNavigate(({ from, type }) => {
    if (from?.route.id === '/') library.fromList = type !== 'popstate';
  });

  function back(e: MouseEvent) {
    if (!library.fromList || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    window.history.back();
  }

  function onmessage(e: MessageEvent) {
    if (a && frame && e.source === frame.contentWindow) saveView(localStorage, a.id, e.data);
  }

  function pick(n: string) {
    const keep = other && other.n !== Number(n) ? `&with=${other.n}` : '';
    void goto(Number(n) === latest && !keep ? `/p/${key}` : `/p/${key}?v=${n}${keep}`, {
      replaceState: true,
    });
  }
</script>

<svelte:window {onmessage} />
<svelte:head><title>{listed?.title ?? m.app_name()}</title></svelte:head>

<Frame fill {folder} openId={a?.id}>
{#snippet header(toggler)}
  <header data-sveltekit-replacestate>
    <span class="toggler">{@render toggler()}</span>
    <IconButton as="a" href={folderUrl(folder)} icon="back" label={library.fromList || !folder ? m.back_to_list() : m.back_to_folder({ folder: folderName(folder) })} box="sm" variant="ghost" onclick={back} />
    <div class="title"><Heading level={1} size="sm" truncate>{listed?.title ?? ''}</Heading></div>
    {#if listed?.project}<span class="project"><Badge size="sm">{listed.project}</Badge></span>{/if}
    {#if near && near.all.length > 1}
      <IconButton as="a" href={near.newer && pageUrl(near.newer)} disabled={!near.newer} icon="chevron-left" label={m.newer_in_folder({ folder: folderName(folder), title: near.newer?.title ?? '' })} box="sm" variant="ghost" />
      <IconButton as="a" href={near.older && pageUrl(near.older)} disabled={!near.older} icon="chevron-right" label={m.older_in_folder({ folder: folderName(folder), title: near.older?.title ?? '' })} box="sm" variant="ghost" />
    {/if}
    {#if listed}<VisibilityMenu a={listed} />{/if}
    {#if a}<StarButton id={a.id} starred={!!starredNow} />{/if}
    {#if history.length > 1}
      <span class="versions"><Select
        size="sm"
        width="auto"
        aria-label={m.versions_heading()}
        value={String(shown?.n)}
        options={history.map((v) => ({ value: String(v.n), label: versionLabel(v, latest) }))}
        onchange={(e: Event) => pick((e.currentTarget as HTMLSelectElement).value)}
      /></span>
      <span class="compare"><IconButton as="a" href={compareUrl} icon="git-commit" label={other ? m.compare_stop() : m.compare_start()} pressed={!!other} box="sm" variant="ghost" /></span>
    {/if}
    {#if a && shareAdmin}
      <IconButton as="a" href={`${shareAdmin}/?artifact=${a.slug ?? a.id}&v=${shown?.n ?? 1}`} icon="link" label={m.share_outside()} box="sm" variant="ghost" />
    {/if}
    {#if a}<IconButton icon="info" label={m.details()} box="sm" variant="ghost" onclick={() => (details = true)} />{/if}
  </header>
{/snippet}
<div class="view">
  {#if failed}
    <EmptyState icon="search" title={m.missing_title()} description={m.missing_description()} />
  {:else if a && other && shown}
    <VersionCompare {a} before={other.n < shown.n ? other : shown} after={other.n < shown.n ? shown : other} />
  {:else if a && elsewhere}
    <EmptyState icon="book" title={a.title}>
      {#snippet action()}<Button variant="primary" as="a" href={src} target="_blank">{m.pdf_open()}</Button>{/snippet}
    </EmptyState>
  {:else if a}
    <iframe bind:this={frame} {src} title={a.title} allow="autoplay *; clipboard-read; clipboard-write *; fullscreen *; microphone" onload={(e) => openOutside(e.currentTarget as HTMLIFrameElement)}></iframe>
  {:else}
    <Spinner />
  {/if}
</div>
</Frame>

<ArtifactDrawer summary={details ? listed : undefined} compareUrl={history.length > 1 ? compareUrl : undefined} onclose={() => (details = false)} />

<style>
  .view {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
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
    max-width: 30%;
  }
  iframe {
    flex: 1;
    width: 100%;
    min-height: 0;
    border: 0;
  }
  @media (max-width: 40rem) {
    .toggler,
    .versions,
    .compare,
    .project {
      display: none;
    }
  }
</style>

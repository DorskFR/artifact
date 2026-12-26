<script lang="ts">
  import { Artwork, Badge, Card, IconButton, Text, Timestamp } from '@dorsk/tsumikit';
  import {
    type ArtifactSummary,
    formatBytes,
    KIND_ICON,
    kindLabel,
    pageUrl,
    thumbUrl,
  } from '../view.ts';
  import { ahead } from '../ahead.ts';
  import { m } from '../paraglide/messages.js';
  import StarButton from './StarButton.svelte';

  let {
    a,
    first = false,
    onselect,
  }: {
    a: ArtifactSummary;
    /** On the first screen: its preview loads before all others. */
    first?: boolean;
    onselect: (id: string) => void;
  } = $props();
</script>

<Card as="section" padding="none" overflow="hidden" class="art-card">
  <a {@attach ahead(first)} class="thumb" href={pageUrl(a)} tabindex="-1">
    <Artwork
      src={a.thumbnailable ? thumbUrl(a) : null}
      alt=""
      aspect="16/10"
      radius="sm"
      fallback="icon"
      icon={KIND_ICON[a.kind]}
      hover
    />
  </a>
  <div class="body">
    <div class="head">
      <a class="title" href={pageUrl(a)} title={a.title}>{a.title}</a>
      <StarButton id={a.id} starred={!!a.starred} />
      <IconButton icon="info" label={m.details()} box="sm" variant="ghost" onclick={() => onselect(a.id)} />
    </div>
    <div class="meta">
      <Badge size="xs" icon={KIND_ICON[a.kind]}>{kindLabel(a.kind)}</Badge>
      {#if a.project}<Badge size="xs">{a.project}</Badge>{/if}
      {#if (a.versions ?? 1) > 1}<Badge size="xs" icon="clock">{m.versions_badge({ n: a.versions ?? 1 })}</Badge>{/if}
      <Text size="xs" tone="muted"><Timestamp value={a.created} mode="relative" details /></Text>
      <Text size="xs" tone="faint" numeric>{m.size_and_files({ size: formatBytes(a.size), count: a.files })}</Text>
    </div>
  </div>
</Card>

<style>
  :global(.art-card) {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .thumb {
    display: block;
    padding: var(--sp-2) var(--sp-2) 0;
  }
  /* The kit's placeholder takes its hue from a name; without one every card was the same red. */
  .thumb :global(.artwork) {
    background: var(--surface-fill-2) !important;
  }
  .thumb :global(.img) {
    object-position: top center;
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    padding: var(--sp-2) var(--sp-3) var(--sp-3);
    min-width: 0;
  }
  .head {
    display: flex;
    align-items: flex-start;
    gap: var(--sp-1);
  }
  .title {
    flex: 1;
    min-width: 0;
    color: var(--text);
    font-weight: 600;
    line-height: 1.3;
    text-decoration: none;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  .title:hover {
    color: var(--accent);
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-1) var(--sp-2);
  }
</style>

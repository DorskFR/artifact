<script lang="ts">
  import { Artwork, Badge, IconButton, Text, Timestamp } from '@dorsk/tsumikit';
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

<li class="row">
  <a {@attach ahead(first)} class="thumb" href={pageUrl(a)} tabindex="-1">
    <Artwork
      src={a.thumbnailable ? thumbUrl(a) : null}
      alt=""
      aspect="16/10"
      size="96px"
      radius="sm"
      fallback="icon"
      icon={KIND_ICON[a.kind]}
    />
  </a>
  <div class="main">
    <a class="title" href={pageUrl(a)} title={a.title}>{a.title}</a>
    <Text size="xs" tone="faint" mono truncate>{a.slug ?? a.id}</Text>
  </div>
  <span class="kind"><Badge size="xs" icon={KIND_ICON[a.kind]}>{kindLabel(a.kind)}</Badge></span>
  <Text size="sm" tone="muted" class="when"><Timestamp value={a.created} mode="datetime" details /></Text>
  <Text size="sm" tone="faint" numeric class="size">{formatBytes(a.size)}</Text>
  <StarButton id={a.id} starred={!!a.starred} />
  <IconButton icon="info" label={m.details()} box="sm" variant="ghost" onclick={() => onselect(a.id)} />
</li>

<style>
  .row {
    display: grid;
    grid-template-columns: 96px minmax(0, 1fr) auto auto 5rem auto auto;
    align-items: center;
    gap: var(--sp-3);
    padding: var(--sp-2) var(--sp-2);
    border-bottom: var(--edge-width) solid var(--surface-edge);
  }
  .row:hover {
    background: var(--surface-fill);
  }
  /* The kit's placeholder takes its hue from a name; without one every card was the same red. */
  .thumb :global(.artwork) {
    background: var(--surface-fill-2) !important;
  }
  .thumb :global(.img) {
    object-position: top center;
  }
  .main {
    display: flex;
    flex-direction: column;
    min-width: 0;
    gap: var(--sp-0-5);
  }
  .title {
    color: var(--text);
    font-weight: 600;
    text-decoration: none;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title:hover {
    color: var(--accent);
  }
  .row :global(.size) {
    text-align: right;
  }
  @media (max-width: 47.99rem) {
    .row {
      grid-template-columns: 72px minmax(0, 1fr) auto auto;
    }
    .row :global(.when),
    .row :global(.size),
    .kind {
      display: none;
    }
  }
</style>

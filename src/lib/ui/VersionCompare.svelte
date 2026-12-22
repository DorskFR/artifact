<script lang="ts">
  import { EmptyState, SegmentedControl, Spinner, Text } from '@dorsk/tsumikit';
  import { type Change, changesOnly, diffLines, textLines } from '../diff.ts';
  import { m } from '../paraglide/messages.js';
  import { type ArtifactDetail, type ArtifactVersion, frameUrl, versionLabel } from '../view.ts';

  let { a, before, after }: { a: ArtifactDetail; before: ArtifactVersion; after: ArtifactVersion } =
    $props();

  const latest = $derived(a.history?.at(-1)?.n);
  const sides = $derived([before, after]);
  let view = $state(matchMedia('(max-width: 48rem)').matches ? 'text' : 'pages');
  let changes = $state<Change[]>();

  async function text(v: ArtifactVersion) {
    const res = await fetch(frameUrl(a, v));
    return textLines(new DOMParser().parseFromString(await res.text(), 'text/html'));
  }

  $effect(() => {
    changes = undefined;
    let live = true;
    Promise.all([text(before), text(after)]).then(([x, y]) => {
      if (live) changes = changesOnly(diffLines(x, y));
    });
    return () => {
      live = false;
    };
  });
</script>

<div class="modes">
  <SegmentedControl
    label={m.compare_view()}
    value={view}
    options={[
      { value: 'pages', label: m.compare_pages() },
      { value: 'text', label: m.compare_text(), count: changes?.length },
    ]}
    onchange={(v: string) => (view = v)}
  />
</div>
{#if view === 'pages'}
  <div class="sides">
    {#each sides as v (v.n)}
      <section>
        <Text size="sm" tone="muted">{versionLabel(v, latest)}</Text>
        <iframe src={frameUrl(a, v)} title={versionLabel(v, latest)}></iframe>
      </section>
    {/each}
  </div>
{:else if !changes}
  <Spinner />
{:else if !changes.length}
  <EmptyState icon="check" title={m.compare_same()} />
{:else}
  <ul>
    {#each changes as c, i (i)}
      <li class={c.kind}>
        <span aria-hidden="true">{c.kind === 'added' ? '+' : '−'}</span>
        {#if c.kind === 'added'}<ins>{c.text}</ins>{:else}<del>{c.text}</del>{/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
  .modes {
    display: flex;
    justify-content: center;
    padding: var(--sp-2) var(--sp-3);
  }
  .sides {
    flex: 1;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--sp-2);
    min-height: 0;
    padding: 0 var(--sp-2) var(--sp-2);
  }
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    min-width: 0;
  }
  iframe {
    flex: 1;
    width: 100%;
    border: var(--edge-width) solid var(--surface-edge);
  }
  ul {
    flex: 1;
    overflow: auto;
    list-style: none;
    width: min(100%, 60rem);
    margin: 0 auto;
    padding: 0 var(--sp-3) var(--sp-6);
  }
  li {
    display: grid;
    grid-template-columns: var(--sp-4) 1fr;
    gap: var(--sp-2);
    border-bottom: var(--edge-width) solid var(--surface-edge);
    padding: var(--sp-2) 0;
    overflow-wrap: anywhere;
  }
  ins,
  del {
    text-decoration: none;
  }
  .added {
    color: var(--ok);
  }
  .removed {
    color: var(--danger);
  }
</style>

<script lang="ts">
  import {
    Artwork,
    Badge,
    Button,
    CopyButton,
    Drawer,
    Link,
    Spinner,
    Stack,
    Text,
    Timestamp,
  } from '@dorsk/tsumikit';
  import { getArtifact } from '../api.ts';
  import {
    type ArtifactDetail,
    type ArtifactSummary,
    entryUrl,
    fileUrl,
    formatBytes,
    KIND_ICON,
    kindLabel,
    pageUrl,
    thumbUrl,
    versionLabel,
  } from '../view.ts';
  import { m } from '../paraglide/messages.js';
  import FolderPicker from './FolderPicker.svelte';
  import PageActions from './PageActions.svelte';

  let {
    summary,
    compareUrl,
    onclose,
  }: {
    summary: ArtifactSummary | undefined;
    /** Comparison of the shown version, when its page is open. */
    compareUrl?: string;
    onclose: () => void;
  } = $props();

  let detail = $state<ArtifactDetail>();
  let failed = $state(false);

  $effect(() => {
    const id = summary?.id;
    detail = undefined;
    failed = false;
    if (!id) return;
    let live = true;
    getArtifact(id).then(
      (d) => {
        if (live) detail = d;
      },
      () => {
        if (live) failed = true;
      },
    );
    return () => {
      live = false;
    };
  });

  const history = $derived([...(detail?.history ?? [])].reverse());
  const origins = $derived(
    detail
      ? [...(detail.refs ?? []), ...(detail.session ? [detail.session] : [])]
      : [],
  );
  const link = $derived(summary ? new URL(pageUrl(summary), location.origin).href : '');
</script>

<Drawer open={!!summary} title={summary?.title ?? ''} icon={summary ? KIND_ICON[summary.kind] : undefined} width="min(560px, 100vw)" {onclose}>
  {#if summary}
    <Stack gap="var(--sp-4)">
      <a href={pageUrl(summary)} class="preview">
        <Artwork
          src={summary.thumbnailable ? thumbUrl(summary) : null}
          alt={summary.title}
          aspect="16/10"
          radius="md"
          fallback="icon"
          icon={KIND_ICON[summary.kind]}
        />
      </a>
      <div class="actions">
        <Button variant="primary" as="a" href={pageUrl(summary)}>{m.drawer_open()}</Button>
        <CopyButton text={link} label={m.drawer_copy_link()} showLabel />
        <CopyButton text={new URL(entryUrl(summary), location.origin).href} label={m.drawer_copy_raw()} showLabel />
      </div>
      {#key summary.id}<PageActions a={summary} {onclose} />{/key}
      <dl class="facts">
        <dt>{m.fact_kind()}</dt>
        <dd><Badge size="sm" icon={KIND_ICON[summary.kind]}>{kindLabel(summary.kind)}</Badge></dd>
        <dt>{m.fact_project()}</dt>
        <dd>{#key summary.id}<FolderPicker id={summary.id} project={summary.project} />{/key}</dd>
        <dt>{m.fact_uploaded()}</dt>
        <dd><Timestamp value={summary.created} mode="datetime" details /></dd>
        {#if summary.updated - summary.created > 60_000}
          <dt>{m.fact_updated()}</dt>
          <dd><Timestamp value={summary.updated} mode="datetime" details /></dd>
        {/if}
        <dt>{m.fact_size()}</dt>
        <dd>{m.size_in_files({ size: formatBytes(summary.size), count: summary.files })}</dd>
        <dt>{m.fact_id()}</dt>
        <dd><Text mono size="sm">{summary.id}</Text></dd>
      </dl>
      {#if origins.length}
        <section>
          <Text variant="eyebrow" tone="muted">{m.origins_heading()}</Text>
          <ul class="links">
            {#each origins as r (r.url)}
              <li>
                <Badge size="xs">{r.kind}</Badge>
                <Link href={r.url} target="_blank" rel="noopener">{r.title}</Link>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
      {#if history.length > 1}
        <section>
          <Text variant="eyebrow" tone="muted">{m.versions_heading()}</Text>
          <ul class="links">
            {#each history as v (v.n)}
              <li>
                <Link href={pageUrl(summary, v.n === history[0]?.n ? undefined : v.n)}>{versionLabel(v, history[0]?.n)}</Link>
                <Text size="xs" tone="faint"><Timestamp value={v.at} mode="datetime" /></Text>
              </li>
            {/each}
          </ul>
          {#if compareUrl}<Link href={compareUrl} data-sveltekit-replacestate onclick={onclose}>{m.compare_start()}</Link>{/if}
        </section>
      {/if}
      {#if detail?.related?.length}
        <section>
          <Text variant="eyebrow" tone="muted">{m.related_heading()}</Text>
          <ul class="links">
            {#each detail.related as r (r.id)}
              <li><Link href={pageUrl(r)}>{r.title}</Link></li>
            {/each}
          </ul>
        </section>
      {/if}
      <section>
        <Text variant="eyebrow" tone="muted">{m.files_heading()}</Text>
        {#if failed}
          <Text tone="danger" size="sm">{m.files_error()}</Text>
        {:else if !detail}
          <Spinner />
        {:else}
          <ul class="files">
            {#each detail.tree as f (f.path)}
              <li>
                <a href={fileUrl(summary.id, f.path)} target="_blank" rel="noopener" class:entry={f.path === summary.entry}>{f.path}</a>
                <Text size="xs" tone="faint" numeric>{formatBytes(f.size)}</Text>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    </Stack>
  {/if}
</Drawer>

<style>
  .preview {
    display: block;
  }
  .preview :global(.img) {
    object-position: top center;
  }
  .actions {
    display: flex;
    gap: var(--sp-2);
    flex-wrap: wrap;
  }
  .facts {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: var(--sp-2) var(--sp-4);
    margin: 0;
  }
  .facts dt {
    color: var(--text-muted);
    font-size: var(--fs-sm);
  }
  .facts dd {
    margin: 0;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .links {
    list-style: none;
    margin: var(--sp-2) 0 0;
    padding: 0;
  }
  .links li {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    min-height: var(--sp-8);
    overflow-wrap: anywhere;
  }
  .files {
    list-style: none;
    margin: var(--sp-2) 0 0;
    padding: 0;
    max-height: 40vh;
    overflow: auto;
  }
  .files li {
    display: flex;
    justify-content: space-between;
    gap: var(--sp-3);
    padding: var(--sp-1) 0;
    border-bottom: var(--edge-width) solid var(--surface-edge);
  }
  .files a {
    /* tsumikit-lint-ignore no-raw-font */
    font-family: var(--font-mono);
    font-size: var(--fs-sm);
    color: var(--text);
    overflow-wrap: anywhere;
  }
  .files a.entry {
    color: var(--accent);
    font-weight: 600;
  }
</style>

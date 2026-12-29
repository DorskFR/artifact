<script lang="ts">
  import { Container, EmptyState, Heading, IconButton, Prose } from '@dorsk/tsumikit';
  import { page } from '$app/state';
  import { library } from '#lib/library.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import Frame from '#lib/ui/Frame.svelte';
  import ToolGuide from '#lib/ui/ToolGuide.svelte';
  import RemovedList from '#lib/ui/RemovedList.svelte';
  import UploadForm from '#lib/ui/UploadForm.svelte';
  import { folderUrl } from '#lib/view.ts';

  const key = $derived(page.url.searchParams.get('to'));
  const to = $derived(key ? library.items.find((a) => a.slug === key || a.id === key) : undefined);
  const folder = $derived(page.url.searchParams.get('project') ?? to?.project ?? '');
  const own = $derived(library.manages.map((x) => x.folder).join(', '));
</script>

<svelte:head><title>{m.upload()}</title></svelte:head>

<Frame {folder}>
{#snippet header(toggler)}
  <header>
    {@render toggler()}
    <IconButton as="a" href={folderUrl(folder)} icon="back" label={m.back_to_list()} box="sm" variant="ghost" />
    <Heading level={1} size="sm" truncate>{to ? m.upload_version_of({ title: to.title }) : m.upload()}</Heading>
  </header>
{/snippet}
  <Container size="sm" pad>
    {#if library.loaded && (!library.canUpload || (key && !(to && library.mayChange(to))))}
      <EmptyState icon="search" title={m.missing_title()} description={m.missing_description()} />
    {:else if library.loaded}
      <div class="parts">
        {#key key}<UploadForm {to} {folder} />{/key}
        {#if !key}
          <section>
            <Heading level={2} size="md">{m.guide_heading()}</Heading>
            <Prose>
              <ul>
                <li>{m.guide_what()}</li>
                <li>{library.owner ? m.guide_seen_owner() : m.guide_seen_group({ folder: own })}</li>
                <li>{m.guide_version()}</li>
                <li>{m.guide_remove()}</li>
                <li>{m.guide_limits()}</li>
              </ul>
            </Prose>
          </section>
          <RemovedList />
          {#if library.tool}<ToolGuide version={library.tool.version} />{/if}
        {/if}
      </div>
    {/if}
  </Container>
</Frame>

<style>
  header {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    padding: var(--sp-1) var(--sp-3);
    border-bottom: var(--edge-width) solid var(--surface-edge);
    background: var(--bg);
  }
  .parts,
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sp-6);
  }
  section {
    gap: var(--sp-2);
  }
</style>

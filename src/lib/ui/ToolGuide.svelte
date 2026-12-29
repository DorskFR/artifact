<script lang="ts">
  import { Button, CodeBlock, Heading, Link, Text } from '@dorsk/tsumikit';
  import { onMount } from 'svelte';
  import type { Guide, Line } from '../../../server/guide.ts';
  import { getGuide } from '../api.ts';
  import { library } from '../library.svelte.ts';
  import { m } from '../paraglide/messages.js';

  let { version }: { version: string } = $props();

  let guide = $state.raw<Guide>();
  onMount(() => {
    getGuide().then(
      (g) => (guide = g),
      () => undefined,
    );
  });
</script>

{#snippet list(lines: Line[])}
  {#each lines as l (l.label)}
    <CodeBlock filename={l.label} code={l.code} wrap />
  {/each}
{/snippet}

{#if guide}
<section>
  <Heading level={2} size="md">{m.tool_heading()}</Heading>
  <CodeBlock filename={m.tool_agent()} code={guide.prompt} wrap />
  <Text size="sm"><Link href="/_api/guide" target="_blank">{m.tool_plain()}</Link></Text>
  <Text size="sm" tone="muted">{library.owner ? m.tool_needs_owner() : m.tool_needs_group()}</Text>
  {@render list(guide.tool)}
  <div><Button as="a" href="/_api/tool">{m.tool_download({ version: version })}</Button></div>
  <Heading level={2} size="md">{m.tool_api()}</Heading>
  <Text size="sm" tone="muted">{m.tool_api_hint()}</Text>
  {@render list(guide.api)}
</section>
{/if}

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }
</style>

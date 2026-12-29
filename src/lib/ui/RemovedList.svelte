<script lang="ts">
  import { Button, Heading, Text } from '@dorsk/tsumikit';
  import { onMount } from 'svelte';
  import type { RemovedArtifact } from '../../../server/types.ts';
  import { listRemoved, restoreArtifact } from '../api.ts';
  import { library } from '../library.svelte.ts';
  import { m } from '../paraglide/messages.js';

  let list = $state.raw<RemovedArtifact[]>([]);
  let error = $state('');
  const load = async () => {
    list = await listRemoved();
  };
  onMount(() => void load().catch(() => undefined));

  const daysLeft = (until: number) => Math.max(1, Math.ceil((until - Date.now()) / 86_400_000));

  async function back(id: string) {
    error = '';
    try {
      await restoreArtifact(id);
      await Promise.all([load(), library.refresh()]);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
</script>

{#if list.length}
  <section>
    <Heading level={2} size="md">{m.removed_heading()}</Heading>
    {#if error}<Text tone="danger" size="sm">{error}</Text>{/if}
    <ul>
      {#each list as r (r.id)}
        <li>
          <span class="name"><Text size="sm">{r.title}</Text> <Text size="xs" tone="muted">{m.removed_left({ days: daysLeft(r.until) })}</Text></span>
          <Button size="sm" onclick={() => back(r.id)}>{m.removed_restore()}</Button>
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    min-height: 44px;
    border-bottom: var(--edge-width) solid var(--surface-edge);
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>

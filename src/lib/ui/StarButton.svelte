<script lang="ts">
  import { IconButton } from '@dorsk/tsumikit';
  import { library } from '../library.svelte.ts';
  import { m } from '../paraglide/messages.js';

  let { id, starred }: { id: string; starred: boolean } = $props();
</script>

{#if library.owner}
<IconButton
  icon="star"
  label={starred ? m.unstar() : m.star()}
  pressed={starred}
  filled={starred}
  box="sm"
  variant="ghost"
  onclick={() => library.star(id, !starred)}
/>
{/if}

<script lang="ts">
  import '@dorsk/tsumikit/styles/app.css';

  import { onMount } from 'svelte';
  import { colourBars } from '#lib/bars.ts';
  import { library } from '#lib/library.svelte.ts';

  onMount(() => library.watch());
  onMount(colourBars);

  let { children } = $props();
</script>

{@render children()}

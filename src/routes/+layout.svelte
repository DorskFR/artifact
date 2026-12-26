<script lang="ts">
  import '@dorsk/tsumikit/styles/app.css';

  import { onMount } from 'svelte';
  import { library } from '#lib/library.svelte.ts';

  onMount(() => library.watch());

  let { children } = $props();
</script>

{@render children()}

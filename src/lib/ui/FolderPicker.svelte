<script lang="ts">
  import { IconButton, Input, Select } from '@dorsk/tsumikit';
  import { library } from '../library.svelte.ts';
  import { m } from '../paraglide/messages.js';
  import { audience } from '../view.ts';

  let { id, project }: { id: string; project: string | undefined } = $props();

  const NEW = '+';
  const current = $derived(library.items.find((a) => a.id === id)?.project ?? project ?? '');
  const names = $derived(
    [...new Set([...library.items.map((a) => a.project ?? ''), current])].filter(Boolean).sort(),
  );
  const options = $derived([
    ...(current ? [] : [{ value: '', label: m.folder_none() }]),
    ...names.map((value) => {
      const who = library.folders[value] ?? [];
      return { value, label: who.length ? m.folder_seen({ folder: value, who: audience(who) }) : value };
    }),
    { value: NEW, label: m.folder_new() },
  ]);
  let naming = $state(false);
  let name = $state('');

  function pick(e: Event) {
    const { value } = e.currentTarget as HTMLSelectElement;
    if (value === NEW) naming = true;
    else if (value) void library.move(id, value);
  }

  function create(e: SubmitEvent) {
    e.preventDefault();
    const wanted = name.trim().toLowerCase();
    if (wanted) void library.move(id, wanted);
    naming = false;
    name = '';
  }
</script>

{#if !library.owner}
  {current || m.folder_none()}
{:else if naming}
  <form onsubmit={create}>
    <Input bind:value={name} size="sm" maxlength={80} placeholder={m.folder_new_name()} aria-label={m.folder_new_name()} />
    <IconButton type="submit" icon="check" label={m.folder_create()} box="sm" variant="ghost" />
    <IconButton icon="x" label={m.folder_cancel()} box="sm" variant="ghost" onclick={() => (naming = false)} />
  </form>
{:else}
  <Select size="sm" width="auto" aria-label={m.folder_pick()} value={current} {options} onchange={pick} />
{/if}

<style>
  form {
    display: flex;
    align-items: center;
    gap: var(--sp-1);
  }
</style>

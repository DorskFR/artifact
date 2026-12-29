<script lang="ts">
  import { Icon, Menu } from '@dorsk/tsumikit';
  import { library } from '../library.svelte.ts';
  import { m } from '../paraglide/messages.js';
  import { type ArtifactSummary, audience } from '../view.ts';

  /** Of one artifact, or of a folder: what its artifacts get unless they say otherwise. */
  let {
    a,
    folder,
  }: { a: Pick<ArtifactSummary, 'id' | 'visibleTo' | 'seenBy' | 'project'>; folder?: never } | { a?: never; folder: string } = $props();

  const fromFolder = $derived(library.folders[folder ?? a?.project ?? ''] ?? []);
  const own = $derived(folder === undefined ? a?.visibleTo : fromFolder);
  const seenBy = $derived(own ?? fromFolder);
  const names = $derived([...new Set([...library.groups, ...seenBy])]);

  function set(visibleTo: string[] | null) {
    if (folder !== undefined) void library.openFolder(folder, visibleTo ?? []);
    else if (a) void library.open(a.id, visibleTo, visibleTo ?? fromFolder);
  }

  const managedBy = $derived(folder === undefined ? [] : (library.managers[folder] ?? []));

  const items = $derived([
    ...(folder === undefined
      ? [{ id: ':folder', label: m.seen_as_folder({ who: audience(fromFolder) }), pressed: !own, onselect: () => set(null) }]
      : []),
    { id: ':owner', label: m.seen_by_owner(), pressed: own?.length === 0, onselect: () => set([]) },
    ...names.map((name) => ({
      id: name,
      label: m.seen_by_group({ group: name }),
      pressed: !!own?.includes(name),
      keepOpen: true,
      onselect: () => set(own?.includes(name) ? own.filter((g) => g !== name) : [...(own ?? []), name]),
    })),
    ...(folder === undefined
      ? []
      : library.groups.map((name) => ({
          id: `+${name}`,
          label: m.managed_by({ group: name }),
          pressed: managedBy.includes(name),
          keepOpen: true,
          onselect: () =>
            void library.giveFolder(folder, managedBy.includes(name) ? managedBy.filter((g) => g !== name) : [...managedBy, name]),
        }))),
  ]);
</script>

{#snippet trigger()}<Icon name={seenBy.length ? 'users' : 'lock'} size={16} />{/snippet}

{#if library.owner}
  <Menu label={folder === undefined ? m.seen_page({ who: audience(seenBy) }) : m.seen_folder({ who: audience(seenBy) })} {items} {trigger} box="sm" placement={folder === undefined ? 'bottom-end' : 'bottom-start'} />
{/if}

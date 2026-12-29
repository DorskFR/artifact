<script lang="ts">
  import { Button, Callout, Dropzone, Field, Input, Select, Text } from '@dorsk/tsumikit';
  import { goto } from '$app/navigation';
  import { library } from '../library.svelte.ts';
  import { m } from '../paraglide/messages.js';
  import { chosen, dropped, GROUP_MAX, type Item, upload } from '../upload.ts';
  import { type ArtifactSummary, formatBytes } from '../view.ts';

  let {
    to,
    folder = '',
  }: {
    /** Upload the next version of this one. */
    to?: ArtifactSummary;
    /** Chosen at first. */
    folder?: string;
  } = $props();

  const NEW = '+';
  const names = $derived(
    library.owner
      ? [...new Set([...library.items.map((a) => a.project ?? ''), ...Object.keys(library.managers)])].filter(Boolean).sort()
      : library.manages.map((x) => x.folder),
  );
  const options = $derived([
    ...(library.owner ? [{ value: '', label: m.folder_none() }] : []),
    ...names.map((value) => ({ value, label: value })),
    ...(library.owner ? [{ value: NEW, label: m.folder_new() }] : []),
  ]);
  let picked = $state<string>();
  let fresh = $state('');
  const project = $derived(picked ?? (names.includes(folder) ? folder : (options[0]?.value ?? '')));
  const group = $derived(
    library.owner
      ? undefined
      : (library.manages.find((x) => x.folder === (to?.project ?? project)) ?? library.manages[0])?.group,
  );

  let items = $state.raw<Item[]>([]);
  let title = $state('');
  let note = $state('');
  let sent = $state<number>();
  let error = $state('');
  let dirInput = $state<HTMLInputElement>();
  const size = $derived(items.reduce((n, i) => n + i.file.size, 0));
  const tooBig = $derived(!!group && size > GROUP_MAX);

  function take(list: Item[]) {
    items = list;
    error = list.length ? '' : m.upload_empty();
  }

  /** The drop zone below only knows single files. */
  function ondrop(e: DragEvent) {
    const data = e.dataTransfer;
    if (!data || ![...data.items].some((i) => i.webkitGetAsEntry()?.isDirectory)) return;
    e.preventDefault();
    e.stopPropagation();
    dropped(data).then(take, () => (error = m.upload_unreadable()));
  }

  async function send(e: SubmitEvent) {
    e.preventDefault();
    if (!items.length || tooBig || sent !== undefined) return;
    error = '';
    sent = 0;
    try {
      const into = project === NEW ? fresh.trim().toLowerCase() : project;
      const wish = to ? { to: to.id, note: note || undefined } : { title: title || undefined, project: into || undefined };
      const made = await upload(items, wish, group, (n) => (sent = n));
      await library.refresh();
      await goto(`/p/${made.slug}`);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      sent = undefined;
    }
  }
</script>

<form onsubmit={send}>
  <div role="presentation" ondropcapture={ondrop}>
    <Dropzone label={m.upload_drop()} hint={m.upload_drop_hint()} onfiles={(f) => take(chosen(f))} />
  </div>
  <div class="row">
    <Button onclick={() => dirInput?.click()}>{m.upload_folder()}</Button>
    <!-- tsumikit-lint-ignore no-raw-control -- the kit has no picker for folders; hidden behind the button -->
    <input
      bind:this={dirInput}
      type="file"
      webkitdirectory
      hidden
      onchange={(e) => {
        const el = e.currentTarget;
        take(chosen([...(el.files ?? [])]));
        el.value = '';
      }}
    />
    {#if items.length}
      <span class="chosen"><Text size="sm">{items.length === 1 ? items[0]?.path : m.upload_files({ count: items.length })} · {formatBytes(size)}</Text></span>
    {/if}
  </div>
  {#if to}
    <Field label={m.upload_note()}><Input bind:value={note} maxlength={300} /></Field>
  {:else}
    <Field label={m.upload_title()} hint={m.upload_title_hint()}><Input bind:value={title} maxlength={300} /></Field>
    {#if options.length > 1}
      <Field label={m.fact_project()}>
        <Select value={project} {options} onchange={(e: Event) => (picked = (e.currentTarget as HTMLSelectElement).value)} />
      </Field>
      {#if project === NEW}
        <Field label={m.folder_new_name()}><Input bind:value={fresh} maxlength={80} required /></Field>
      {/if}
    {/if}
  {/if}
  {#if tooBig}<Callout tone="danger">{m.upload_too_big()}</Callout>{/if}
  {#if error}<Callout tone="danger">{error}</Callout>{/if}
  <div class="row">
    <Button type="submit" variant="primary" disabled={!items.length || tooBig} loading={sent !== undefined}>{to ? m.upload_version() : m.upload()}</Button>
    {#if sent !== undefined && items.length > 1}
      <Text size="sm" tone="muted" numeric>{m.upload_sent({ sent, count: items.length })}</Text>
    {/if}
  </div>
</form>

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-3);
  }
  .chosen {
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>

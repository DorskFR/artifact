<script lang="ts">
  import { Button, ConfirmModal, Field, Input, Text } from '@dorsk/tsumikit';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { editArtifact, removeArtifact } from '../api.ts';
  import { library } from '../library.svelte.ts';
  import { m } from '../paraglide/messages.js';
  import { type ArtifactSummary, folderOf, folderUrl } from '../view.ts';

  let { a, onclose }: { a: ArtifactSummary; onclose: () => void } = $props();

  let editing = $state(false);
  let asking = $state(false);
  let busy = $state(false);
  let error = $state('');
  let title = $state('');
  let slug = $state('');

  function edit() {
    title = a.title;
    slug = a.slug ?? '';
    error = '';
    editing = !editing;
  }

  async function run(what: () => Promise<unknown>) {
    busy = true;
    error = '';
    try {
      await what();
      await library.refresh();
      return true;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      return false;
    } finally {
      busy = false;
    }
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    let now = '';
    const saved = await run(async () => {
      now = (await editArtifact(a.id, { title, slug })).slug;
    });
    if (!saved) return;
    editing = false;
    // The open page has its address in the browser; the old one leads nowhere now.
    if (page.route.id === '/p/[key]') {
      onclose();
      await goto(`/p/${now}`, { replaceState: true, invalidateAll: true });
    }
  }

  async function remove() {
    // Closing takes the artifact away from this component.
    const next = folderUrl(folderOf(a));
    if (!(await run(() => removeArtifact(a.id)))) return;
    asking = false;
    onclose();
    if (page.route.id === '/p/[key]') await goto(next, { replaceState: true });
  }
</script>

{#if library.mayChange(a)}
  <div class="row">
    <Button as="a" href={`/upload?to=${a.slug ?? a.id}`} onclick={onclose}>{m.new_version()}</Button>
    <Button onclick={edit} aria-expanded={editing}>{m.edit()}</Button>
    <Button hoverDanger onclick={() => (asking = true)}>{m.remove()}</Button>
  </div>
  {#if editing}
    <form onsubmit={save}>
      <Field label={m.upload_title()}><Input bind:value={title} maxlength={300} required /></Field>
      <Field label={m.fact_address()} hint={m.address_hint()}><Input bind:value={slug} maxlength={120} required /></Field>
      <div class="row"><Button type="submit" variant="primary" loading={busy}>{m.save()}</Button></div>
    </form>
  {/if}
  {#if error}<Text tone="danger" size="sm">{error}</Text>{/if}
  <ConfirmModal bind:open={asking} title={m.remove_title()} message={m.remove_message({ title: a.title })} confirmLabel={m.remove()} tone="danger" {busy} onconfirm={remove} />
{/if}

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  form {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }
</style>

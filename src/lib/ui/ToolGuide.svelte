<script lang="ts">
  import { Button, CodeBlock, Heading, Text } from '@dorsk/tsumikit';
  import { library } from '../library.svelte.ts';
  import { m } from '../paraglide/messages.js';

  let { version }: { version: string } = $props();

  const folder = $derived(library.manages[0]?.folder ?? 'team');
  const lines = $derived([
    [m.tool_install(), 'mkdir -p ~/.local/bin && install -m 755 ~/Downloads/artifact ~/.local/bin/artifact'],
    [m.tool_login(), 'artifact login ~/Downloads/DEVICE.p12'],
    [m.tool_put(), 'artifact put page.html'],
    [m.tool_put_folder(), 'artifact put my-folder/'],
    [m.tool_raw(), 'artifact put build.log --raw "log of a build"'],
    [m.tool_to(), `artifact put page.html --to ${location.origin}/p/my-page --note "what changed"`],
    [m.tool_slug(), 'artifact put page.html --slug my-page'],
    ...(library.owner || library.manages.length > 1 ? [[m.tool_project(), `artifact put page.html --project ${folder}`]] : []),
    ...(library.owner ? [[m.tool_visible(), 'artifact put page.html --visible-to team']] : []),
    [m.tool_new(), 'artifact new report page.html'],
    [m.tool_check(), 'artifact check page.html'],
    [m.tool_rm(), `artifact rm ${location.origin}/p/my-page`],
    [m.tool_restore(), 'artifact removed'],
    [m.tool_back(), 'artifact restore ID'],
  ]);
</script>

<section>
  <Heading level={2} size="md">{m.tool_heading()}</Heading>
  <Text size="sm" tone="muted">{library.owner ? m.tool_needs_owner() : m.tool_needs_group()}</Text>
  <div><Button as="a" href="/_api/tool">{m.tool_download({ version })}</Button></div>
  {#each lines as [label, line] (label)}
    <CodeBlock filename={label} code={line ?? ''} wrap />
  {/each}
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }
</style>

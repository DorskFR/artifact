/** What the guide has to know about its reader. Page and plain text are made from the same parts. */
export interface Reader {
  /** Address of the site, without a slash at the end. */
  site: string;
  /** The group that lets them upload; empty for the owner. */
  group: string;
  /** Where their uploads go; empty for the owner, who chooses. */
  folder: string;
  /** Where the certificate and its key usually are on their machine. */
  cert: string;
  key: string;
}

export interface Line {
  label: string;
  code: string;
}

const JSON_TYPE = "-H 'content-type: application/json'";

// Apple's own curl signs with a key that stays in the keychain. NAME is the name of the certificate there.
const KEYCHAIN_CURL = 'env CURL_SSL_BACKEND=secure-transport /usr/bin/curl';

const agentPrompt = (r: Reader) =>
  `Read this guide and publish there: curl -sS --cert ${r.cert} --key ${r.key} ${r.site}/_api/guide`;

function toolLines(r: Reader): Line[] {
  const page = `${r.site}/p/ADDRESS`;
  const download = (curl: string) =>
    `mkdir -p ~/.local/bin && ${curl} ${r.site}/_api/tool -o ~/.local/bin/artifact && chmod +x ~/.local/bin/artifact`;
  const lines: [string, string][] = [
    ['Get the tool', download(`curl -fsS --cert ${r.cert} --key ${r.key}`)],
    ['Upload a page', 'artifact put page.html --raw "my page"'],
    ['Upload a folder', 'artifact put my-folder/ --raw "my pages"'],
    ['A new version of a page', `artifact put page.html --raw "my page" --to ${page}`],
    [
      'With a title and an address',
      'artifact put page.html --raw "my page" --title "My page" --slug my-page',
    ],
    ['A report that follows the rules', 'artifact new report report.html'],
    ['Check the report and publish it', 'artifact check report.html && artifact put report.html'],
    ['Remove', `artifact rm ${page}`],
    ['What was removed', 'artifact removed'],
    ['Bring one back', 'artifact restore ID'],
    ['No certificate found? Log in', 'artifact login FILE.p12'],
    [
      'Get the tool with a certificate in the keychain of a Mac',
      download(`${KEYCHAIN_CURL} -fsS --cert NAME`),
    ],
    ['Several in the keychain? Keep one', 'artifact login --keychain NAME'],
  ];
  if (!r.folder)
    lines.splice(
      5,
      0,
      ['Into a folder', 'artifact put page.html --project FOLDER'],
      ['Let a group see it', 'artifact put page.html --visible-to GROUP'],
    );
  return lines.map(([label, code]) => ({ label, code }));
}

function apiLines(r: Reader): Line[] {
  const area = r.group ? `${r.group}.` : '';
  const change = (what: string, body = '{}') =>
    `"\${C[@]}" ${JSON_TYPE} -d '${body}' $S/_api/artifacts/ADDRESS/${what}`;
  return [
    {
      label: 'First, once per shell',
      code: [
        `C=(curl -sS --fail-with-body --cert ${r.cert} --key ${r.key} -H 'sec-fetch-site: same-origin'); S=${r.site}`,
        `up() { id=${area}$(openssl rand -hex 16); "\${C[@]}" -T "$1" "$S/_staging/$id/index.html" && "\${C[@]}" ${JSON_TYPE} -d "{\\"staging\\":\\"$id\\",\\"files\\":{\\"index.html\\":\\"$(openssl dgst -sha256 -r "$1" | cut -d' ' -f1)\\"},$2}" "$S/_api/publish"; }`,
      ].join('\n'),
    },
    {
      label: 'The same with a certificate in the keychain of a Mac, after the lines above',
      code: `C=(${KEYCHAIN_CURL} -sS --fail-with-body --cert NAME -H 'sec-fetch-site: same-origin')`,
    },
    { label: 'Upload a page', code: `up page.html '"title":"My page"'` },
    { label: 'A new version', code: `up page.html '"to":"ADDRESS"'` },
    { label: 'Another title', code: change('edit', '{"title":"Better title"}') },
    { label: 'Remove', code: change('remove') },
    {
      label: 'Bring back, by id',
      code: `"\${C[@]}" ${JSON_TYPE} -d '{}' $S/_api/artifacts/ID/restore`,
    },
    { label: 'All pages you see', code: `"\${C[@]}" $S/_api/artifacts` },
  ];
}

export interface Guide {
  prompt: string;
  tool: Line[];
  api: Line[];
}

export const guideParts = (r: Reader): Guide => ({
  prompt: agentPrompt(r),
  tool: toolLines(r),
  api: apiLines(r),
});

const blocks = (lines: Line[]) =>
  lines.map((l) => `${l.label}:\n\n\`\`\`sh\n${l.code}\n\`\`\``).join('\n\n');

export function guideText(r: Reader): string {
  const where = r.folder
    ? `Your uploads go into the folder "${r.folder}". You can change, remove and bring back everything you see there, and nothing outside. Addresses start with "${r.folder}--". The owner of the site and whoever sees the folder can read your pages.`
    : 'You are the owner: you upload anywhere. Say the folder, or nobody finds the page again. A new page is yours alone unless its folder is open to a group.';
  return `# Publishing on ${r.site}

${where}

You need a client certificate as two PEM files. In the lines below they are ${r.cert} and ${r.key}. On a Mac it can be in the keychain instead: NAME is its name there, and curl needs SecureTransport in /usr/bin/curl --version. ADDRESS is the last part of a page's link, ${r.site}/p/ADDRESS.

## With the tool (Python 3.9 or newer)

It finds the certificate by itself, on a Mac also in the keychain when there is no file: the key stays there.
macOS may ask once whether Python may use the key: answer "Always Allow" on the screen, within a minute.

"put" prints the link of the page. Without --raw "reason" it refuses pages that break the rules for reports: a title of at most 80 characters, at most 250 visible words, something to look at, a viewport.

${blocks(toolLines(r))}

## With curl (bash or zsh)

${blocks(apiLines(r))}

Publishing answers {"id","slug","version"}; the page is ${r.site}/p/SLUG.

Several files: PUT each one to /_staging/${r.group ? `${r.group}.` : ''}<32 hex digits>/<path>, then POST /_api/publish once with "staging" and in "files" the SHA-256 of every path. The page called index.html opens first. Other fields: "title", "slug", "note" (what changed)${r.folder ? '' : ', "project" (the folder), "visibleTo" (["group"])'}.

${r.group ? 'At most 200 MB per upload. What is not published within an hour is dropped.\n\n' : ''}Every request that changes something needs the header sec-fetch-site: same-origin.

## What a page can't do

It runs shut off from everything else: no browser storage, no cookies, no fetch, no module scripts or fonts from files. Put data, scripts and fonts into the HTML itself. Pictures next to the page work. Never publish secrets.

## Good to know

- A new version keeps the address; older versions stay.
- A removed page can be brought back for 30 days.
- 403: not allowed. 404: not there, or not yours to see. 400 "upload incomplete": a checksum or a file is wrong. 507: no room.
`;
}

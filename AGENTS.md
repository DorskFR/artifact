# artifact

Public repository: no private hosts, tickets, names or artifact content in code, docs, tests or screenshots.

- `server/`: Node, no runtime dependencies. `store.ts` owns the data directory; nginx only writes uploads into `_staging/`. Every change goes through its queue.
- `src/`: SvelteKit single page on tsumikit. Strings live in `messages/en.json`; the upload guide lives in `server/guide.ts`, for the page and the plain text alike.
- nginx config and the upload CLI live in the deployment repository. A change to the paths in `README.md` needs both.
- Versions never change and publishing is all or nothing. Nothing may write into `a/` or `v/` except `Store`.
- Existing `/a/<id>/` links must keep working. Never delete an artifact outside `Store`.
- Pages under `/a/` and `/v/` are untrusted HTML. They are served without an origin (nginx sets the header).

- Who sees what is a security boundary. Every route in `app.ts` names its access and has a line in `access.test.ts`; hidden and missing answer alike.
- A group writes only where the owner gave it a folder (`managers.json`), never because of a name. The store checks every change against the caller; a new way to change something needs the caller too.
- Sharing is a security boundary. `shares.ts` decides what is approved; the public server trusts nothing on disk. Any change needs its negative test in `share.test.ts`, shown to fail without the change.

Checks: `npm run check`. Setup, screenshots and release: `docs/development.md`.

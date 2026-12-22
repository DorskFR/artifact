# artifact

Public repository: no private hosts, tickets, names or artifact content in code, docs, tests or screenshots.

- `server/`: Node, no runtime dependencies. `store.ts` owns the data directory and is its only writer besides nginx; every change goes through its queue.
- `src/`: SvelteKit single page on tsumikit. Strings live in `messages/en.json`.
- nginx config and the upload CLI live in the deployment repository. A change to the paths in `README.md` needs both.
- Existing `/a/<id>/` links must keep working. Never delete an artifact outside `Store`.
- Pages under `/a/` and `/v/` are untrusted HTML on the same origin.

Checks: `npm run check`. Setup, screenshots and release: `docs/development.md`.

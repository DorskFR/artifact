# Development

```sh
npm ci
ARTIFACT_ROOT=./tmp/data/a ARTIFACT_CACHE=./tmp/cache ARTIFACT_OPEN=1 npm run dev:server
npm run dev     # vite on :5173, proxies /_api and /version to :8081 and /a to nginx on :8080
npm run check   # typecheck + biome + tsumikit-lint + tests
```

UI strings live in `messages/en.json` (Paraglide); `npm run paraglide` regenerates `src/lib/paraglide`.

## Hooks

`kihon.toml` lists the checks: biome and tsumikit-lint at a commit, the typecheck and tests at a push. `kihon list` explains them.

## Screenshots and icon

```sh
npm run build
CHROMIUM=/path/to/chrome-headless-shell node scripts/demo.mjs   # docs/assets/hero-*.png
node scripts/icon.mjs                                            # static/_ui/apple-touch-icon.png
```

`demo.mjs` seeds fictional artifacts in `tmp/demo`, serves them as the origin and runs the server against them. Both scripts need Playwright (`PLAYWRIGHT_MODULE` points at an installed copy).

## Release

Bump `version` in `package.json` and push a `v<version>` tag; CI pushes `ghcr.io/dorskfr/artifact:<version>`.

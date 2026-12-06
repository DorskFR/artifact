<img src="docs/assets/icon.svg" width="64" height="64" alt="">

# artifact

Browser for a static artifact store: a grid of uploads with thumbnails, titles, dates and file lists.

[![CI](https://github.com/DorskFR/artifact/actions/workflows/ci.yml/badge.svg)](https://github.com/DorskFR/artifact/actions/workflows/ci.yml)
[![image](https://img.shields.io/github/v/release/DorskFR/artifact?label=ghcr.io)](https://github.com/DorskFR/artifact/pkgs/container/artifact)
[![license](https://img.shields.io/github/license/DorskFR/artifact)](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.png">
  <img alt="artifact grid with page, markdown, image and log thumbnails grouped by day" src="docs/assets/hero-light.png" width="900">
</picture>

Runs as a sidecar next to the nginx that stores artifacts under `/a/<id>/`. nginx keeps uploads and file serving and proxies `/`, `/version`, `/_ui/` and `/_api/` here.

```mermaid
flowchart LR
  cli[uploader] -->|PUT /a/id/...| nginx
  browser -->|/a/id/...| nginx
  browser -->|/, /_ui, /_api| nginx
  nginx -->|proxy| ui[artifact]
  ui -->|read| data[(artifact dir)]
  ui -->|render via nginx| chromium[chromium / pdftoppm]
```

## Quick start

```sh
mkdir -p data/0123456789abcdef0123456789abcdef
echo '<title>Hello</title>' > data/0123456789abcdef0123456789abcdef/index.html
docker run --rm -p 8081:8081 -v "$PWD/data:/data/a:ro" -e ARTIFACT_CACHE=/tmp/thumbs \
  ghcr.io/dorskfr/artifact:latest
```

```console
$ curl -s localhost:8081/_api/artifacts
[{"id":"0123456789abcdef0123456789abcdef","title":"Hello","entry":"index.html","kind":"html",…}]
```

Open http://localhost:8081.

## Endpoints

| Path                               | Returns                                                                                      |
| ---------------------------------- | -------------------------------------------------------------------------------------------- |
| `GET /_api/artifacts`              | every artifact, newest first: id, title, entry, kind, created/updated (ms), size, file count |
| `GET /_api/artifacts/:id`          | the same plus the file tree                                                                  |
| `GET /_api/thumbs/:id?v=<updated>` | a 640×400 thumbnail (webp, or png for PDFs); 404 when there is none                          |
| `GET /version`                     | `{"version":"x.y.z"}`                                                                        |
| `GET /healthz`                     | `{"ok":true}`                                                                                |

Titles come from the entry file's `<title>`/`<h1>` or first Markdown heading. The entry is `index.html`, else the only top-level file, else the first page, image or PDF. Thumbnails are cached as `<id>.<updated>.<ext>`, so a re-upload re-renders.

## Configuration

| Variable                | Default                 | Effect                                                 |
| ----------------------- | ----------------------- | ------------------------------------------------------ |
| `ARTIFACT_ROOT`         | `/data/a`               | Directory of `<32 hex id>/` artifacts                  |
| `ARTIFACT_CACHE`        | `/cache/thumbs`         | Thumbnail cache                                        |
| `ARTIFACT_ORIGIN`       | `http://127.0.0.1:8080` | nginx origin the renderer loads pages from             |
| `ARTIFACT_WARM_MS`      | `60000`                 | Interval for pre-rendering missing thumbnails, `0` off |
| `ARTIFACT_HMM_ENDPOINT` | empty                   | Feedback panel endpoint; empty hides the panel         |
| `HOST` / `PORT`         | `127.0.0.1` / `8081`    | Listen address (image: `0.0.0.0`)                      |

Logs are JSON lines on stdout.

## Limitations

- Read-only: uploads and deletes go through nginx.
- Thumbnails render one at a time, with a 30 s timeout; failures are retried after an hour.
- Pages render through `ARTIFACT_ORIGIN`: without nginx in front, cards show kind icons instead of thumbnails.

## Development

```sh
git clone https://github.com/DorskFR/artifact && cd artifact
npm ci
npm run check
npm run build && npm start
```

Details in [docs/development.md](docs/development.md).

## License

[MIT](LICENSE)

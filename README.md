<img src="docs/assets/icon.svg" width="64" height="64" alt="">

# artifact

Browser for a static artifact store: thumbnails, readable addresses, version history and links to where each upload came from.

[![CI](https://github.com/DorskFR/artifact/actions/workflows/ci.yml/badge.svg)](https://github.com/DorskFR/artifact/actions/workflows/ci.yml)
[![image](https://img.shields.io/github/v/release/DorskFR/artifact?label=ghcr.io)](https://github.com/DorskFR/artifact/pkgs/container/artifact)
[![license](https://img.shields.io/github/license/DorskFR/artifact)](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.png">
  <img alt="artifact grid with page, markdown, image and log thumbnails grouped by day" src="docs/assets/hero-light.png" width="900">
</picture>

Runs as a sidecar next to the nginx that stores artifacts under `/a/<id>/`. nginx keeps uploads and file serving and proxies `/`, `/p/`, `/upload`, `/version`, `/_ui/` and `/_api/` here.

```mermaid
flowchart LR
  cli[uploader] -->|PUT /_staging/..., POST /_api/publish| nginx
  browser -->|/a/id/...| nginx
  browser -->|/, /p, /_ui, /_api| nginx
  nginx -->|proxy| ui[artifact]
  ui -->|versions, metadata| data[(data dir)]
  ui -->|render via nginx| chromium[chromium / pdftoppm]
```

## Quick start

```sh
mkdir -p data/a/0123456789abcdef0123456789abcdef
echo '<title>Hello</title>' > data/a/0123456789abcdef0123456789abcdef/index.html
docker run --rm -p 8081:8081 -v "$PWD/data:/data" -e ARTIFACT_CACHE=/tmp/thumbs -e ARTIFACT_OPEN=1 \
  ghcr.io/dorskfr/artifact:latest
```

```console
$ curl -s localhost:8081/_api/artifacts
[{"id":"0123456789abcdef0123456789abcdef","title":"Hello","entry":"index.html","kind":"html",…}]
```

Open http://localhost:8081.

## Endpoints

| Path                                   | Returns                                                                                      |
| -------------------------------------- | -------------------------------------------------------------------------------------------- |
| `GET /_api/artifacts`                  | every artifact, newest first: id, title, entry, kind, created/updated (ms), size, file count |
| `GET /_api/artifacts/:id`              | the same plus the file tree                                                                  |
| `GET /_api/thumbs/:id?v=<updated>`     | a 640×400 thumbnail (webp, or png for PDFs); 404 when there is none                          |
| `GET /p/:key`                          | the artifact under a header with its versions and origins; `?v=<n>` shows version n          |
| `POST /_api/publish`                   | turn an upload in `_staging/<id>/` into an artifact, or a new version of `to` or `id`        |
| `POST /_api/artifacts/:key/edit`       | change `title`, `slug`, `project`, `session`; add `refs` and `related`                       |
| `POST /_api/artifacts/:key/star`       | `{"on":true}` stars it, `false` takes the star off                                           |
| `POST /_api/artifacts/:key/move`       | `{"project":"…"}` puts it into another folder                                                |
| `POST /_api/artifacts/:key/visibility` | `{"visibleTo":["team"]}`, `[]` for the owner alone, `null` to follow the folder              |
| `POST /_api/folders/:name/visibility`  | `{"visibleTo":["team"]}` for everything in it that has no setting of its own                 |
| `POST /_api/folders/:name/managers`    | `{"managedBy":["team"]}`: these groups upload and change things there                        |
| `POST /_api/artifacts/:key/remove`     | remove, undoable for 30 days                                                                 |
| `POST /_api/artifacts/:id/restore`     | bring back a removed artifact                                                                |
| `GET /upload`                          | the upload page, for whoever may upload                                                      |
| `GET /_api/guide`                      | how to publish, as plain text for people and agents, made for the caller                     |
| `GET /_api/tool`                       | the upload tool of this deployment, for whoever may upload                                   |
| `GET /_api/removed`                    | removed artifacts the caller may bring back                                                  |
| `GET /version`                         | `{"version":"x.y.z"}`                                                                        |
| `GET /healthz`                         | `{"ok":true}`                                                                                |

`:key` is an id or a readable name. POST needs `X-Artifact-Writer: 1`, which the proxy must set itself after authenticating the uploader, and never pass through from a client, or it has to come from the app's own pages (`Sec-Fetch-Site: same-origin`): from the owner, or for `publish`, `edit`, `remove` and `restore` from a group that manages the folder.

A folder in the sidebar is a `project`. Give every upload one.

## Uploading

Open the app, press Upload at the end of the sidebar, choose or drop a file or a folder. The page has a short guide and the list of removed artifacts, each with "Bring back". Rename, New version and Remove are in an artifact's details.

The owner uploads anywhere. The menu next to a folder's name lets a group upload there too. Its members then publish, replace, rename, remove and bring back in that folder; they see and change nothing outside, and can't say who sees a page. Being in a group of the same name as a folder gives nothing.

- Addresses of a group's artifacts start with the folder, `/p/team--plan`, so a taken address tells nothing about hidden ones.
- A group may have 200 MB uploaded and not yet published, for an hour, and never fills the last GB of the volume.

Files go to `PUT /_staging/<id>/<path>` for the owner and `/_staging/<group>.<id>/<path>` for a group. The proxy asks before it takes one:

```nginx
location ~ "^/_staging/(?<staging>[a-z0-9_-]+\.[0-9a-f]{32})/." {
    auth_request /_may-upload;        # proxies to /_may-upload/$staging with the size in X-Upload-Size
    auth_request_set $refused $upstream_http_x_refused;   # hidden, full or much
    dav_methods PUT;
}
```

## Who sees what

The owner sees and changes everything. Everybody else only reads, and only what is open to one of their groups; the rest answers like an address that does not exist. A new artifact is the owner's alone unless its folder says otherwise.

The proxy names the groups of the caller in `X-Artifact-Groups` (`team,family`). It must always set that header itself, from its own authorization, and drop what a client sends. Files under `/a/` and `/v/` do not pass through this server, so the proxy asks before it serves one:

```nginx
location = /_visible {
    internal;
    proxy_pass_request_body off;
    proxy_set_header X-Artifact-Groups $groups;
    proxy_pass http://127.0.0.1:8081/_visible/$artifact;   # 204 or 403
}
location ~ "^/a/(?<artifact>[0-9a-f]{32})/" {
    auth_request /_visible;
    error_page 403 = @missing;                             # location @missing { return 404; }
}
```

- `/_visible` answers with `X-Artifact-Shared: 1` for an artifact others see. Serve those with `no-cache`, or a browser keeps them after the right is gone.
- `/_rights` answers 204. Versions before 0.11.0 know neither address and show everything, so asking there first keeps an old image from doing that.
- Send every page with a `sandbox` policy without `allow-same-origin`. Otherwise its scripts act in the name of whoever opens it.
- The renderer has no groups. Give it an address of its own, `ARTIFACT_ORIGIN`, that only this server reaches, and let that address ask `/_drawing/<id>` first (204 or 403): it is yes only while the page is being drawn, so one page can't read another there.

## Versions

```text
v/<id>/<n>/    complete versions, never changed; unchanged files are hard links
a/<id>         link to the latest version
meta/<id>.json name, origins, version list, who sees it
folders.json   who sees the artifacts of a folder
managers.json  which groups upload to a folder
_staging/<id>/ uploads waiting for publish, dropped after a day (a group's after an hour)
.trash/<id>/   removed artifacts, dropped after 30 days
```

Publishing is atomic: upload to `_staging/<id>/`, then `POST /_api/publish` with the SHA-256 of every file. The server builds the whole version aside and shows it by replacing one link. A missing or damaged file publishes nothing.

Plain directories found in `a/` at startup become version 1 of an artifact. The proxy must serve `a/` and `v/` read-only.

Titles come from the entry file's `<title>`/`<h1>` or first Markdown heading. The entry is `index.html`, else the only top-level file, else the first page, image or PDF. Thumbnails are cached as `<id>.<updated>.<ext>`, so a re-upload re-renders.

## Page kit

`/_ui/kit/` holds an Editorial stylesheet (`kit.css`), the script for decision pages (`kit.js`) and two starters, `report.html` and `decision.html`. Pages link `kit.css` and `kit.js` by name and the upload tool copies them into the page, so a published version never changes with the kit.

`GET /_api/artifacts/:key/fit` measures a page in Chromium at phone width: `{"width":390,"screen":390}`. A larger `width` means it scrolls sideways.

## Sharing

Two more processes from the same image let one version of one artifact out for a limited time.

```mermaid
flowchart LR
  owner -->|passkey| admin[share-admin-main.ts]
  admin -->|hard links| copies[(shares/)]
  viewer -->|link| public[share-main.ts] -->|GET| ro[read-only nginx port] --> copies
```

- `share-admin-main.ts` (port 8082) is the approval page. Give it a host of its own, behind authentication: artifacts must never run there. A share exists only once a registered passkey has signed the artifact, version and expiry.
- `share-main.ts` (port 8083) is the public server. It has no volume and checks signature and expiry again on every request. Run it in its own pod, allowed to reach only a server that exposes `shares/<hash>/share.json` and `shares/<hash>/files/`.
- 24 hours by default, 7 days at most, no exception. Links hold 256 random bits; only their hash is stored.
- Published pages run without an origin: browser storage, `fetch`, module scripts and web fonts from files do not work. Put data, scripts and fonts into the page.
- Shared pages run in a sandbox without network access. Pages that fetch data files or use browser storage do not work when shared.
- The link is a secret in the address: a gateway that logs paths logs it.

| Variable                 | Used by | Effect                                                                          |
| ------------------------ | ------- | ------------------------------------------------------------------------------- |
| `SHARE_PASSKEYS`         | both    | `[{"id":…,"key":…}]`; the approval page prints the entry when the list is empty |
| `SHARE_ADMIN_URL`        | all     | address of the approval page                                                    |
| `SHARE_PUBLIC_URL`       | both    | address of the public server                                                    |
| `SHARE_ORIGIN`           | public  | the read-only server                                                            |
| `SHARE_STATS_URL`        | admin   | `http://<public server>:8085`, for the number of opens                          |
| `ARTIFACT_GROUPS_HEADER` | admin   | header with the caller's groups; only the owner gets an answer                  |
| `ARTIFACT_URL`           | admin   | artifact host, for the preview                                                  |

## Configuration

| Variable                 | Default                 | Effect                                                 |
| ------------------------ | ----------------------- | ------------------------------------------------------ |
| `ARTIFACT_ROOT`          | `/data/a`               | Live artifacts; the rest of the layout is next to it   |
| `ARTIFACT_CACHE`         | `/cache/thumbs`         | Thumbnail cache                                        |
| `ARTIFACT_ORIGIN`        | `http://127.0.0.1:8080` | nginx origin the renderer loads pages from             |
| `ARTIFACT_WARM_MS`       | `60000`                 | Interval for pre-rendering missing thumbnails, `0` off |
| `ARTIFACT_HMM_ENDPOINT`  | empty                   | Feedback panel endpoint; empty hides the panel         |
| `ARTIFACT_OWNER_GROUP`   | `admin`                 | Group of the owner                                     |
| `ARTIFACT_GROUPS`        | empty                   | Groups offered in the menus, `team,family`             |
| `ARTIFACT_GROUPS_HEADER` | `x-artifact-groups`     | Header with the caller's groups                        |
| `ARTIFACT_TOOL`          | empty                   | Path of an upload tool to offer on the upload page     |
| `ARTIFACT_URL`           | listen address          | Address of the site, for the guide                     |
| `ARTIFACT_TOOL_CERT`     | `client.crt`            | Where users have their certificate, for the guide      |
| `ARTIFACT_TOOL_KEY`      | `client.key`            | The same for its key                                   |
| `ARTIFACT_OPEN`          | empty                   | `1`: no groups, everybody is the owner                 |
| `HOST` / `PORT`          | `127.0.0.1` / `8081`    | Listen address (image: `0.0.0.0`)                      |

Logs are JSON lines on stdout.

## Remembering a view

Published pages have no browser storage. A page can post `parent.postMessage({ view: '#…' }, '*')` with a fragment of up to 200 plain characters; the viewer keeps it in this browser and opens the page with it next time, unless the link has a fragment of its own.

## Limitations

- File uploads go through nginx.
- The data directory must be one filesystem with hard links.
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

# syntax=docker/dockerfile:1
FROM node:26.13.1-trixie-slim AS web
WORKDIR /src
COPY package.json bun.lock ./
RUN npm install -g bun@1.3.11 && bun install --frozen-lockfile
COPY . .
RUN bun run build

FROM ghcr.io/dorskfr/base-node:26@sha256:71d9cc8ce74eaaf84d8fd7839ffe0484cedff3fc0b23af25face77927883c5f5
RUN apk upgrade --no-cache \
 && apk add --no-cache chromium-headless-shell poppler-utils font-dejavu font-noto font-noto-cjk tini \
 && chromium-headless-shell --version && pdftoppm -v
WORKDIR /app
COPY server/*.ts server/
COPY package.json ./
COPY --from=web /src/dist dist
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8081 \
    ARTIFACT_DIST=/app/dist \
    HOME=/tmp
USER 101:101
EXPOSE 8081
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server/main.ts"]

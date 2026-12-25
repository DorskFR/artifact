# syntax=docker/dockerfile:1
FROM node:26.13.1-trixie-slim AS web
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM ghcr.io/dorskfr/base-node:26@sha256:6f8d60eda88d24250344583393bdf413af38f7da63d39b351afe799fd368e61e
# The base defaults to 65532; apk needs root. The runtime user stays 101:101 below.
USER root
RUN apk upgrade --no-cache \
 && apk add --no-cache chromium-headless-shell poppler-utils font-dejavu font-noto font-noto-cjk tini \
 && chromium-headless-shell --version && pdftoppm -v
WORKDIR /app
COPY server/*.ts server/*.html server/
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

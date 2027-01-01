FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
WORKDIR /opt/ucap
COPY package.json package-lock.json .npmrc tsconfig*.json ./
COPY apps/ apps/
COPY packages/ packages/
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --no-audit && npm run build && npm run build -w @ucap/web && npm prune --omit=dev --ignore-scripts --no-audit

FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
RUN --network=none --mount=type=bind,from=patches,target=/packages apk --no-network add --no-cache /packages/*/musl*.apk /packages/*/busybox*.apk /packages/*/ssl_client-*.apk
WORKDIR /opt/ucap
ENV NODE_ENV=production
RUN mkdir -p /run/api /run/worker /run/db /run/bootstrap /run/keys /evidence && chown node:node /run/api /run/worker /run/db /run/bootstrap /run/keys /evidence && chmod 0700 /run/keys /evidence
COPY --from=build /opt/ucap ./
COPY deploy/provision.mjs deploy/
COPY contracts/ contracts/
USER 1000

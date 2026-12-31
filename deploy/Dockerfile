FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS build
WORKDIR /opt/ucap
COPY package.json package-lock.json .npmrc tsconfig*.json ./
COPY apps/ apps/
COPY packages/ packages/
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --no-audit && npm run build && npm run build -w @ucap/web && npm prune --omit=dev --ignore-scripts --no-audit

FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
WORKDIR /opt/ucap
ENV NODE_ENV=production
RUN mkdir -p /run/api /run/worker /run/db /run/bootstrap /run/keys /evidence && chown node:node /run/api /run/worker /run/db /run/bootstrap /run/keys /evidence && chmod 0700 /run/keys /evidence
COPY --from=build /opt/ucap ./
COPY deploy/provision.mjs deploy/
COPY contracts/ contracts/
USER 1000

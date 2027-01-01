FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build
WORKDIR /opt/ucap
COPY package.json package-lock.json .npmrc tsconfig*.json ./
COPY apps/ apps/
COPY packages/ packages/
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --no-audit && npm run build && npm run build -w @ucap/web && npm prune --omit=dev --ignore-scripts --no-audit

FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
WORKDIR /opt/ucap
ENV NODE_ENV=production
RUN mkdir -p /run/api /run/worker /run/db /run/bootstrap /run/keys /evidence && chown node:node /run/api /run/worker /run/db /run/bootstrap /run/keys /evidence && chmod 0700 /run/keys /evidence
COPY --from=build /opt/ucap ./
COPY deploy/provision.mjs deploy/
COPY contracts/ contracts/
USER 1000

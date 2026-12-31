FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
COPY evaluate.mjs /app/evaluate.mjs
USER 65532:65532
ENTRYPOINT ["/usr/bin/timeout", "--signal=KILL", "120s", "/usr/local/bin/node", "/app/evaluate.mjs"]

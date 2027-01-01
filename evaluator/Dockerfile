FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
COPY evaluate.mjs config.mjs /app/
USER 65532:65532
ENTRYPOINT ["/usr/bin/timeout", "--signal=KILL", "120s", "/usr/local/bin/node", "/app/evaluate.mjs"]

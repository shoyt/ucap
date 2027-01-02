FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
RUN --network=none --mount=type=bind,from=patches,target=/packages apk --no-network add --no-cache /packages/*/musl*.apk /packages/*/busybox*.apk /packages/*/ssl_client-*.apk
COPY evaluate.mjs config.mjs static.mjs /app/
USER 65532:65532
# Keep a parent for the timeout target even outside the launcher.
ENTRYPOINT ["/bin/sh", "-c", "/usr/bin/timeout -s KILL 120 /usr/local/bin/node /app/evaluate.mjs; exit $?"]

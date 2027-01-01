FROM postgres:18.7-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5
# Offline apk still requires signatures trusted by the pinned Alpine base.
RUN --mount=type=bind,target=/packages apk --no-network add --no-cache /packages/*/*.apk
USER postgres

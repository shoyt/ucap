FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
RUN mkdir -p /etc/ssl/certs /usr/lib/ssl && node -p 'require("node:tls").rootCertificates.join("\n")' > /etc/ssl/certs/ca-certificates.crt && \
    sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources && \
    export SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt && \
    ln -s "$SSL_CERT_FILE" /usr/lib/ssl/cert.pem && \
    apt-get -o Acquire::https::CaInfo="$SSL_CERT_FILE" update --error-on=any && \
    DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::https::CaInfo="$SSL_CERT_FILE" install -y --no-install-recommends slapd ldap-utils openssl && \
    mkdir /public && chown node:node /public
COPY directory.sh /fixture.sh
USER node
CMD ["bash","/fixture.sh"]

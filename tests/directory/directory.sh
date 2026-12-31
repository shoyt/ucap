#!/usr/bin/env bash
# Disposable, isolated OpenLDAP fixture. Only the public certificate leaves tmpfs.
set -euo pipefail
umask 077
cd /tmp
mkdir data
openssl req -newkey rsa:2048 -nodes -x509 -days 1 -subj /CN=directory \
  -addext subjectAltName=DNS:directory -keyout key.pem -out cert.pem 2>/dev/null
install -m 0444 cert.pem /public/ca.pem
cat > slapd.conf <<'CONF'
include /etc/ldap/schema/core.schema
include /etc/ldap/schema/cosine.schema
include /etc/ldap/schema/inetorgperson.schema
pidfile /tmp/slapd.pid
argsfile /tmp/slapd.args
modulepath /usr/lib/ldap
moduleload back_mdb
TLSCertificateFile /tmp/cert.pem
TLSCertificateKeyFile /tmp/key.pem
database mdb
maxsize 10485760
directory /tmp/data
suffix "dc=example,dc=test"
access to attrs=userPassword by anonymous auth by * none
access to * by users read by * none
CONF
printf %s "$(openssl rand -hex 24)" > password
hash=$(slappasswd -T password)
cat > users.ldif <<EOF
dn: dc=example,dc=test
objectClass: domain
dc: example

dn: uid=fixture-admin,dc=example,dc=test
objectClass: inetOrgPerson
uid: fixture-admin
cn: Synthetic Reader
sn: Reader
userPassword: $hash

dn: cn=readers,dc=example,dc=test
objectClass: groupOfNames
cn: readers
member: uid=fixture-admin,dc=example,dc=test

dn: cn=other,dc=example,dc=test
objectClass: groupOfNames
cn: other
member: uid=somebody,dc=example,dc=test
EOF
slapadd -f slapd.conf -l users.ldif
exec /usr/sbin/slapd -d 0 -f /tmp/slapd.conf -h ldaps://0.0.0.0:1636/

# Pinned read-only repository sources

The approved repository adapter includes two immutable synthetic revisions,
`git-good` and its deliberately failing successor `git-bad`. They share the
same repository identity; the successor commit identifies its predecessor
as parent. Neither is a checkout of an arbitrary or live repository. The source's identity, commit SHA-1 and SHA-256, tree identity
and normalized content digest are pinned in
[repository-sources.json](../contracts/repository-sources.json). Its
authorized snapshot digest in [fixtures.json](../contracts/fixtures.json)
binds all five fields; identical selected bytes in another repository or
commit do not create the same snapshot identity.

The trusted installer provisions a deterministic local bare SHA-1 Git
store at `.local/git-good.git` and a separate immutable store at
`.local/git-bad.git` from the previously approved good and bad fixtures.
Existing stores are validated, not reset, overwritten or repaired.
Provisioning is synthetic only. The launcher reads precisely the pinned
commit, tree and three permitted regular file blobs from loose objects or one self-contained bounded pack, verifying Git
object headers and IDs, the SHA-256 of the commit and the combined SHA-256
of the actual content. It never reads refs, follows repository-configured
alternates, invokes Git hooks/filters, checks out content, fetches a
remote, extracts an archive or executes source code. A pack index is not consulted. Compressed and
decompressed object sizes are bounded. Unknown tree entries, symlinks,
gitlinks/submodules, executable mode, hard links, traversal, malformed
objects, unapproved content or missing objects fail closed. Git LFS, nested trees and arbitrary paths are deliberately unsupported in
this synthetic adapter. One self-contained SHA-1 pack (v2/v3) is accepted only if it contains exactly the pinned commit/tree/blob set. The parser verifies the pack checksum and filename, individual object IDs and authorized SHA-256 content, caps compressed bytes at 8 MiB, individual expansion at 1 MiB, aggregate expansion at 16 MiB, objects at 64 and delta depth at 8. It rejects thin packs, forward-reference deltas, invalid copy ranges, extra objects and corrupted packs without following an index or alternate store. These are deliberately narrow bounds, not unrestricted repository support. A real source adapter for broader authorized
repositories requires a separately qualified isolated fetch/object
reader and explicit scope, size, credentials and egress policies.

Run only against the existing approved loopback installation:

```sh
python3 -I -B scripts/ucap.py submit git-good --authorize-read-only
bash scripts/runner.sh
```

The operation uses the existing registration authorization, durable
idempotent queue, scoped service account permissions and fenced
launcher. The evaluator receives only the three bounded files, never a
Git store, credential or network. The evidence manifest includes
repository identity, commit, commit SHA-256, tree and content SHA-256;
the API checks the lineage against the assessment's stored identity and
snapshot digest, and the browser displays the lineage. Other fixtures
retain their existing evidence format. If an approved revision or its
source identity changes, require a new explicitly authorized registration
and retain historical evidence; do not modify an applied pin or claim a
historical observation for the new revision.

The cloud integration test compares the independent sandbox evaluation,
actual API-backed evidence and manifest pin for this additional source.
Local tests also independently read the synthetic Git commit with Git,
tamper with compressed objects and paths, read an independently Git-produced pack through the trusted launcher staging path, exercise both delta encodings and malformed packs, and demonstrate refusal to
follow refs, alternate object stores or repair corrupt sources.
The actual hosted candidate must pass before qualification. Signed CI events have a separate [integration](ci-integration.md); networked source ingestion and representative live CI remain separate feature gates.

## Synthetic network fetch qualification

The separate `scripts/git_fetch.py` adapter exercises real Git smart HTTP
over verified HTTPS, not a mock response or archive download. The current
policy only permits the fixed synthetic repository path on numeric
loopback with a disposable fixture port, trusted fixture CA and one of the
two independently pinned exact catalog commits. No API caller can select a host, URL, credential,
ref or executable. The trusted host runs Git with a fresh bare object
store, scrubbed environment, no configured proxies or credential helpers,
no prompts, no redirects, HTTPS-only protocol, verified TLS, object
checks, exact commit, no tags or submodule recursion, process-group
timeout and explicit process CPU, memory, open-file and per-file bounds.
The resulting pack is checked by the existing bounded parser and
authorized source identity before it can be published to a fresh store;
failure does not replace an existing store. The evaluator receives only
the original three selected and verified files and remains networkless.

The local integration test starts an ephemeral loopback Git smart HTTP
server with a temporary TLS certificate, performs a real Git fetch and
launcher staging, then advances the advertised remote ref and independently fetches the
new and old pinned revisions without replacing the earlier store. It
rejects wrong CA trust, inherited proxy/config
injection, invalid endpoint input, unavailable source, redirect and
replacement of the existing store. Private test key material is confined
to a temporary fixture directory and removed after the test. The fetch
adapter is not a general remote connector: no real provider access,
network credentials, public webhook, or arbitrary Git URLs are enabled.
A production fetcher must additionally use an independently qualified
ephemeral network namespace, default-deny egress, authenticated provider
scope, aggregate disk/transfer limits, credential revocation and a
separately approved exact source. Current process limits are not a
substitute for those deployment-level controls.

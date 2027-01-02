# Pinned read-only repository sources

The first repository adapter is the approved `git-good` synthetic source.
It is a real immutable Git commit, not a checkout of an arbitrary or live
repository. The source's identity, commit SHA-1 and SHA-256, tree identity
and normalized content digest are pinned in
[repository-sources.json](../contracts/repository-sources.json). Its
authorized snapshot digest in [fixtures.json](../contracts/fixtures.json)
binds all five fields; identical selected bytes in another repository or
commit do not create the same snapshot identity.

The trusted installer provisions a deterministic local bare SHA-1 Git
store at `.local/git-good.git` from the previously approved good fixture.
Existing stores are validated, not reset, overwritten or repaired.
Provisioning is synthetic only. The launcher reads precisely the pinned
loose commit, tree and three permitted regular file blobs, verifying Git
object headers and IDs, the SHA-256 of the commit and the combined SHA-256
of the actual content. It never reads refs, follows repository-configured
alternates, invokes Git hooks/filters, checks out content, fetches a
remote, extracts an archive or executes source code. Compressed and
decompressed object sizes are bounded. Unknown tree entries, symlinks,
gitlinks/submodules, executable mode, hard links, traversal, malformed
objects, unapproved content or missing objects fail closed. Pack files,
Git LFS, nested trees and arbitrary paths are deliberately unsupported in
this synthetic adapter. A real source adapter for broader authorized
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
tamper with compressed objects and paths, and demonstrate refusal to
follow refs, alternate object stores or repair corrupt sources.
The actual hosted candidate must pass before qualification. Signed
CI events and networked source ingestion remain separate feature gates.

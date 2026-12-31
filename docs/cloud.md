# UCAP development in Codex Cloud

Use the ChatGPT GitHub connection for `shoyt/ucap` on `main`. Select **Work in → Cloud** and choose this repository. See [Cloud setup](https://learn.chatgpt.com/docs/cloud) and [environment settings](https://learn.chatgpt.com/docs/environments/cloud-environments). Use a Linux environment with Bash, Node, npm and libatomic1. Allow npm registry access for installation and GitHub access for this repository. No application secrets, local files, deployment data or OpenAI API key are needed.

From the repository root, run `bash scripts/cloud.sh setup` as the environment install command or on first checkout. Rerun after a lockfile or toolchain change. It selects the pinned Node and npm versions, using the ignored .local/cloud-runtime folder when necessary. It runs npm ci with lifecycle scripts disabled. Run `bash scripts/cloud.sh check` for formatting, lint, compilation, tests and the browser bundle.

## Continue milestone 1d within the approved scope

1. Work only in Codex Cloud. Verify GitHub access and start from current main. Read AGENTS.md in full, TODO.md, [access administration](security/access.md) and the [verification record](assurance/1b/README.md).
2. Check the previous main workflow result. Use the [1c evidence map](assurance/1c/gate.md) to reconcile the current hosted result and TODO.md. Confirm the approved evaluation scope in ADR-001 before starting new target checks. See TODO.md for the latest checkpoint. Keep approval and governance work visible until verified. Stay within the authorized synthetic scope.
3. Record evidence and limitations in TODO.md and the verification record. Check the diff and upstream history. Push each significant verified checkpoint to main without force. Verify the remote SHA and the matching GitHub Actions run. If direct writes are unavailable, preserve the changes and report the exact permission or branch requirement.
4. Use hosted Core assurance for rootless Docker, PostgreSQL, directory, isolation and Chrome checks. A successful cloud workspace check alone cannot close a gate.

## Setup verification

A disposable Debian Linux workspace starting with Node 22.22.0 and npm 10.9.9 selected Node 26.15.1 and npm 11.21.3. Compilation and the web build passed. Vitest passed 40 cases and skipped the five database cases. CSS specificity and client directive warnings remain. Minimal images without libatomic.so.1 need libatomic1. This exercise did not test the user's ChatGPT connection or cloud GitHub write permissions.

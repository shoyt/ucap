# Local development environment

Use the project root for the following checks. This guide covers prerequisites for milestone 1a. Run the [installation and assessment guide](../README.md) after these checks pass.

## Windows tools

Install Git for Windows, GitHub CLI and [Node.js 26 LTS](https://nodejs.org/en/download/archive/v26.15.1). Match [.node-version](../.node-version). Restart an existing terminal or IDE after installing tools so it inherits the new PATH.

```powershell
git --version
gh --version
gh auth status --hostname github.com --json hosts --jq '.hosts[].[] | {login, active, state}'
git status --short --branch
git remote -v
node --version
npm.cmd --version
npm.cmd ping
```

If the IDE selects its bundled Node runtime, select the system Node interpreter for this project. To use it for just the current PowerShell session, run the following command. Use `npm.cmd` so Windows script execution policy can remain unchanged.

```powershell
$env:Path = "$env:ProgramFiles\nodejs;$env:Path"
if ((node --version) -ne ('v' + (Get-Content .node-version))) { throw 'Unexpected Node.js version' }
```

For first-time login, run `gh auth login --hostname github.com --git-protocol https --web --clipboard` and approve the intended account in the browser. Keep one-time codes and tokens out of chat, logs and Git. Check repository access and existing branch history before pushing. External pushes require owner authorization.

## Linux containers on Windows

Docker runs inside [WSL 2](https://learn.microsoft.com/en-us/windows/wsl/install) as the regular Ubuntu user. Use these PowerShell commands from the project root. The first run may download the pinned PostgreSQL image.

```powershell
wsl --list --verbose
wsl -d Ubuntu-24.04 --exec id
wsl -d Ubuntu-24.04 --exec bash scripts/check-local-env.sh
```

The [environment check](../scripts/check-local-env.sh) uses a random Compose project name, a private volume and a non-root PostgreSQL process with only a local Unix socket. It checks the effective cgroup limits, seccomp, dropped capabilities and privilege restrictions. It rejects trust authentication rules, commits a test row, replaces the container, verifies the row and removes the test service and volume. It performs no application migrations. There is no persistent PostgreSQL service on Windows.

### Reproducing this setup

1. Install Ubuntu 24.04 LTS with `wsl --install -d Ubuntu-24.04`. Restart Windows if prompted. Confirm the distribution uses WSL version 2, systemd and a non-root default user.
2. As the Ubuntu administrator, follow [Docker's Ubuntu apt instructions](https://docs.docker.com/engine/install/ubuntu/#install-using-the-apt-repository) for Engine, CLI, containerd, Buildx and Compose. Include `docker-ce-rootless-extras`, `uidmap`, `dbus-user-session`, `apparmor` and `slirp4netns`. Verify at least 65,536 subordinate UIDs and GIDs for the regular user.
3. In a new dedicated distro with no other Docker workloads, disable the system daemons with `systemctl disable --now docker.service docker.socket containerd.service`. Enable user services with `loginctl enable-linger <username>`. Keep the user out of the Docker group.
4. Follow [Docker's cgroup delegation instructions](https://docs.docker.com/engine/security/rootless/tips/#limiting-resources). This host scopes the systemd drop-in to `user@1000.service.d/ucap-delegate.conf` for the regular user, with `Delegate=cpu cpuset io memory pids` in the Service section. Use the actual UID on other hosts. Reload systemd before starting Docker.
5. In the regular user's Ubuntu shell, run [`dockerd-rootless-setuptool.sh install`](https://docs.docker.com/engine/security/rootless/) and verify `docker context show` prints `rootless`. Run Docker as this user without sudo. Check `systemctl --user status docker` if startup fails.

The tested Ubuntu setup uses an unprivileged account (UID 1000) with password login disabled and no sudo membership. Use `wsl -d Ubuntu-24.04 -u root` only for Ubuntu administration. No Windows Docker CLI is required.

### Environment verification on 2026-12-31

Windows 11 Pro 26H2, WSL 3.0.5.0, Ubuntu 24.04.5 LTS, 12 logical processors and approximately 15 GiB of RAM visible to Linux. Rootless Docker Engine 29.10.2 uses systemd and cgroup v2. Compose v5.8.1 and [PostgreSQL](https://www.postgresql.org/support/versioning/) 18.7 passed the command above. The repository had no commits. The tested script had SHA-256 `ff187761cbb7d545a5f74b60ee0cb38916a7c18fa91f14925df37b02fa2cb7b4`.

The check observed 0.5 CPU, 256 MiB memory, 64 processes and only the loopback interface. The recreated database returned the committed value 42. No test containers or volumes remained. In a separate probe, CPU pinning worked. The kernel exposes `io.max` but lacks `io.weight`. Do not rely on proportional block I/O weights. Disk quotas and actual throughput remain unverified.

This checks local tooling only. ADR-001 must separately document and verify assessment isolation and negative tests. Restrict assessments to known synthetic fixtures until the required safeguards pass. Target execution remains disabled.

# UCAP · Milestone 1a architecture

A modular monolith has two trusted runtime processes. PostgreSQL is the transaction, coordination and metadata store. Opaque encrypted objects live on private storage. The local deployment targets one Linux host with rootless Docker. The diagrams describe the intended 1a design. [Current status](../TODO.md) distinguishes tested paths from plans.

```mermaid
flowchart LR
  CLI[Authorized client] -->|loopback HTTP v1| API[NestJS API]
  Operator -->|local bootstrap| DB[(PostgreSQL)]
  API -->|API role| DB
  Worker[Trusted supervisor] -->|worker role| DB
  Worker --> Objects[(Private encrypted volume)]
  Objects -->|authorized read| API
  Keys[External versioned keys] --> API
  Keys --> Worker
  Worker -->|bounded work| Launcher[Trusted local launcher]
  Launcher -->|read-only snapshot| Sandbox[Disposable offline evaluator]
  Sandbox -->|bounded observations| Launcher
```

Only the API accepts client connections. An internal Docker network carries database traffic. Schema migration, first administrator creation and provisioning run locally with separate privileges. Runtime processes cannot perform DDL. No public database port, Docker socket in a service, remote target execution, web console or external AI integration. A Linux operator controlling the runtime remains trusted. See [threat model](security/threat-model.md).

```mermaid
erDiagram
  ORGANIZATION ||--o{ USER : contains
  ORGANIZATION ||--o{ ASSET : owns
  ASSET ||--o{ SNAPSHOT : versions
  SNAPSHOT ||--o{ ASSESSMENT : identifies
  PROFILE ||--o{ ASSESSMENT : governs
  PROFILE }o--o{ CONTROL : selects
  ASSESSMENT ||--|| JOB : schedules
  ASSESSMENT ||--o{ FINDING : produces
  FINDING }o--o{ EVIDENCE : cites
  EVIDENCE ||--|| OBJECT : references
```

Transport code owns HTTP contracts, domain packages own invariants, and processes depend on packages. The core package contains common PostgreSQL and runtime configuration. Keep untrusted parsers out of the dependency graph of both services.

## Baseline and open decisions

System Node 26.15.1, npm 11.21.3 and PostgreSQL 18.7 are the local baseline. Exact direct dependency metadata and a strict peer/engine dry run were checked before workspace creation. The API uses NestJS 12, JSON Schema validation with Ajv and a checked OpenAPI document. TypeScript, Vitest and Biome support compilation, functional tests and static checks. UI dependencies remain deferred to 1b. Preserve the starter package license metadata with private publishing disabled pending owner review of any release.

Open work includes qualification of the sandbox on each host, control source and license verification before import, evidence recovery and key custody tests, and empirical limits. Until qualified, use synthetic inputs only. No production credentials or confidential material. See decisions [001](decisions/001-isolation.md), [002](decisions/002-evidence.md) and [003](decisions/003-jobs-scoring.md).

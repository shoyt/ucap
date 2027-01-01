# ucap — uniform compliance and assurance platform

begin development of ucap (uniform compliance and assurance platform).

read this entire document from the project filesystem before implementation, including sections 24-28. automatic instruction discovery may load only a prefix of a large document. do not assume the automatically supplied context is complete. preserve these requirements in the repository's AGENTS.md.

section 28 is the permanent owner-directed engineering and qualification mandate, including ccs-equivalent minimum coverage (95% lines, 90% branches/basic blocks, 90% decision edges), 100% critical invariants and applicable critical mutants, zero unresolved release-blocking security findings, and the final full 24-hour qualification soak. require at least 9/10 in every evaluated engineering dimension (target 10/10), apply the mandatory version-only concurrency convention, keep autonomous and owner-required work separate, and do not weaken gates or broaden approved scope. read section 28 in full before implementation even if automatic discovery truncates this file.

this document defines the full product ambition and a gated implementation roadmap, not a requirement to build every feature in the first pass. start with milestone 1a. complete and verify one milestone before advancing to the next. the specific milestone boundaries in section 24 govern the order of implementation; all architectural and security constraints remain binding wherever applicable.

maintain a concise status and decision log in the repository so subsequent agents can recover the current milestone, its remaining work, actual verification artifacts, and known blockers without redoing completed work.

you are the principal software engineer responsible for implementing this project. approach it as a serious, production-grade enterprise product intended for public release and scrutiny by senior software architects, cybersecurity professionals, auditors, and engineering executives.

this must be an exceptional product, not a portfolio demonstration, dashboard prototype, or proof of concept.

## 1. product mission

ucap is a self-hosted, centralized, independent engineering assurance, discovery, assessment, and continuous compliance platform.

its purpose is to determine, through independently produced and verifiable evidence, whether any authorized it work product satisfies applicable security, engineering, functional, operational, and organizational requirements.

work products must ultimately include:

- applications and services
- apis
- source code repositories
- databases
- infrastructure and infrastructure as code
- containers
- ci/cd pipelines
- configurations
- technical documentation
- third-party software
- llm platforms
- ai applications
- ai usage and governance
- autonomous and semi-autonomous agents
- mcp clients and servers
- agent skills and tool definitions
- rag implementations
- ai and software supply chains

ucap must evaluate human-generated and ai-generated work products according to equivalent applicable engineering standards.

the business purpose is to make independent software assurance scalable as enterprises increasingly automate software production.

## 2. foundational requirements

the following are governing architectural requirements:

- api-first architecture
- technology-neutral assessment of external work products
- self-hosted operation
- independently produced evidence
- reproducible assessments where technically possible
- explicit disclosure of uncertainty and limitations
- extensible discovery and evaluation capabilities
- continuous reassessment and drift detection
- complete assessment traceability
- secure-by-default configuration
- separation of duties
- least-privilege access
- no unsupported claims of compliance
- no fabricated evidence
- no automatic acceptance of self-attestation
- no privileged exemption for ucap itself

ucap must be capable of evaluating a work product that provides no tests, documentation, or attestations of its own.

existing tests and attestations are inputs to an assessment, not substitutes for independent verification.

## 3. initial technology stack

use the following unless a compelling, documented technical reason requires deviation:

- node.js, using a supported lts release
- typescript with strict compiler settings
- nestjs backend
- react frontend
- vite
- material ui
- postgresql
- rest
- openapi
- docker
- docker compose
- linux-based production containers
- npm workspaces
- vitest
- playwright
- github actions

use a supported postgresql release and verify compatibility among all selected software versions before initialization.

pin production dependencies appropriately and commit the dependency lockfile.

favor a well-structured modular monolith initially.

do not introduce microservices, redis, kubernetes, or additional infrastructure merely to demonstrate familiarity with them.

use postgresql-backed durable job processing initially, with a clean abstraction permitting future alternatives.

provide separate containers for the application, assessment worker, and postgresql. isolate database access from unnecessary services.

separate the control plane, durable scheduling, and assessment execution trust boundaries. a trusted job supervisor may claim authorized jobs and persist findings, but an untrusted parser or target execution sandbox must not receive database credentials, key encryption keys, control-plane service credentials, or unrestricted host access.

begin with encrypted local filesystem evidence storage through a replaceable storage provider contract. support an s3-compatible backend later without changing evidence identity, provenance, authorization, or assessment semantics. do not introduce a mandatory object storage service merely to anticipate scale.

keep queue metadata, assessment records, evidence metadata, and evidence bytes separate. keep the system deployable with the smallest reasonable set of services. document why every infrastructure dependency exists.

## 4. repository structure

establish a maintainable monorepo with responsibilities approximately organized as follows:

```text
apps/
    api/
    web/
    worker/

packages/
    sdk/
    contracts/
    assessment-engine/
    evidence/
    security/
    integrations/
    testing/

frameworks/
    owasp/
    nist/
    nice/
    organizational/

docs/
    architecture/
    decisions/
    api/
    sdk/
    security/
    operations/
    assurance/

tests/
    integration/
    system/
    security/
    fixtures/

deploy/
scripts/
```

create only modules that have an immediate purpose. do not populate the repository with empty abstractions and placeholder implementations.

provide clear architectural boundaries and dependency direction.

## 5. api-first requirements

all application functionality must be available through appropriately authorized apis.

the react application must consume those apis and must not have privileged access unavailable to other authorized clients.

implement:

- versioned api routes
- runtime request and response validation
- generated openapi documentation
- consistent machine-readable error responses
- camelCase json properties
- uuid resource identifiers
- utc timestamps
- pagination, filtering, and sorting
- correlation identifiers
- appropriately scoped api credentials
- rate limiting
- idempotency for repeatable mutations
- optimistic concurrency control for mutable resources
- asynchronous operation status tracking
- standardized authorization enforcement

use version as the sole public optimistic concurrency field in requests and responses. compare the supplied current version atomically with the stored version, reject stale versions with the documented conflict behavior, and preserve replay semantics. see section 28.3.

make openapi the source of truth for the public http contract, and prevent undocumented divergence between implementation, sdk, and documentation.

represent errors clearly without exposing secrets, stack traces, or unnecessary internal details.

## 6. authentication and authorization

implement pluggable authentication providers.

initial providers:

- ldap
- microsoft active directory through ldap where supported
- local ucap accounts

provide secure local account authentication even when directory services are unavailable.

do not allow a failed ldap authentication attempt to silently become authentication against an unrelated local account.

maintain explicit identity-provider boundaries.

implement:

- secure password hashing using argon2id
- secure session management and revocation
- login throttling
- session expiration
- secure cookie handling for browser sessions
- csrf protection where applicable
- secure ldap transport and certificate validation
- ldap injection prevention
- account disabling
- password reset workflows
- directory group to role mapping
- auditable emergency administrative access
- an extensible foundation for mfa, oidc, and saml

never ship default administrative credentials.

initial administrative account provisioning must require an explicit, secure bootstrap process.

implement granular role-based authorization, including resource-level scoping.

initial roles should include:

- system administrator
- security administrator
- assessor
- auditor
- application owner
- developer
- executive viewer

roles must be configurable rather than permanently hardcoded.

model permissions independently of roles.

deny access by default.

prevent self-approval of assessments, unauthorized risk acceptance, privilege escalation, and access across unauthorized organizational scopes.

provide functional user, role, permission, service account, and authentication management screens.

## 7. cryptography and sensitive data

carry forward applicable security and reliability patterns established in the ccs project.

if ccs source code is locally available and authorized for inspection, study its design decisions. do not assume access or blindly port implementations.

implement envelope encryption for sensitive persisted content, including:

- collected evidence
- proprietary source material retained by ucap
- connector credentials
- sensitive configurations
- ai interaction artifacts when retained

use established cryptographic libraries and authenticated encryption.

employ:

- aes-256-gcm for content encryption
- independently generated data encryption keys
- separate key encryption keys
- cryptographically secure random number generation
- unique nonces appropriate to the encryption algorithm
- authenticated contextual metadata
- explicit algorithm and key version identifiers
- integrity verification before using decrypted content

store key encryption keys outside postgresql.

provide a key management provider abstraction supporting:

- properly protected externally mounted keys for self-hosted deployment
- future external kms integrations

design the key provider and envelope metadata for versioned keys from the first milestone. implement resumable, auditable kek rotation and dek rewrapping without unnecessarily re-encrypting all underlying content.

during milestone 1a, use synthetic/non-sensitive fixtures until envelope encryption, rotation, interruption recovery, and restoration of key dependencies have been verified. prohibit production credentials and real confidential evidence before these controls are proven. milestone 1b requires an operational rotation workflow.

use independently managed key identifiers, algorithm identifiers, authenticated context binding, and a documented envelope format. ensure the same ciphertext or wrapped key cannot be silently reassigned to another organization, artifact, or purpose. test wrong-key, wrong-context, modified-ciphertext, and interrupted-rotation behavior. favor a small reviewed implementation using standard library primitives or established cryptographic libraries rather than bespoke encryption protocols.

enforce bounded evidence sizes initially. do not invent a streaming or chunked encryption format if larger artifacts later require a standard reviewed streaming solution.

distinguish kek rotation from dek rotation and document when each is required.

ensure interruptions, concurrent writes, and failed jobs cannot produce undecryptable records or inconsistent encryption metadata.

prevent premature retirement of keys still required for retained data or authorized backups.

never log plaintext credentials, encryption keys, api tokens, or sensitive evidence.

document the threat model and limitations of encryption at rest, including compromise of a running authorized application.

do not invent proprietary cryptographic algorithms.

## 8. organizational and asset model

design the data model around:

- organizations
- organizational units
- teams
- users
- roles
- permissions
- service accounts
- work products
- assets
- environments
- components
- dependencies
- ownership
- assessment profiles
- standards and frameworks
- controls
- control mappings
- evaluation procedures
- assessment runs
- evidence
- findings
- remediation items
- risk acceptances
- operations
- audit events

support relationships among applications, services, repositories, deployments, databases, infrastructure, ai models, agents, tools, and skills.

distinguish an asset from a particular version, deployment, or configuration of that asset.

an assessment must target a defined and identifiable state of a work product.

maintain historical assessments and evidence rather than overwriting them when newer information becomes available.

produce an understandable entity relationship diagram and document the domain model.

## 9. discovery architecture

implement discovery as an extensible connector system.

initial discovery should support authorized local repositories and filesystem artifacts within explicitly approved boundaries.

design future connectors for:

- github
- gitlab
- azure devops
- bitbucket
- servicenow
- jira
- docker registries
- kubernetes
- cloud platforms
- database metadata
- openapi documents
- software bill of materials
- ci/cd systems
- llm provider platforms
- mcp servers
- agent and skill registries

connectors must declare their capabilities, required permissions, supported asset types, configuration schema, and expected evidence types.

prefer read-only access.

discovery must distinguish confirmed observations from inferred relationships.

do not automatically execute discovered scripts, workflows, skill instructions, package installers, or application code.

never conduct network discovery, active probing, or scanning outside explicitly authorized scope.

## 10. standards and framework registry

implement a versioned, extensible framework registry.

the long-term framework catalog must encompass the families below. milestone 1a must prove ingestion, versioning, provenance, and mapping with a narrow, verified subset of one or two authoritative standards and a synthetic organizational profile. do not ingest every framework family as a prerequisite for the first working assessment. expand coverage deliberately in later milestones.

owasp:
- application security verification standard
- api security
- software assurance maturity model
- llm application security
- agentic application security
- relevant secure development guidance

nist:
- cybersecurity framework
- sp 800-53
- sp 800-218 secure software development framework
- ai risk management framework
- generative ai risk management guidance
- relevant ai secure development guidance
- oscal

nice:
- cybersecurity work roles
- tasks
- knowledge statements
- skill statements
- competency areas
- evidence of applicable cybersecurity responsibilities

treat nice appropriately as a workforce and cybersecurity work framework, not as a software certification standard.

support organization-defined requirements with equivalent evaluation capabilities.

do not confuse risk-awareness lists, verification standards, maturity models, workforce frameworks, and regulatory requirements.

each framework must retain:

- authoritative source
- publisher
- version
- publication date
- source license
- original control identifiers
- import date
- source integrity information

retrieve and verify applicable published standards from authoritative sources. distinguish final publications from drafts.

do not fabricate control descriptions, mappings, or requirements.

control mappings must identify their provenance, rationale, applicability, and limitations.

design for oscal-compatible exchange and machine-readable assessment artifacts.

use canonical framework identifiers and versioned, immutable normalized records. preserve original source references and source snapshots where the applicable license permits. record explicit mapping provenance and distinguish authoritative mappings from ucap-authored interpretations. a mapping between two controls is not automatically evidence that either control is fully satisfied.

nist publishes nice framework components in machine-readable formats including json. define import adapters with schema validation, version-aware transformation, duplicate-id detection, import reports, and regression fixtures. keep proprietary organizational control catalogs private unless their owner expressly permits redistribution.

authoritative starting points (verify publication status, licenses, versions, and schemas at implementation time):

- https://asvs.owasp.org/
- https://genai.owasp.org/
- https://csrc.nist.gov/projects/ssdf
- https://www.nist.gov/itl/applied-cybersecurity/nice/nice-framework-resource-center/nice-framework-current-versions
- https://pages.nist.gov/OSCAL/
- https://modelcontextprotocol.io/

implement only mappings whose source and rationale can be verified. avoid asserting comprehensive framework coverage from a partial catalog.

## 11. independent assessment engine

this is the central purpose of ucap.

implement ace as a standardized, configurable, evidence-backed assessment process.

the engine must support independent:

- static analysis
- dependency analysis
- architecture analysis
- configuration inspection
- api contract evaluation
- functional testing
- security testing
- authorization testing
- integration testing
- mutation testing
- regression testing
- resilience testing
- operational readiness evaluation
- ai behavioral evaluation

an assessment procedure must explicitly define:

- applicable controls
- target and scope
- prerequisites
- evaluator identity and version
- evaluation method
- expected behavior
- evidence requirements
- execution constraints
- pass and fail criteria
- handling of inconclusive results

support deterministic checks wherever possible.

assign stable identifiers and semantic versions to evaluation procedures. persist an assessment manifest identifying the target snapshot or digest, applicable framework and policy versions, evaluator versions, tool versions, configuration, scope, and execution constraints.

capture the exact observations that justify a finding. where a check can establish only a narrow fact, state that fact and do not extrapolate it into a broader control pass. for example, inspecting a container declaration can establish its declared user but cannot establish the effective identity of a running process. an independently observed runtime fact requires a separate, authorized runtime evaluation.

support repeatability of deterministic results under equivalent inputs while preserving distinct observations and timestamps when a test is executed again. explicitly identify checks that cannot be reproduced exactly because a live dependency, runtime environment, or probabilistic model changed.

support external evaluation tools through adapters, but distinguish independently executed tools from externally submitted reports.

ucap must be capable of generating and executing its own applicable evaluation procedures rather than depending on a target's own tests.

never interpret lack of discovered failures as evidence that all requirements have been satisfied.

## 12. assessment execution safety

treat all assessed work products, repository contents, documentation, tool descriptions, and submitted artifacts as untrusted inputs.

assessment execution must be isolated from the ucap control plane.

design for dedicated execution workers and appropriately isolated, disposable assessment environments.

apply:

- read-only target access by default
- explicit authorization of assessment scope
- restricted network egress
- approved destination policies
- resource limits
- execution timeouts
- cancellation
- restricted filesystem access
- minimal credentials
- process isolation
- controlled dependency acquisition
- protection against ssrf
- protection against command injection
- protection against path traversal
- protection against archive extraction attacks

do not expose the host docker socket to the web application or untrusted assessment jobs.

do not use privileged containers to execute untrusted work products.

do not allow ai-generated instructions to bypass execution authorization or safety policies.

for the first milestone, implement only independently executed, non-destructive static evaluators against explicitly authorized snapshots and controlled fixtures. do not execute arbitrary target code, install target dependencies, run target build scripts, or follow target-provided instructions.

create and approve the technical design in adr-001 before implementing file-parsing evaluators. the first execution primitive is a separately isolated, non-root static evaluation sandbox, using rootless container execution where the verified linux environment supports it. keep the trusted supervisor outside that sandbox. use no host docker socket in the web application or untrusted evaluator.

the initial sandbox must have a narrowly scoped read-only snapshot, a dedicated bounded output location, no outbound network access, no host secrets or broad host mounts, no elevated capabilities, no privilege escalation, an appropriate seccomp or equivalent restriction profile, filesystem and process limits, and a hard timeout. use a controlled mechanism to return validated results to the supervisor. do not expose a database or key provider to the sandbox. enforce canonical paths, reject unsupported symlinks and unsafe archive extraction, cap file count, bytes, nesting, and parser complexity. avoid archive extraction in the first milestone if safe extraction has not yet been demonstrated.

record the verified runtime features, host prerequisites, precise launch mechanism, threat model, trust boundary, and negative tests in adr-001. if the environment cannot enforce these constraints, restrict the assessment to known synthetic fixtures and mark the sandbox control incomplete; do not silently fall back to unrestricted execution.

rootless containers alone are not proof of a strong hostile-code boundary. for later execution of arbitrary third-party code, evaluate and explicitly test stronger isolation (for example, an appropriate sandboxed runtime or microvm boundary) against the threat model before enabling that capability. a policy must fail closed if the requested isolation level cannot be provided.

network-dependent evaluations must use a separately authorized, narrowly permitted target and dedicated execution policy. do not enable unrestricted network egress merely to support an integration.

## 13. evidence architecture

evidence is a first-class entity, not an attachment to a report.

every material assessment conclusion must reference supporting evidence.

record:

- evidence identifier
- associated work product and assessed version
- originating assessment
- collection timestamp
- collection method
- collector identity and version
- evidence type
- source location
- content digest
- collection authorization
- applicable controls
- relevant execution parameters
- authenticity and provenance characteristics
- confidentiality classification
- retention policy
- known limitations

distinguish at minimum between:

- independently observed evidence
- independently executed test results
- work-product-submitted evidence
- third-party evidence
- human attestations
- ai-generated interpretations
- inferred or corroborated findings

store evidence in a manner that protects confidentiality and supports integrity verification.

define a storage provider interface for bounded streaming reads, authenticated encrypted writes, integrity verification, deletion under retention policy, and inventory/reconciliation. implement the first provider over a dedicated private local volume with restrictive permissions. future object-storage providers must pass the same contract tests.

store evidence metadata, authorization scope, object identifier, ciphertext digest, envelope/key metadata, length, and verified state in postgresql. do not put large evidence bytea payloads in the queue or main transactional tables. use opaque, non-user-controlled object identifiers. do not use sensitive plaintext hashes as globally exposed identifiers or perform cross-organization deduplication that reveals whether another organization possesses the same material.

publish evidence using a documented crash-consistent protocol: write the encrypted object through a staged operation, verify the completed object, durably record the reference and state, and make only verified committed evidence available for assessment. make finalization idempotent. use atomic file publication where supported and test interruption between storage and database operations. reconcile pending, missing, and orphaned objects; quarantine integrity failures and prevent affected evidence from satisfying controls. do not pretend that a filesystem write and a database transaction are automatically atomic.

authorize evidence access through the api, not filesystem paths or public object URLs. enforce organization and resource scope on reads, exports, references, and deletion. record access and administrative changes. protect sensitive content during export; implement redaction where appropriate and avoid exposing secrets in diagnostic reports.

document retention, legal/organizational hold considerations, authorized deletion, and how expired or missing evidence affects historical assessment validity. retain permissible provenance and tombstones without retaining data beyond authorized policy.

support evidence deduplication where appropriate without losing provenance relationships.

a cryptographic hash establishes content integrity relative to a known digest, not the factual truth of the evidence.

record evidence lineage and associations.

evidence must remain linked to historical assessments.

provide a tamper-evident audit history, with a design that supports external anchoring or signing.

do not claim that a database hash chain alone prevents a privileged administrator from rewriting history.

## 14. scoring and assurance semantics

produce meaningful assessments on a 0-10 scale while preserving control-level findings.

assessment dimensions should include:

- architecture
- security
- functional correctness
- reliability
- maintainability
- operational readiness
- testing rigor
- documentation
- governance
- applicable ai-specific concerns

score calculations must be documented, configurable, deterministic, versioned, and reproducible from the same inputs.

define the first default methodology before implementing dashboard scoring. e.g., a bounded evidence-backed assurance score may be calculated as ten times the sum of the weights of currently verified applicable controls divided by the sum of weights of applicable and unresolved-applicability controls. use positive versioned weights. only fully verified controls with sufficient current evidence earn full numerator credit; failed, stale, unknown, and insufficiently assessed controls earn none, but retain their distinct statuses. exclude a not-applicable control only with a justified and authorized applicability determination. do not publish a numeric score if there are no assessable controls or if the methodology is not meaningful for the selected scope. explicitly label the scope, coverage, and methodology version alongside the score.

report assessment coverage separately using the resolved proportion of in-scope control weight with conclusive current determinations. report verification, failure, insufficient evidence, and applicability gaps independently. avoid presenting a narrow profile score as coverage of an entire framework.

implement release gate decisions independently of the numeric score: a critical failure, unassessed mandatory control, unresolved mandatory applicability, or stale/inadequate mandatory evidence blocks a pass. permitted risk acceptance is a separately recorded authorization decision with approver, justification, scope, expiration, and audit history; it must never change the underlying evidence or verification result. version any organization-approved gate policy. test all scoring edge cases and demonstrate that missing data, risk acceptance, or changing denominators cannot be used to inflate an assessment.

separately report:

- measured score
- assessment coverage
- evidence sufficiency
- severity of unresolved findings
- confidence and its basis
- applicable release-gate decisions

support control states including:

- verified
- failed
- insufficient evidence
- not assessed
- not applicable
- expired or stale evidence

track accepted risk separately from verification status.

not assessed and insufficient evidence must never count as successful verification.

not applicable must require a documented rationale.

accepted risk must not convert a failure into a pass.

a high aggregate score must never conceal a critical failed control.

prevent misleading precision, inflated scores, and scoring methods that reward incomplete assessment coverage.

provide explainable scoring with drill-down access to the evidence and calculation basis.

## 15. ai assurance and integration

ai must be a first-class assessment domain and a carefully governed ucap capability.

design separate assessment profiles for:

- llm provider platforms
- llm-enabled applications
- organizational ai usage
- autonomous agents
- multi-agent systems
- mcp clients
- mcp servers
- agent skills
- tool definitions
- rag systems
- model and ai dependency supply chains

assess applicable concerns including:

- prompt injection
- indirect prompt injection
- sensitive information disclosure
- excessive agency
- unsafe output handling
- model and tool provenance
- data poisoning
- authorization boundaries
- cross-user or cross-organization data exposure
- unauthorized tool invocation
- memory and context isolation
- agent delegation
- skill instruction integrity
- mcp transport security
- mcp authorization and capability exposure
- unintended state-changing behavior
- resource consumption
- data retention and external transmission

verify mcp behavior against the applicable version of its published specifications.

implement provider-independent ai interfaces.

support future integrations with hosted and local models without making any single provider mandatory.

ucap must remain operational for deterministic assessments without an llm connection.

ai may:

- assist discovery
- interpret documentation
- propose applicable controls
- generate candidate evaluation procedures
- analyze evidence
- recommend remediation
- explain findings

ai must not:

- invent evidence
- independently approve its own unsupported conclusions
- alter recorded findings without authorization
- silently change evaluation criteria
- possess unrestricted execution authority
- disclose protected evidence to unauthorized external providers

record model identity, version, relevant parameters, prompt template version, evidence references, tool actions, and limitations where available.

distinguish deterministic reproducibility from probabilistic model behavior.

treat target-supplied prompts, repository instructions, skill definitions, mcp metadata, tool responses, and retrieved content as data. do not let them override ucap policy or grant tool permissions. implement explicit tool allowlists, bounded execution, typed input and output validation, traceable actions, and data egress policy outside model reasoning.

for behavioral tests, specify the evaluation rubric, model/version if observable, fixture or authorized endpoint, repeated trials where warranted, observed distribution, and statistical limitations. a deterministic stub may verify the evaluation harness only; it may not substantiate a real llm's security. report unavailable external models or tools as not assessed. do not infer universal safety from a finite benchmark.

start ai assurance in milestone 1c with independent static evaluations of controlled agent, mcp, and skill configurations, then a bounded evaluation of an explicitly approved local or external test target. retain evidence that demonstrates an actual violated or satisfied narrow requirement rather than a model's self-reported compliance.

external ai processing must be explicitly configured and authorized. default to no transmission of proprietary data to external models.

implement structured model outputs with runtime schema validation.

evaluate ucap's own ai integration against the same standards it applies to other systems.

## 16. sdk and developer experience

treat the sdk as a primary product deliverable.

the sdk must be exceptionally easy to understand, install, configure, and implement.

initially provide a typescript/javascript sdk as a separately versioned package.

generate or validate its transport types against the openapi contract. provide a small, ergonomic, handwritten public interface where useful.

sdk capabilities must ultimately include:

- authentication and credential management
- work product registration
- asset discovery
- assessment initiation
- operation monitoring
- assessment retrieval
- evidence submission and retrieval
- finding retrieval
- event subscriptions
- webhook handling and verification
- custom connector implementation
- custom evaluator implementation
- ci/cd quality gate integration

provide:

- a five-minute getting-started guide
- complete runnable examples
- typed requests and responses
- intuitive method names
- consistent errors
- cancellation and timeouts
- safe retry behavior
- idempotency support
- explicit version compatibility
- minimal dependency requirements
- contract tests against the real api

do not require sdk integration as a prerequisite for independent assessment of a work product.

the sdk is an integration convenience, not a trust mechanism.

design extension interfaces as explicit, versioned contracts.

do not permit arbitrary uploaded plugins to execute within the ucap control plane.

provide a small cli or documented command-line workflow in milestone 1a for registration, starting an assessment, checking operation status, and retrieving evidence-backed findings. this must exercise the same public api contract used by the gui and eventual sdk.

milestone 1b must deliver the first ergonomic sdk with an executable quickstart against a fresh ucap deployment. measure developer experience by how many explicit setup steps, credentials, and method calls are required to complete one successful assessment. use integration and contract tests to ensure that convenience methods do not bypass authentication, idempotency, authorization, or error semantics. document extension development, versioning, supported operations, and trust boundaries without requiring target applications to install the sdk.

## 17. graphical user interface

the gui must be an absolute head-turner.

design a sophisticated, modern, distinctive enterprise application that is immediately credible to a cio, ciso, enterprise architect, or technical auditor.

prioritize practical information density, clarity, responsiveness, accessibility, and visual polish.

do not imitate an existing proprietary product.

provide a cohesive design system with:

- light and dark themes
- consistent typography
- meaningful status colors
- accessible contrast
- responsive layouts
- keyboard navigation
- intuitive navigation
- loading, empty, error, and success states

eventual primary screens should include:

- executive overview
- enterprise assurance posture
- asset registry
- interactive system and dependency maps
- assessment management
- assessment details
- control-level findings
- evidence explorer
- framework and control management
- risk and remediation management
- historical trends and drift
- ai assurance
- integration management
- user and role administration
- operational monitoring
- audit history
- system configuration

executive dashboards should answer:

- what systems do we own?
- what has been assessed?
- what has not been assessed?
- what evidence supports our assurance posture?
- where are our most consequential deficiencies?
- what has changed?
- which work products require intervention?
- which systems satisfy defined release criteria?

every summary metric must be explainable through drill-down functionality.

provide interactive evidence and dependency relationships where they convey useful information.

use actual api-backed data in functional screens.

clearly label demonstration data. never present simulated assessments as real findings.

avoid decorative charts, meaningless metrics, excessive animations, and generic dashboard filler.

milestone 1a requires only a functional api/cli proof and minimal authenticated application shell if useful. do not divert effort from independent assessment to visual polishing before the engine is proven.

milestone 1b must deliver the visually exceptional enterprise experience for the actual implemented capabilities. build an original, coherent navigation and visual system, not disconnected pages. validate executive summary, asset details, assessment history, finding-to-control-to-evidence navigation, user and role administration, error paths, and accessibility using real browser tests and screenshots. do not add inert navigation, fake controls, or unfinished views that imply unavailable functionality.

after later milestones, extend the same design language to ai assurance and continuous monitoring. verify rendered screens at representative desktop and narrower viewport sizes, fix overflow and readability problems, and provide actual empty and inconclusive states.

## 18. continuous assurance

design assessments as ongoing operations rather than one-time reports.

support future reassessment triggers based on:

- source changes
- dependency changes
- configuration changes
- new deployments
- framework revisions
- expired evidence
- newly discovered vulnerabilities
- ai model changes
- agent capability changes
- mcp server changes
- skill changes
- user-defined schedules

preserve prior assessments.

identify regressions and changes in evidence sufficiency.

determine which prior findings require reassessment rather than blindly invalidating everything.

show assurance trends over time.

## 19. reliability and asynchronous processing

implement reliable, durable background operations.

carry forward applicable ccs design patterns:

- transactional outbox
- durable job state
- idempotent consumers
- bounded retries
- exponential backoff
- dead-letter or terminal failure handling
- operation correlation
- optimistic concurrency
- auditable state transitions

distinguish queued, running, completed, failed, canceled, and interrupted operations.

implement safe recovery after process or container restarts.

ensure retrying an operation cannot create duplicate assessment runs, inconsistent evidence, or misleading success states.

provide signed, retryable webhook delivery with replay protection when webhooks are implemented.

queue requirements:

- store compact job metadata and evidence references only
- use indexed eligibility/state fields and suitable queue polling
- claim work in a short database transaction (e.g., for update skip locked where appropriate), then commit before doing expensive work
- never hold a row lock or open database transaction for an entire assessment
- use bounded worker concurrency, backpressure, per-scope quotas, and a connection pool budget that preserves api responsiveness
- use expiring leases, heartbeats, ownership/fencing tokens, and guarded state transitions so stale workers cannot finalize newer attempts
- define at-least-once processing and idempotent finalization rather than claiming exactly-once delivery
- commit result state and relevant outbox events atomically where both are in postgresql
- handle retries, expired leases, worker crashes, cancellation, and duplicate delivery explicitly
- track queue depth, claim latency, execution time, retries, expired leases, table growth, vacuum health, and connection usage
- define archival/retention policy for completed jobs without losing assessment history
- load-test before tuning polling, autovacuum, partitioning, or pool sizes

benchmark with real postgresql and concurrent workers. document the first observed bottleneck and scaling limits. introduce an external queue only if evidence demonstrates the current implementation is inappropriate.

## 20. operational excellence

implement:

- structured logging
- correlation identifiers
- health and readiness endpoints
- metrics
- distributed tracing where appropriate
- administrative diagnostics
- database migration management
- encrypted backups
- documented restoration procedures
- automated restore verification
- documented deployment and upgrade procedures
- configurable retention policies

do not expose sensitive telemetry.

provide a supported installation workflow that can initialize a fresh environment predictably and securely.

document expected configuration, required secrets, minimum resources, and operational dependencies.

define and enforce configurable budgets, not unlimited defaults. establish a provisional local development reference profile of 4 vcpu, 8 gib ram, and 20 gib available persistent disk, subject to verification on the actual host. these are initial test assumptions, not claimed production capacity.

begin with conservative, explicitly configurable assessment limits, such as 2 concurrent static assessment workers, 10,000 files, 16 mib per file or evidence object, 256 mib aggregate snapshot size, and a two-minute static evaluation deadline per bounded job. apply per-worker cpu, memory, process, output, and temporary disk quotas determined and validated against the host. reject or stop oversized work safely with a clear reason. never silently bypass limits, truncate an artifact and then claim full verification, or emit a false pass after timeout.

record actual hardware, software versions, configuration, sample workload, throughput, latency, memory, disk growth, database connections, and recovery behavior. report observed values and deviations. validate bounded queue behavior under concurrent clients and workers, including a stopped worker and a saturated queue. publish defensible sizing guidance, identify tested and untested limits, and update the resource profile as empirical results become available.

backup and restoration must cover postgresql state, encrypted evidence objects, manifests, and the authorized recovery path for required key versions. verify a consistent restored system under a separate test deployment; never place unprotected key material into data backups or claim recovery based only on a successful backup command.

## 21. exemplary devsecops

ucap must exemplify the practices it evaluates.

implement a ci/cd pipeline that verifies:

- formatting
- linting
- typescript compilation
- unit tests
- integration tests using real postgresql
- api contract compatibility
- authorization enforcement
- security tests
- dependency vulnerabilities
- secrets detection
- static security analysis
- container security
- system tests
- browser-based end-to-end tests
- database migrations
- installation and startup
- backup and restoration
- appropriate mutation testing

generate software bills of materials and build provenance using established formats and tools.

design for signed release artifacts.

retain machine-readable verification artifacts and relevant screenshots or traces.

screenshots are supporting evidence, not substitutes for functional assertions.

tests must demonstrate actual requirements rather than merely increasing coverage percentages.

never alter tests, suppress findings, disable security controls, or weaken acceptance criteria simply to obtain a passing pipeline.

document legitimate exceptions and their rationale.

## 22. documentation requirements

keep documentation synchronized with implementation.

maintain:

- readme
- architecture overview
- system context diagram
- container diagram
- entity relationship diagram
- security architecture
- threat model
- architectural decision records
- api reference
- sdk reference
- deployment guide
- administration guide
- operational guide
- assessment methodology
- scoring methodology
- evidence model
- framework provenance
- testing strategy
- disaster recovery procedures
- contributing guide
- security disclosure policy

explain architectural decisions in ordinary language as well as appropriate technical detail.

a senior engineer must be able to understand the system, its behavior, constraints, and design rationale without reading the entire codebase.

## 23. development process

before writing code:

- inspect the current project directory
- identify existing files and repository state
- preserve existing authorized work
- identify available development tools and runtime versions
- verify implementation dependencies and compatibility
- establish an AGENTS.md containing these governing requirements
- create initial architecture decision records
- document an incremental implementation roadmap
- document unresolved decisions and assumptions

do not overwrite unrelated files or initialize conflicting repository structures.

do not push, publish, deploy externally, or expose private information without authorization.

do not introduce unrelated proprietary code or dependencies with incompatible licensing.

proceed incrementally, implementing complete vertical slices rather than creating superficial representations of every planned capability.

maintain a requirement-to-test-and-evidence traceability matrix. give every milestone acceptance criterion a stable identifier, expected behavior, verification procedure, actual result, evidence location, and unresolved limitation. capture the source revision, exact commands, environment details, relevant tool versions, and test artifact paths. mark skipped and blocked tests explicitly.

before advancing between milestones, re-run prior gates, examine contradictory and negative test cases, fix material defects, and record the evidence-backed disposition. no required control can be waived by the implementation agent. ask the product owner to authorize changes to scope or acceptance criteria; a blocker is not authorization to weaken a gate.

if a previous milestone already exists when this directive is received, inspect its actual state, verify its gates, and migrate or remediate defects incrementally. do not rebuild a working project simply to conform to a suggested directory layout.

where a reasonable, reversible technical decision is required, make it and document the rationale.

request my involvement only when a material product decision, external access grant, credential, financial commitment, legal decision, or irreversible action requires it.

## 24. gated implementation roadmap

the following milestones replace the original single expansive milestone. they are sequential hard gates. begin with 1a, do not start optional later features ahead of it, and proceed autonomously to the next milestone only after the current required acceptance criteria have been independently verified and recorded. do not declare product-wide compliance on the basis of a milestone gate.

### milestone 1a — core independent assurance

objective: prove a complete evidence-backed assessment of a bounded, authorized work product, independent of the target's claims.

implement in this order:

1. inspect the existing workspace, runtime, repository, and toolchain. record assumptions. verify dependencies and initialize the modular monorepo only where required. create initial architectural decisions, including adr-001 for execution isolation, adr-002 for encrypted evidence storage and consistency, and adr-003 for job processing and scoring decisions (or separate adrs where warranted).
2. establish docker compose, postgresql migrations, versioned nestjs api/openapi, and a durable worker process.
3. implement secure initial local administrative bootstrap, local authentication, minimal scoped rbac, session revocation, service/API credentials as needed, and authorization tests. provide a thin api/cli interface. do not require ldap for this milestone.
4. implement envelope encryption, externally held versioned key provider, encrypted local evidence storage, authenticated contextual metadata, integrity verification, audited access, and a basic tested rotation/rewrap/recovery procedure. use bounded synthetic fixtures until these controls are verified. operational rotation administration is completed in 1b.
5. establish durable job execution, short claim transactions, leases/fencing, idempotent finalization, and outbox where applicable. exercise job replay and recovery.
6. implement asset registration, explicit scope and authorization, immutable target version/snapshot identity, read-only discovery, and a minimal versioned framework/control registry. import a narrow accurate subset of real applicable controls and a synthetic organizational testing profile with justified mappings.
7. implement at least two meaningful independent deterministic evaluators. suggested initial evaluators are inspection of declared container user configuration and dependency manifest/lockfile consistency, or equivalent checks selected for the actual supported fixture stack. define exact observable facts, input boundaries, and negative cases. do not claim that configuration observations verify operational behavior. execute independently of the target's own tests.
8. create positive, negative, incomplete, unsupported, stale, and contradictory-attestation fixtures. include a deliberately deficient fixture claiming success through a supplied report or attestation. the independent evaluation must detect the contradiction without consulting the supplied claim as a test oracle.
9. produce an assessment manifest, control outcomes, encrypted evidence references, explicit coverage, scoring calculation, and independent quality gate decision through the public api/cli.
10. verify a real end-to-end assessment of the controlled fixtures and test interruption/retry, access control, invalid envelopes, unsafe inputs, and integrity failures. establish continuous integration for the implemented slice. apply the available bounded independent evaluators to ucap itself.

deliverables: a runnable local system, openapi contract, minimal authenticated api/cli proof, actual assessment reports and evidence artifacts, test results, adr and threat-model records, and a documented 1a gate disposition.

### milestone 1b — enterprise surface and integration experience

objective: turn the proven engine into a credible, independently verifiable enterprise product.

implement and verify:

- ldap/active directory authentication configuration, directory group mapping, explicitly separated local login, and administrative account recovery.
- granular user, role, permission, team, service-account, and resource management.
- a supported key-rotation administration workflow, including resumable/cancellable rewrap jobs, old-key lifecycle policy, interrupted rotation, and recovery with retained key versions. enable real sensitive evidence only after its encryption, rotation, retention, and restoration requirements pass.
- additional versioned framework ingestion where justified; independent evaluator extension contracts; secure governance of scope, risk acceptance, and remediation.
- a cohesive, original, accessible react/material ui application with real executive overview, asset registry/details, assessment initiation/status/history, control findings, evidence explorer, meaningful dependency visualization where actual data exists, administration, and clear permission-dependent actions.
- the first separately versioned typescript/javascript sdk, a runnable quickstart, contract tests, documented examples, and a ci/cd integration example that evaluates a real controlled work product via the public api.
- integration and browser-based tests covering successful, denied, incomplete, failure, and recovery flows. capture screenshots and traces as supporting evidence.
- a documented single-host installation, configuration, access, and diagnostic workflow.

deliverables: a polished functional enterprise surface, api-compatible sdk, actual directory integration evidence (an isolated test ldap directory is suitable), rotation and restore test outcomes, browser verification artifacts, and a documented 1b gate disposition.

### milestone 1c — intelligent assurance

objective: prove independent ai-specific assessment while subjecting ucap's own ai layer to equivalent controls.

implement and verify:

- provider-independent ai interfaces, disabled external data transmission by default, model/tool provenance, structured outputs, resource budgets, explicit policy-mediated tool authorization, redaction and data governance.
- versioned ai assurance profiles from a narrow, accurately verified subset of applicable owasp and nist guidance and the applicable published mcp specification. use nice mappings for relevant responsibilities; do not treat them as product compliance certifications.
- independent discovery and static inspection of agent, skill, and mcp configurations, with controlled positive and negative fixtures and evidence of at least one actual deliberately deficient configuration.
- controlled behavioral evaluation against an authorized local or approved hosted model/application or mcp test target; test an explicit security behavior with a documented rubric, actual observations, and limitations. if real target access is not available, verify the deterministic harness and mark real behavioral capability not assessed; do not use mock success as substitute.
- tests that untrusted target instructions and model outputs cannot grant unauthorized capabilities or override assessment policy; tests that provider unavailability does not prevent core deterministic evaluations.
- an evidence-backed ai assurance screen, model interaction provenance, and test results linked to actual applicable controls and evaluated scope.
- continuous assurance foundations using a controlled source revision change and evidence expiration trigger; retain the original assessment and show what was invalidated or reassessed.

deliverables: a working bounded ai assurance capability, evaluation rubrics and actual observations, provider and tool policy tests, a drift demonstration, and a documented 1c gate disposition. broaden ai profiles incrementally; do not claim complete llm, mcp, rag, or agent assurance based on these initial tests.

### milestone 1d — production assurance and release readiness

objective: demonstrate operational robustness for the implemented product and determine a defensible release scope.

implement and verify:

- appropriate continuous reassessment scheduling, scoped event triggers, and repeatable drift detection for implemented connector types.
- complete operational telemetry, secure configuration/upgrade documentation, and lifecycle management for credentials, keys, evidence, and jobs.
- backup and restoration of postgresql, evidence artifacts, and required historical key access; verify restored assessment and evidence integrity in an independent test deployment.
- concurrency, resource exhaustion, failure recovery, security, authorization, and performance verification using the declared test profile, including queue pressure and expired worker leases.
- independent mutation and negative testing of high-risk implemented controls and regression of every preceding gate.
- sbom generation, dependency and container scanning, build provenance, and signed release artifact capability as appropriate to the intended release process.
- a documented self-assessment using independently executed evaluators and an externally reproducible test harness; acknowledge the limitations of self-assessment and any controls requiring independent human review.
- full installation-to-assessment demonstration for a fresh system, using controlled fixtures and, if available and expressly authorized, ccs as an additional real work product.
- verify production enforcement of the selected execution boundary before enabling any assessment of untrusted targets beyond the tested static scope. dynamic arbitrary-code execution remains disabled unless independently validated suitable isolation exists.
- publish an internal release-readiness report distinguishing verified capabilities, limits, known deficiencies, and future roadmap. do not publish or deploy externally without authorization.

deliverables: actual operational and security evidence, benchmark reports with host/configuration/limits, restored-system evidence, complete gate traceability, known limitations and release-scope recommendation, and a documented 1d gate disposition.

## 25. milestone acceptance and progression gates

every item below is mandatory for its associated milestone unless the product owner explicitly approves a documented revision to scope. do not mark a blocked, skipped, or unimplemented requirement as verified. tests must execute and produce evidence, not merely exist in the repository.

### 1a — core assurance gate

- 1a-01: a fresh local environment initializes securely, migrations run, and existing authorized project data is preserved.
- 1a-02: local bootstrap, authentication, session handling, and scoped rbac enforce allowed and denied actions; unauthorized users cannot retrieve protected assets or evidence.
- 1a-03: approved static discovery and at least two independent evaluators execute against bounded controlled snapshots; isolation policy, resource ceilings, and unsafe-input handling are negatively tested.
- 1a-04: fixture results distinguish positive, failed, incomplete, stale, not applicable with justification, and unsupported cases; absence of a target test suite does not prevent a supported independent assessment.
- 1a-05: an intentionally contradictory self-attestation cannot override a verified independent deficiency; assessors can inspect the underlying evidence.
- 1a-06: selected actual controls have verified sources, versions, and justified limited mappings; the measured score and coverage are reproducible and do not imply full framework coverage.
- 1a-07: evidence is encrypted in the separate private storage provider, referenced by metadata, integrity-checked, and protected by authorization; corruption and incomplete publication cannot produce verification.
- 1a-08: key metadata is versioned; wrong-key/context/ciphertext tests fail safely; basic rotation, interrupted rewrap, and key recovery preserve authorized synthetic evidence access.
- 1a-09: job claiming, retry, duplicate delivery, failure, cancellation, and worker restart are tested; no stale worker, open long-running claim transaction, or duplicate finalization corrupts assessment results.
- 1a-10: a critical failure or missing mandatory evidence prevents a favorable gate; risk acceptance and absent evidence cannot inflate the verified score.
- 1a-11: runnable authorized api/cli registration-to-assessment proof works against real postgresql; pipeline and independent assessment artifacts are retained.
- 1a-12: an adr records actual isolation enforcement and host constraints; arbitrary target code execution is disabled. any scope limited to synthetic fixtures is plainly disclosed.

### 1b — enterprise experience gate

- 1b-01: all 1a gate checks remain passing for their defined scope.
- 1b-02: ldap and explicit local login work against an isolated test directory or authorized real directory; failed directory authentication cannot silently authenticate an unrelated local identity.
- 1b-03: role, permission, service-account, and scope administration work through the authorized api and functional gui, including negative escalation and self-approval tests.
- 1b-04: operational key rotation is auditable, resumable, and verified under interruptions and concurrent evidence creation; retention and restoration preserve necessary keys and historical access.
- 1b-05: real api-backed screens provide useful executive metrics, assessment initiation/status, drill-down findings, evidence lineage, history, and authorization-appropriate actions; actual rendered screenshots and end-to-end assertions cover normal and exceptional states without decorative or inert functionality.
- 1b-06: sdk quickstart executes against a fresh environment and contract tests detect divergence from the public api; no sdk shortcut bypasses authorization or independent verification.
- 1b-07: framework extension or import procedures preserve provenance, versioning, and narrow applicability; local deployment, administration, and sdk documentation are usable and verified.

### 1c — intelligent assurance gate

- 1c-01: earlier gates remain verified.
- 1c-02: deterministic assessments work with no model provider configured; default policy prevents unauthorized external data transmission.
- 1c-03: independent agent, skill, and mcp fixture evaluations produce traceable observations and detect deliberately deficient supported configuration.
- 1c-04: bounded behavioral tests use a real, explicitly approved test target and produce actual observations for the stated rubric; missing target access is a blocker to this criterion, not a passing simulated model result.
- 1c-05: untrusted instructions and model outputs cannot bypass applicable execution or authorization policy; model-driven findings disclose source, model details where available, uncertainty, and evidence basis.
- 1c-06: ai assurance ui displays real findings and provenance; controlled change or evidence expiration produces a traceable reassessment/drift event without rewriting history.

### 1d — production readiness gate

- 1d-01: all earlier gates remain verified; implemented interfaces, installation, and migration paths pass regression tests.
- 1d-02: load and failure tests establish reproducible resource/throughput measurements, queue/database behavior, recovery times, and tested sizing limits; bounded service behavior is demonstrated or explicitly reported as a defect.
- 1d-03: independent restoration verifies postgresql data, encrypted evidence, required key access, assessment history, and integrity in a new deployment.
- 1d-04: implemented release pipeline executes security, dependency, secret detection, static/container checks, appropriate mutation tests, sbom generation, provenance, and relevant system/browser tests; exceptions and actual results are recorded.
- 1d-05: production assessment scope is limited to verified execution isolation, authorized targets, and supported controls. unsupported arbitrary execution is disabled.
- 1d-06: ucap's own evaluated controls have a reproducible manifest, findings, and evidence; unassessed areas remain visible and no unsupported certification or perfect implementation score is claimed.
- 1d-07: release scope and outstanding gaps are documented; approval for external publication, deployment, or claims requiring third-party audit remains with the product owner.

in addition to these milestone criteria, apply the permanent engineering and release qualification gates in section 28. existing scope restrictions remain in force. update the acceptance matrix rather than claiming historical results satisfy newly added requirements.

advance only when the current milestone's required criteria are supported by evidence. if a criterion is blocked, continue work on other independent criteria within the milestone and report precisely what is missing. do not proceed to the next milestone simply to make progress appear greater.

## 26. reporting expectations

at the conclusion of each milestone, provide:

- implemented functionality
- architecture decisions and rationale
- repository structure
- installation instructions
- instructions for executing the demonstration
- actual test results
- locations of verification artifacts
- known security limitations
- unimplemented capabilities
- outstanding technical debt
- decisions requiring my involvement
- recommended next milestone

perform an initial ace-style evaluation of ucap itself across architecture, security, correctness, reliability, maintainability, operational readiness, documentation, and usability.

begin the evaluation with an overall sme score on a 0-10 scale, followed by dimension-level scores, supporting evidence, and limitations.

do not award ucap a 10 merely because a limited set of initial tests passes.

score specification quality and verified implementation separately. an unimplemented or unassessed dimension is not a zero-quality implementation and must be marked not assessed with the reason. do not invent evidence or claim a perfect score because a milestone plan looks complete. each milestone report must identify specifically which controls and procedures were actually exercised, including negative tests, and which remain unimplemented or unverified.

the product must earn its assurance assessment through evidence.

## 27. governing philosophy

ucap establishes whether a work product deserves to be trusted.

its value is independent verification, not merely collecting assertions.

its own engineering quality must withstand the same scrutiny it imposes on everything else.

begin implementation now, starting with repository inspection, architecture decisions, and the first functional vertical slice.

continue autonomously through milestone 1a wherever possible, then through subsequent milestones only after their predecessor gates have been verified. maintain the current milestone, acceptance matrix, and blocked decisions in the project status log.

keep the architecture simple, the implementation rigorous, the documentation clear, and the evidence honest.

## 28. permanent engineering and production qualification mandate

effective 2027-01-01 by product owner direction. this section is binding on all subsequent work, releases, and agents. apply it together with sections 1-27 and the approved milestone scope. it supplements, rather than supersedes or retroactively certifies, prior milestone evidence. where instructions conflict, preserve the stricter applicable requirement and stop for an owner decision if necessary. complete the currently authorized milestone before expanding scope.

### 28.1 working agreement and acceptance objectives

apply the applicable engineering discipline of the ccs rc.8 engineering mandate (https://github.com/shoyt/ccs/blob/master/docs/engineering-mandate.md), adapting it to ucap rather than copying ccs-specific technology, workloads, or recovery targets. record the reviewed source revision. maintain separate specification and verified implementation assessments. bring architecture/design, security, functional correctness, reliability/resilience, maintainability/extensibility, operational readiness, documentation/traceability, and usability/accessibility to an evidenced 10/10. the owner requires a minimum 9/10 in every dimension, not merely a rounded aggregate. require a published measurable rubric with stable criterion weights, actual verification evidence and clear dispositions; do not round a below-minimum dimension into a pass. any mandatory failed, missing, blocked or unassessed gate prevents unconditional acceptance regardless of score. explicitly distinguish internal engineering assessment from independent qualification. do not mistake an implementation goal for a guaranteed score.

begin each qualification with the exact revision, checkout state, tool/dependency/image identities, baseline measurements, current gates, and blockers. use synthetic data and isolated disposable projects unless the owner specifically authorizes another scope. proceed in reviewable increments; preserve unrelated work, earlier evidence, applied migration checksums, and externally published versions. run relevant regressions after each change and all preceding gates before advancement. commit and push significant verified steps directly to main under the existing authorization, respecting any protections; do not open pull requests or alter governance without approval. no external deployment, publication, trust change, new external tool requiring approval, or scope expansion without authorization.

continue all independent autonomous work even when one criterion is blocked. obtain owner involvement only for material decisions, credentials, permissions, financial/legal commitments, irreversible changes, independent custody/review, or external authorization. do not simulate independence or quietly relax a gate.

### 28.2 mandatory quality and coverage gates

apply and mechanically enforce these thresholds on all production entry points and applicable source:

| measure | required minimum | engineering target |
| --- | ---: | ---: |
| executable production line coverage | 95% | 99% |
| executable production branch/basic-block coverage | 90% | 97% |
| production decision-edge coverage | 90% | 95% |
| identified applicable critical invariants individually verified | 100% | 100% |
| applicable critical, non-equivalent mutants detected | 100% | 100% |
| applicable non-equivalent general mutants detected | 90% | 95% or higher |

measure line, branch/basic-block, and decision-edge coverage separately; where tooling distinguishes branch and basic-block coverage report both and apply the 90% minimum to each. use instrumentation appropriate to each language, including api, web, worker, evaluator, sdk, shared packages, operational and production scripts. merge actual unit, integration, browser, subprocess, database-backed, and containerized system execution, including child processes; measure the exact candidate source with a reconciled executable inventory. report per-file, per-package, and aggregate measures as well as applicable critical paths. use a behavioral, transition, and invariant evidence matrix for postgres procedures and migrations where normal source coverage is unavailable; do not misrepresent that matrix as measured code coverage. a missing or below-threshold required measurement blocks qualification. identify each uncovered path and explicitly justify any truly nonapplicable item; no convenience exclusions, artificial assertions, suppression, or redefining coverage to improve results. assess stricter existing gates independently.

require zero unresolved static analysis errors, failing mandatory tests, silently skipped mandatory tests, unexplained regressions, confirmed secret exposures, or unresolved critical/high-severity vulnerabilities at release qualification. retain all scanner matches and reviewed dispositions; do not suppress, discard or count stale advisory data as current. use approved current authoritative guidance and reproducible tools. a missing dependency scan, missing evidence, stale result, blocked test, or unsupported claim does not pass.

mutation testing must verify altered behavior, not merely compilation failure or an unrelated test error. establish a separately enforced critical catalog for authorization, tenant isolation, revocation, scope, leases/fencing, duplicate effects, concurrency/version checks, cancellation/retry, evidence integrity and context binding, signatures, encryption and key rotation, scoring, missing controls, false approval, isolation, retention and recovery. retain mutant ids, expected detection, actual behavioral result and test evidence, and independently justify equivalent mutants. use property-based, randomized concurrency, boundary, and deterministic replay tests where meaningful. require a successful final full 24-hour candidate soak as specified below.

### 28.3 architecture, correctness, contract and database guarantees

preserve the modular monolith, api-first design, minimal infrastructure, and trusted control-plane/untrusted execution boundaries. map responsibilities, invariants, data flows, trust boundaries, dependency directions, transaction and authorization commit boundaries, failures, and operator consequences to source, tests, and evidence. use architecture conformance checks where practical. reduce repeated policy definitions across loaders, evaluator, database, worker, results, gate, approval, api and sdk using controlled, immutable, versioned profile/procedure registration. extend only within authorized scope; no unrestricted executable plugins.

the sole public concurrency field is version, on requests as well as responses. a mutation supplies the current resource version; the server checks it at the appropriate guarded transaction boundary, updates atomically, returns the new version when applicable, and rejects stale version with the documented conflict status/code. do not expose expectedVersion or expected_version aliases. use version throughout public contracts, new client and service code, sdk, ui, cli, examples and regression tests; reject legacy field names and ambiguous payloads. preserve applied checksummed migrations and historical evidence byte-for-byte; use a forward migration or a narrowly scoped compatibility transformation for historical ledger records only, preserving replay and audit history. record the owner-authorized public contract change and client upgrade consequences. never silently accept obsolete request forms.

reproduce and correct the approval defect identified at 1eb9266: db/010-approvals.sql assumes two outcomes although ai-static@1.0.0 has three. replace hardcoded counts with verification of the exact versioned profile control set, mandatory gates, uniqueness, evidence integrity and current scope. verify approval for every supported passing profile, and denial for incomplete, duplicate, foreign, stale, invalid or corrupted evidence, unauthorized or self-approval, and concurrent version/revocation changes. preserve historical sign-off without overriding a currently blocked gate. add regression tests that detect the original defect. inspect all other hardcoded cardinality/profile/procedure/format assumptions.

test every actual openapi route, request and response schema, authorization policy, error mapping and sdk/client example. validate duplicate json members, ambiguity, media types, bounds, malformed inputs, unknown/missing fields, invalid transitions, credentials, stale versions, replay/conflicting idempotency keys, and failures. runtime contract validation is a useful defense, not proof of semantic parity. independently test the declared contract against behavior and generated client types. do not claim idempotency or optimistic concurrency eliminates races; test concurrent requests, locks, atomicity, retries, lost responses, commit-time reauthorization and consistent outcomes. enforce database constraints, role grants, immutable history, valid transitions, exact null/numeric semantics, indexed queries, bounded transactions, lock order, deadlock handling, append-only migrations, repeat initialization, interruption, upgrade, supported rollback and restoration.

test every supported assessment profile against independently established expected outcomes. preserve distinctions among score, coverage, uncertainty, severity, findings, evidence, risk, remediation and approval. favorable claims require complete current verified evidence. test missing, inconclusive, contradictory, stale, unsupported, substituted and falsely attested evidence.

### 28.4 security, cryptography, isolation and independent assurance

maintain a versioned applicability/implementation/test/evidence matrix for relevant current authoritative owasp asvs level 3, api security and llm/agentic guidance, nist ssdf, sp 800-53, sp 800-63, appropriate cryptographic guidance, nice responsibilities, and published mcp security requirements. verify issuer, version, exact identifiers, rights and limits before mapping; no partial mapping, internal test, cryptographic integrity or encryption implies complete compliance, certification, legal non-repudiation or external attestation.

review authentication, explicit local bootstrap, directory sign-in and recovery, authorization, tenant/asset isolation, privilege escalation, live revocation and session expiry, rate limiting, token containment, web injection (including xss, csrf, ssrf as applicable), sql and command injection, path/symlink handling, parser ambiguity, resource exhaustion, replay, evidence substitution/corruption, audit integrity, secret exposure, and supply chain boundaries. require positive and negative evidence for each applicable security invariant. validate security-sensitive decisions at the correct commit boundary, including permission changes during execution. no new external integration may silently broaden data access.

inventory sensitive assets, credentials, keys, origin, storage, consumers, distribution, algorithm and usage limits, rotation, retirement, and recovery. verify official cryptographic vectors, wrong context/key/ciphertext, interoperability, interrupted rewrap, concurrent writes, rollback and historical reads using established providers. preserve cryptographic agility, evaluate applicable ccs post-quantum choices and standard ml-kem/ml-dsa providers, and implement authorized applicable improvements; do not invent cryptography or assume a specific algorithm mandate absent approved requirements. maintain crypto review materials and distinguish implementation testing from independent validation.

retain protected external mounted key support; implement a versioned key management/custody provider abstraction with an independently testable external kms/hsm integration path, without making a vendor or cloud service compulsory. separate data backup and key custody, authorize each provider operation, fail closed on unavailable/wrong key or identity, audit access, and test provider outage, interrupted rotation and off-host recovery with historical keys. implement through an isolated approved test provider or synthetic environment; actual external provider, trust policy, independent custodian and credentials require owner approval. decoupling storage does not eliminate the need for a consistent recovery point, historical keys and recovery dependencies. never put keys or credentials into data backups or rewrite historical evidence to conceal failures.

provide a mandatory authenticated tls boundary for any non-loopback or multi-host deployment, including a private synthetic candidate when networked. support configured tls termination or appropriate end-to-end tls/mtls according to approved trust boundaries. authenticate upstreams and service identities where applicable; verify wrong hostname, issuer, purpose, expiry, revocation where supported, renewal, client authentication and certificate horizon through the soak. never expose plain development http to a network. maintain loopback-only default. production certificates, ca trust, real deployment, and external identity grants require approval.

preserve no docker socket in api, resident worker or evaluator. verify effective isolation on the actual approved host, including rootless trusted launcher, no network except specifically authorized isolated behavioral target, non-root identities, dropped capabilities, no-new-privileges, seccomp, read-only mounts, denied host paths/service credentials/key access, cpu/memory/pid/disk/output bounds, hard deadline, cleanup and fail-closed missing controls. a missing socket reduces escalation risk; it does not prove absence of container escapes or compromised-host risk. document and independently challenge residual host/kernel/operator trust. prepare stronger isolation alternatives when required; never execute arbitrary hostile code, access unrestricted repositories, or extend target scope without expressly approved and independently verified containment.

verify independence for human-generated and ai-generated work products, including targets lacking tests and contradictory self-attestation. bind provenance to immutable snapshot, authorized scope, procedure and profile, evaluator/image/version, observation method, time, context and limits; verify provenance before use. preserve uncertainty, stale results and original history. target instructions, model outputs, prompts, tool definitions, or assertions must not grant authorization, invent evidence, dispatch tools or alter scoring, findings, approval, policy or scope. default-deny unauthorized transmission and fail safely when provider unavailable. expand approved synthetic cases; prepare real repository ingestion with explicit per-snapshot read authorization, bounded safe parsing, revision and identity verification, egress/credential policy, drift and isolation tests, not live ingestion without owner approval. no privileged self-assessment exemption.

### 28.5 reliability, dispatch, operations and recovery

remove manual per-job dispatch as an operational dependency by implementing a supervised, durable, bounded automated dispatcher/queue consumer and persistent reassessment scheduler. preserve separation of trusted launcher from api/worker and isolated evaluator; do not grant docker socket access to service containers or execute target instructions. use short claims, fencing, heartbeat, bounded concurrency, backpressure, retry/backoff, terminal failure, cancellation, deduplication and atomic finalization/outbox. verify runner death, recovery, missed or repeated schedules, scoped triggers, changed snapshots, loss of authorization, shutdown, duplicate effects, contention and exhausted limits. keep operator stop controls and diagnostic visibility. readiness must represent actual ability to process approved work, including dispatcher availability and required storage/authorization dependencies; surface degraded states clearly rather than treating heartbeat as sufficient. if a feature requires trusted host changes or real credentials, prepare and verify the isolated harness first; record the owner prerequisite.

test api/worker/launcher termination, database/storage unavailable or exhausted, failed initialization, expired leases, lost acknowledgments, duplicate submissions, concurrent writes and revocations, interrupted key rotation, interrupted backup and restore, and combined dependency failures. demonstrate recovery and allowed durable effects under pressure. measure first bottleneck, query plans, locks, connections, table/index growth and vacuum behavior before tuning or introducing infrastructure.

implement structured sanitized logs, correlation ids, health/readiness, metrics and appropriate tracing, queue and evidence-integrity monitoring, security and capacity signals, credential/key rotation and backup-expiry alerts, and actionable incident/upgrade/rollback/decommissioning runbooks. exercise alerts and escalation using approved synthetic destinations. prevent sensitive telemetry. prepare production profiles without applying them to unapproved hosts.

implement scheduled consistent encrypted backups and automated retention and restoration verification covering database, objects, manifests, histories, authorization, jobs, audits and required historical key access. use independent backup and key recovery paths; track recovery prerequisites and consistent point. test interrupted/partial/swapped/corrupt archives, wrong keys, interrupted restore, ongoing activity after backup, stale credentials and changed grants, fence before promotion, reconcile identity state, verify fresh authorized reads, new assessments and backup. prepare verified off-host recovery with independently controlled custody and measure from incident/detection through retrieval/verification/reconciliation to usable service, not just a fast local restore.

meet approved ucap planning objectives: at least 99.9% monthly availability, rpo no more than one hour and rto no more than one hour. measure each separately with agreed monitoring, backup age, transfer, recovery and service validation. plan margin to satisfy both availability and recovery targets. pursue stronger objectives when feasible; ccs's stricter 15-minute recovery threshold is not silently imposed on ucap. no brief rehearsal establishes a monthly objective. owner approval is required to revise business objectives.

### 28.6 performance, final qualification, supply chain

establish representative and reproducible workload profiles and service-level thresholds; obtain owner approval where business expectations or infrastructure cost is required. measure p50/p95/p99, throughput, correctness errors, queue/lease pressure, latency, cpu/memory/pids/disk, connections, database/storage growth, resource saturation, tenant concurrency, supported evidence size, backup/rotation during operations and recovery under load. capture configuration, host limits, tool versions and raw observations; measure bottlenecks rather than extrapolating short paced trials as peak capacity. tune and retest material issues.

verify locked inputs/dependencies, immutable pinned ci actions, package integrity, reproducible independent builds where supported, sboms (cyclonedx or equivalent), source-to-image provenance, current dependency/image/secret/static checks, and signed release/recovery artifacts with immutable subjects and separately authenticated signer trust. require source/image correspondence and candidate-specific evidence, independent build and verification where required. verify published install and upgrade/rollback behavior in disposable environments. prepare and recommend mandatory ci status checks and repository protection without modifying governance or bypassing protections absent authorization.

execute final continuous 24-hour qualification soak last, after other applicable candidate engineering gates pass, with the exact immutable candidate and declared representative mixed workload through intended secure transport, including assessments, reads, scheduling, concurrency and suitable maintenance. validate certificate horizon, collect resource, queue, database, latency and correctness measurements. reconcile every accepted operation with terminal state, evidence, findings and correlated audit records; distinguish expected conflicts/failures from lost or false success. verify unchanged candidate images, restart evidence and duration. retain failures; an interrupted, shortened, unrepresentative, or unreconciled run is not a pass. rerun affected tests and final soak after relevant candidate changes. obtain permission for infrastructure, external deployment, and independently trusted signing; no stable release or external certification without explicit owner approval.

### 28.7 maintainability, usability and repository documentation

enforce strict typescript, strongest practical static analysis, formatting, lint, dependency/security checks and meaningful complexity review across production entry points; fix findings at source. review cohesion, coupling, naming, duplicated policy, exception paths, transaction-heavy code, reusable components, dependency cycles, migration safety, and testability. keep the architecture simple; use abstractions only with a demonstrated purpose. consolidate redundant instructions without removing binding requirements.

verify every real ui workflow against applicable wcag 2.2 aa requirements, including keyboard/focus, screen-reader semantics, contrast, forms, tables, errors/loading, responsive layouts, auth/expiry, permission-dependent operations, interrupted evidence recovery and destructive confirmation. run functional assertions and automated accessibility tests; prepare separate human assistive-technology review. distinguish a screenshot from accessibility proof. use the same authenticated api for browser and sdk/cli access. make findings, evidence, limits, risks, historical approvals and current gates understandable to the intended operators and reviewers.

synchronize readme, architecture diagrams, threat models, adrs, api and sdk examples, installation, integration, upgrade/rollback, access, backup/recovery, capacity, incident response, contribution, security disclosure, scoring, methodology, and release documentation. execute examples and check links. inventory public metadata: currently the repository has no github about description, topics, or detected root license. prepare accurate non-certifying description and relevant discoverability topics and apply only within authorized repository-management scope. clarify package-private status and contribution/reuse policy; a package manifest license alone is not authority to choose or grant a repository-wide license. prepare license alternatives and dependency compatibility review; obtain explicit owner licensing decision before adding the root license or asserting reuse rights. never claim production certification in metadata.

### 28.8 evidence, scores and owner handoff

maintain a traceability matrix from every applicable requirement, invariant, authorization decision, procedure and failure scenario to source, exact test command, observed result, candidate revision/image, machine-readable evidence and remaining limitations. include independent comparisons, raw coverage, uncovered paths, critical and general mutants, security and cryptographic inventories, scan/data timestamps, performance/resource data, recovery and soak results, provenance/manifest hashes, and evidence of installation, contract, browser and system verification. preserve prior failed and limited evidence. store bulky/sensitive material in appropriate protected evidence storage; retain reproducible redacted summaries.

maintain these permanent engineering deliverables under docs/assessments/:

- ENGINEERING_MANDATE.md (reference this governing section; no conflicting duplicate authority)
- ENGINEERING_SCORECARD.md
- REQUIREMENTS_TRACEABILITY.md
- SECURITY_INVARIANTS.md
- REMAINING_RISKS.md
- OWNER_ACTIONS.md
- FINAL_ENGINEERING_ASSESSMENT.md

score the eight engineering dimensions and the separate feature maturity dimension in section 28.9 anew against evidence with the overall sme score first; separate specification quality, approved-scope implementation and production qualification. use complete - verified; complete - external verification required; partially complete - specific blocker; not applicable - justified; or failed - corrective action required. award 10/10 only if all applicable requirements are satisfied with the necessary evidence. independent review must not be replaced by self-approval or an artificial role.

OWNER_ACTIONS.md contains only genuine owner/external actions, each with id, affected gate/dimension, reason, prior autonomous work, exact remaining action, required access/authorization, expected evidence, verification, estimated owner effort, and unrelated work that can continue. distinguish approval to use an external assessment target or real data, trusted host access, production infrastructure and business objectives, trust and certificate/signing identities, independent kms/recovery custody, licensing, material compatibility decisions, independent security/cryptographic/accessibility review, repository governance and stable release/deployment from normal implementation work. prepare and test all autonomous prerequisites first. never copy private keys, weaken ssh verification, impersonate an independent reviewer or assume approval.

review the final candidate afresh; remediate substantiated deficiencies and repeat affected checks. keep todo.md, milestone disposition and scorecard synchronized with the expanded 1d requirements and subsequent applicable gates. completion of engineering and authority to deploy are separate determinations. continue autonomously until all work within approved scope is verified and independently reproducible; identify remaining externally blocked gates honestly.


### 28.9 feature maturity and production integration qualification

evaluate feature maturity as a separate ninth dimension with the same minimum 9/10 and target 10/10, using the separately identified F criteria in the scorecard. retain the original eight engineering dimensions and their historical baseline unchanged. distinguish the current synthetic milestone from the intended enterprise product; do not award enterprise maturity for a synthetic simulation, or widen authorized scope to obtain a score.

prepare a least-privilege, read-only repository source adapter and end-to-end ci/cd integration, using pinned disposable synthetic repositories and signed synthetic events until approved live access exists. require repository/tenant/asset authorization, immutable commit and content digest, bounded fetch and parsing, safe archive/path handling, explicit submodule and large-file policy, credential and egress isolation, revocation and replay protection. implement authenticated inbound webhook or equivalent ci trigger with signature and freshness verification, event deduplication, scope mapping, durable enqueue, retry/reconciliation, delivery observability and fail-closed denial. test tampering, duplicate/out-of-order delivery, changed refs, unauthorized repositories, revoked access, expired credentials, and unavailable source or queue; no arbitrary code execution or broad repository tokens. require exact owner authorization before any live repository, hosted processing, provider credential or external integration is used.

prepare tested network segmentation for supported private or production topology: default-deny reachability, explicitly permitted authenticated service paths, no externally exposed database or evaluator, isolated management and backup/key custody, limited egress, and verified tls/mtls at the trust boundaries. test actual denied and permitted paths in the authorized candidate; document residual shared-host trust. do not expose local plaintext http beyond loopback.

automate and rehearse the supported upgrade and migration path, including the existing milestone 1a to 1b cross-distribution logical transfer where supported. preflight versions, schema checksums, required recovery keys, storage and downtime; use consistent backups, preserve original volumes, verify row counts, manifests, immutable evidence, historical decryption, idempotency and audit before acceptance; exercise interruption and rollback without rewriting applied migrations or destroying source data. where a postgres major-version or distribution change requires a documented logical migration, prove that path rather than promise unsafe in-place upgrades. test missing secret/key volume, wrong historical key, and independent off-host recovery with a separately protected custody provider. no live migration or deployment without authorization.

the autonomous implementation, synthetic integration fixtures, test harness and documentation proceed within the prior scope. owner/external approvals concern real repositories, credentials, network topology, actual custody and production deployment, not the routine engineering work. a synthetic-only product remains a production feature-maturity blocker even if its approved-scope engineering is excellent.

### 28.10 authentication availability and operational fragility

treat authentication availability as a security invariant. the original provider/account-wide five-attempt minute window counted successes as well as failures and could deny valid logins; bearer-token reads themselves do not consume login attempts. design and test an explicit two-sided admission/failure policy that prevents routine successful reauthentication from exhausting the password-guess budget, preserves bounded password/ldap work, rate and concurrency limits, generic failure responses, unknown-account protection, and safe recovery. separately test per-account, source, and shared/proxied source pressure; do not trust arbitrary forwarded identity headers, and do not silently loosen distributed-guessing protection or claim that an unauthenticated hard account lockout has no residual denial risk. support safe in-process session reuse and explicit protected token handling in sdk/cli workflows without extending the existing fifteen-minute bearer lifetime, persistent plaintext token storage, or bypassing revocation. verify correct-credential, wrong-credential, simultaneous login, directory outage, token expiry, and retry/recovery behavior on actual postgresql and the approved directory fixture. record residual trade-offs and independent review before production.

retain version-only concurrency, including stale conflicts. improve the sdk/cli and console workflow to expose the current resource version and actionable conflict guidance; never automatically overwrite a newer state by silently substituting its version after a conflict. avoid needless complexity and duplication; a control must address a documented threat or reliability need. demonstrate candidate-specific operational simplicity, not just architectural layers.

treat the trusted host/operator and rootless daemon as residual privileged boundaries. verify local user-owned socket and no remote daemon redirection, preserve no socket in api/worker, and prepare a dedicated isolated ephemeral runner alternative with scoped and authenticated claims/results when independently justified. do not deploy to a new remote host or expand executable scope without the owner's approval. test loss of any single data or secret dependency, safe provisioning refusal without destructive repair, independently recoverable data and key custody, and the complete supported logical upgrade with preserved original volumes. never treat a documented migration refusal as evidence of actual data loss, nor promise seamless in-place upgrades across incompatible postgres layouts.

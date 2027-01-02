# Coverage evidence and qualification boundary

Use the pinned Node/npm toolchain. Run:

```sh
npm ci --ignore-scripts
npm run coverage:unit
```

This uses the pinned Vitest V8 provider and its source maps. The separate
coverage config resolves workspace imports to TypeScript source for the
coverage run; the ordinary compiled-package tests and container system
tests remain independent and unchanged. Untested source files are included,
and generated JS is not double-counted. The inventory reconciler checks
all inventoried JS/TS production and operational source files, rejects
missing/foreign/duplicate paths and inconsistent counts, and records each
file's SHA-256 with the raw counts. Do not remove unexecuted source to
increase the reported percentage.

Initial local source-only result, January 1, 2027, based on the production
source at `1e11711` plus this coverage tooling and updated own-configuration
fixture pin: 63 tests passed; six explicitly database-dependent tests were
skipped because Docker/PostgreSQL is unavailable locally.

| Measured metric | Covered / total | Percent |
| --- | ---: | ---: |
| Lines | 252 / 1,670 | 15.09% |
| Branch paths | 257 / 1,709 | 15.04% |
| Statements | 284 / 1,931 | 14.71% |
| Functions | 68 / 384 | 17.71% |

These are raw counts and percentages computed from counts (not rounded
threshold passes). After adding the unambiguous API request boundary, the next local source-only measurement included 39 files and 67 passing tests (six database-dependent tests skipped): 296/1694 lines (17.47%), 299/1733 branch paths (17.25%). The new request boundary itself measured 100% line and branch-path coverage, not full mutation/decision-edge qualification.

The next local source-only run after extracting the static evaluator checks and expanding negative and pinned-fixture tests passed 152 tests (six database-dependent skipped). The 40-file inventory measured 368/1695 lines (21.71%) and 383/1734 branch paths (22.08%). Both static evaluator modules measured complete line and branch-path coverage (116/116 lines and 140/140 branch paths combined); the actual sandbox entrypoint remained unmeasured by this unit run. No runtime isolation or mutation claim follows from these unit measurements. Hosted run [53220798229](https://github.com/shoyt/ucap/actions/runs/53220798229) failed at the isolated image build because the new static module was missing from the restrictive Docker build-context allowlist. The allowlist and a regression for the exact required copied sources were added; hosted requalification is required. The static evaluator now also rejects out-of-range numeric group identities.

The next source-only run, including the dedicated runner status command and pinned synthetic Git lineage checks, passed 155 tests (six database-dependent skipped). The 41-file inventory measured 378/1742 lines (21.69%) and 405/1796 branch paths (22.55%). The small line percentage change reflects additional unmeasured runner-process code rather than a waiver or full-system regression measurement. Local Git adapter tests independently check bounded source objects but are Python tests outside this coverage inventory.

The signed CI event increment passed 168 unit tests (six database-dependent skipped), eight SDK tests, and 16 isolated launcher tests locally. Its unit-only inventory covers 393/1832 lines (21.45%) and 430/1903 branch paths (22.59%) across 43 files, before the final receipt-comparison adjustment. An embedded PostgreSQL 18-migration probe tested scoped binding, exact replay, conflict, stale event, direct-write denial, and revocation; it is not hosted PostgreSQL, concurrent qualification, or a production database support claim. Hosted Git-source candidate [53222786011](https://github.com/shoyt/ucap/actions/runs/53222786011) failed at the isolated launcher import; a trusted script-directory import and an isolated-process regression were added.

The ordinary build and tests also passed; npm audit
returned zero npm advisories for the resolved package dependency inventory.
The existing static checker reported 16 descending-specificity warnings
in web CSS; these still need review.

CI retains the Vitest-only JSON, LCOV and reconciled source inventory,
including actual PostgreSQL tests where the disposable DB opt-in is
enabled. The source report is explicitly **not a qualification result**.
It does not measure the browser, actual service/launcher/evaluator
subprocesses, Python or shell, or the full decision-edge metric.
The observed low coverage is not evidence that all uncovered behavior is
untested by the existing separate system tests. It is evidence that the
source coverage requirement is not yet established.

Next: collect actual per-process V8 and browser coverage with exact
source-map reconciliation in disposable, unprivileged verification
profiles; collect Python and Bash coverage without widening runtime
permissions; merge coverage counts on identical source locations and
declare uncovered files; measure decision edges independently and test
PostgreSQL transitions/invariants rather than mislabeling SQL coverage.
Measure mutation detection on retained non-equivalent mutants. Enforce
the permanent 95% line, 90% branch/basic-block and 90% decision-edge
minimums, critical invariant/mutation and general mutation thresholds
before qualification. No threshold is waived by these initial reports.

## Real service process collection (raw evidence stage)

The full disposable system and access verification suites opt in to
`tests/runtime-coverage.compose.yaml`. The normal Compose services and
sandbox remain unchanged. Only the two service commands receive a
coverage-specific Node preload and V8 output directory in their existing
private tmpfs. No instrumentation port, Docker socket, new volume or
privilege is introduced. The trusted test host first compares the exact
compiled JS SHA-256 inventory in each container to its local pinned build,
requests a live V8 snapshot by signal, then copies only the bounded
coverage snapshot through the existing control channel. The retained
report contains only validated first-party execution ranges and code
digests; it does not retain environment, arbitrary paths, credentials,
source-map cache or third-party code. Each suite emits a snapshot before rotation stops the worker, before recovery stops both services, and at suite completion. The verified snapshot is removed from the disposable tmpfs before further collections. The six reports are bound to the run by the existing verification index. The separate restored destination and one-off worker processes are not yet captured.

The local regression exercises a real Node subprocess and observes
both executed and unexecuted ranges. Rootless Docker integration must
still pass on the hosted candidate. These dedicated raw V8 reports are
**not** a source percentage: generated-to-source mapping and exact
location merging with Vitest and actual browser, evaluator, Python and
shell evidence remain required. Missing or inconsistent snapshots stop
the verification run rather than inflate coverage.

## Exact-source overlay (conservative reconciliation)

The next verification increment recompiles with source maps using the
same pinned TypeScript compiler, compares every generated JS file with
the observed service-image SHA-256 after removing only its final
source-map URL comment, and restores the original build. Nothing from
the map-enabled build is deployed. The V8-to-Istanbul converter resolves
coverage back to the one exact tracked TypeScript source for each
compiled module. The source digest must match the existing Vitest
inventory. An independent local calculation compared all 26 compiled
files byte-for-byte; a real Node helper process also demonstrated both
covered and uncovered source locations and denial of credit for a
moved location or duplicate delivery.

Only uniquely identical statement, function and branch-path source
locations on the Vitest denominator receive additional coverage credit.
Unmatched locations are reported and receive no credit; repeated
snapshots cannot multiply covered locations. The retained overlay and
Istanbul data must preserve the baseline denominator, and the
verification index binds them to the exact run. This conservative
overlay is useful progress, not full merged coverage or qualification.
A source mapping/coverage discrepancy fails the verification rather
than silently excluding code. The hosted collector and overlay must
pass together; browser, evaluator, other subprocesses, Python/Bash,
decision edges and mutations remain open.

The first hosted real-process coverage run [53224672438](https://github.com/shoyt/ucap/actions/runs/53224672438) retained two successful snapshots (before worker rotation and before recovery), passed actual Git-backed and signed-event assessments, then failed at the final snapshot guard. The existing CLI test had exported the assigned loopback port rather than the original Compose port declaration of 0. The final collector now restores only that declaration for the disposable project, with safe fixed diagnostic errors. The partial artifact [18434753574](https://github.com/shoyt/ucap/actions/runs/53224672438/artifacts/18434753574) is retained; no full run or overlay pass is claimed for that revision.

The initial signed-event candidate [53224081263](https://github.com/shoyt/ucap/actions/runs/53224081263) completed the full local verification pipeline and image checks, but the final independent provenance replay rejected its recovery report because that check assumed eight fixtures rather than the current nine. Recovery verification now derives the expected system evidence identities from the exact pinned fixture outputs and requires the recovered ID set and count to match; the access workload retains its separate eleven-object expectation. The failure and [rehearsal artifact](https://github.com/shoyt/ucap/actions/runs/53224081263/artifacts/18435701754) are retained. The overlay unit input is also indexed at an explicit top-level artifact path, and reviewer verification reruns the CI receipt and coverage reconciliation checks. Full hosted requalification remains required.

Hosted candidate `978d8f0` [run 53225651565](https://github.com/shoyt/ucap/actions/runs/53225651565) successfully captured all six runtime snapshots and calculated the exact-source overlay. The downloaded [artifact 18435929656](https://github.com/shoyt/ucap/actions/runs/53225651565/artifacts/18435929656) matched its published ZIP SHA-256, revision and indexed overlay digest. The conservative overlay raised the measured unit/DB baseline of 419/1832 lines (22.87%) and 444/1905 branch paths (23.30%) to 425/1832 lines (23.19%) and 502/1905 branches (26.35%); 480/2112 statements (22.72%) and 95/401 functions (23.69%) were credited. All 26 compiled modules mapped, but across 143 service/source/phase reconciliations there were 2789 unmatched executed statement locations, 428 unmatched function locations and 1627 unmatched branch paths (counts across repeated snapshots, not distinct source points). These remain uncredited. This is an observed lower-bound overlay, not full system coverage. The final provenance step failed because the older inventory included a nested artifact name; the subsequent candidate moves that input to a whitelisted top-level name. Neither the full coverage threshold nor a stable release is established.

Candidate `c44aee0` [hosted run 53226239088](https://github.com/shoyt/ucap/actions/runs/53226239088) completed successfully, including independent provenance replay. [Artifact 18436334932](https://github.com/shoyt/ucap/actions/runs/53226239088/artifacts/18436334932) was downloaded and verified against its published ZIP SHA-256 `3e1e56b1d6cd7ee371c79ee3ea2063513d910f8be429c4d69fef5c01bb3f1ce3`; all 59 indexed results and 13 provenance materials matched their retained digests and exact revision. Its exact-location coverage remains 425/1832 lines and 502/1905 branch paths. A green workflow does not satisfy the permanent release coverage gates.

## Independent source-line union

The statement-location overlay above remains unchanged. A separate line-only report now compares executable statement-start lines from the unit and actual runtime maps, bound to identical source bytes and bounded by the tracked source line count. It retains the union of both sets of executable lines (including additional *uncovered* lines), uses the maximum observed count for each line to avoid double credit across snapshots, and retains per-file unit, runtime and union maps. This is a distinct measurement of source-line execution, not statement, function, branch or decision-edge credit. The independent provenance verifier reconstructs unit lines from the retained raw statement map, checks the source digest, refuses unmapped runtime credit, and recalculates all union counts and totals. Local regressions cover repeated input, changed locations and tampered reports; a local full-inventory harness with one real helper process also passed. That harness is not the hosted system measurement. Actual hosted requalification is pending. Browser, evaluator and other subprocesses, Python/Bash, decision edges and mutation evidence are still incomplete.

## Browser raw V8 collection

The actual system and access browser workflows now opt in to Chromium JavaScript coverage before the initial navigation. The trusted test host builds the ordinary web bundle and the collector requires the exact served script URL (same loopback origin, known asset name) and SHA-256 of the actual debugger-observed source to match that normal build. Only bounded execution ranges, bundle identity, and browser version are retained; no executing script source, DOM, anonymous/injected scripts, session data, or requests are retained. Both reports must agree on the bundle inventory and browser version, and the offline verifier rejects drift, missing execution, extra data, or malformed ranges. The raw bundle includes bundled dependencies and must not be counted as first-party source coverage before verified remapping. A hosted real Chromium regression serves the exact static build, checks executed and untaken ranges, and then serves an altered bundle and requires rejection. The local standalone proof validator tests valid and tampered records. The local Chromium wrapper lacks its executable, so real-browser proof is pending hosted verification rather than claimed locally. A hidden Vite source-map build was locally shown to have byte-identical JavaScript to the normal build; source-map validation, first-party-only remapping and integration with the source inventory remain next steps.

## Exact browser source reconciliation

The coverage merger now builds hidden source maps with the pinned Vite compiler in a temporary directory, compares every generated browser JavaScript file byte-for-byte with the normal build and the browser-observed bundle digest, and removes the temporary build. The mapping inventory validates every first-party source's exact embedded bytes and SHA-256 against the tracked unit source inventory; only these files are eligible for coverage credit. Bundled dependencies are identified separately and all dependency coverage is discarded. The existing exact-location overlay and independent source-line union incorporate both browser workflows, retain the original unit denominator for location metrics, and preserve the full line union. Unmatched statement, function and branch paths remain uncredited. The offline reviewer checks the browser mapping inventory against the observed bundle and the original unit source hashes. Local regressions mapped all seven web source modules, excluded 244 dependency sources, denied altered bundle and source bytes, and credited no statements from a zero-count synthetic V8 envelope. A full-inventory local harness using this deliberately zero-count envelope also passed independent source-line and map verification. These are mapping/tooling tests, not Chromium execution proof. Hosted qualification of the full combined report remains pending.

## Native SDK coverage

The existing native Node SDK tests and declaration generator now run with separate private V8 snapshot directories in the hosted coverage profile; ordinary standalone SDK tests are unchanged. The collector retains only the bounded ranges for the exact `sdk/javascript/index.mjs` and `sdk/javascript/build.mjs` source bytes, rejects drift, deletes raw snapshots, and preserves the SDK test/build exit status. The source merger converts each direct JavaScript file without a source map and requires exact source digests, the existing unit location denominator, and the independent source-line union. The reviewer checks the raw command inventory, hashes, ranges, and indexed results. A local native V8 probe of the existing eight tests and declaration build previously passed; the revised full hosted capture and overlay still require verification. The separate SDK live command workflows and other host subprocesses remain outside this increment. The local executor disconnected before this increment could be rerun locally; the hosted workflow is the verification environment. The verification log prints bounded aggregate coverage measurements for the exact candidate, which are not qualification claims.

Hosted native SDK candidate `f7be131` [run 53230829860](https://github.com/shoyt/ucap/actions/runs/53230829860) stopped at the static formatting check before functional verification. The formatting diagnostics remain recorded, and the subsequent candidate corrects formatting and raises the diagnostic display limit without weakening the static gate.

The next candidate `3183488` [run 53231026021](https://github.com/shoyt/ucap/actions/runs/53231026021) passed static checking and the disposable database/unit coverage tests, but correctly failed the UCAP own-configuration fixture pin when the diagnostic display flag modified the pinned `package.json`. The package bytes are restored, and the hosted invocation passes the diagnostic flag directly instead. No fixture pin is changed or waived.

Browser-to-source candidate `d8fecd8` [run 53228902557](https://github.com/shoyt/ucap/actions/runs/53228902557) passed the complete workflow, including both real Chromium runs, exact source mapping, independent self-check, 120 paired-workload assessments, and rehearsal signature with 65 indexed results. [Artifact 18437108160](https://github.com/shoyt/ucap/actions/runs/53228902557/artifacts/18437108160) has published ZIP SHA-256 `48fae0130533e2e6091d73f211d58eb09b03e9d35546fdb7111161b283d0df32`. The combined coverage counts have not yet been independently extracted from the archive, and release thresholds remain unqualified.

Hosted SDK native candidate `3a5549d` [run 53231293068](https://github.com/shoyt/ucap/actions/runs/53231293068) passed the control plane and reached the new native SDK tests. The polling deadline regression detected that Node timer promises wrapped an elapsed deadline in AbortError while request cancellation preserved TimeoutError. The SDK now preserves the original AbortSignal reason during polling and retry backoff, and a regression covers explicit caller cancellation during both waits. No coverage result from the failing native run is claimed.

## Python unit source baseline

Coverage.py 7.17.0 is a verification-only dependency, installed into a private disposable virtual environment from the [published pure Python wheel](https://pypi.org/project/coverage/7.17.0/) using an exact URL and required SHA-256, with dependencies and system installation disabled. The pinned [configuration](../../tests/python.coveragerc) enables branch measurement and all production Python sources in `scripts/`, including untouched files; the independent inventory rejects missing files, exclusions, overlaps, source digest drift and inconsistent raw counts. The explicit Python test list does not execute arbitrary repository code or contact external sources beyond the authorized dependency acquisition; Docker and real host subprocesses cannot yet be counted by this unit-only run. The full workflow retains the raw source-line/branch report and exact source inventory; the offline verifier reconstructs the inventory from the raw report and checkout. Branch arcs are a distinct Python measurement, not the independent decision-edge gate. No Python threshold is waived; actual subprocess, shell, combined decision-edge and mutation qualification remain open. Local execution is unavailable; this increment must be validated by hosted CI.

The actual signed-event CLI now has three separate raw V8 captures for passing replay, blocked successor reconciliation, and revoked-credential denial. The caller tests the CLI's actual exit status and compares the resulting public gate/evidence against the independently verified assessment and receipts; the wrapper preserves intentional nonzero gate outcomes and returns a distinct verification failure code for missing or malformed captures. Only the exact `sdk/javascript/index.mjs` and `sdk/javascript/ci-gate.mjs` execution ranges are retained and merged. The independent verifier checks expected command outcomes, source digests, bounded ranges, and artifact identity, and rejects modified mock proof inputs. Hosted execution is required before claiming this increment passes; no external source or credentials are used.

The initial public CLI candidate `cf5bb1f` [run 53233054384](https://github.com/shoyt/ucap/actions/runs/53233054384) stopped at the formatter's required multiline CLI call before functional verification. The subsequent candidate applies the exact formatter correction; no gate is waived.

The corrected native SDK candidate `c0a516b` [hosted run 53232174641](https://github.com/shoyt/ucap/actions/runs/53232174641) completed successfully, including the 66 indexed results and signing rehearsal. The [Python baseline candidate `613ed79`, run 53232296875](https://github.com/shoyt/ucap/actions/runs/53232296875) then completed successfully, including 68 indexed results. Its hosted logs report exact-location JS/TS coverage of 805/1838 lines (43.79%), 865/1908 branch paths (45.33%), 890/2118 statements (42.02%), 136/402 functions (33.83%); the separate source-line union has 1279/1843 lines (69.3977%), with baseline 420/1838. Python unit coverage is 1217/1826 executable lines (66.6484%) and 275/470 branch paths (58.5106%). [SDK artifact 18438907806](https://github.com/shoyt/ucap/actions/runs/53232174641/artifacts/18438907806) published SHA-256 `d9993b2b5630ab3d9515f80b662e4eb4eec26cef9cd899edbaefb5821f9c0dc5`; [Python artifact 18438698677](https://github.com/shoyt/ucap/actions/runs/53232296875/artifacts/18438698677) published SHA-256 `f523d94634b2131c98441974c99c9260071f3c3137de1589bb84162262fd0596`. The local executor is offline, so these counts are from the successful, independently verified hosted logs, not an additional local byte-level download/replay. All coverage thresholds remain open.

## Host shell trace (raw evidence)

Only the disposable system and access shell suites opt into a trusted Bash DEBUG trap loaded through BASH_ENV. The trace writes source path and line number to a private pipe, not expanded commands, arguments, credentials, or environment; ambient xtrace redirection is removed. The host collector bounds trace events, streams and deduplicates them, checks all source digests before/after, rejects foreign/malformed locations, and retains only relative source identities and executed line sets. A real Bash regression exercises a nested script, function, intentionally skipped branch, secret-shaped input not present in the output, and nonzero exit status. The independent verifier requires the complete tracked shell source inventory and actual installer/runner/assessment execution where applicable. These raw executed-line sets are **not** a shell coverage percentage or branch denominator; unexecuted scripts remain present, container/other host processes and independent static executable-line/branch mapping must still be measured. No normal runtime scripts, commands or container privileges are modified. Hosted validation is required.

The initial shell collector candidate `4029fdc` [run 53234093861](https://github.com/shoyt/ucap/actions/runs/53234093861) failed the real Bash probe's trace validation before system execution. The successor adds fixed diagnostic categories (and only verified tracked source identifiers/integer line values for range failures) so the cause can be investigated without outputting command text or trace data. No failed trace is credited.

The diagnostic candidate `2467605` [run 53234417680](https://github.com/shoyt/ucap/actions/runs/53234417680) identified bounded Bash parser epilogue events at physical EOF + 2 in both the main and nested probe scripts. These are not executable source lines. The collector now derives physical line count and the narrow EOF boundary from exact source bytes, records terminal event counts separately, and gives them no executed-line credit; foreign or farther out-of-range locations remain fatal. Regression assertions require both terminal counts and no credit past the real source length. Hosted requalification is pending.

The terminal-event interpretation above was a rejected hypothesis. Candidate `5604ac3` [run 53234770015](https://github.com/shoyt/ucap/actions/runs/53234770015) failed the actual source-line probe: the multiline DEBUG trap shifted the physical source location by two lines, including the skipped command. The correction uses a single physical trap line, explicitly verifies executed and skipped commands, and restores strict source bounds with no terminal-event allowance. No prior shell trace is credited. Hosted validation is pending.

The [signed CI CLI candidate `d8aa236`, run 53233228866](https://github.com/shoyt/ucap/actions/runs/53233228866) succeeded with 71 indexed results, including actual pass (exit 0), blocked successor (exit 1) and revoked credentials (exit 2). [Artifact 18440460325](https://github.com/shoyt/ucap/actions/runs/53233228866/artifacts/18440460325) published SHA-256 `ac368d080d157fa22f8afe38e7a76a7b80cd2863fcbbdf4a13c4357118d2d7b8`. Hosted provenance verified JS source-line union 1296/1843 (70.32%), exact branch paths 877/1908 (45.96%), exact-location lines 822/1838, statements 908/2118 and functions 136/402; Python unit lines 1228/1845 (66.56%), branches 277/474 (58.44%). These are scoped diagnostics, not qualification, and the independent local archive download remains unavailable.

## Disposable host Python subprocess evidence

The exact source tree at `aba296b` was recovered through GitHub's blob API and all 329 tracked blob identities and modes were checked locally; both shell probe regressions passed. The hosted pipeline remains the authority for integrated Docker execution.

The system and access suites now run with a private verification-only venv using the already pinned, hash-validated coverage.py 7.17.0 wheel. A trusted venv startup file enables the pure-Python tracer only for file-based Python invocations under the test checkout, including isolated child interpreters; inline Python, other interpreters and deployment images are untouched. A real subprocess probe verifies a child launched from another directory, exact branch decisions, skipped source and the unexecuted-file denominator. The wrapper bounds private data files, discards the temporary databases, and retains branch-enabled raw JSON separately for both suites. The production inventory verifier rederives the combined unit and host metrics only if the per-file executable line and branch arc sets agree exactly, checks the actual system CLI, host check and synthetic Git provisioner execution, and does not give credit twice. The standalone inventory tests reject moved locations, missing suite and absent required entry-point execution. No values, arguments, command text or credentials are retained by the coverage collector.

The launcher's intentional absolute `/usr/bin/python3` path is preserved; it and other unobserved interpreters, container processes, inline scripts, independent decision edges and mutation evidence remain unqualified. An access suite with no measured production Python source receives zero hits, not an omitted denominator. These are scoped diagnostics only. The isolated subprocess and inventory tests passed locally; integrated qualification is pending hosted execution.


## Partial critical mutation catalog: local evidence and mounted key custody

With pinned Node 26.15.1, npm 11.21.3, lockfile install and Vitest 5.1.2 in the recovered executor, the seven new actual-filesystem regressions passed. Targeted unit-only measurement for `packages/evidence/src/files.ts`: 55/55 executable lines (100%), 30/32 branch paths (93.75%), 61/63 statements (96.82%) and 12/12 functions (100%). Short/changing-file read behavior still requires direct negative testing; this does not qualify the evidence subsystem or project. Root ownership and race-sensitive behavior need appropriate host-qualified tests. No source exclusion has been added.

A stable 12-entry critical catalog changes one exact source location at a time in an independent temporary copy, runs a clean baseline and every mutant against the same seven filesystem tests, and recognizes only an actual designated failed assertion (including Vitest's explicit promise-resolved-instead-of-rejected assertion), not a compile error, infrastructure failure, unrelated assertion or test-count change. Initial classifier recognized only one of the 12 failed tests because Vitest reports resolved-promise rejection assertions with a separate error marker; the corrected classifier verifies that specific assertion stack and exact test file, not arbitrary errors. The key alias regression tests the actual parent alias before an independent final-component check; the invalid-version regression provisions an invalidly labeled synthetic key to verify substantive denial. The final local report detected **12/12** designated behavioral mutants, and independent exact-source and negative provenance checks passed. CI runs this catalog and retains an exact-candidate hash-bound report against its fixed source/test/catalog identities, expected assertion IDs, mutated code digest and actual test outcomes; incomplete or surviving results fail. The full critical catalog, non-equivalent general mutations, independent decision edges, system/evaluator/runtime coverage and qualification remain open.

The [corrected Bash trace candidate `aba296b`, run 53235807673](https://github.com/shoyt/ucap/actions/runs/53235807673) completed the hosted pipeline, with 73 indexed results and 13 signed materials. The hosted trace verified 60 distinct executed shell lines across 6 observed files out of the complete 17-file shell inventory (not a coverage percentage). Hosted JS/TS source-line union 1296/1843, exact branch paths 877/1908; Python unit lines 1229/1874, branch paths 277/486. [Artifact 18440547316](https://github.com/shoyt/ucap/actions/runs/53235807673/artifacts/18440547316) SHA-256 `2b62624cced454b4e23843129dbee72b6d3ec2871fa7833329a7a64df3c80007` was downloaded after recovery of the executor. Local validation checked the archive byte digest, exact 329-file Git blob inventory and mode, revision/tree metadata against GitHub, all 73 result and 13 material hashes, bundled rehearsal signature, and replayed the exact-candidate result, CI signature, runtime/browser/SDK/shell/Python coverage, restore, paired-workload, and release review consistency checks. The executor source snapshot was verified against the GitHub object inventory rather than a locally cloned Git checkout; no independent trusted signer or final qualification is implied.

## Exact-build canonical runtime maps (diagnostic, not source qualification)

The downloaded, digest-verified historical `aba296b` archive permits an independent development replay of the runtime map algorithm with byte-identical compiled backend and browser builds. All 143 backend observations shared the exact static AST map for their corresponding build, and both actual Chromium observations matched the seven first-party browser source maps. A zero-count AST-derived map is registered for every exact compiled backend source, first-party browser source and directly executed SDK/CI program before merging real raw captures. The merger accepts identical statement/function/branch maps and counter IDs only, unions repeated hits without counting them twice, rejects changes, and leaves unobserved compiled modules at zero. Seven unit-inventory files are explicitly listed as not covered by this runtime-map scheme; eight of the 36 mapped files had no actual runtime observation.

The local replay of this **historical** evidence produced 1106/1519 build-map lines, 1197/1694 branch-path IDs, 1205/1737 statements and 290/373 functions. The converter has incomplete original locations (empty points or null source columns): 521 statement maps (456 hit), 154 function maps (133 hit) and 710 branch-path maps (515 hit). These remain in the raw build-map denominators and are separately reported as incomplete, **not** credited as exact original source branch coverage. The existing full-source Vitest denominator, exact-location overlay and source-line union are unchanged. The unit, runtime and independent decision-edge thresholds remain open. Exact source hashes, all expected raw observation identities, counter inventories, missing source-location counts and aggregate counts are independently checked. Local real-child and negative report tests passed; the new diagnostic must be replayed on the new hosted candidate before attributing any result to that candidate.

### Empty access-suite Python report correction

The [host Python candidate `686985a`, run 53236601034](https://github.com/shoyt/ucap/actions/runs/53236601034) passed actual system and access functional scenarios but failed final coverage reconciliation, so signing was skipped. The failed [artifact 18440797518](https://github.com/shoyt/ucap/actions/runs/53236601034/artifacts/18440797518), SHA-256 `02a50cd65a3e97844b42d5b9e8333facc1362c6e098d7f006f15e3b2b144c95c`, was downloaded and hash verified. Its raw system report had real branch data and all required entry points (729/1911 lines and 134/496 branch paths). The unit report measured 1257/1911 lines and 285/496 branch paths. The actual access report had zero hits across all 1911 executable source lines and no branch dataset (`branch_coverage: false`); coverage.py omitted arc metrics because no measurable production Python code executed. The independently checked line inventory exactly matched unit source and the system branch denominator exactly matched the unit branch denominator. The corrected reconciler accepts this specific empty access shape only after verifying every zero-hit file, exact missing-line set and aggregate absence of branch data; it reports `branches: null` and an explicit unmeasured-suite status. No hits or branch denominators are manufactured, and every other report is still required to be branch-bearing. Local negative tests passed; the corrected historical replay against all 21 exact Python source blobs measured 1367/1911 line union and 315/496 branch union. This is a diagnostic reconstruction, not a passing original run or release qualification. Fresh hosted proof remains required.


## Actual short-lived worker process instrumentation

The [evidence mutation candidate `686345a`, run 53237432274](https://github.com/shoyt/ucap/actions/runs/53237432274) recorded all 12 designated behavioral mutants detected in the hosted control-plane stage and passed the actual system/access functional scenarios; it then encountered the already documented empty access Python report failure and skipped signing. [Failed artifact 18441286900](https://github.com/shoyt/ucap/actions/runs/53237432274/artifacts/18441286900) SHA-256 `8e297d71f30861d7d565530352c63e0a2e20c6743807c7194867f23f9a21c8e9` was downloaded, digest checked and its partial critical mutation report independently verified against the exact unchanged catalog, test and source bytes. The partial catalog is not whole-project mutation qualification.

The disposable Compose override now includes an exact source-bound, percent-encoded data-URL preload only on the test worker. This captures completed real claim, finish, heartbeat, runner-status and health Node subprocesses, including actual launcher and test-driven authorization cases. The preload checks the explicit compiled entrypoint allowlist, uses an in-process inspector session (no listener), retains only first-party compiled range/counter data, preserves ordinary stdout and native exit status, and writes a bounded private atomic file in the existing worker tmpfs. The fixed drain validates private regular files, strict random capture identities, size/count bounds and exact source inventory; it never reads logs, environment or credentials. Only identical normalized range data is grouped, with all distinct capture IDs retained. Source hashes and UTF-16 code lengths are proven against the exact compiled image, no new mounts/ports/privileges are introduced, and the regular Compose/launcher path remains unchanged. Coverage collection failure fails the disposable invocation or pipeline rather than claiming coverage. The hosted system/access proof requires the actually expected worker entrypoints, successful system completion and revoked access completion with the correct nonzero exit, no duplicated capture IDs, and an independently validated collector identity. Canonical runtime and existing overlays reconcile those raw captures without duplicating hits or moving source denominators.

Local real Node probes verified untaken branches, nonzero exit preservation, unmodified stdout, skipped non-allowlisted process, secret-value nonretention, exact-data grouping, bounded drain, duplicate/foreign-source rejection, and no repeated credit from drained data. Independent proof tamper tests passed. Hosted end-to-end proof remains required; force-killed children and other unobserved one-offs, independent restore projects, evaluator containers, and all remaining source/invariant/mutation requirements are not covered by this increment. 

## Exact evaluator sandbox coverage

The canonical-map candidate `6625081` [run 53237999786](https://github.com/shoyt/ucap/actions/runs/53237999786) reached the final Python inventory step after the system and access suites, then failed at the same already identified empty-access reconciliation error. It is not a passing integrated candidate. The succeeding candidates contain the strict empty-report fix and require fresh hosted proof.

The disposable system suite now repeats the entire authorized fixture catalog in the same locally pinned evaluator image, using the exact production launcher options (rootless daemon, discarded capabilities, enforced seccomp and resource limits, read-only snapshot and root filesystem, no network, private 64 KiB output tmpfs). The only invocation change is a trusted test-only Node import; the production evaluator and launcher are unchanged and its actual isolation checks still execute. An in-process inspector captures only the three explicit evaluator source URLs, verifies source digests and UTF-16 lengths against the checkout, and transmits bounded compressed range/counter data within the existing 8 KiB stderr budget, leaving the original stdout and its 64 KiB budget intact. The collector rejects invalid framing, excess output, malformed or trailing compressed data, incomplete/foreign script inventories, changed observations, image drift and nonzero exit. Each attempt is cleaned by the existing launcher. Every instrumented observation must match the uninstrumented isolated baseline for the same pinned snapshot, which the independent provenance verifier also binds to stored API evidence and the actual built image. Source-line, exact-location, and canonical runtime-map diagnostics reconcile these captures without changing any existing denominator. This does not claim isolation-failure coverage or whole-project decision-edge or mutation qualification.

Local real Node collector probes (using the exact configuration and static evaluator modules but a development-only entrypoint, not a sandbox) exercised both output budgets, result/exit preservation, compressed-frame rejection, source/range validation and independent verifier tamper cases. Static checks passed with the existing nonblocking diagnostics. Only the hosted disposable test can validate the complete evaluator image, all actual fixtures and isolation guarantees.

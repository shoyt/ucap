"""Reject forged or incomplete evidence for the partial critical mutation catalog."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from verify_results import check_critical_file_mutations, check_critical_ci_mutations, check_critical_envelope_mutations, check_critical_request_mutations, check_critical_guidance_mutations, check_critical_profile_mutations, check_critical_credential_mutations, check_critical_credential_input_mutations, check_critical_recover_host_mutations, check_critical_provision_mutations, check_critical_project_guard_mutations, check_critical_source_admission_mutations, check_critical_web_client_mutations, check_critical_config_parser_mutations, check_critical_access_adapter_mutations, check_critical_resources_adapter_mutations, check_critical_authenticator_adapter_mutations, check_critical_sdk_client_mutations, check_critical_evidence_store_mutations, check_critical_worker_dispatch_mutations, check_critical_worker_finish_mutations, check_critical_directory_adapter_mutations, check_critical_runner_status_mutations, check_critical_worker_rotation_mutations, check_critical_http_boundary_mutations, check_critical_worker_claim_mutations, check_critical_worker_heartbeat_mutations, check_critical_worker_health_mutations, check_critical_worker_resident_mutations, check_critical_core_pool_mutations, check_critical_sdk_quickstart_mutations


class MutationEvidence(unittest.TestCase):
    def test_sdk_quickstart(self):
        self.rejection_cases("sdk-quickstart", "sdk/javascript/quickstart.mjs",
                             "tests/sdk-quickstart-mutations.json", "tests/sdk-quickstart-invariants.test.mjs",
                             ["sdk/javascript/index.mjs"], check_critical_sdk_quickstart_mutations)

    def test_core_pool(self):
        self.rejection_cases("core-pool", "packages/core/src/index.ts",
                             "tests/core-pool-mutations.json", "tests/core-pool-invariants.test.ts",
                             ["packages/core/src/ci-event.ts",
                              "packages/core/src/guidance.ts",
                              "packages/core/src/jobs.ts",
                              "packages/core/src/profile.ts",
                              "contracts/fixtures.json",
                              "contracts/repository-sources.json"], check_critical_core_pool_mutations)

    def test_worker_claim(self):
        self.rejection_cases("worker-claim", "apps/worker/src/claim.ts",
                             "tests/worker-claim-mutations.json", "tests/worker-claim-invariants.test.ts",
                             ["apps/worker/src/dispatch.ts",
                              "tests/worker-command-probe.ts"], check_critical_worker_claim_mutations)

    def test_worker_heartbeat(self):
        self.rejection_cases("worker-heartbeat", "apps/worker/src/heartbeat.ts",
                             "tests/worker-heartbeat-mutations.json", "tests/worker-heartbeat-invariants.test.ts",
                             ["apps/worker/src/dispatch.ts",
                              "tests/worker-command-probe.ts"], check_critical_worker_heartbeat_mutations)

    def test_worker_health(self):
        self.rejection_cases("worker-health", "apps/worker/src/health.ts",
                             "tests/worker-health-mutations.json", "tests/worker-health-invariants.test.ts",
                             ["tests/worker-command-probe.ts"], check_critical_worker_health_mutations)

    def test_worker_resident(self):
        self.rejection_cases("worker-resident", "apps/worker/src/main.ts",
                             "tests/worker-resident-mutations.json", "tests/worker-resident-invariants.test.ts",
                             ["apps/worker/src/rotation.ts",
                              "tests/worker-command-probe.ts"], check_critical_worker_resident_mutations)

    def test_http_boundary(self):
        self.rejection_cases("http-boundary", "apps/api/src/main.ts",
                             "tests/http-boundary-mutations.json", "tests/http-boundary.test.ts",
                             ["apps/api/src/access.ts",
                              "apps/api/src/problem.ts",
                              "apps/api/src/request.ts",
                              "apps/api/src/resources.ts",
                              "apps/api/src/source-admission.ts",
                              "contracts/openapi.json",
                              "packages/identity/src/credentials.ts",
                              "tsconfig.base.json",
                              "apps/api/tsconfig.json",
                              "packages/core/tsconfig.json",
                              "packages/identity/tsconfig.json",
                              "packages/evidence/tsconfig.json"], check_critical_http_boundary_mutations)

    def test_worker_rotation(self):
        self.rejection_cases("worker-rotation", "apps/worker/src/rotation.ts",
                             "tests/worker-rotation-mutations.json", "tests/worker-rotation-invariants.test.ts",
                             [], check_critical_worker_rotation_mutations)

    def test_runner_status(self):
        self.rejection_cases("runner-status", "apps/worker/src/runner-status.ts",
                             "tests/runner-status-mutations.json", "tests/runner-status-invariants.test.ts",
                             [], check_critical_runner_status_mutations)

    def test_directory_adapter(self):
        self.rejection_cases("directory-adapter", "packages/identity/src/directory.ts",
                             "tests/directory-adapter-mutations.json", "tests/directory-adapter-invariants.test.ts",
                             ["packages/identity/src/credentials.ts",
                              "packages/identity/src/login-budget.ts"], check_critical_directory_adapter_mutations)

    def test_worker_finish(self):
        self.rejection_cases("worker-finish", "apps/worker/src/finish.ts",
                             "tests/worker-finish-mutations.json", "tests/worker-finish-invariants.test.ts",
                             ["apps/worker/src/dispatch.ts",
                              "packages/core/src/profile.ts",
                              "contracts/fixtures.json",
                              "contracts/repository-sources.json"], check_critical_worker_finish_mutations)

    def test_worker_dispatch(self):
        self.rejection_cases("worker-dispatch", "apps/worker/src/dispatch.ts",
                             "tests/worker-dispatch-mutations.json", "tests/worker-dispatch-invariants.test.ts",
                             ["packages/core/src/profile.ts",
                              "contracts/fixtures.json",
                              "contracts/repository-sources.json"], check_critical_worker_dispatch_mutations)

    def test_evidence_store(self):
        self.rejection_cases("evidence-store", "packages/evidence/src/index.ts",
                             "tests/evidence-store-mutations.json", "tests/evidence-store-invariants.test.ts",
                             ["packages/evidence/src/envelope.ts",
                              "packages/evidence/src/files.ts"], check_critical_evidence_store_mutations)

    def test_sdk_client(self):
        self.rejection_cases("sdk-client", "sdk/javascript/index.mjs",
                             "tests/sdk-client-mutations.json", "tests/sdk-client-invariants.test.mjs",
                             [], check_critical_sdk_client_mutations)

    def test_authenticator_adapter(self):
        self.rejection_cases("authenticator-adapter", "packages/identity/src/index.ts",
                             "tests/authenticator-adapter-mutations.json", "tests/authenticator-adapter.test.ts",
                             ["packages/identity/src/credentials.ts",
                              "packages/identity/src/login-budget.ts",
                              "packages/identity/src/directory.ts"], check_critical_authenticator_adapter_mutations)

    def test_resources_adapter(self):
        self.rejection_cases("resources-adapter", "apps/api/src/resources.ts",
                             "tests/resources-adapter-mutations.json", "tests/resources-adapter.test.ts",
                             ["apps/api/src/problem.ts",
                              "packages/core/src/index.ts",
                              "packages/core/src/ci-event.ts",
                              "packages/core/src/profile.ts",
                              "packages/core/src/jobs.ts",
                              "packages/core/src/guidance.ts",
                              "contracts/fixtures.json",
                              "contracts/repository-sources.json"], check_critical_resources_adapter_mutations)

    def test_access_adapter(self):
        self.rejection_cases("access-adapter", "apps/api/src/access.ts",
                             "tests/access-adapter-mutations.json", "tests/access-adapter.test.ts",
                             ["apps/api/src/problem.ts"], check_critical_access_adapter_mutations)

    def test_config_parser(self):
        self.rejection_cases("config-parser", "evaluator/config.mjs",
                             "tests/config-parser-mutations.json", "tests/config-parser-critical.test.mjs",
                             [], check_critical_config_parser_mutations)

    def test_web_client(self):
        self.rejection_cases("web-client", "apps/web/src/client.ts",
                             "tests/web-client-mutations.json", "tests/web-client.test.ts",
                             [], check_critical_web_client_mutations)

    def test_evidence_files(self):
        self.rejection_cases("evidence-files", "packages/evidence/src/files.ts",
                             "tests/evidence-file-mutations.json", "tests/evidence-files.test.ts",
                             ["packages/evidence/src/envelope.ts"], check_critical_file_mutations)

    def test_ci_event(self):
        self.rejection_cases("ci-event", "packages/core/src/ci-event.ts",
                             "tests/ci-event-mutations.json", "tests/ci-event-invariants.test.ts",
                             [], check_critical_ci_mutations)

    def test_evidence_envelope(self):
        self.rejection_cases("evidence-envelope", "packages/evidence/src/envelope.ts",
                             "tests/evidence-envelope-mutations.json", "tests/evidence-envelope-invariants.test.ts",
                             [], check_critical_envelope_mutations)

    def test_request(self):
        self.rejection_cases("request", "apps/api/src/request.ts",
                             "tests/request-mutations.json", "tests/request.test.ts",
                             ["apps/api/src/problem.ts"], check_critical_request_mutations)

    def test_guidance(self):
        self.rejection_cases("guidance", "packages/core/src/guidance.ts",
                             "tests/guidance-mutations.json", "tests/guidance-invariants.test.ts",
                             ["packages/core/src/profile.ts", "contracts/fixtures.json",
                              "contracts/repository-sources.json"], check_critical_guidance_mutations)

    def test_profile(self):
        self.rejection_cases("profile", "packages/core/src/profile.ts",
                             "tests/profile-mutations.json", "tests/profile-invariants.test.ts",
                             ["contracts/fixtures.json", "contracts/repository-sources.json"],
                             check_critical_profile_mutations)

    def test_credential(self):
        self.rejection_cases("credential", "packages/identity/src/credentials.ts",
                             "tests/credential-mutations.json", "tests/credential-invariants.test.ts",
                             [], check_critical_credential_mutations)

    def test_credential_input(self):
        self.rejection_cases("credential-input", "packages/identity/src/input.ts",
                             "tests/credential-input-mutations.json", "tests/credential-input.test.ts",
                             ["packages/identity/src/credentials.ts"], check_critical_credential_input_mutations)

    def test_source_admission(self):
        self.rejection_cases("source-admission", "apps/api/src/source-admission.ts",
                             "tests/source-admission-mutations.json", "tests/source-admission.test.ts",
                             [], check_critical_source_admission_mutations)

    def test_provision(self):
        self.rejection_cases("provision", "deploy/provision.mjs",
                             "tests/provision-mutations.json", "tests/provision-invariants.test.mjs",
                             [], check_critical_provision_mutations)

    def test_project_guard(self):
        self.rejection_cases("project-guard", "scripts/prepare-project.py",
                             "tests/prepare-project-mutations.json", "tests/prepare-project.py",
                             ["scripts/launcher.py", "scripts/git_source.py", "scripts/git_pack.py"],
                             check_critical_project_guard_mutations,
                             runner="tests/prepare-project-mutations.py")

    def test_recover_host(self):
        self.rejection_cases("recover-host", "scripts/recover.py",
                             "tests/recover-host-mutations.json", "tests/recover-host.py",
                             [], check_critical_recover_host_mutations,
                             runner="tests/recovery-host-mutations.py")

    def rejection_cases(self, label, source, catalog, suite, dependencies, verify,
                        runner="tests/evidence-file-mutations.mjs"):
        entries = json.loads((ROOT / catalog).read_text())
        paths = [source, catalog, suite, runner, *dependencies]
        original = (ROOT / source).read_text()
        # This is a mock verifier input, never counted as behavioral evidence.
        report = {"scope": f"partial-critical-catalog-{label}", "qualifies": False,
                  "materials": {p: hashlib.sha256((ROOT / p).read_bytes()).hexdigest() for p in paths},
                  "baseline": {"exitCode": 0, "tests": sorted({e["expectedTest"] for e in entries})},
                  "total": len(entries), "detected": len(entries), "outcomes": []}
        for entry in entries:
            report["outcomes"].append({"id": entry["id"], "expectedTest": entry["expectedTest"],
                                       "mutatedSha256": hashlib.sha256(original.replace(entry["before"],
                                                                                       entry["after"], 1).encode()).hexdigest(),
                                       "result": "behavior-detected", "exitCode": 1,
                                       "failedTests": [entry["expectedTest"]],
                                       "assertionFailedTests": [entry["expectedTest"]]})
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            path = folder / f"critical-mutations-{label}.json"
            path.write_text(json.dumps(report))
            verify(folder)
            for change in (
                lambda value: value.update(qualifies=True),
                lambda value: value.update(detected=0),
                lambda value: value["baseline"]["tests"].pop(),
                lambda value: value["outcomes"].pop(),
                lambda value: value["materials"].update({source: "0" * 64}),
                lambda value: value["outcomes"][0].update(mutatedSha256="0" * 64),
                lambda value: value["outcomes"][0].update(exitCode=0),
                lambda value: value["outcomes"][0].update(result="infrastructure-error"),
                lambda value: value["outcomes"][0].update(assertionFailedTests=[]),
            ):
                changed = copy.deepcopy(report)
                change(changed)
                path.write_text(json.dumps(changed))
                with self.assertRaises(ValueError):
                    verify(folder)


if __name__ == "__main__":
    unittest.main()

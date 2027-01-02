"""Check one downloaded rehearsal against a trusted checkout. No network access."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from alpine_review import vendor_summary
from image_review import release_summary, require_current
from readiness import check_self, check_load, check_restore
from verify_results import required_outputs, compare_reports, check_browser, check_browser_coverage, check_ci_event, check_queue_admission, check_runtime_coverage, check_directory_coverage, check_shell_coverage, check_critical_config_parser_mutations, check_critical_web_client_mutations, check_critical_file_mutations, check_critical_ci_mutations, check_critical_envelope_mutations, check_critical_request_mutations, check_critical_guidance_mutations, check_critical_profile_mutations, check_critical_credential_mutations, check_critical_credential_input_mutations, check_critical_recover_host_mutations, check_critical_provision_mutations, check_critical_project_guard_mutations, check_critical_source_admission_mutations, check_sdk_coverage, check_sdk_ci_coverage, check_sdk_quick_coverage, check_evaluator_coverage, check_evidence_db_coverage, check_guidance_coverage, check_oneoff_coverage, check_provision_coverage, check_project_guard, check_identity_race, check_source_pressure, check_decision_inventory, check_decision_trace, check_browser_decision_trace, check_service_decision_trace, check_general_mutations, check_python_coverage, check_runtime_overlay, check_runtime_lines, check_runtime_canonical


def require(valid, message):
    if not valid:
        raise ValueError(message)


def digest(path):
    require(path.is_file() and not path.is_symlink(), "Missing or linked input")
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def check_review(folder, key, signature):
    require(not key.resolve().is_relative_to(folder.resolve()), "Review key must come from outside the archive")

    def public_bytes(path):
        return subprocess.check_output(["openssl", "pkey", "-pubin", "-in", path,
                                        "-outform", "DER"], timeout=10)

    require(public_bytes(key) != public_bytes(folder / "rehearsal.pub"), "Cannot reuse rehearsal key")
    subprocess.run(["openssl", "pkeyutl", "-verify", "-rawin", "-pubin", "-inkey", key,
                    "-sigfile", signature, "-in", folder / "provenance.json"], check=True, timeout=10, capture_output=True)


def check(folder, current=False, review_key=None, review_signature=None):
    root = Path(__file__).resolve().parents[1]
    subprocess.run(["openssl", "pkeyutl", "-verify", "-rawin", "-pubin", "-inkey",
                    "rehearsal.pub", "-sigfile", "provenance.sig", "-in", "provenance.json"],
                   cwd=folder, check=True, timeout=10)

    def git(ref):
        return subprocess.check_output(["git", "rev-parse", ref], cwd=root, text=True).strip()

    def load(name):
        return json.loads((folder / name).read_text())

    def verify(mapping):
        for name, value in mapping.items():
            require(Path(name).name == name and digest(folder / name) == value,
                    "Artifact digest mismatch")

    provenance = load("provenance.json")
    require(provenance["scope"] == "Synthetic CI rehearsal only", "Unexpected assurance scope")
    require(provenance["revision"] == git("HEAD") and provenance["tree"] == git("HEAD^{tree}")
            and provenance["lockfile"] == digest(root / "package-lock.json"), "Checkout mismatch")
    require(set(provenance["materials"]) == {"verification.json", "sbom.json", "queue.json",
                                            "secret-scan.json", "vitest.json", "scanner.txt",
                                            "alpine-main.json", "alpine-comparisons.json", "os-api.json", "os-evaluator.json", "os-db.json",
                                            "os-review.ndjson", "release-review.md"}, "Missing material")
    verify(provenance["materials"])
    results = load("verification.json")
    require(results["revision"] == provenance["revision"], "Test revision mismatch")
    catalog = json.loads((root / "contracts/fixtures.json").read_text())
    require(set(required_outputs(catalog)) == set(results["sha256"]), "Unexpected test inventory")
    verify(results["sha256"])
    compare_reports(folder, catalog)
    check_browser(folder)
    check_browser_coverage(folder)
    check_ci_event(folder, catalog)
    check_queue_admission(load("queue-admission.json"))
    check_runtime_coverage(folder)
    check_directory_coverage(folder)
    check_shell_coverage(folder)
    check_critical_config_parser_mutations(folder)
    check_critical_web_client_mutations(folder)
    check_critical_file_mutations(folder)
    check_critical_ci_mutations(folder)
    check_critical_envelope_mutations(folder)
    check_critical_request_mutations(folder)
    check_critical_guidance_mutations(folder)
    check_critical_profile_mutations(folder)
    check_critical_credential_mutations(folder)
    check_critical_credential_input_mutations(folder)
    check_critical_recover_host_mutations(folder)
    check_critical_provision_mutations(folder)
    check_critical_project_guard_mutations(folder)
    check_critical_source_admission_mutations(folder)
    check_sdk_coverage(folder)
    check_sdk_ci_coverage(folder)
    check_sdk_quick_coverage(folder)
    check_evaluator_coverage(folder, catalog)
    check_evidence_db_coverage(folder)
    check_guidance_coverage(folder)
    check_oneoff_coverage(folder)
    check_provision_coverage(folder)
    check_project_guard(folder)
    check_identity_race(folder)
    check_source_pressure(folder)
    check_decision_inventory(folder)
    check_decision_trace(folder)
    check_browser_decision_trace(folder)
    check_service_decision_trace(folder)
    require(load("decision-service-trace.json")["images"] == {
        "application": provenance["images"]["ucap-local:1a"]["id"],
        "evaluator": provenance["images"]["ucap-evaluator:1a"]["id"]}, "Diagnostic service image mismatch")
    check_general_mutations(folder)
    require(load("evaluator-coverage.json")["image"] == provenance["images"]["ucap-evaluator:1a"]["id"], "Evaluator coverage image mismatch")
    check_python_coverage(folder)
    check_runtime_overlay(folder)
    check_runtime_lines(folder)
    check_runtime_canonical(folder)
    check_self(root, load("ucap.json"), provenance["images"])
    load_data = load("throughput.json")
    check_load(load_data, provenance["revision"], provenance["images"]["ucap-evaluator:1a"]["id"])
    expected_public = [load(f"{name}.json")["evidence"]["evidenceId"] for name in catalog]
    for scenario in ("system", "access"):
        check_restore(load(f"restore-{scenario}.json"), scenario, (folder / f"{scenario}.txt").read_text(), expected_public)
    summary = release_summary(folder, provenance["images"]) + vendor_summary(folder) + "\n"
    require((folder / "release-review.md").read_bytes() == summary.encode(), "Release review mismatch")
    if current:
        require_current(folder, datetime.now(timezone.utc))
    if review_key is not None:
        check_review(folder, review_key, review_signature)
    print(summary)
    print("PASS independent self-check and 120 paired-workload assessments")
    print("PASS rehearsal signature and", len(results["sha256"]), "indexed test results")
    if review_key is None:
        print("Key bundled with the rehearsal. Independent signer identity unverified.")
    else:
        print("PASS detached signature against supplied review key. Production remains on hold.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--require-current", action="store_true", help="Reject expired Trivy evidence")
    parser.add_argument("--review-key", type=Path, help="Externally trusted public key")
    parser.add_argument("--review-signature", type=Path, help="Detached signature of provenance.json")
    args = parser.parse_args()
    if bool(args.review_key) != bool(args.review_signature):
        parser.error("Supply both --review-key and --review-signature")
    check(args.folder, args.require_current, args.review_key, args.review_signature)

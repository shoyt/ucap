"""Behavior-specific critical mutations of the trusted project provisioning boundary."""
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SOURCE = "scripts/prepare-project.py"
SUITE = "tests/prepare-project.py"
CATALOG = "tests/prepare-project-mutations.json"
RUNNER = "tests/prepare-project-mutations.py"
OUTPUT = "critical-mutations-project-guard.json"
DEPENDENCIES = ("scripts/launcher.py", "scripts/git_source.py", "scripts/git_pack.py")


def require(condition):
    if not condition:
        raise ValueError("Invalid project guard mutation evidence")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def child(test):
    # Import only the exact copied synthetic suite; never invoke real Docker.
    spec = importlib.util.spec_from_file_location("project_guard_test", ROOT / SUITE)
    require(spec is not None and spec.loader is not None)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    loader = unittest.TestLoader()
    suite = (loader.loadTestsFromTestCase(module.ProjectGuard) if test == "all"
             else loader.loadTestsFromName(test, module.ProjectGuard))

    class Observed(unittest.TextTestResult):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self.observed = []

        def startTest(self, item):
            self.observed.append(item._testMethodName)
            super().startTest(item)

    result = unittest.TextTestRunner(stream=io.StringIO(), resultclass=Observed).run(suite)

    def titles(items):
        return sorted({getattr(item, "test_case", item)._testMethodName for item, _ in items})

    report = {"tests": sorted(result.observed),
              "failures": titles(result.failures), "errors": titles(result.errors),
              "skipped": titles(result.skipped),
              "other": len(result.expectedFailures) + len(result.unexpectedSuccesses)}
    print(json.dumps(report, sort_keys=True, separators=(",", ":")))
    return 0 if result.wasSuccessful() else 1


def execute(root, test):
    try:
        process = subprocess.run([sys.executable, "-I", "-B", str(root / RUNNER), "--child", test],
                                 cwd=root, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                 timeout=30, check=False)
        require(process.returncode in (0, 1) and 0 < len(process.stdout) <= 16384)
        report = json.loads(process.stdout)
        require(set(report) == {"tests", "failures", "errors", "skipped", "other"}
                and type(report["other"]) is int
                and all(isinstance(report[key], list) and report[key] == sorted(set(report[key]))
                        and all(isinstance(value, str) for value in report[key])
                        for key in ("tests", "failures", "errors", "skipped")))
        return process.returncode, report
    except (OSError, ValueError, TypeError, subprocess.SubprocessError):
        return 2, {"tests": [], "failures": [], "errors": [], "skipped": [], "other": 1}


def main(output):
    require(output.name == OUTPUT and not output.exists() and not output.is_symlink())
    paths = (SOURCE, SUITE, CATALOG, RUNNER, *DEPENDENCIES)
    require(all((ROOT / path).is_file() and not (ROOT / path).is_symlink() for path in paths))
    materials = {path: (ROOT / path).read_bytes() for path in paths}
    source = materials[SOURCE].decode("utf-8")
    entries = json.loads(materials[CATALOG])
    require(isinstance(entries, list) and 0 < len(entries) <= 64
            and len({entry["id"] for entry in entries}) == len(entries))
    for entry in entries:
        require(set(entry) == {"id", "before", "after", "expectedTest"}
                and re.fullmatch(r"[a-z0-9-]{1,64}", entry["id"])
                and re.fullmatch(r"test_[a-z0-9_]{1,120}", entry["expectedTest"])
                and source.count(entry["before"]) == 1
                and entry["before"] != entry["after"])
    tests = sorted({entry["expectedTest"] for entry in entries})
    outcomes = []
    with tempfile.TemporaryDirectory(prefix="ucap-project-guard-mutants-") as directory:
        root = Path(directory)
        for path, content in materials.items():
            target = root / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)
        code, baseline = execute(root, "all")
        require(code == 0 and baseline == {"tests": tests, "failures": [], "errors": [],
                                           "skipped": [], "other": 0})
        for entry in entries:
            changed = source.replace(entry["before"], entry["after"], 1).encode()
            (root / SOURCE).write_bytes(changed)
            title = entry["expectedTest"]
            code, report = execute(root, title)
            detected = (code == 1 and report == {"tests": [title], "failures": [title],
                                                   "errors": [], "skipped": [], "other": 0})
            outcomes.append({"id": entry["id"], "expectedTest": title,
                             "mutatedSha256": digest(changed),
                             "result": "behavior-detected" if detected else "not-detected",
                             "exitCode": code, "failedTests": report["failures"],
                             "assertionFailedTests": report["failures"] if detected else []})
        (root / SOURCE).write_bytes(materials[SOURCE])
        require(all((root / path).read_bytes() == content for path, content in materials.items()))
    require(all((ROOT / path).read_bytes() == content for path, content in materials.items()))
    detected = sum(record["result"] == "behavior-detected" for record in outcomes)
    report = {"scope": "partial-critical-catalog-project-guard", "qualifies": False,
              "materials": {path: digest(content) for path, content in materials.items()},
              "baseline": {"exitCode": 0, "tests": tests},
              "total": len(entries), "detected": detected, "outcomes": outcomes}
    with output.open("x") as file:
        json.dump(report, file, sort_keys=True, separators=(",", ":"))
        file.write("\n")
    if detected != len(entries):
        print("Undetected project guard mutants: " + ", ".join(record["id"] for record in outcomes
                                                          if record["result"] != "behavior-detected"),
              file=sys.stderr)
    print(f"Critical catalog project-guard: {detected}/{len(entries)} behavior-detected")
    return 0 if detected == len(entries) else 1


if __name__ == "__main__":
    try:
        if len(sys.argv) == 3 and sys.argv[1] == "--child":
            require(sys.argv[2] == "all" or re.fullmatch(r"test_[a-z0-9_]{1,120}", sys.argv[2]))
            sys.exit(child(sys.argv[2]))
        require(len(sys.argv) == 2)
        sys.exit(main(Path(sys.argv[1])))
    except (ValueError, TypeError, KeyError, AttributeError, OSError, subprocess.SubprocessError):
        sys.exit("Project guard mutation evidence refused")

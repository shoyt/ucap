"""Validate a Python-only, branch-enabled source baseline without excluding files."""
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
VERSION = "7.17.0"


def require(valid, message):
    if not valid:
        raise ValueError(message)


def summarize(root, report):
    root = root.resolve()
    paths = {p.relative_to(root).as_posix() for p in (root / "scripts").rglob("*.py")
             if p.is_file()}
    require(report["meta"]["version"] == VERSION and report["meta"]["branch_coverage"] is True,
            "Unexpected Python coverage provider or branch setting")
    require(set(report["files"]) == paths, "Python source inventory mismatch")
    totals = {"lines": {"total": 0, "covered": 0}, "branches": {"total": 0, "covered": 0}}
    files = {}
    for path, data in sorted(report["files"].items()):
        source = (root / path).read_bytes()
        max_line = source.count(b"\n") + 1

        def valid_line(line):
            return type(line) is int and 1 <= line <= max_line

        executed = data["executed_lines"]
        missing = data["missing_lines"]
        require(not data["excluded_lines"] and len(executed) == len(set(executed))
                and len(missing) == len(set(missing)) and not set(executed) & set(missing)
                and all(valid_line(line) for line in executed + missing), "Invalid Python source lines")
        def valid_arc(arc):
            return (isinstance(arc, list) and len(arc) == 2
                    and valid_line(arc[0]) and type(arc[1]) is int
                    and 0 < abs(arc[1]) <= max_line)

        covered_arcs = data["executed_branches"]
        missing_arcs = data["missing_branches"]
        require(all(valid_arc(arc) for arc in covered_arcs + missing_arcs), "Invalid Python branch arc")
        hits = {tuple(arc) for arc in covered_arcs}
        misses = {tuple(arc) for arc in missing_arcs}
        require(len(hits) == len(covered_arcs) and len(misses) == len(missing_arcs)
                and not hits & misses, "Duplicate Python branch arc")
        summary = data["summary"]
        require(summary["excluded_lines"] == 0 and summary["covered_lines"] == len(executed)
                and summary["missing_lines"] == len(missing)
                and summary["num_statements"] == len(executed) + len(missing)
                and summary["covered_branches"] == len(hits)
                and summary["missing_branches"] == len(misses)
                and summary["num_branches"] == len(hits) + len(misses), "Python coverage count drift")
        counts = {
            "lines": {"total": summary["num_statements"], "covered": len(executed)},
            "branches": {"total": summary["num_branches"], "covered": len(hits)},
        }
        for metric, count in counts.items():
            for key, number in count.items():
                totals[metric][key] += number
        files[path] = {"sha256": hashlib.sha256(source).hexdigest(), **counts}
    total = report["totals"]
    require(total["num_statements"] == totals["lines"]["total"]
            and total["covered_lines"] == totals["lines"]["covered"]
            and total["num_branches"] == totals["branches"]["total"]
            and total["covered_branches"] == totals["branches"]["covered"]
            and total["excluded_lines"] == 0, "Python aggregate coverage drift")
    return {"scope": "python-unit-source-only", "qualifies": False, "provider": VERSION,
            "metrics": totals, "files": files,
            "missingQualificationEvidence": ["actual host/launcher subprocesses", "shell",
                                             "independent decision-edge coverage", "mutations"]}


def empty_access_metrics(report, unit):
    """A genuinely empty coverage.py process DB can omit the branch inventory.

    Validate every zero-hit source line against the independent branch-bearing
    unit inventory. No claim is made about unobserved access-suite arcs.
    """
    require(report["meta"]["version"] == VERSION and report["meta"]["branch_coverage"] is False
            and set(report["files"]) == set(unit["files"]), "Unexpected empty access coverage inventory")
    total = 0
    for path, data in report["files"].items():
        expected = unit["files"][path]
        lines = set(expected["executed_lines"]) | set(expected["missing_lines"])
        missing = data["missing_lines"]
        require(data["executed_lines"] == [] and data["excluded_lines"] == []
                and len(missing) == len(lines) and all(type(line) is int for line in missing)
                and set(missing) == lines and "executed_branches" not in data and "missing_branches" not in data,
                "Nonzero or inconsistent empty access source report")
        summary = data["summary"]
        require(summary["num_statements"] == summary["missing_lines"] == len(lines)
                and summary["covered_lines"] == summary["excluded_lines"] == 0
                and not any("branch" in key for key in summary), "Empty access source count drift")
        total += len(lines)
    summary = report["totals"]
    require(summary["num_statements"] == summary["missing_lines"] == total
            and summary["covered_lines"] == summary["excluded_lines"] == 0
            and not any("branch" in key for key in summary), "Empty access aggregate count drift")
    return {"lines": {"total": total, "covered": 0}, "branches": None}


def combine(root, reports):
    """Reconcile exact executable lines and arcs, never sum overlapping hits."""
    base_suites = {"unit", "system", "access"}
    require(set(reports) in (base_suites, base_suites | {"lifecycle"}), "Python coverage suites mismatch")
    lifecycle = "lifecycle" in reports
    empty_access = reports["access"]["meta"]["branch_coverage"] is False
    inventories = {suite: summarize(root, report) for suite, report in reports.items()
                   if not (suite == "access" and empty_access)}
    unit = inventories["unit"]
    suite_metrics = {suite: inventory["metrics"] for suite, inventory in inventories.items()}
    suite_status = {suite: "branch-bearing" for suite in inventories}
    if empty_access:
        suite_metrics["access"] = empty_access_metrics(reports["access"], reports["unit"])
        suite_status["access"] = "zero-source-execution-no-branch-measurement"
    # These three actual host entry points execute through the measured interpreter.
    required = {"scripts/check-host.py", "scripts/provision-synthetic-git.py", "scripts/ucap.py"}
    require(all(inventories["system"]["files"][path]["lines"]["covered"] > 0 for path in required),
            "Missing actual host Python entry point")
    if lifecycle:
        verifier_paths = {"scripts/verify_results.py", "scripts/verify-provenance.py",
                          "scripts/verify-1c.py", "scripts/readiness.py",
                          "scripts/image_review.py", "scripts/alpine_review.py"}
        require(all(inventories["lifecycle"]["files"][path]["lines"]["covered"] > 0
                    for path in verifier_paths), "Missing actual verification lifecycle entry point")
    metrics = {"lines": {"total": 0, "covered": 0}, "branches": {"total": 0, "covered": 0}}
    files = {}
    for path, baseline in unit["files"].items():
        record = {"sha256": baseline["sha256"]}
        for metric, hit_key, miss_key in (
            ("lines", "executed_lines", "missing_lines"),
            ("branches", "executed_branches", "missing_branches"),
        ):
            expected = None
            union = set()
            for suite, report in reports.items():
                if suite == "access" and empty_access:
                    # Its complete zero-hit line inventory was already reconciled;
                    # no branch inventory exists and no hits of either kind are credited.
                    continue
                require(inventories[suite]["files"][path]["sha256"] == baseline["sha256"],
                        "Python source digest mismatch")
                data = report["files"][path]
                canonical = tuple if metric == "branches" else int
                hits = {canonical(x) for x in data[hit_key]}
                misses = {canonical(x) for x in data[miss_key]}
                locations = hits | misses
                require(expected is None or expected == locations,
                        "Python executable location denominator mismatch")
                expected = locations
                union |= hits
            record[metric] = {"total": len(expected), "covered": len(union)}
            for key, number in record[metric].items():
                metrics[metric][key] += number
        files[path] = record
    scope = ("python-unit-host-and-verification-lifecycle-source-only" if lifecycle else
             "python-unit-and-disposable-host-process-source-only")
    return {"scope": scope, "qualifies": False,
            "provider": VERSION, "metrics": metrics, "files": files,
            "suiteMetrics": suite_metrics, "suiteStatus": suite_status,
            "missingQualificationEvidence": ["absolute-interpreter launcher invocations",
                                             "container and other unobserved processes", "shell",
                                             "independent decision-edge coverage", "mutations"]}


if __name__ == "__main__":
    try:
        if len(sys.argv) == 2:
            result = summarize(ROOT, json.loads(Path(sys.argv[1]).read_text()))
        elif len(sys.argv) in (4, 5):
            suites = ("unit", "system", "access", "lifecycle")[:len(sys.argv)-1]
            result = combine(ROOT, {suite: json.loads(Path(path).read_text())
                                    for suite, path in zip(suites, sys.argv[1:], strict=True)})
        else:
            raise ValueError("Expected one, three or four report inputs")
        print(json.dumps(result, indent=2))
    except (OSError, ValueError, KeyError, TypeError):
        sys.exit("Python coverage inventory could not be verified")

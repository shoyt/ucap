"""Reconcile Vitest's source report. This is not a full qualification gate."""
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
PATTERNS = (
    "apps/*/src/**/*.ts", "apps/*/src/**/*.tsx", "packages/*/src/**/*.ts",
    "evaluator/**/*.mjs", "sdk/javascript/*.mjs", "scripts/**/*.mjs", "deploy/**/*.mjs",
)
METRICS = ("lines", "branches", "statements", "functions")
EXCLUDED = {"sdk/javascript/test.mjs"}


def inventory(root=ROOT):
    return {p.relative_to(root).as_posix() for pattern in PATTERNS for p in root.glob(pattern)
            if p.is_file()} - EXCLUDED


def summarize(root, report):
    root = root.resolve()
    expected = inventory(root)
    actual = {}
    for path, metrics in report.items():
        if path == "total":
            continue
        relative = (root / path).resolve().relative_to(root).as_posix()
        if relative in actual:
            raise ValueError("Duplicate source path")
        actual[relative] = metrics
    if set(actual) != expected:
        raise ValueError(f"Source inventory mismatch: missing={sorted(expected-set(actual))}, "
                         f"extra={sorted(set(actual)-expected)}")

    files = {}
    totals = {metric: dict(total=0, covered=0, skipped=0) for metric in METRICS}
    for path in sorted(expected):
        values = {}
        for metric in METRICS:
            counts = {name: actual[path][metric][name] for name in ("total", "covered", "skipped")}
            if (any(type(n) is not int or n < 0 for n in counts.values())
                    or counts["covered"] + counts["skipped"] > counts["total"]):
                raise ValueError("Invalid coverage counts")
            values[metric] = counts
            for name, value in counts.items():
                totals[metric][name] += value
        files[path] = {"sha256": hashlib.sha256((root / path).read_bytes()).hexdigest(),
                       "counts": values}
    for metric, counts in totals.items():
        if any(report["total"][metric][name] != value for name, value in counts.items()):
            raise ValueError("Aggregate counts do not match files")
        counts["percent"] = 100 * counts["covered"] / counts["total"] if counts["total"] else None

    return {"scope": "vitest-source-only", "qualifies": False,
            "missingQualificationEvidence": ["system and browser process coverage",
                "Python and shell coverage", "decision-edge coverage",
                "database invariant and mutation evidence", "exact candidate release gates"],
            "sourceFiles": len(files), "metrics": totals, "files": files}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: coverage_inventory.py coverage-summary.json")
    try:
        print(json.dumps(summarize(ROOT, json.loads(Path(sys.argv[1]).read_text())), indent=2))
    except (ValueError, KeyError, TypeError, OSError):
        sys.exit("Coverage inventory or report could not be reconciled.")

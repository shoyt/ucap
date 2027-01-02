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


if __name__ == "__main__":
    try:
        if len(sys.argv) != 2:
            raise ValueError("Expected report input")
        print(json.dumps(summarize(ROOT, json.loads(Path(sys.argv[1]).read_text())), indent=2))
    except (OSError, ValueError, KeyError, TypeError):
        sys.exit("Python coverage inventory could not be verified")

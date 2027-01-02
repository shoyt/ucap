"""Structural mutation-result refusal cases; not actual behavioral detections."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "scripts"))
from verify_results import check_general_mutations, GENERAL_TARGETS


def digest(data):
    return hashlib.sha256(data).hexdigest()


paths = list(GENERAL_TARGETS)
sites = {
    paths[0]: [
        ("operator", ">=", ">"),
        ("update", "++", "--"),
        ("negation", "!", "!!"),
        ("integer", "60000", "60001"),
        ("boolean", "false", "true"),
    ],
    paths[1]: [("boolean", "true", "false")],
    paths[2]: [("integer", "8192", "8193")],
    paths[3]: [("integer", "4096", "4097")],
    paths[4]: [("operator", "!==", "===")],
    paths[5]: [("operator", "!==", "===")],
    paths[6]: [("operator", "!==", "===")],
    paths[7]: [("operator", "!==", "===")],
    paths[8]: [("operator", "!==", "===")],
    paths[9]: [("operator", "!==", "===")],
    paths[10]: [("operator", "!==", "===")],
    paths[11]: [("operator", "!==", "===")],
    paths[12]: [("operator", "!==", "===")],
    paths[13]: [("operator", "!==", "===")],
    paths[14]: [("operator", "!==", "===")],
    paths[15]: [("operator", "!==", "===")],
    paths[16]: [("operator", "!==", "===")],
    paths[17]: [("operator", "!==", "===")],
    paths[18]: [("operator", "!==", "===")],
    paths[19]: [("operator", "!==", "===")],
    paths[20]: [("operator", "!==", "===")],
    paths[21]: [("operator", "!==", "===")],
    paths[22]: [("operator", "!==", "===")],
    paths[23]: [("operator", "===", "!==")],
    paths[24]: [("operator", "===", "!==")],
    paths[25]: [("negation", "!", "!!")],
    paths[26]: [("boolean", "false", "true")],
}
unit = {"sourceFiles": 27, "files": {}}
inventory = {"scope": "partial-js-ts-general-mutation-operator-inventory", "qualifies": False,
             "sourceFiles": 27, "total": 31, "sites": 31, "files": {}}
reports = {}
statuses = ("behavior-detected", "survived", "non-assertion-failure",
            "syntax-invalid", "infrastructure-error", "behavior-detected", "behavior-detected", "behavior-detected",
            "behavior-detected", "behavior-detected", "behavior-detected", "behavior-detected", "behavior-detected",
            "behavior-detected", "behavior-detected", "behavior-detected", "behavior-detected",
            "behavior-detected", "behavior-detected", "behavior-detected", "behavior-detected", "behavior-detected", "behavior-detected", "behavior-detected", "behavior-detected", "behavior-detected", "behavior-detected", "behavior-detected",
            "behavior-detected", "behavior-detected", "behavior-detected")
number = 0
for path in paths:
    source = (root / path).read_bytes()
    text = source.decode()
    sha = digest(source)
    unit["files"][path] = {"sha256": sha}
    record = {"sha256": sha, "mutants": []}
    report = {"materials": {name: digest((root / name).read_bytes()) for name in (path, *GENERAL_TARGETS[path])},
              "baseline": {"exitCode": 0, "tests": ["synthetic assertion"]}, "outcomes": []}
    inventory["files"][path] = record
    reports[path] = report
    for operator, before, after in sites[path]:
        offset = text.index(before)
        start = len(text[:offset].encode("utf-16-le")) // 2
        end = start + len(before)
        changed = digest((text[:offset] + after + text[offset + len(before):]).encode())
        record["mutants"].append({"id": changed, "mutatedSha256": changed, "sites": [
            {"start": start, "end": end, "operator": operator, "original": before, "replacement": after}]})
        status = statuses[number]
        number += 1
        fail = status in ("behavior-detected", "non-assertion-failure")
        report["outcomes"].append({"id": changed, "result": status,
                                   "exitCode": 1 if fail else 0 if status == "survived" else None,
                                   "failedTests": ["synthetic assertion"] if fail else [],
                                   "assertionFailedTests": ["synthetic assertion"] if status == "behavior-detected" else []})
raw = json.dumps(inventory).encode()
result = {"scope": "partial-general-mutant-behavioral-run", "qualifies": False,
          "inventorySha256": digest(raw), "total": 31, "selected": 31, "attempted": 30,
          "completed": 29, "detected": 27, "unselected": 0, "reports": reports}

with tempfile.TemporaryDirectory() as directory:
    folder = Path(directory)
    (folder / "coverage-vitest-inventory.json").write_text(json.dumps(unit))

    def validate(i, r):
        data = json.dumps(i).encode()
        (folder / "general-mutation-inventory.json").write_bytes(data)
        r["inventorySha256"] = digest(data)
        (folder / "general-mutation-results.json").write_text(json.dumps(r))
        check_general_mutations(folder)

    validate(copy.deepcopy(inventory), copy.deepcopy(result))
    for bad in ("wrong-source", "wrong-bytes", "duplicate", "wrong-operator", "bad-site",
                "missing", "fake-assertion", "wrong-count", "qualification", "unknown-baseline",
                "nonassertion-as-detected"):
        i, r = copy.deepcopy(inventory), copy.deepcopy(result)
        mutant = i["files"][paths[0]]["mutants"][0]
        report = r["reports"][paths[0]]
        if bad == "wrong-source":
            i["files"][paths[0]]["sha256"] = "0" * 64
        elif bad == "wrong-bytes":
            mutant["mutatedSha256"] = mutant["id"] = "0" * 64
        elif bad == "duplicate":
            i["files"][paths[0]]["mutants"].append(copy.deepcopy(mutant))
        elif bad == "wrong-operator":
            mutant["sites"][0]["replacement"] = "=="
        elif bad == "bad-site":
            mutant["sites"][0]["start"] = True
        elif bad == "missing":
            report["outcomes"].pop()
        elif bad == "fake-assertion":
            report["outcomes"][0]["assertionFailedTests"] = []
        elif bad == "wrong-count":
            r["unselected"] = True
        elif bad == "qualification":
            r["qualifies"] = True
        elif bad == "unknown-baseline":
            report["baseline"]["tests"] = []
        else:
            report["outcomes"][2]["result"] = "behavior-detected"
        try:
            validate(i, r)
        except ValueError:
            continue
        raise AssertionError(f"Invalid general mutation proof accepted: {bad}")
print("PASS eleven structural general mutation refusal controls")

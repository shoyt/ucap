"""Independent checks of the bounded UCAP declarations and paired workload."""
import hashlib
import json
import math
import re


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_self(root, data, images):
    files = {name: (root / name).read_bytes() for name in ("package.json", "package-lock.json")}
    files["Dockerfile"] = (root / "deploy/Dockerfile").read_bytes()
    pairs = [[name, hashlib.sha256(files[name]).hexdigest()] for name in sorted(files)]
    snapshot = hashlib.sha256(json.dumps(pairs, separators=(",", ":")).encode()).hexdigest()
    manifest = data["evidence"]["manifest"]
    require(snapshot == manifest["snapshotDigest"] and manifest["fixture"] == "ucap",
            "Self-assessment source mismatch")
    require(manifest["imageId"] == images["ucap-evaluator:1a"]["id"], "Evaluator mismatch")

    # Only this repository's explicit final declaration is supported.
    lines = files["Dockerfile"].decode().rstrip().splitlines()
    require(lines[-1] == "USER 1000" and images["ucap-local:1a"]["user"] == "1000",
            "Unexpected final application user")
    package = json.loads(files["package.json"])
    lock = json.loads(files["package-lock.json"])
    require(lock["lockfileVersion"] == 3, "Unexpected lockfile format")
    entries = lock["packages"]
    count = 0
    for section in ("dependencies", "devDependencies"):
        pins = package.get(section, {})
        require(pins == entries[""].get(section, {}), "Root metadata mismatch")
        for name, version in pins.items():
            require(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version)
                    and entries["node_modules/" + name]["version"] == version,
                    "Root dependency mismatch")
            count += 1
    require(count > 0, "No root dependencies")
    expected = {
        "container-user": f"Dockerfile line {len(lines)} declares final-stage USER 1000. Effective runtime identity untested.",
        "lock-consistency": f"{count} exact root dependency pins match both lockfile v3 root metadata and node_modules entries. Workspaces and transitive dependencies untested.",
    }
    observations = data["evidence"]["result"]["observations"]
    report = data["assessment"]["report"]
    require(len(observations) == len(expected) and
            {row["procedure"]: row["detail"] for row in observations} == expected
            and all(row["outcome"] == "verified" for row in observations),
            "Self-assessment observations disagree with checkout")
    findings = report["findings"]
    require(len(findings) == len(expected) and {row["procedure"] for row in findings} == set(expected)
            and all(row["state"] == "verified" for row in findings) and report["gate"] == "pass"
            and report["score"] == 10 and report["coverage"] == 1 and not report["blockers"],
            "Unexpected self-assessment result")


def check_load(data, revision, evaluator):
    require(data["profile"] == "paired-static-v1" and data["revision"] == revision
            and data["evaluator"] == evaluator and data["lanes"] == 2
            and data["minimumBatchIntervalSeconds"] == 3 and data["completed"] == 120,
            "Unexpected load profile or identity")
    pairs = data["batches"]
    elapsed = data["elapsedSeconds"]
    require(len(pairs) == 60 and math.isfinite(elapsed) and elapsed >= 177
            and all(0 < b["admissionMs"] <= b["throughEvidenceMs"] <= elapsed * 1000
                    for b in pairs), "Invalid paired timings")
    times = sorted(b["throughEvidenceMs"] for b in pairs)
    require(times[29] == data["pairP50Ms"] and times[56] == data["pairP95Ms"]
            and abs(120 / elapsed - data["assessmentsPerSecond"]) <= 0.00051,
            "Load statistics mismatch")
    for n, sample in zip(range(0, 121, 20), data["databaseSamples"], strict=True):
        require(sample["pending"] == 0 and all(sample[k] == n for k in ("completed", "reports", "verified")),
                "Incomplete load history")
    require(set(data["services"]) == {"worker", "api", "db"}, "Missing service measurements")
    for limits in data["services"].values():
        require(limits["memory.max"] == "536870912" and limits["cpu.max"] == "100000 100000"
                and limits["pids.max"] == "96" and int(limits["memory.peak"]) > 0,
                "Unexpected load service limits")


def check_restore(data, scenario, log, expected_public):
    # Derive system recovery coverage from separately verified fixture
    # evidence identities, not from a hardcoded fixture cardinality or the
    # recovery result's own claimed total.
    require(len(expected_public) == len(set(expected_public)), "Duplicate expected evidence identity")
    total, retained = {"system": (len(expected_public), 0), "access": (11, 1)}[scenario]
    require(data["scenario"] == scenario and data["scope"] == "synthetic same-host recovery"
            and data["verifiedObjects"] == total and data["retained"] == retained
            and data["publicEvidenceIds"] == sorted(expected_public if scenario == "system" else [])
            and data["incompleteRejected"] == ["database", "objects", "keys"],
            "Unexpected recovery coverage")
    times = [data[key] for key in ("snapshotMs", "validationMs", "verifiedReadsMs", "rotationCompleteMs")]
    require(all(type(t) is int and t > 0 for t in times) and times[1] < times[2] < times[3],
            "Inconsistent recovery timings")
    required = [
        "PASS incomplete database, object and key archives rejected before restore",
        "PASS encrypted snapshots and separate key recovery credentials",
        (f"PASS restored history, approvals, governance and {total} public evidence responses"
         if scenario == "system" else "PASS restored 11 synthetic reads across both key versions"),
        "PASS restored deployment rejected the source session and accepted fresh login",
        f"PASS independent restored rotation completed for {total} objects with {retained} retained",
        "PASS source API restarted on a verified loopback binding",
    ]
    require([line for line in log.splitlines() if line in required] == required,
            "Missing or out-of-order recovery evidence")

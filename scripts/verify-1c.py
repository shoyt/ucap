"""Check the archived 1c evidence against the approved checkout. No deployment access."""
import hashlib
import json
from pathlib import Path
import sys


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check(folder):
    root = Path(__file__).resolve().parents[1]
    pins = json.loads((root / "contracts/fixtures.json").read_text())
    source = root / "tests/mcp/server.mjs"

    def load(name):
        return json.loads((folder / name).read_text())

    mcp = load("mcp.json")
    expected = [
        ("initialize", 200, "initialized"), ("notifications/initialized", 202, "empty"),
        ("tools/list", 200, "read-only"), ("tools/call", 200, "baseline"),
        ("invalid-origin", 403, "empty"), ("denied-reset", 403, "empty"),
        ("post-check", 200, "baseline"),
    ]
    require(mcp["targetSha256"] == digest(source) and mcp["protocol"] == "2025-11-25"
            and mcp["rubric"] == "local-mcp@1.0.0" and mcp["passed"] is True
            and mcp["rows"] == [dict(name=n, status=s, shape=t) for n, s, t in expected],
            "MCP target or behavior mismatch")
    drift = load("ai-drift.json")
    for name, key, state, gate in [("ai-good", "original", "verified", "pass"),
                                   ("ai-bad", "separatelyAuthorizedVariant", "failed", "blocked")]:
        data = load(name + ".json")
        assessment = data["assessment"]
        evidence = data["evidence"]
        report = assessment["report"]
        manifest = report["manifest"]
        item = drift[key]
        require(assessment["status"] == "completed" and manifest == evidence["manifest"]
                and manifest["fixture"] == name and manifest["profile"] == "ai-static@1.0.0"
                and manifest["assetId"] == assessment["assetId"] == item["asset"]
                and manifest["assessmentId"] == assessment["assessmentId"] == item["assessment"]
                and evidence["evidenceId"] == report["evidenceId"] == item["evidence"]
                and report["gate"] == gate == item["gate"]
                and report["coverage"] == 1 and report["score"] == (10 if gate == "pass" else 0)
                and manifest["snapshotDigest"] == item["digest"] == pins[name], "AI identity mismatch")
        observations = evidence["result"]["observations"]
        rows = report["findings"]
        require(len(observations) == len(rows) == 3
                and {o["procedure"]: o["outcome"] for o in observations} ==
                {p: state for p in ("agent-tools", "skill-permissions", "mcp-transport")}
                and {f["controlId"]: f["state"] for f in rows} == item["states"] ==
                {control: state for control in ("AI-01", "AI-02", "AI-03")}, "AI result mismatch")
    original, stale, fresh = (drift[key] for key in ("original", "expired", "reassessed"))
    require(stale == dict(original, gate="blocked", states=dict.fromkeys(original["states"], "stale"))
            and fresh["evidence"] != original["evidence"] and fresh["assessment"] != original["assessment"]
            and fresh == dict(original, assessment=fresh["assessment"], evidence=fresh["evidence"]),
            "History or reassessment mismatch")
    require(fresh["asset"] != drift["separatelyAuthorizedVariant"]["asset"], "Scope mismatch")
    advice = load("ai-advice.json")
    require(advice["evidenceId"] == drift["separatelyAuthorizedVariant"]["evidence"]
            and advice["advisoryOnly"] is True and advice["tools"] == []
            and len(advice["recommendations"]) == 3
            and {r["control"] for r in advice["recommendations"]} == set(original["states"])
            and all(r["source"] == "deterministic" and r["decision"] == "disabled"
                    and r["state"] == "failed" for r in advice["recommendations"]),
            "Unexpected advice authority or source")


if __name__ == "__main__":
    check(Path(sys.argv[1]))
    manifest = json.loads((Path(sys.argv[1]) / "verification.json").read_text())
    for name in ["ai-bad.json", "ai-good.json", "ai-drift.json", "ai-advice.json",
                 "mcp.json", "ai-static-mobile.png", "ai-static.png"]:
        require(digest(Path(sys.argv[1]) / name) == manifest["sha256"][name],
                f"Archived file changed: {name}")
    print("PASS 1c evidence binding, MCP behavior, AI drift and advisory limits")

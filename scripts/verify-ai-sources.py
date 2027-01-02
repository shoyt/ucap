"""Recheck the four reviewed publisher files offline without importing target content."""
from hashlib import sha256
from html import unescape
import json
from pathlib import Path
import re
import sys


def require(ok, label):
    if not ok:
        raise SystemExit(f"Review required for {label}")


MAX_SOURCE_BYTES = 16 * 1024 * 1024
FRAMEWORKS = "INSERT INTO frameworks(id,version,publisher,publication_month,source_uri,license_uri,sha256) VALUES"


def _verify_materials(folder, migration):
    """Compare supplied bytes and semantic anchors against a trusted migration."""
    require(migration.count(FRAMEWORKS) == 1, "framework pins")
    pins = migration.split(FRAMEWORKS, 1)[1].split(";", 1)[0]
    sources = {}
    for name, identifier in (("owasp", "owasp.llm"), ("ac6", "nist.sp.800-53"),
                             ("mcp", "mcp"), ("roles", "nist.nice")):
        file = folder / name
        require(file.is_file() and not file.is_symlink() and file.stat().st_size <= MAX_SOURCE_BYTES, name)
        with file.open("rb") as stream:
            raw = stream.read(MAX_SOURCE_BYTES + 1)
        require(len(raw) <= MAX_SOURCE_BYTES, name)
        digest = sha256(raw).hexdigest()
        marker = f"('{identifier}',"
        require(pins.count(marker) == 1, name)
        entry = pins.split(marker, 1)[1].split(")", 1)[0]
        require(f"'{digest}'" in entry, name)
        if name in ("owasp", "mcp"):
            text = " ".join(unescape(re.sub("<[^>]*>", " ", raw.decode())).split())
            if name == "owasp":
                require("LLM06:2025 Excessive Agency" in text and "minimum necessary" in text, name)
            else:
                require("MUST validate the Origin" in text and "SHOULD bind only to localhost" in text
                        and "2025-11-25/basic/transports" in text, name)
        elif name == "roles":
            data = json.loads(raw)
            require(data["documents"][0]["version"] == "2.2.0" and any(
                row["element_identifier"] == "DD-WRL-005" and row["element_type"] == "work_role"
                and row["title"] == "Software Security Assessment" for row in data["elements"]), name)
        else:
            data = json.loads(raw)["catalog"]
            require(data["metadata"]["version"] == "5.2.0" and any(
                item["id"] == "ac-6" and item["title"] == "Least Privilege"
                for group in data["groups"] for item in group["controls"]), name)
        sources[identifier] = {"sha256": digest, "file": name}
    return sources


def verify(folder):
    migration = (Path(__file__).resolve().parents[1] / "db/013-ai-static.sql").read_text()
    return _verify_materials(folder, migration)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 -I -B scripts/verify-ai-sources.py <folder>")
    print(json.dumps(verify(Path(sys.argv[1])), indent=2))

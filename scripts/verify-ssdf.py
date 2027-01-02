"""Verify the reviewed SSDF 1.1 workbook locally without extracting or importing files."""
import hashlib
from io import BytesIO
from pathlib import Path
import sys
from xml.etree import ElementTree
from zipfile import ZipFile

DIGEST = "f5729c4c6c792cbf6cfbea74eee7cc84c579b2109006fe3cbfa8934eb460bd55"
URL = "https://csrc.nist.gov/files/pubs/sp/800/218/final/docs/nist.sp.800-218.ssdf-table.xlsx"
TASKS = ("PW.4.4", "PW.9.2")
MAX_WORKBOOK_BYTES = 16 * 1024 * 1024
MAX_XML_BYTES = 8 * 1024 * 1024


def _verify_workbook(path, migration, digest):
    """Exercise parsing after the caller's trusted byte pin has been verified."""
    if digest not in migration or URL not in migration:
        raise SystemExit("The curated migration does not match this source.")
    if not path.is_file() or path.is_symlink() or path.stat().st_size > MAX_WORKBOOK_BYTES:
        raise SystemExit("Expected a bounded regular source workbook.")
    # Hash and parse one bounded immutable byte snapshot, not two reads of a
    # potentially changed local file.
    with path.open("rb") as source:
        payload = source.read(MAX_WORKBOOK_BYTES + 1)
    if len(payload) > MAX_WORKBOOK_BYTES or hashlib.sha256(payload).hexdigest() != digest:
        raise SystemExit("Unexpected source digest. Review the revision before parsing.")
    with ZipFile(BytesIO(payload)) as workbook:
        name = "xl/sharedStrings.xml"
        entries = [item for item in workbook.infolist() if item.filename == name]
        if len(entries) != 1 or entries[0].file_size > MAX_XML_BYTES:
            raise SystemExit("Expected one bounded shared-string XML entry.")
        with workbook.open(entries[0]) as stream:
            raw = stream.read(MAX_XML_BYTES + 1)
        if len(raw) > MAX_XML_BYTES:
            raise SystemExit("Oversized shared-string XML.")
        strings = ElementTree.fromstring(raw)
    for task in TASKS:
        hits = sum("".join(item.itertext()).startswith(task + ": ") for item in strings)
        if hits != 1 or f"'{task}'" not in migration:
            raise SystemExit("Unmatched or ambiguous task identifier.")
    return TASKS


def verify(path):
    migration = (Path(__file__).resolve().parents[1] / "db/005-assessments.sql").read_text()
    for task in _verify_workbook(path, migration, DIGEST):
        print(f"PASS nist.sp.800-218@1.1 {task} {DIGEST}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 -I -B scripts/verify-ssdf.py <workbook>")
    verify(Path(sys.argv[1]))

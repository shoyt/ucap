"""Verify the reviewed SSDF 1.1 workbook locally without extracting or importing files."""
import hashlib
from pathlib import Path
import sys
from xml.etree import ElementTree
from zipfile import ZipFile

DIGEST = "f5729c4c6c792cbf6cfbea74eee7cc84c579b2109006fe3cbfa8934eb460bd55"
URL = "https://csrc.nist.gov/files/pubs/sp/800/218/final/docs/nist.sp.800-218.ssdf-table.xlsx"
TASKS = ("PW.4.4", "PW.9.2")


def verify(path):
    migration = (Path(__file__).resolve().parents[1] / "db/005-assessments.sql").read_text()
    if DIGEST not in migration or URL not in migration:
        raise SystemExit("The curated migration does not match this source.")
    with path.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != DIGEST:
            raise SystemExit("Unexpected source digest. Review the revision before parsing.")
        source.seek(0)
        with ZipFile(source) as workbook:
            strings = ElementTree.fromstring(workbook.read("xl/sharedStrings.xml"))
    for task in TASKS:
        hits = sum("".join(item.itertext()).startswith(task + ": ") for item in strings)
        if hits != 1 or f"'{task}'" not in migration:
            raise SystemExit("Unmatched or ambiguous task identifier.")
        print(f"PASS nist.sp.800-218@1.1 {task} {DIGEST}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 -I -B scripts/verify-ssdf.py <workbook>")
    verify(Path(sys.argv[1]))

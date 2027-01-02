"""Independent line-evidence verifier regression; deliberately tiny mock inputs."""
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from verify_results import check_runtime_lines


class LineEvidence(unittest.TestCase):
    def test_union_and_reject_tampering(self):
        path = "packages/core/src/ci-event.ts"
        source = Path(path).read_bytes()
        digest = hashlib.sha256(source).hexdigest()
        counts = dict(total=3, covered=2, baselineTotal=2, baselineCovered=1)
        data = dict(sha256=digest, maxLine=source.count(b"\n")+1,
                    unit={"1": 1, "2": 0}, runtime={"2": 1, "3": 0},
                    union={"1": 1, "2": 1, "3": 0}, **counts)
        report = dict(scope="exact-source-executable-line-union", qualifies=False,
                      summary=counts, files={path: data})
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)

            def write(name, value):
                (folder / name).write_text(json.dumps(value))

            write("coverage-vitest-inventory.json", {"files": {path: {"sha256": digest}},
                  "metrics": {"lines": {"total": 2, "covered": 1}}})
            write("coverage-vitest-raw.json", {"/mock/" + path: {
                "statementMap": {"0": {"start": {"line": 1}}, "1": {"start": {"line": 2}}},
                "s": {"0": 1, "1": 0}}})
            write("coverage-runtime-overlay.json", {"maps": {"mock": {"original": path}}, "browserMaps": {}, "sdkSources": {}, "sdkCiSources": {}, "sdkQuickSources": {}, "evaluatorSources": {}, "evidenceDbSources": {}, "guidanceSources": {}, "provisionSources": {}})
            write("evidence-db-coverage.json", {"coverage": {}})

            def verify():
                write("coverage-runtime-lines.json", report)
                check_runtime_lines(folder)

            verify()
            for key, value in (
                ("sha256", "0"*64), ("runtime", {"2": 0}), ("union", {"1": 1, "2": 1}),
                ("unit", {"1": 0, "2": 1}), ("total", 2), ("maxLine", 99_999),
                ("runtime", {"0": 1, "2": 1, "3": 0}),
            ):
                prior = data[key]
                data[key] = value
                with self.assertRaises(ValueError, msg=key):
                    verify()
                data[key] = prior
            verify()


if __name__ == "__main__":
    unittest.main()

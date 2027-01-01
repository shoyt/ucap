"""Offline regression checks for the synthetic release review."""
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from image_review import IMAGES, image_record, inspect_report, release_summary


class Review(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.images = {}
        self.rows = []
        for i, (service, name) in enumerate(IMAGES.items()):
            layers = ["sha256:" + digit * 64 for digit in ("a", str(i))]
            family = "alpine" if service == "db" else "debian"
            report = {
                "Metadata": {"DiffIDs": layers, "ImageID": layers[1],
                             "OS": {"Family": family, "Name": "12"}},
                "Trivy": {"Version": "0.77.0"},
                "Results": [{"Class": "os-pkgs", "Type": family,
                             "Packages": [{"Name": "libxml2" if service == "db" else "zlib1g",
                                           "Version": "1"}],
                             "Vulnerabilities": [
                    {"Severity": "CRITICAL", "VulnerabilityID": "example"},
                    {"Severity": "HIGH", "FixedVersion": "2", "VulnerabilityID": "CVE-2023-45853"},
                ] if service == "api" else []}],
            }
            (self.folder / f"os-{service}.json").write_text(json.dumps(report))
            self.images[name] = {"id": layers[1], "layers": layers}
            self.rows.append(dict(service=service, dockerId=layers[1], **inspect_report(report, layers, service)))

    def summary(self):
        (self.folder / "os-review.ndjson").write_text("\n".join(map(json.dumps, self.rows)))
        return release_summary(self.folder, self.images)

    def test_database_without_image_user(self):
        image = {"Config": {}, "Id": "example", "RootFS": {"Layers": ["layer"]},
                 "Architecture": "amd64"}
        self.assertIsNone(image_record("db", image)["user"])
        for service in ("api", "evaluator"):
            self.assertRaises(ValueError, image_record, service, image)

    def test_hold_and_counts(self):
        summary = self.summary()
        self.assertIn("Production on hold", summary)
        self.assertIn("| api | 2 | 1 | 1 | 1 | CVE-2023-45853 |", summary)
        self.assertIn("| db | 0 | 0 | 0 | 0 |", summary)

    def test_underreported(self):
        self.rows[0]["counts"]["HIGH"] = 0
        self.assertRaises(ValueError, self.summary)

    def test_missing_review(self):
        self.rows.pop()
        self.assertRaises(ValueError, self.summary)

    def test_swapped_reports(self):
        (self.folder / "os-db.json").write_bytes((self.folder / "os-api.json").read_bytes())
        self.assertRaises(ValueError, self.summary)

    def test_changed_database_image(self):
        self.images[IMAGES["db"]]["id"] = self.images[IMAGES["api"]]["id"]
        self.assertRaises(ValueError, self.summary)

    def test_reordered_layers(self):
        self.images[IMAGES["evaluator"]]["layers"].reverse()
        self.assertRaises(ValueError, self.summary)

    def test_missing_reviewed_package(self):
        path = self.folder / "os-db.json"
        path.write_text(path.read_text().replace("libxml2", "other"))
        self.assertRaises(ValueError, self.summary)

    def test_wrong_database_distribution(self):
        path = self.folder / "os-db.json"
        path.write_text(path.read_text().replace("alpine", "debian"))
        self.assertRaises(ValueError, self.summary)

    def test_invalid_severity(self):
        path = self.folder / "os-api.json"
        path.write_text(path.read_text().replace("HIGH", "OTHER"))
        self.assertRaises(ValueError, self.summary)


if __name__ == "__main__":
    unittest.main()

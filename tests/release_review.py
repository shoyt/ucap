"""Offline regression checks for the synthetic release review."""
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from alpine_review import comparisons, vendor_summary
from image_review import BASELINE, IMAGES, image_record, inspect_report, package_version, release_summary


class Review(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        (self.folder / "scanner.txt").write_text("""Vulnerability DB:
  UpdatedAt: 2026-12-31 07:08:14.143578721 +0000 UTC
  NextUpdate: 2027-01-01 07:08:14.1435781 +0000 UTC
  DownloadedAt: 2027-01-01 15:22:23.782908997 +0000 UTC
""")
        self.images = {}
        self.rows = []
        for i, (service, name) in enumerate(IMAGES.items()):
            layers = ["sha256:" + digit * 64 for digit in ("a", str(i))]
            family = "alpine"
            report = {
                "Metadata": {"DiffIDs": layers, "ImageID": layers[1],
                             "OS": {"Family": family, "Name": "3.25.1"}},
                "Trivy": {"Version": "0.77.0"},
                "Results": [{"Class": "os-pkgs", "Type": family,
                             "Packages": [{"Name": "libxml2" if service == "db" else "zlib",
                                           "Version": "1"}],
                             "Vulnerabilities": [
                    {"Severity": "CRITICAL", "VulnerabilityID": "example"},
                    {"Severity": "HIGH", "FixedVersion": "2", "VulnerabilityID": "CVE-2023-45853"},
                ] if service == "api" else []}],
            }
            packages = report["Results"][0]["Packages"]
            for pkg in ("busybox", "busybox-binsh", "ssl_client", "musl", "musl-utils"):
                packages.append({"Name": pkg, "Version": "1.2.6-r9" if pkg.startswith("musl") else "1.38.0-r13"})
            if service == "db":
                packages.append({"Name": "krb5-libs", "Version": "1.22.5-r0"})
            (self.folder / f"os-{service}.json").write_text(json.dumps(report))
            self.images[name] = {"id": layers[1], "layers": layers}
            self.rows.append(dict(service=service, dockerId=layers[1], **inspect_report(report, layers, service)))

    def summary(self):
        (self.folder / "os-review.ndjson").write_text("\n".join(map(json.dumps, self.rows)))
        return release_summary(self.folder, self.images)

    def test_prior_high_at_lower_severity(self):
        self.assertEqual(len(BASELINE), 17)
        self.assertEqual(sum(map(len, BASELINE.values())), 53)
        report = json.loads((self.folder / "os-api.json").read_text())
        result = report["Results"][0]
        result["Packages"].append({"Name": "libsqlite3-0", "Version": "1"})
        result["Vulnerabilities"] = [{"Severity": "LOW", "VulnerabilityID": cve} for cve in BASELINE]
        review = inspect_report(report, self.images[IMAGES["api"]]["layers"], "api")
        self.assertEqual(review["priorAdvisories"], sorted(BASELINE))
        self.assertEqual(review["priorHighPackages"], ["libsqlite3-0"])

    def test_stale_node_packages(self):
        path = self.folder / "os-api.json"
        path.write_text(path.read_text().replace("1.2.6-r9", "1.2.6-r7"))
        self.assertRaises(ValueError, self.summary)

    def test_vendor_comparisons(self):
        feed = {"distroversion": "v3.25", "reponame": "main", "packages": [
            {"pkg": {"name": "musl", "secfixes": {"1.2.6-r9": ["example"]}}},
            {"pkg": {"name": "busybox", "secfixes": {"1.38.0-r13": ["example"]}}},
        ]}
        path = self.folder / "alpine-main.json"
        path.write_text(json.dumps(feed))
        rows = [[*row, "="] for row in comparisons(self.folder)]
        self.assertEqual(len(rows), 6)
        rows[0][-1] = "<"
        results = self.folder / "alpine-comparisons.json"
        results.write_text(json.dumps(rows))
        self.assertIn("1 below", vendor_summary(self.folder))
        results.write_text(json.dumps(rows[:-1]))
        self.assertRaises(ValueError, vendor_summary, self.folder)
        feed["distroversion"] = "v3.24"
        path.write_text(json.dumps(feed))
        self.assertRaises(ValueError, comparisons, self.folder)

    def test_debian_revision(self):
        self.assertEqual(package_version({"Epoch": 1, "Version": "1.2", "Release": "3"}),
                         "1:1.2-3")

    def test_refresh_status(self):
        self.assertIn("past scheduled refresh", self.summary())
        path = self.folder / "scanner.txt"
        path.write_text(path.read_text().replace("15:22", "05:22"))
        self.assertIn("within update window", self.summary())
        path.write_text("")
        self.assertRaises(ValueError, self.summary)

    def test_required_image_users(self):
        image = {"Config": {}, "Id": "example", "RootFS": {"Layers": ["layer"]},
                 "Architecture": "amd64"}
        for service in IMAGES:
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

    def test_stale_database_packages(self):
        path = self.folder / "os-db.json"
        path.write_text(path.read_text().replace("1.38.0-r13", "1.38.0-r9"))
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

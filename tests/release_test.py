import hashlib
import json
from pathlib import Path
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]


class ReleaseTests(unittest.TestCase):
    def test_release_manifest_and_zip_match_checkout(self):
        metadata = (ROOT / "version.json").read_bytes()
        manifest = json.loads(metadata)
        self.assertEqual(manifest["version"], (ROOT / "VERSION").read_text(encoding="ascii").strip())
        self.assertEqual((ROOT / "release/version.json").read_bytes(), metadata)
        package = ROOT / "NightfallIsland.zip"
        for path in (package, ROOT / "release/NightfallIsland.zip"):
            self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), manifest["sha256"])
        with zipfile.ZipFile(package) as archive:
            self.assertIsNone(archive.testzip())
            for name in archive.namelist():
                with self.subTest(file=name):
                    self.assertEqual(hashlib.sha256(archive.read(name)).hexdigest(),
                                     hashlib.sha256((ROOT / name).read_bytes()).hexdigest(),
                                     "Rebuild the release before pushing.")

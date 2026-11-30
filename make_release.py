"""Build the browser assets, portable ZIP and matching update manifest."""
import hashlib
import json
import shutil
import sys
import zipfile
from pathlib import Path

from updater import current_version, version_key

ROOT = Path(__file__).resolve().parent
FILES = ["index.html", "VERSION", "update.json", "server.py", "updater.py", "serve.ps1",
         "start.bat", "HOW TO PLAY.txt", "README.md", "PUBLISHING.txt", "render.yaml",
         "manifest.webmanifest", "service-worker.js", "icon-192.png", "icon-512.png", "nightfall-island-logo.png"]


def main():
    current = current_version(ROOT)
    version = sys.argv[1] if len(sys.argv) > 1 else input(f"New version (now {current}): ").strip() or current
    notes = sys.argv[2] if len(sys.argv) > 2 else input("Release notes: ").strip()
    version_key(version)
    (ROOT / "VERSION").write_text(version + "\n", encoding="ascii")
    paths = sorted(p.relative_to(ROOT).as_posix() for pattern in ("js/*.js", "css/*.css")
                   for p in ROOT.glob(pattern) if p.name != "offline-assets.js")
    assets = ["./", "manifest.webmanifest", "icon-192.png", "icon-512.png", "nightfall-island-logo.png", *paths]
    fingerprint = hashlib.sha256()
    for name in ["service-worker.js", *assets]:
        fingerprint.update(name.encode("utf-8"))
        fingerprint.update(hashlib.sha256((ROOT / ("index.html" if name == "./" else name)).read_bytes()).digest())
    web_release = {"version": version, "revision": fingerprint.hexdigest()[:16],
                   "assets": [*assets, "js/offline-assets.js"]}
    source = f"self.nightfallRelease = {json.dumps(web_release, indent=2)};\n"
    (ROOT / "js/offline-assets.js").write_text(source, encoding="utf-8")
    release = ROOT / "release"
    release.mkdir(exist_ok=True)
    package = release / "NightfallIsland.zip"
    with zipfile.ZipFile(package, "w", zipfile.ZIP_DEFLATED) as archive:
        for name in [*FILES, *paths, "js/offline-assets.js"]:
            archive.write(ROOT / name, name)
    manifest = release / "version.json"
    info = {"version": version, "url": package.name,
            "sha256": hashlib.sha256(package.read_bytes()).hexdigest(), "notes": notes}
    manifest.write_text(json.dumps(info, indent=2) + "\n", encoding="utf-8")
    for file in (package, manifest):
        shutil.copyfile(file, ROOT / file.name)
    print(f"Built Nightfall Island {version}")


if __name__ == "__main__":
    main()

"""Build a release: python make_release.py 1.1.0 "What changed"

Writes VERSION, then release/NightfallIsland.zip and release/version.json.
Upload those two files to your update address (see PUBLISHING.txt).
"""
import glob
import hashlib
import json
import os
import shutil
import sys
import zipfile

from updater import current_version, version_key

ROOT = os.path.dirname(os.path.abspath(__file__))
FILES = ["index.html", "VERSION", "update.json", "server.py", "updater.py", "serve.ps1", "start.bat",
         "HOW TO PLAY.txt", "README.md", "PUBLISHING.txt", "render.yaml",
         "manifest.webmanifest", "service-worker.js", "icon-192.png", "icon-512.png"]


def main():
    current = current_version(ROOT)
    version = sys.argv[1] if len(sys.argv) > 1 else input(f"New version number (now {current}): ").strip() or current
    notes = sys.argv[2] if len(sys.argv) > 2 else input("What changed (one line): ").strip()
    version_key(version)  # must look like 1.2.3
    with open(os.path.join(ROOT, "VERSION"), "w", encoding="ascii", newline="\n") as f:
        f.write(version + "\n")
    names = FILES + sorted(glob.glob("css/*.css", root_dir=ROOT)) + sorted(glob.glob("js/*.js", root_dir=ROOT))
    release = os.path.join(ROOT, "release")
    os.makedirs(release, exist_ok=True)
    package = os.path.join(release, "NightfallIsland.zip")
    with zipfile.ZipFile(package, "w", zipfile.ZIP_DEFLATED) as archive:
        for name in names:
            archive.write(os.path.join(ROOT, name), name.replace("\\", "/"))
    with open(package, "rb") as f:
        digest = hashlib.sha256(f.read()).hexdigest()
    with open(os.path.join(release, "version.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump({"version": version, "url": "NightfallIsland.zip", "sha256": digest, "notes": notes}, f, indent=1)
    shutil.copyfile(package, os.path.join(ROOT, "NightfallIsland.zip"))
    print(f"\nBuilt version {version}: release/NightfallIsland.zip and release/version.json")


if __name__ == "__main__":
    main()

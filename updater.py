"""Checks for and installs new versions of the game. Standard library only.

update.json holds the address of the release manifest (see PUBLISHING.txt).
The launcher checks it on startup and verifies the downloaded ZIP before
installing it into the game's known files.
"""
import hashlib
import io
import json
import os
import re
import urllib.parse
import urllib.request
import zipfile

# The only files an update may write. update.json, start.bat and worlds/ are
# never touched.
ALLOWED = re.compile(r"(index\.html|VERSION|server\.py|updater\.py|serve\.ps1|HOW TO PLAY\.txt|README\.md"
                     r"|PUBLISHING\.txt|render\.yaml|manifest\.webmanifest|service-worker\.js|icon-(192|512)\.png|nightfall-island-logo\.png"
                     r"|css/[A-Za-z0-9_\-]+\.css|js/[A-Za-z0-9_\-]+\.js)")
MAX_ZIP = 20 * 1024 * 1024
MAX_UNPACKED = 40 * 1024 * 1024


class UpdateError(Exception):
    pass


def current_version(root):
    try:
        with open(os.path.join(root, "VERSION"), encoding="utf-8-sig") as f:
            return f.read().strip()
    except OSError:
        return "0.0.0"


def version_key(text):
    if not re.fullmatch(r"\d{1,4}(\.\d{1,4}){1,3}", str(text)):
        raise UpdateError("The update information has a bad version number.")
    return tuple(int(n) for n in str(text).split("."))


def manifest_address(root):
    try:
        with open(os.path.join(root, "update.json"), encoding="utf-8-sig") as f:
            return str(json.load(f).get("manifest", "")).strip()
    except (OSError, ValueError, AttributeError):
        return ""


def check_address(url):
    parts = urllib.parse.urlsplit(url)
    local = parts.hostname in ("localhost", "127.0.0.1")
    if not (parts.scheme == "https" or (parts.scheme == "http" and local)):
        raise UpdateError("Update addresses must start with https://")


def fetch(url, limit):
    check_address(url)
    request = urllib.request.Request(url, headers={"User-Agent": "game-updater", "Cache-Control": "no-cache"})
    with urllib.request.urlopen(request, timeout=8) as response:
        check_address(response.geturl())  # a redirect must stay secure
        data = response.read(limit + 1)
    if len(data) > limit:
        raise UpdateError("The download is unexpectedly large.")
    return data


def read_manifest(root):
    url = manifest_address(root)
    if not url:
        return None, None
    data = json.loads(fetch(url, 64 * 1024).decode("utf-8-sig"))
    if not isinstance(data, dict):
        raise UpdateError("The update information is damaged.")
    version_key(data.get("version"))
    return url, data


def check(root):
    """What the menu shows. Never raises: being offline must not block play."""
    current = current_version(root)
    result = {"current": current, "configured": bool(manifest_address(root)), "available": False}
    try:
        _, data = read_manifest(root)
        if data:
            result.update(latest=data["version"], notes=str(data.get("notes", ""))[:500],
                          available=version_key(data["version"]) > version_key(current))
    except Exception as error:  # offline, moved, malformed...
        result["error"] = str(error)
    return result


def apply_on_start(root):
    """Install a newer release if available, without preventing offline play."""
    try:
        release = read_manifest(root)
        if release[1] and version_key(release[1]["version"]) > version_key(current_version(root)):
            return apply(root, release)
    except Exception as error:
        print(f"  Update check skipped: {error}", flush=True)
    return None


def apply(root, release=None):
    """Download, verify and install the newest version. Returns its number."""
    url, data = release if release is not None else read_manifest(root)
    current = current_version(root)
    if not data or version_key(data["version"]) <= version_key(current):
        raise UpdateError("You already have the newest version.")
    package = fetch(urllib.parse.urljoin(url, str(data.get("url", ""))), MAX_ZIP)
    if hashlib.sha256(package).hexdigest() != str(data.get("sha256", "")).lower():
        raise UpdateError("The download didn't match its checksum, so nothing was changed. Try again later.")
    with zipfile.ZipFile(io.BytesIO(package)) as archive:
        entries = [e for e in archive.infolist() if not e.is_dir()]
        if sum(e.file_size for e in entries) > MAX_UNPACKED:
            raise UpdateError("The update is unexpectedly large.")
        files = {}
        for entry in entries:
            name = entry.filename.replace("\\", "/")
            if name in ("start.bat", "update.json"):
                continue
            if not ALLOWED.fullmatch(name):
                raise UpdateError(f"The update contains an unexpected file ({name}), so nothing was changed.")
            files[name] = archive.read(entry)
    if files.get("VERSION", b"").decode("utf-8-sig").strip() != data["version"]:
        raise UpdateError("The update is mislabelled, so nothing was changed.")
    install(root, files, current)
    return data["version"]


def install(root, files, old_version):
    backup = os.path.join(root, "backup", old_version)
    previous = {}
    for name in files:
        path = os.path.join(root, *name.split("/"))
        if os.path.isfile(path):
            with open(path, "rb") as f:
                previous[name] = f.read()
            copy = os.path.join(backup, *name.split("/"))
            os.makedirs(os.path.dirname(copy), exist_ok=True)
            with open(copy, "wb") as f:
                f.write(previous[name])

    def write(name, content):
        path = os.path.join(root, *name.split("/"))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path + ".new", "wb") as f:
            f.write(content)
        os.replace(path + ".new", path)

    done = []
    try:
        # VERSION last: a half-finished update is offered again next time
        for name in sorted(files, key=lambda n: n == "VERSION"):
            write(name, files[name])
            done.append(name)
    except OSError as error:
        for name in done:
            if name in previous:
                write(name, previous[name])
        raise UpdateError(f"Could not write the new files ({error}). The old version was kept.")

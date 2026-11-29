"""Build a standard per-user Windows MSI, optionally for local testing."""
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import urllib.request
import uuid
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PYTHON_ZIP = "python-3.13.17-embed-amd64.zip"
PYTHON_SHA256 = "9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38"
PYTHON_URL = f"https://www.python.org/ftp/python/3.13.17/{PYTHON_ZIP}"
UPGRADE_CODE = uuid.UUID("146b6060-bc63-4181-90f9-4f671d9ccd99")
REGISTRY_KEY = r"Software\NightfallIsland\Installer"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verified_runtime(release):
    runtime = release / PYTHON_ZIP
    if not runtime.exists():
        with urllib.request.urlopen(PYTHON_URL, timeout=45) as response:
            data = response.read(25 * 1024 * 1024 + 1)
        if hashlib.sha256(data).hexdigest() != PYTHON_SHA256:
            raise SystemExit("Python download checksum did not match.")
        runtime.write_bytes(data)
    if digest(runtime) != PYTHON_SHA256:
        raise SystemExit("Cached Python download checksum did not match.")
    return runtime


def signing_tools():
    thumbprint = os.environ.get("NIGHTFALL_CERT_THUMBPRINT", "").replace(" ", "")
    tool = os.environ.get("NIGHTFALL_SIGNTOOL") or shutil.which("signtool")
    if not tool:
        kits = Path(os.environ.get("ProgramFiles(x86)", "")) / "Windows Kits/10/bin"
        tool = next(iter(sorted(kits.glob("*/x64/signtool.exe"), reverse=True)), None)
    if not tool or not re.fullmatch(r"[0-9a-fA-F]{40}", thumbprint):
        raise SystemExit("Release signing needs Windows SDK SignTool and NIGHTFALL_CERT_THUMBPRINT.")
    return str(tool), thumbprint


def sign(file, signing):
    tool, thumbprint = signing
    timestamp = os.environ.get("NIGHTFALL_TIMESTAMP_URL", "http://timestamp.digicert.com")
    subprocess.run([tool, "sign", "/sha1", thumbprint, "/fd", "SHA256", "/tr", timestamp,
                    "/td", "SHA256", str(file)], check=True)
    subprocess.run([tool, "verify", "/pa", "/v", str(file)], check=True)


def installer_source(payload, version):
    root = ET.Element("Wix", xmlns="http://wixtoolset.org/schemas/v4/wxs")
    package = ET.SubElement(root, "Package", Name="Nightfall Island", Manufacturer="Nightfall Island",
                            Version=version, UpgradeCode=str(UPGRADE_CODE), Scope="perUser")
    ET.SubElement(package, "MajorUpgrade",
                  DowngradeErrorMessage="A newer version of Nightfall Island is already installed.")
    ET.SubElement(package, "MediaTemplate", EmbedCab="yes")
    local = ET.SubElement(package, "StandardDirectory", Id="LocalAppDataFolder")
    directory = ET.SubElement(local, "Directory", Id="GameFolder", Name="NightfallIsland")
    feature = ET.SubElement(package, "Feature", Id="Game", Title="Nightfall Island", Level="1")
    dirs = {".": directory}

    def component(parent, name):
        guid = uuid.uuid5(UPGRADE_CODE, name.lower())
        ident = "C_" + guid.hex
        node = ET.SubElement(parent, "Component", Id=ident, Guid=str(guid))
        ET.SubElement(node, "RegistryValue", Root="HKCU", Key=REGISTRY_KEY,
                      Name=ident, Type="integer", Value="1", KeyPath="yes")
        ET.SubElement(feature, "ComponentRef", Id=ident)
        return node

    for file in sorted(p for p in payload.rglob("*") if p.is_file()):
        relative = file.relative_to(payload)
        for parent in reversed(relative.parents):
            path = parent.as_posix()
            if path not in dirs:
                ident = "D_" + uuid.uuid5(UPGRADE_CODE, path.lower()).hex
                dirs[path] = ET.SubElement(dirs[parent.parent.as_posix()], "Directory", Id=ident, Name=parent.name)
        node = component(dirs[relative.parent.as_posix()], relative.as_posix())
        attrs = {"Id": "Launcher"} if relative.as_posix() == "NightfallIsland.exe" else {}
        if relative.as_posix() == "update.json":
            node.set("NeverOverwrite", "yes")
        ET.SubElement(node, "File", Source=str(file), **attrs)

    for path, parent in dirs.items():
        node = component(parent, f"folder:{path}")
        ET.SubElement(node, "CreateFolder")
        ET.SubElement(node, "RemoveFolder", Id="R_" + node.get("Id"), On="uninstall")

    for location in ("DesktopFolder", "ProgramMenuFolder"):
        parent = ET.SubElement(package, "StandardDirectory", Id=location)
        node = component(parent, f"shortcut:{location}")
        ET.SubElement(node, "Shortcut", Id="OpenFrom" + location, Name="Nightfall Island",
                      Target="[#Launcher]", WorkingDirectory="GameFolder")
    return ET.ElementTree(root)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--test", action="store_true", help="build an unsigned MSI for private QA only")
    args = parser.parse_args()
    signing = None if args.test else signing_tools()
    wix = shutil.which("wix")
    if not wix:
        raise SystemExit("Install the WiX command-line tool and add wix.exe to PATH.")
    release = ROOT / "release"
    game = release / "NightfallIsland.zip"
    manifest = json.loads((release / "version.json").read_text(encoding="utf-8"))
    if digest(game) != manifest["sha256"]:
        raise SystemExit("Game ZIP does not match its release manifest.")
    compiler = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    with tempfile.TemporaryDirectory(prefix="nightfall-msi-") as temporary:
        build = Path(temporary)
        payload = build / "payload"
        with zipfile.ZipFile(game) as archive:
            archive.extractall(payload)
        version = (payload / "VERSION").read_text(encoding="utf-8").strip()
        if not re.fullmatch(r"\d+\.\d+\.\d+", version) or version != manifest["version"]:
            raise SystemExit("The MSI needs a three-part version matching the game release.")
        with zipfile.ZipFile(verified_runtime(release)) as archive:
            archive.extractall(payload / "python")
        with (payload / "python/python313._pth").open("a", encoding="ascii") as config:
            config.write("\n..\n")
        launcher = payload / "NightfallIsland.exe"
        subprocess.run([str(compiler), "/nologo", "/target:winexe", "/platform:x64", f"/out:{launcher}",
                        "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll",
                        str(ROOT / "installer/Launcher.cs")], check=True)
        if signing:
            sign(launcher, signing)
        source = build / "NightfallIsland.wxs"
        installer_source(payload, version).write(source, encoding="utf-8", xml_declaration=True)
        name = "NightfallIsland-test.msi" if args.test else "NightfallIsland.msi"
        msi = build / name
        subprocess.run([wix, "build", "-arch", "x64", "-o", str(msi), str(source)], check=True)
        if signing:
            sign(msi, signing)
        shutil.copyfile(msi, release / name)
    print(f"Built {release / name}")


if __name__ == "__main__":
    main()

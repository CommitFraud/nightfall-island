"""Build a Microsoft Store MSIX from an existing verified Nightfall release."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile

from make_windows_installer import ROOT, digest, verified_runtime


def manifest(identity, publisher, display_name, version):
    root = ET.Element("Package", {
        "xmlns": "http://schemas.microsoft.com/appx/manifest/foundation/windows10",
        "xmlns:uap": "http://schemas.microsoft.com/appx/manifest/uap/windows10",
        "xmlns:rescap": "http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities",
        "IgnorableNamespaces": "uap rescap",
    })
    ET.SubElement(root, "Identity", Name=identity, Publisher=publisher,
                  Version=version, ProcessorArchitecture="x64")
    properties = ET.SubElement(root, "Properties")
    ET.SubElement(properties, "DisplayName").text = "Nightfall Island"
    ET.SubElement(properties, "PublisherDisplayName").text = display_name
    ET.SubElement(properties, "Logo").text = "StoreLogo50.png"
    deps = ET.SubElement(root, "Dependencies")
    ET.SubElement(deps, "TargetDeviceFamily", Name="Windows.Desktop",
                  MinVersion="10.0.19041.0", MaxVersionTested="10.0.26100.0")
    languages = ET.SubElement(root, "Resources")
    ET.SubElement(languages, "Resource", Language="en-us")
    apps = ET.SubElement(root, "Applications")
    app = ET.SubElement(apps, "Application", Id="Game", Executable="NightfallIsland.exe",
                        EntryPoint="Windows.FullTrustApplication")
    ET.SubElement(app, "uap:VisualElements", DisplayName="Nightfall Island",
                  Description="Survive waves of zombies alone or with friends.",
                  Square44x44Logo="StoreLogo44.png", Square150x150Logo="StoreLogo150.png",
                  BackgroundColor="#101412")
    capabilities = ET.SubElement(root, "Capabilities")
    ET.SubElement(capabilities, "rescap:Capability", Name="runFullTrust")
    return ET.ElementTree(root)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--identity", required=True, help="Partner Center Package/Identity/Name")
    parser.add_argument("--publisher", required=True, help="Partner Center Package/Identity/Publisher")
    parser.add_argument("--publisher-display-name", required=True, help="Partner Center PublisherDisplayName")
    parser.add_argument("--output", type=Path, default=ROOT / "release/NightfallIsland.msix")
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9.-]{3,50}", args.identity) or not args.publisher.startswith("CN="):
        parser.error("Use the package identity and publisher from Partner Center.")
    kit = Path(os.environ.get("ProgramFiles(x86)", "")) / "Windows Kits/10/bin"
    makeappx = shutil.which("makeappx") or next(iter(sorted(kit.glob("*/x64/makeappx.exe"), reverse=True)), None)
    if not makeappx:
        raise SystemExit("MakeAppx.exe from the Windows SDK is required.")
    release = ROOT / "release"
    game = release / "NightfallIsland.zip"
    info = json.loads((release / "version.json").read_text(encoding="utf-8"))
    if digest(game) != info["sha256"]:
        raise SystemExit("Game ZIP does not match its release manifest.")
    compiler = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    with tempfile.TemporaryDirectory(prefix="nightfall-store-") as tmp:
        payload = Path(tmp) / "payload"
        with zipfile.ZipFile(game) as archive:
            for entry in archive.infolist():
                if entry.filename not in {"start.bat", "serve.ps1", "update.json", "PUBLISHING.txt", "render.yaml"}:
                    archive.extract(entry, payload)
        version = (payload / "VERSION").read_text(encoding="utf-8").strip()
        if version != info["version"] or not re.fullmatch(r"\d+\.\d+\.\d+", version):
            raise SystemExit("The package needs a three-part version matching the game release.")
        with zipfile.ZipFile(verified_runtime(release)) as archive:
            archive.extractall(payload / "python")
        with (payload / "python/python313._pth").open("a", encoding="ascii") as config:
            config.write("\n..\n")
        launcher = payload / "NightfallIsland.exe"
        subprocess.run([str(compiler), "/nologo", "/target:winexe", "/platform:x64", "/define:STORE",
                        f"/out:{launcher}", "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll",
                        str(ROOT / "installer/Launcher.cs")], check=True)
        logos = Path(tmp) / "StoreLogos.exe"
        subprocess.run([str(compiler), "/nologo", f"/out:{logos}", "/r:System.Drawing.dll",
                        str(ROOT / "installer/StoreLogos.cs")], check=True)
        subprocess.run([str(logos), str(payload)], check=True)
        manifest(args.identity, args.publisher, args.publisher_display_name, version + ".0").write(
            payload / "AppxManifest.xml", encoding="utf-8", xml_declaration=True)
        result = Path(tmp) / "NightfallIsland.msix"
        subprocess.run([str(makeappx), "pack", "/d", str(payload), "/p", str(result)], check=True)
        shutil.copyfile(result, args.output)
    print(f"Built {args.output}")


if __name__ == "__main__":
    main()

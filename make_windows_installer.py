"""Build the Windows x64 installer with a verified bundled Python runtime."""
import hashlib
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PYTHON_ZIP = "python-3.13.17-embed-amd64.zip"
PYTHON_SHA256 = "9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38"
PYTHON_URL = f"https://www.python.org/ftp/python/3.13.17/{PYTHON_ZIP}"


def main():
    release = ROOT / "release"
    bundled = release / PYTHON_ZIP
    if not (release / "NightfallIsland.zip").is_file():
        raise SystemExit("Build the game ZIP with make_release.py first.")
    if not bundled.exists():
        with urllib.request.urlopen(PYTHON_URL, timeout=45) as response:
            data = response.read()
        if hashlib.sha256(data).hexdigest() != PYTHON_SHA256:
            raise SystemExit("Python download checksum did not match.")
        bundled.write_bytes(data)
    elif hashlib.sha256(bundled.read_bytes()).hexdigest() != PYTHON_SHA256:
        raise SystemExit("Cached Python download checksum did not match.")
    compiler = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    setup = release / "NightfallIslandSetup.exe"
    launcher = release / "NightfallIsland.exe"
    subprocess.run([str(compiler), "/nologo", "/target:winexe", "/platform:x64", f"/out:{launcher}",
                    "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll",
                    str(ROOT / "installer/Launcher.cs")], check=True)
    subprocess.run([str(compiler), "/nologo", "/target:winexe", "/platform:x64",
                    f"/out:{setup}", "/r:System.Windows.Forms.dll", "/r:Microsoft.CSharp.dll",
                    "/r:System.IO.Compression.dll", "/r:System.IO.Compression.FileSystem.dll",
                    f"/resource:{release / 'NightfallIsland.zip'},Game", f"/resource:{bundled},Runtime",
                    f"/resource:{launcher},Launcher",
                    str(ROOT / "installer/Setup.cs")], check=True)
    shutil.copyfile(setup, ROOT / setup.name)
    print(f"Built {setup.name}")


if __name__ == "__main__":
    main()

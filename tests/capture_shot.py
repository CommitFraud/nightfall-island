"""Look at the game in a real browser and get the pixels back.

    python tests/capture_shot.py --compare --tod 0.505 --pos -22,-10 --yaw 3.14

Serves the checkout, injects tests/capture_shot.js (which drives the game with a
fake gamepad: start, freeze the clock, move, render), and writes the PNGs the
page posts back. This is a pair of eyes for graphics work, not a pass/fail gate:
tests/run_tests.py keeps the automated checks, this one is for seeing.

--compare renders the same view twice - ambient occlusion as it works now, and
with sprites forced back into the AO depth buffer (the old behaviour) - plus a
difference map, so an AO artefact shows up as the shape that causes it.
Pass --headed to run in a real GPU-rendered browser window instead of the
software rasteriser; the same PNGs come back either way.
"""
import argparse
import base64
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = (ROOT / "tests" / "capture_shot.js").read_text(encoding="utf-8")
BROWSERS = [
    r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe",
]


def find_browser(explicit):
    if explicit:
        return explicit
    for candidate in BROWSERS:
        if Path(candidate).is_file():
            return candidate
    for name in ("brave", "chromium", "chrome"):
        found = shutil.which(name)
        if found:
            return found
    sys.exit("No browser found. Pass --browser with the path to brave.exe or chromium.")


class Handler(SimpleHTTPRequestHandler):
    shots = []
    error = None
    finished = threading.Event()

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/":
            body = (ROOT / "index.html").read_text(encoding="utf-8").replace(
                "<head>", '<head><script src="/__capture_shot.js"></script>', 1).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(body)
        elif path == "/__capture_shot.js":
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript; charset=utf-8")
            self.end_headers()
            self.wfile.write(SCRIPT.encode("utf-8"))
        else:
            super().do_GET()

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"])).decode("utf-8")
        if self.path == "/__png":
            tag, data = body.split("|", 1)
            (self.out / f"{tag}.png").write_bytes(base64.b64decode(data.split(",", 1)[1]))
            self.shots.append(f"{tag}.png")
        elif self.path == "/__info":
            print("  " + body, flush=True)
        elif self.path == "/__err":
            self.error = body
            print("ERROR: " + body, flush=True)
            self.finished.set()
        elif self.path == "/__done":
            self.finished.set()
        else:
            self.send_error(404)
            return
        self.send_response(204)
        self.end_headers()

    def log_message(self, *args):
        pass


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, default=Path.cwd(), help="where to write the PNGs")
    parser.add_argument("--seed", default="220517", help="map seed to reproduce")
    parser.add_argument("--tod", help="freeze the clock at this time of day (0..1)")
    parser.add_argument("--fog", help="fog intensity (0..2)")
    parser.add_argument("--weather", help="weather index (0 clear, 1 storm, 2 amber)")
    parser.add_argument("--pos", help="metres to offset from the spawn point, x,z")
    parser.add_argument("--yaw", help="yaw in radians")
    parser.add_argument("--pitch", help="pitch in radians")
    parser.add_argument("--walk", action="store_true", help="walk forward instead of only teleporting")
    parser.add_argument("--zombie", type=int, help="pose N zombies in front of the camera (3 m apart)")
    parser.add_argument("--dark", action="store_true", help="zero the torch light pool: judge glow by moonlight alone")
    parser.add_argument("--glow-ablate", action="store_true", help="hide the zombie eye glows and report what they lifted")
    parser.add_argument("--squall", action="store_true", help="jump the clock into the first scheduled rain squall")
    parser.add_argument("--set", action="append", metavar="KEY=VALUE",
                        help="apply any game setting for the shot (e.g. --set shadows=0 --set ssao=false)")
    parser.add_argument("--stats", type=int, default=0, metavar="FRAMES",
                        help="no screenshot: report draw calls, triangles, programs and frame CPU time")
    parser.add_argument("--zlod", choices=["off"], help="disable the zombie face LOD, to measure what it saves")
    parser.add_argument("--bench", type=int, default=0, metavar="ROUNDS",
                        help="no screenshot: time the effects pool under a barrage of bursts and tracers")
    parser.add_argument("--rain-ablate", action="store_true", help="hide the rain curtain and report what it covered")
    parser.add_argument("--wet-ablate", action="store_true", help="render one frame bone dry to measure the wet sheen")
    parser.add_argument("--wet-probe", action="store_true",
                        help="render one box dry and soaked, from above and below, and print face luminance")
    parser.add_argument("--sidearm", choices=["knife", "machete", "crowbar"],
                       help="draw a sidearm and swing it, to look at the melee models")
    parser.add_argument("--throw", choices=["frag", "molotov", "gas"],
                       help="throw one named grenade and render the result")
    parser.add_argument("--torch-probe", action="store_true",
                       help="report how far each torch's point light lifts the environment")
    parser.add_argument("--crop", help="x,y,w,h of the frame to also save zoomed in")
    parser.add_argument("--zoom", type=int, default=3, help="integer zoom for --crop")
    parser.add_argument("--compare", action="store_true", help="AO now vs AO with sprites in the depth buffer")
    parser.add_argument("--size", default="1200,800", help="browser window size (device pixels include chrome)")
    parser.add_argument("--browser", help="path to Brave/Chromium")
    parser.add_argument("--headed", action="store_true", help="open a visible browser window instead of headless")
    args = parser.parse_args()

    query = {"seed": args.seed}
    for key, value in (("shotT", args.tod), ("shotFog", args.fog), ("shotWeather", args.weather),
                       ("shotPos", args.pos), ("shotYaw", args.yaw), ("shotPitch", args.pitch),
                       ("shotSidearm", args.sidearm), ("shotThrow", args.throw)):
        if value is not None:
            query[key] = value
    if args.walk:
        query["shotWalk"] = "1"
    if args.zombie:
        query["shotZombie"] = str(args.zombie)
    if args.dark:
        query["shotDark"] = "1"
    if getattr(args, "glow_ablate", False):
        query["shotGlowAblate"] = "1"
    if args.squall:
        query["shotSquall"] = "1"
    if args.stats:
        query["shotStats"] = str(args.stats)
    if args.zlod:
        query["shotZlod"] = args.zlod
    if args.bench:
        query["shotBench"] = str(args.bench)
    if args.set:
        query["shotSet"] = ";".join(args.set)
    if getattr(args, "wet_probe", False):
        query["shotWetProbe"] = "1"
    if getattr(args, "rain_ablate", False):
        query["shotRainAblate"] = "1"
    if getattr(args, "wet_ablate", False):
        query["shotWetAblate"] = "1"
    if getattr(args, "torch_probe", False):
        query["shotTorchProbe"] = "1"
    if args.crop:
        query["shotCrop"] = args.crop
        query["shotZoom"] = str(args.zoom)
    if args.compare:
        query["shotCompare"] = "1"

    browser = find_browser(args.browser)
    args.out.mkdir(parents=True, exist_ok=True)
    Handler.out = args.out
    Handler.directory = str(ROOT)
    headless = ["--headless", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] \
        if not args.headed else []
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
            arguments = [browser, *headless, "--no-first-run", "--hide-scrollbars",
                         f"--window-size={args.size}", f"--user-data-dir={profile}",
                         f"http://127.0.0.1:{server.server_port}/?" + "&".join(
                             f"{k}={v}" for k, v in query.items())]
            process = subprocess.Popen(arguments, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                deadline = time.time() + 300
                while not Handler.finished.wait(1):
                    if time.time() > deadline:
                        raise RuntimeError("no screenshot came back within 300 seconds")
                if Handler.error:
                    raise RuntimeError(Handler.error)
            finally:
                process.terminate()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                server.shutdown()
    print("wrote:", ", ".join(Handler.shots), "into", args.out, flush=True)


if __name__ == "__main__":
    main()

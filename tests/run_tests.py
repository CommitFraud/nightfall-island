"""Run the local pre-push checks. Python and Node.js 24+ are required."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]


def browser_test(browser):
    result = []
    finished = threading.Event()

    class Handler(SimpleHTTPRequestHandler):
        def do_GET(self):
            path = urlsplit(self.path).path
            if path not in ("/", "/__nightfall_test.js"):
                return super().do_GET()
            if path == "/":
                file = ROOT / "index.html"
                body = file.read_text(encoding="utf-8").replace(
                    "<head>", '<head><script src="/__nightfall_test.js"></script>', 1).encode("utf-8")
                mime = "text/html; charset=utf-8"
            else:
                body = (ROOT / "tests/browser_smoke.js").read_bytes()
                mime = "text/javascript; charset=utf-8"
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            if self.path != "/__result":
                return self.send_error(404)
            result.append(self.rfile.read(int(self.headers["Content-Length"])).decode("utf-8"))
            self.send_response(204)
            self.end_headers()
            finished.set()

        def log_message(self, *_):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
            arguments = [browser, "--headless", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
                         "--no-first-run", "--window-size=820,520", f"--user-data-dir={profile}",
                         f"http://127.0.0.1:{server.server_port}/?seed=220517"]
            process = subprocess.Popen(arguments, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                if not finished.wait(60):
                    raise RuntimeError("Browser test did not reach the game within 60 seconds.")
                if result[0] != "PASS":
                    raise RuntimeError(result[0])
            finally:
                process.terminate()
                process.wait(timeout=10)
                server.shutdown()
    print("PASS: game startup, controller play and menus, window repair, weapons, planted turrets and terrain shader", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--quick", action="store_true", help="Run the offline checks without launching Brave")
    parser.add_argument("--browser", help="Path to a Brave or Chromium executable")
    args = parser.parse_args()
    os.chdir(ROOT)
    node = shutil.which("node")
    if not node:
        sys.exit("Install Node.js 24+ to run the game tests.")
    commands = [
        [node, "tests/game_test.mjs"],
        [node, "tests/vermin_test.mjs"],
        [node, "tests/engine_test.mjs"],
        [node, "js/controller_test.js"],
        [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-p", "*_test.py"],
    ]
    for command in commands:
        subprocess.run(command, check=True)
    if args.quick:
        print("Browser smoke test skipped by --quick.")
        return
    windows_brave = Path("C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe")
    browser = args.browser or (str(windows_brave) if windows_brave.is_file() else
                               shutil.which("brave") or shutil.which("chromium"))
    if not browser:
        sys.exit("Brave or Chromium is required. Pass --browser with its path, or use --quick.")
    browser_test(browser)
    print("All automated pre-push checks passed.", flush=True)


if __name__ == "__main__":
    main()

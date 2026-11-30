"""Nightfall Island: local game server and multiplayer host. Standard library only.

start.bat runs this. It serves the game to this computer only, and when you
click "Host" in the menu it also opens a world to friends on your network,
reachable with a join code. Like a self-hosted Minecraft world, the host
keeps all the data: worlds/<name>/world.json holds gates, coins and every
player's points, guns, perks and position, by name.
"""
import argparse
import asyncio
import base64
import hashlib
import hmac
import json
import math
import os
import re
import secrets
import socket
import struct
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit

import updater

ROOT = os.path.dirname(os.path.abspath(__file__))
PROTOCOL = 3
DAY_LENGTH = 720.0            # seconds per day/night cycle, shared by everyone
MAX_MESSAGE = 32 * 1024
NAME_RE = re.compile(r"^[A-Za-z0-9 _\-]{1,16}$")
WORLD_RE = re.compile(r"^[A-Za-z0-9 _\-]{1,32}$")
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
ROOM_PATH = re.compile(r"^/([0-9A-HJ-KM-NP-TV-Z]{7})(/.*)?$", re.ASCII | re.IGNORECASE)
MAX_ONLINE_ROOMS = 24
EMPTY_ROOM_TIMEOUT = 600
STATIC_TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
                ".css": "text/css; charset=utf-8", ".webmanifest": "application/manifest+json",
                ".png": "image/png"}
APP_FILES = {"index.html", "manifest.webmanifest", "service-worker.js",
             "icon-192.png", "icon-512.png", "nightfall-island-logo.png"}
WEAPON_IDS = {"pistol", "smg", "shotgun", "rifle", "dmr", "lmg", "plasma"}
PERK_IDS = {"ironhide", "quickhands", "swift", "hollow"}
GATE_COUNT, COIN_COUNT = 4, 12
CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"  # no I, L, O or U to misread


def make_code(address, port, secret_hex):
    """A join code is the host's address, port and the world's secret."""
    raw = socket.inet_aton(address) + struct.pack("!H", port) + bytes.fromhex(secret_hex)
    value = (int.from_bytes(raw, "big") << 3) | (sum(raw) & 7)  # 3 check bits catch typos
    text = ""
    for _ in range(15):
        text = CODE_ALPHABET[value & 31] + text
        value >>= 5
    return "-".join(text[i:i + 5] for i in range(0, 15, 5))


def num(value, low, high, default=0.0):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return default
    return max(low, min(high, value))


def clean_save(data):
    """Keep only well-formed fields of a player's saved state."""
    if not isinstance(data, dict):
        return None
    pos = data.get("pos")
    if not (isinstance(pos, list) and len(pos) == 3):
        return None
    inventory = []
    for w in (data.get("inventory") or [])[:2]:
        if isinstance(w, dict) and w.get("id") in WEAPON_IDS:
            inventory.append({"id": w["id"], "mag": int(num(w.get("mag"), 0, 300)),
                              "reserve": int(num(w.get("reserve"), 0, 500)), "up": bool(w.get("up"))})
    perks = data.get("perks") if isinstance(data.get("perks"), list) else []
    return {
        "pos": [num(v, -200, 200) for v in pos],
        "yaw": num(data.get("yaw"), -1e6, 1e6),
        "points": int(num(data.get("points"), 0, 10_000_000)),
        "inventory": inventory,
        "index": int(num(data.get("index"), 0, 1)),
        "perks": [p for p in perks if p in PERK_IDS],
    }


def clean_state(s):
    """A live position update relayed to the other players."""
    if not isinstance(s, dict) or not (isinstance(s.get("p"), list) and len(s["p"]) == 3):
        return None
    return {
        "p": [round(num(v, -250, 250), 3) for v in s["p"]],
        "yaw": round(num(s.get("yaw"), -1e6, 1e6), 3),
        "pitch": round(num(s.get("pitch"), -1.6, 1.6), 3),
        "w": s.get("w") if s.get("w") in WEAPON_IDS else "pistol",
        "up": bool(s.get("up")),
        "sh": int(num(s.get("sh"), 0, 1e9)),
        "dn": int(num(s.get("dn"), 0, 2)),
    }


class World:
    def __init__(self, folder, name):
        self.name = name
        self.dir = os.path.join(folder, name)
        self.path = os.path.join(self.dir, "world.json")
        self.data = {"name": name, "created": time.strftime("%Y-%m-%d %H:%M"), "clock": 0.0,
                     "gates": [], "coins": [], "players": {}}
        self.dirty = False
        os.makedirs(self.dir, exist_ok=True)
        if os.path.exists(self.path):
            try:
                with open(self.path, encoding="utf-8") as f:
                    self.data.update(json.load(f))
            except (OSError, ValueError) as error:
                # never overwrite a world we couldn't read
                sys.exit(f"Could not read {self.path}: {error}")
        else:
            self.dirty = True
        if not re.fullmatch(r"[0-9a-f]{6}", str(self.data.get("secret", ""))):
            self.data["secret"] = secrets.token_hex(3)  # part of the join code
            self.dirty = True
        self.started = time.monotonic() - float(self.data.get("clock", 0))
        self.save()

    def time_of_day(self):
        # same scale as the game: 0 = sunrise; new worlds start late afternoon
        return (0.46 + (time.monotonic() - self.started) / DAY_LENGTH) % 1.0

    def save(self):
        if not self.dirty:
            return
        self.data["clock"] = time.monotonic() - getattr(self, "started", time.monotonic())
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.data, f, indent=1)
        os.replace(tmp, self.path)  # atomic: a crash can't leave half a file
        self.dirty = False


def respond(writer, status, body, ctype="text/plain", head_only=False, cors=False):
    reason = {200: "OK", 400: "Bad Request", 403: "Forbidden", 404: "Not Found",
              405: "Method Not Allowed", 409: "Conflict", 503: "Service Unavailable"}.get(status, "OK")
    extra = "Access-Control-Allow-Origin: *\r\n" if cors else ""
    writer.write((f"HTTP/1.1 {status} {reason}\r\nContent-Type: {ctype}\r\nContent-Length: {len(body)}\r\n"
                  f"{extra}Cache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\n"
                  "Referrer-Policy: no-referrer\r\nConnection: close\r\n\r\n").encode())
    if not head_only:
        writer.write(body)


def serve_file(writer, path, head_only):
    # Only the game's own files are ever served: never worlds/ or this script.
    rel = "index.html" if path == "/" else path.lstrip("/")
    allowed = rel in APP_FILES or re.fullmatch(r"(js|css)/[A-Za-z0-9_\-]+\.(js|css)", rel)
    full = os.path.join(ROOT, *rel.split("/"))
    if not allowed or not os.path.isfile(full):
        respond(writer, 404, b"404")
        return
    with open(full, "rb") as f:
        body = f.read()
    respond(writer, 200, body, STATIC_TYPES[os.path.splitext(full)[1]], head_only)


def parse_head(head):
    lines = head.decode("latin-1").split("\r\n")
    method, target, _ = lines[0].split(" ", 2)
    headers = {}
    for line in lines[1:]:
        if ":" in line:
            k, v = line.split(":", 1)
            headers[k.strip().lower()] = v.strip()
    return method, target.split("?", 1)[0], headers


class Client:
    def __init__(self, writer, address):
        self.writer = writer
        self.address = address
        self.id = 0
        self.name = None
        self.ready = False
        self.state = None
        self.budget = 300.0
        self.last_refill = time.monotonic()
        self.last_seen = time.monotonic()

    def send_frame(self, opcode, payload):
        if self.writer.is_closing():
            return
        # a client that stops reading must not make the host's memory grow
        if self.writer.transport.get_write_buffer_size() > 512 * 1024:
            self.writer.close()
            return
        n = len(payload)
        if n < 126:
            head = struct.pack("!BB", 0x80 | opcode, n)
        elif n < 65536:
            head = struct.pack("!BBH", 0x80 | opcode, 126, n)
        else:
            head = struct.pack("!BBQ", 0x80 | opcode, 127, n)
        self.writer.write(head + payload)

    def send(self, message):
        self.send_frame(1, json.dumps(message, separators=(",", ":")).encode())

    def allow(self):
        """Token bucket: at most ~150 messages a second."""
        now = time.monotonic()
        self.budget = min(300.0, self.budget + (now - self.last_refill) * 150)
        self.last_refill = now
        self.budget -= 1
        return self.budget >= 0


class Server:
    """One world opened to players."""

    def __init__(self, world, max_players):
        self.world = world
        self.password = world.data["secret"]
        self.codes = []
        self.max_players = max_players
        self.clients = set()
        self.next_id = 1
        self.failures = {}  # address -> (count, time of last failure)
        self.authority = 0  # the player whose game runs the zombies
        self.started = False
        self.public_origin = ""
        self.public_secret = ""
        self.public_invite = ""
        self.empty_since = time.monotonic()

    def send_lobby(self):
        self.broadcast({"t": "lobby", "host": self.authority, "started": self.started,
                        "players": [{"id": c.id, "name": c.name, "ready": c.ready}
                                    for c in sorted(self.players(), key=lambda c: c.id)]})

    def players(self):
        return [c for c in self.clients if c.name]

    def by_id(self, ident):
        return next((c for c in self.players() if c.id == ident), None)

    def elect(self):
        """Pick who runs the world: the host's own computer if possible."""
        players = sorted(self.players(), key=lambda c: (bool(self.public_origin) or not c.address.startswith("127."), c.id))
        if any(c.id == self.authority for c in players):
            return
        self.authority = players[0].id if players else 0
        self.broadcast({"t": "auth", "id": self.authority})

    def broadcast(self, message, skip=None):
        for c in self.players():
            if c is not skip:
                c.send(message)

    # --- HTTP -----------------------------------------------------------
    async def handle(self, reader, writer, request=None):
        try:
            if request is None:
                head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 10)
                request = parse_head(head)
            method, path, headers = request
            public = bool(self.public_origin)
            if method not in ("GET", "HEAD"):
                self.respond(writer, 405, b"Method not allowed")
            elif path == "/ws":
                await self.websocket(reader, writer, headers)
                return
            elif path == "/api/info":
                info = {"server": "nightfall", "protocol": PROTOCOL, "world": self.world.name,
                        "version": updater.current_version(ROOT),
                        "players": len(self.players()), "max": self.max_players}
                # readable from a friend's own game page, to check the host is reachable
                self.respond(writer, 200, json.dumps(info).encode(), "application/json",
                             head_only=method == "HEAD", cors=not public)
            else:
                self.static(writer, path, method == "HEAD")
            await writer.drain()
        except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError,
                ConnectionError, ValueError):
            pass
        finally:
            writer.close()

    def respond(self, writer, status, body, ctype="text/plain", head_only=False, cors=False):
        respond(writer, status, body, ctype, head_only, cors)

    def static(self, writer, path, head_only):
        serve_file(writer, path, head_only)

    # --- WebSocket ------------------------------------------------------
    async def websocket(self, reader, writer, headers):
        key = headers.get("sec-websocket-key")
        origin = headers.get("origin")
        # Only pages served by this server may connect (blocks other websites
        # from talking to it through a visitor's browser).
        valid_origin = (origin == self.public_origin if self.public_origin
                        else not origin or origin == f"http://{headers.get('host')}")
        if not key or not valid_origin:
            self.respond(writer, 403, b"Forbidden")
            await writer.drain()
            writer.close()
            return
        if self.public_origin and len(self.clients) >= self.max_players + 12:
            self.respond(writer, 503, b"Room is busy")
            await writer.drain()
            return
        accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
        writer.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n"
                      f"Connection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n").encode())
        address = writer.get_extra_info("peername")[0]
        client = Client(writer, address)
        self.clients.add(client)
        try:
            buffer = b""
            while not writer.is_closing():
                b1, b2 = await reader.readexactly(2)
                opcode, length = b1 & 0x0F, b2 & 0x7F
                if length == 126:
                    length = struct.unpack("!H", await reader.readexactly(2))[0]
                elif length == 127:
                    length = struct.unpack("!Q", await reader.readexactly(8))[0]
                if not b2 & 0x80 or length > MAX_MESSAGE or len(buffer) + length > MAX_MESSAGE:
                    break
                mask = await reader.readexactly(4)
                data = bytes(b ^ mask[i % 4] for i, b in enumerate(await reader.readexactly(length)))
                client.last_seen = time.monotonic()
                if opcode == 8:
                    break
                if opcode == 9:
                    client.send_frame(10, data)
                    continue
                if opcode not in (0, 1):
                    continue
                buffer += data
                if not b1 & 0x80:
                    continue
                text, buffer = buffer, b""
                if not client.allow():
                    break
                if not self.message(client, json.loads(text)):
                    break
                await writer.drain()
        except (asyncio.IncompleteReadError, ConnectionError, ValueError, UnicodeDecodeError):
            pass
        finally:
            self.drop(client)

    def drop(self, client):
        self.clients.discard(client)
        if client.name:
            print(f"  {client.name} left")
            self.broadcast({"t": "leave", "id": client.id, "name": client.name})
            client.name = None
            self.elect()
            if not self.players():
                self.started = False
                self.empty_since = time.monotonic()
            self.send_lobby()
            self.world.save()
        client.writer.close()

    # --- game messages ---------------------------------------------------
    def message(self, client, msg):
        """Handle one message. Returning False disconnects the client."""
        if not isinstance(msg, dict):
            return False
        kind = msg.get("t")
        if client.name is None:
            return kind == "join" and self.join(client, msg)
        data = self.world.data
        if kind == "ready" and not self.started:
            client.ready = msg.get("ready") is True
            self.send_lobby()
            return True
        if kind == "start" and not self.started and client.id == self.authority:
            if all(c.ready for c in self.players() if c is not client):
                self.started = True
                self.send_lobby()
            else:
                client.send({"t": "startDenied"})
            return True
        if not self.started and kind != "chat":
            return True
        if kind == "state":
            state = clean_state(msg.get("s"))
            if state:
                client.state = state
                self.broadcast({"t": "state", "id": client.id, "s": state}, skip=client)
        elif kind == "save":
            save = clean_save(msg.get("data"))
            if save:
                data["players"][client.name.lower()] = {"name": client.name, **save}
                self.world.dirty = True
        elif kind in ("gate", "coin"):
            i = msg.get("i")
            key, count = ("gates", GATE_COUNT) if kind == "gate" else ("coins", COIN_COUNT)
            if type(i) is int and 0 <= i < count and i not in data[key]:
                data[key].append(i)
                self.world.dirty = True
                self.broadcast({"t": kind, "i": i, "name": client.name}, skip=client)
        elif kind in ("sim", "power", "over", "award", "hurt"):
            # only the authority may speak for the world
            if client.id != self.authority:
                return True
            if kind == "sim":
                data["round"] = int(num(msg.get("r"), 0, 10000))
                self.broadcast(msg, skip=client)
            elif kind == "power":
                self.broadcast(msg, skip=client)
            elif kind == "over":
                # the team was overrun: the world starts a fresh game
                data.update({"round": 0, "gates": [], "players": {}})
                self.world.dirty = True
                self.broadcast(msg, skip=client)
            else:
                target = self.by_id(msg.get("to"))
                if target:
                    target.send(msg)
        elif kind in ("hit", "repair", "pickup"):
            boss = self.by_id(self.authority)
            if boss and boss is not client:
                msg["from"] = client.id
                if kind == "hit":
                    msg["d"] = num(msg.get("d"), 0, 1e7)
                    point, direction = msg.get("point"), msg.get("dir")
                    if not all(isinstance(v, list) and len(v) == 3 for v in (point, direction)):
                        return True
                    msg["point"] = [num(v, -300, 300) for v in point]
                    msg["dir"] = [num(v, -1, 1) for v in direction]
                boss.send(msg)
        elif kind == "revive":
            target = self.by_id(msg.get("to"))
            if target:
                target.send({"t": "revive", "name": client.name})
        elif kind == "chat":
            text = str(msg.get("text", "")).strip()[:120]
            if text:
                print(f"  <{client.name}> {text}")
                self.broadcast({"t": "chat", "name": client.name, "text": text})
        return True

    def refuse(self, client, reason):
        client.send({"t": "denied", "reason": reason})
        return False

    def join(self, client, msg):
        failure_key = client.address
        now = time.monotonic()
        count, when = self.failures.get(failure_key, (0, 0))
        if now - when >= 60:
            count = 0
        if count >= 5:
            return self.refuse(client, "Too many wrong codes. Wait a minute.")
        if msg.get("v") != PROTOCOL:
            return self.refuse(client, "Your game is out of date: reload the page.")
        given = str(msg.get("password", "")).encode()
        password = self.public_secret if self.public_origin else self.password
        if not password or not hmac.compare_digest(given, password.encode()):
            self.failures[failure_key] = (count + 1, now)
            return self.refuse(client, "That join code is not right for this world.")
        name = " ".join(str(msg.get("name", "")).split())
        if not NAME_RE.match(name):
            return self.refuse(client, "Names are 1-16 letters, numbers, spaces, - or _.")
        if any(c.name.lower() == name.lower() for c in self.players()):
            return self.refuse(client, "Someone with that name is already playing.")
        if len(self.players()) >= self.max_players:
            return self.refuse(client, "The server is full.")
        client.id, client.name = self.next_id, name
        self.next_id += 1
        self.elect()
        data = self.world.data
        client.send({
            "t": "welcome", "id": client.id, "name": name, "world": self.world.name,
            "players": [{"id": c.id, "name": c.name, "s": c.state} for c in self.players() if c is not client],
            "gates": data["gates"], "coins": data["coins"],
            "authority": self.authority, "round": data.get("round", 0),
            "save": data["players"].get(name.lower()), "time": self.world.time_of_day(),
            "dayLength": DAY_LENGTH, "codes": self.codes,
            "publicInvite": self.public_invite,
        })
        self.broadcast({"t": "join", "id": client.id, "name": name}, skip=client)
        self.send_lobby()
        print(f"  {name} joined ({len(self.players())}/{self.max_players})")
        return True

    async def housekeeping(self):
        ticks = 0
        while True:
            await asyncio.sleep(1)
            ticks += 1
            now = time.monotonic()
            for c in list(self.clients):
                if now - c.last_seen > 35 or (c.name is None and now - c.last_seen > 10):
                    c.writer.close()
                elif ticks % 10 == 0:
                    c.send_frame(9, b"")  # browsers answer pings even in background tabs
            if ticks % 5 == 0:
                self.failures = {key: value for key, value in self.failures.items() if now - value[1] < 60}
                if self.players():
                    self.world.dirty = True
                    self.broadcast({"t": "time", "time": self.world.time_of_day()})
                self.world.save()


def lan_addresses():
    found = []
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))  # picks the main adapter; sends nothing
            found.append(s.getsockname()[0])
    except OSError:
        pass
    try:
        found += socket.gethostbyname_ex(socket.gethostname())[2]
    except OSError:
        pass
    return [a for a in dict.fromkeys(found) if not a.startswith("127.")]


def list_worlds(folder):
    if not os.path.isdir(folder):
        return []
    return sorted(d for d in os.listdir(folder) if os.path.isfile(os.path.join(folder, d, "world.json")))


async def listen(handler, host, first_port):
    for port in range(first_port, first_port + 20):
        try:
            return await asyncio.start_server(handler, host, port, limit=8192), port
        except OSError:
            continue
    raise OSError(f"Ports {first_port}-{first_port + 19} are all in use.")


class Launcher:
    """The menu server for this computer. Only it can start hosting a world."""

    def __init__(self, args):
        self.args = args
        self.port = 0
        self.host = None      # the Server for the world being hosted
        self.listener = None
        self.task = None
        self.lock = asyncio.Lock()
        self.restart = asyncio.Event()  # set after installing an update

    async def open_world(self, name):
        async with self.lock:
            if self.host and self.host.world.name == name:
                return self.host
            self.close_world()
            world = World(self.args.worlds_dir, name)
            server = Server(world, self.args.max)
            self.listener, port = await listen(server.handle, self.args.lan_bind, self.args.game_port)
            addresses = lan_addresses() if self.args.lan_bind == "0.0.0.0" else [self.args.lan_bind]
            server.codes = [{"address": a, "code": make_code(a, port, world.data["secret"])} for a in addresses]
            server.port = port
            self.host = server
            self.task = asyncio.ensure_future(server.housekeeping())
            print(f"\n  Hosting world '{name}' (up to {self.args.max} players).")
            for entry in server.codes:
                print(f"  Join link: http://{entry['address']}:{port}/#{server.password}")
            if not addresses:
                print("  No LAN IPv4 address found. Connect to your network before hosting.")
            return server

    def close_world(self):
        if not self.host:
            return
        self.task.cancel()
        self.listener.close()
        for client in list(self.host.clients):
            self.host.drop(client)
        self.host.world.dirty = True
        self.host.world.save()
        self.host = None

    async def handle(self, reader, writer):
        try:
            head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 10)
            method, path, headers = parse_head(head)
            mine = {f"localhost:{self.port}", f"127.0.0.1:{self.port}"}
            if headers.get("host") not in mine:  # blocks DNS-rebinding tricks
                respond(writer, 403, b"Forbidden")
            elif method == "POST" and path == "/api/host":
                await self.host_request(reader, writer, headers)
            elif method == "POST" and path == "/api/update":
                if getattr(self.args, "startup_updates_only", False):
                    respond(writer, 405, b"Updates are applied at app startup")
                else:
                    await self.update_request(reader, writer, headers)
            elif method not in ("GET", "HEAD"):
                respond(writer, 405, b"Method not allowed")
            elif path == "/api/update":
                if getattr(self.args, "startup_updates_only", False):
                    status = {"current": updater.current_version(ROOT), "available": False}
                else:
                    status = await asyncio.get_running_loop().run_in_executor(None, updater.check, ROOT)
                respond(writer, 200, json.dumps(status).encode(), "application/json")
            elif path == "/api/launcher":
                info = {"launcher": True, "worlds": list_worlds(self.args.worlds_dir),
                        "version": updater.current_version(ROOT),
                        "hosting": self.host.world.name if self.host else None}
                respond(writer, 200, json.dumps(info).encode(), "application/json")
            else:
                serve_file(writer, path, method == "HEAD")
            await writer.drain()
        except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError,
                ConnectionError, ValueError):
            pass
        finally:
            writer.close()

    async def read_post(self, reader, writer, headers):
        """JSON from this computer's own game page, or None (already refused)."""
        length = int(headers.get("content-length", "0"))
        if (headers.get("origin") != f"http://{headers.get('host')}"
                or headers.get("content-type", "").split(";")[0] != "application/json"
                or not 0 < length <= 1024):
            respond(writer, 403, b"Forbidden")
            return None
        return json.loads(await asyncio.wait_for(reader.readexactly(length), 10))

    async def update_request(self, reader, writer, headers):
        if await self.read_post(reader, writer, headers) is None:
            return
        async with self.lock:
            if self.host and self.host.players():
                reply = {"error": "An online world is active. The update will install next time you open the game."}
                respond(writer, 409, json.dumps(reply).encode(), "application/json")
                return
            self.close_world()  # save and close any hosted world first
            try:
                version = await asyncio.get_running_loop().run_in_executor(None, updater.apply, ROOT)
            except Exception as error:
                respond(writer, 400, json.dumps({"error": str(error)}).encode(), "application/json")
                return
        print(f"\n  Updated to {version}. Restarting...")
        respond(writer, 200, json.dumps({"version": version}).encode(), "application/json")
        await writer.drain()
        self.restart.set()

    async def host_request(self, reader, writer, headers):
        body = await self.read_post(reader, writer, headers)
        if body is None:
            return
        name = " ".join(str(body.get("world", "")).split()) if isinstance(body, dict) else ""
        if not WORLD_RE.match(name):
            reply, status = {"error": "World names use letters, numbers, spaces, - or _."}, 400
        else:
            # reuse the stored spelling of an existing world
            name = next((w for w in list_worlds(self.args.worlds_dir) if w.lower() == name.lower()), name)
            try:
                server = await self.open_world(name)
                address = "127.0.0.1" if self.args.lan_bind == "0.0.0.0" else self.args.lan_bind
                reply, status = {"world": name, "port": server.port, "codes": server.codes,
                                 "localCode": make_code(address, server.port, server.password),
                                 "hostAddress": address}, 200
            except (OSError, SystemExit) as error:
                reply, status = {"error": str(error)}, 400
        respond(writer, status, json.dumps(reply).encode(), "application/json")


class OnlineRooms:
    """Browser-hosted rooms behind a single public HTTPS origin."""

    def __init__(self, origin, directory, max_players):
        self.origin = origin
        self.directory = directory
        self.max_players = max_players
        self.rooms = {}

    def open_room(self, name):
        while True:
            room_id = "".join(secrets.choice(CODE_ALPHABET) for _ in range(7))
            if room_id not in self.rooms and any(c.isdigit() for c in room_id) and any(c.isalpha() for c in room_id):
                break
        world = World(self.directory, room_id)
        world.name = name
        world.data["name"] = name
        room = Server(world, self.max_players)
        room.public_origin = self.origin
        room.public_secret = room_id
        room.public_invite = f"{self.origin}/{room_id}"
        task = asyncio.create_task(room.housekeeping())
        self.rooms[room_id] = (room, task)
        return room

    async def expire_rooms(self):
        while True:
            await asyncio.sleep(30)
            now = time.monotonic()
            for room_id, (room, _) in list(self.rooms.items()):
                if not room.players() and now - room.empty_since >= EMPTY_ROOM_TIMEOUT:
                    await self.close_room(room_id)

    async def close_room(self, room_id):
        room, task = self.rooms.pop(room_id)
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        for client in list(room.clients):
            room.drop(client)
        # Each temporary room uses a generated ID and contains only its save.
        for path in (room.world.path, room.world.path + ".tmp"):
            if os.path.isfile(path):
                os.remove(path)
        os.rmdir(room.world.dir)

    async def create_request(self, reader, writer, headers):
        try:
            length = int(headers.get("content-length", "0"))
            if (headers.get("origin") != self.origin or not 0 < length <= 1024
                    or headers.get("content-type", "").split(";")[0] != "application/json"):
                respond(writer, 403, b"Forbidden")
                return
            data = json.loads(await asyncio.wait_for(reader.readexactly(length), 10))
        except (ValueError, asyncio.IncompleteReadError):
            respond(writer, 400, b"Invalid request")
            return
        name = " ".join(str(data.get("world", "")).split()) if isinstance(data, dict) else ""
        status = 200
        if not WORLD_RE.fullmatch(name):
            status, reply = 400, {"error": "World names use letters, numbers, spaces, - or _."}
        elif len(self.rooms) >= MAX_ONLINE_ROOMS:
            status, reply = 503, {"error": "All online rooms are in use. Try again shortly."}
        else:
            room = self.open_room(name)
            reply = {"roomUrl": room.public_invite, "world": name}
        respond(writer, status, json.dumps(reply).encode(), "application/json")

    async def handle(self, reader, writer):
        try:
            head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 10)
            method, path, headers = parse_head(head)
            match = ROOM_PATH.fullmatch(path)
            if match:
                room_id, relative = match.groups()
                room_id = room_id.upper()
                entry = self.rooms.get(room_id)
                if entry is None:
                    respond(writer, 404, b"This room has closed. Ask the host for a new invite.")
                elif relative is None and method in ("GET", "HEAD"):
                    writer.write(f"HTTP/1.1 308 Permanent Redirect\r\nLocation: /{room_id}/\r\nCache-Control: no-store\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".encode())
                else:
                    await entry[0].handle(reader, writer, (method, relative or "/", headers))
                    return
            elif method == "POST" and path == "/api/host":
                await self.create_request(reader, writer, headers)
            elif method not in ("GET", "HEAD"):
                respond(writer, 405, b"Method not allowed")
            elif path == "/api/launcher":
                info = {"launcher": True, "online": True, "worlds": []}
                respond(writer, 200, json.dumps(info).encode(), "application/json", method == "HEAD")
            elif path == "/api/update":
                info = {"current": updater.current_version(ROOT), "available": False}
                respond(writer, 200, json.dumps(info).encode(), "application/json", method == "HEAD")
            else:
                serve_file(writer, path, method == "HEAD")
            await writer.drain()
        except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError,
                ConnectionError, ValueError):
            pass
        finally:
            writer.close()


async def run_online(args, origin):
    port = int(os.environ.get("PORT", args.port))
    with tempfile.TemporaryDirectory(prefix="nightfall-online-") as directory:
        online = OnlineRooms(origin, directory, args.max)
        listener = await asyncio.start_server(online.handle, "0.0.0.0", port, limit=8192)
        expiry = asyncio.create_task(online.expire_rooms())
        print(f"Nightfall Island online rooms listening on port {port} for {origin}", flush=True)
        try:
            async with listener:
                await listener.serve_forever()
        finally:
            expiry.cancel()
            await asyncio.gather(expiry, return_exceptions=True)
            for room_id in list(online.rooms):
                await online.close_room(room_id)


async def run(launcher):
    args = launcher.args
    listener, launcher.port = await listen(launcher.handle, "127.0.0.1", args.port)
    url = f"http://localhost:{launcher.port}/"
    print(f"\n  Nightfall Island is running at {url}")
    print("  Keep this window open while you play (or while friends play on your world).\n")
    if not args.no_browser:
        import webbrowser
        webbrowser.open(url)
    async with listener:
        if args.launcher_dir:
            ready = os.path.join(args.launcher_dir, "ready")
            with open(ready + ".tmp", "w", encoding="ascii") as handle:
                handle.write(url)
            os.replace(ready + ".tmp", ready)
            while not launcher.restart.is_set() and not os.path.exists(os.path.join(args.launcher_dir, "stop")):
                await asyncio.sleep(0.25)
            if not launcher.restart.is_set():
                return
        await launcher.restart.wait()
        await asyncio.sleep(0.5)  # let the reply reach the page


def main():
    parser = argparse.ArgumentParser(description="Play or host Nightfall Island.")
    parser.add_argument("--port", type=int, default=8000, help="menu / solo play (this computer only)")
    parser.add_argument("--game-port", type=int, default=8080, help="hosted worlds")
    parser.add_argument("--max", type=int, default=4)
    parser.add_argument("--lan-bind", type=socket.gethostbyname, default="0.0.0.0",
                        help="IPv4 interface (127.0.0.1 = testing on this computer only)")
    parser.add_argument("--worlds-dir", default=os.path.join(ROOT, "worlds"))
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--launcher-dir", help=argparse.SUPPRESS)
    parser.add_argument("--skip-startup-update", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--store-managed", action="store_true", dest="startup_updates_only",
                        help=argparse.SUPPRESS)
    parser.add_argument("--online", action="store_true", help="shared server for browser-hosted rooms")
    parser.add_argument("--public-url", default=os.environ.get("NIGHTFALL_PUBLIC_URL") or
                        os.environ.get("RENDER_EXTERNAL_URL"), help="external origin for online room links")
    args = parser.parse_args()
    if args.online:
        origin = (args.public_url or f"http://localhost:{os.environ.get('PORT', args.port)}").rstrip("/")
        parsed = urlsplit(origin)
        local = parsed.scheme == "http" and parsed.hostname in ("localhost", "127.0.0.1")
        if (not local and parsed.scheme != "https") or not parsed.hostname or parsed.username or parsed.path or parsed.query or parsed.fragment:
            parser.error("--public-url requires an HTTPS origin, or a localhost HTTP origin for testing")
        try:
            asyncio.run(run_online(args, origin))
        except KeyboardInterrupt:
            pass
        return

    def restart(*extra):
        command = [sys.executable, os.path.abspath(__file__), *sys.argv[1:], *extra]
        return subprocess.call(command)

    if not args.skip_startup_update and not args.startup_updates_only:
        installed = updater.apply_on_start(ROOT)
        if installed:
            print(f"  Updated to {installed}. Opening Nightfall Island...", flush=True)
            sys.exit(restart("--skip-startup-update"))

    async def start():
        launcher = Launcher(args)
        try:
            await run(launcher)
        finally:
            launcher.close_world()
        return launcher.restart.is_set()

    try:
        if asyncio.run(start()):
            sys.exit(restart("--skip-startup-update", "--no-browser"))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()

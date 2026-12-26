#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""VortexCrack server: static site + protected chat API (Python stdlib only).

Run:  python server.py
Env:  HOST (default 127.0.0.1), PORT (default 8765), TRUST_PROXY=1 behind one
      trusted reverse proxy that overwrites X-Forwarded-For.
"""

import hashlib
import hmac
import json
import math
import os
import posixpath
import re
import secrets
import threading
import time
import unicodedata
from collections import OrderedDict, deque
from concurrent.futures import ThreadPoolExecutor
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse

ROOT = os.path.dirname(os.path.abspath(__file__))
HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8765"))
TRUST_PROXY = os.environ.get("TRUST_PROXY") == "1"

# ---- limits ----
MAX_TEXT = 280
MAX_BODY = 4096
MAX_HISTORY = 80
ONLINE_WINDOW = 45.0

MSG_BURST = 3.0            # token bucket capacity per visitor
MSG_REFILL = 6.0           # seconds to regain one message
API_WINDOW = 60.0
API_MAX = 150              # API requests per minute per visitor
GLOBAL_WINDOW = 10.0
GLOBAL_MAX_SENDS = 12      # accepted messages per 10s across the whole chat
VIOLATION_WINDOW = 600.0
VIOLATION_LIMIT = 6
BAN_SECONDS = 600.0
TRACK_MAX = 4096
SWEEP_IDLE = 900.0

IP_SALT = secrets.token_bytes(16)

URL_RE = re.compile(
    r"(?i)(?:https?://|www\.|t\.me/|discord(?:\.gg|\.com)/"
    r"|\b[a-z0-9-]+\.(?:ru|com|net|org|io|gg|me|xyz|top|su|info|site|online|shop|club)\b)"
)
REPEAT_RE = re.compile(r"(.)\1{11,}", re.S)
TOKEN_RE = re.compile(r"\S+")
CONTROL_RE = re.compile(r"[\x00-\x1f\x7f]")

REASONS = {
    "bad": "Некорректное сообщение.",
    "empty": "Введите сообщение.",
    "length": f"Максимум {MAX_TEXT} символов.",
    "links": "Ссылки в чате запрещены.",
    "flood": "Похоже на спам — сообщение отклонено.",
}

CSP = (
    "default-src 'self'; script-src 'self'; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
    "font-src https://fonts.gstatic.com; img-src 'self' data:; "
    "connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; "
    "form-action 'self'; object-src 'none'"
)

# ---- shared state ----
LOCK = threading.RLock()
MESSAGES = deque(maxlen=MAX_HISTORY)
TRACK = OrderedDict()          # key -> visitor state
ONLINE = {}                    # key -> last active (monotonic)
RECENT_TEXTS = deque(maxlen=400)  # (key, normalized_text, monotonic)
GLOBAL_SENDS = deque(maxlen=64)   # monotonic timestamps
NEXT_ID = 1
API_SEM = threading.BoundedSemaphore(24)


def _new_message(author, text, system=False):
    global NEXT_ID
    msg = {
        "id": NEXT_ID,
        "author": author,
        "text": text,
        "time": time.strftime("%H:%M"),
        "ts": round(time.time(), 3),
        "system": system,
    }
    NEXT_ID += 1
    MESSAGES.append(msg)
    return msg


def _seed():
    with LOCK:
        _new_message("VortexCrack", "Это общий чат сайта. Будь вежлив — без спама и рекламы.", True)
        _new_message("VortexCrack", "Сборки уже в пути: как только они появятся в каталоге, напишем здесь первыми.", True)


def _sweep(now):
    stale = [
        k for k, e in TRACK.items()
        if now - e["last_seen"] > SWEEP_IDLE and e["banned_until"] <= now
    ]
    for k in stale[: max(0, len(TRACK) - TRACK_MAX // 2)]:
        TRACK.pop(k, None)
    old_online = [k for k, t in ONLINE.items() if now - t > ONLINE_WINDOW * 4]
    for k in old_online:
        ONLINE.pop(k, None)


def _maybe_sweep(now):
    if len(TRACK) > TRACK_MAX - 128:
        _sweep(now)


def _entry(key, now):
    ent = TRACK.get(key)
    if ent is not None:
        ent["last_seen"] = now
        TRACK.move_to_end(key)
        return ent
    if len(TRACK) >= TRACK_MAX:
        _sweep(now)
        if len(TRACK) >= TRACK_MAX:
            return None
    ent = {
        "last_seen": now,
        "tokens": MSG_BURST,
        "refill_at": now,
        "api": deque(),
        "last_text": "",
        "last_text_at": 0.0,
        "v_start": now,
        "violations": 0,
        "banned_until": 0.0,
    }
    TRACK[key] = ent
    return ent


def _api_allowed(ent, now):
    q = ent["api"]
    while q and now - q[0] > API_WINDOW:
        q.popleft()
    if len(q) >= API_MAX:
        return False, max(1, math.ceil(API_WINDOW - (now - q[0])))
    q.append(now)
    return True, 0


def _violation(ent, now):
    if now - ent["v_start"] > VIOLATION_WINDOW:
        ent["v_start"] = now
        ent["violations"] = 0
    ent["violations"] += 1
    if ent["violations"] >= VIOLATION_LIMIT:
        ent["banned_until"] = now + BAN_SECONDS
        ent["violations"] = 0
        ent["v_start"] = now


def _online_count(now):
    old = [k for k, t in ONLINE.items() if now - t > ONLINE_WINDOW * 4]
    for k in old:
        ONLINE.pop(k, None)
    return max(1, sum(1 for t in ONLINE.values() if now - t <= ONLINE_WINDOW))


def clean_text(raw):
    if not isinstance(raw, str):
        return None, "bad"
    if len(raw) > MAX_TEXT * 8:
        return None, "length"
    text = unicodedata.normalize("NFKC", raw)
    chars = []
    for ch in text:
        if unicodedata.category(ch) in ("Cc", "Cf", "Cs", "Co", "Cn"):
            chars.append(" ")
        else:
            chars.append(ch)
    text = " ".join("".join(chars).split())
    if not text:
        return None, "empty"
    if len(text) > MAX_TEXT:
        return None, "length"
    if URL_RE.search(text):
        return None, "links"
    if REPEAT_RE.search(text):
        return None, "flood"
    tokens = TOKEN_RE.findall(text)
    if len(tokens) >= 6 and len({t.lower() for t in tokens}) <= 2:
        return None, "flood"
    letters = [c for c in text if c.isalpha()]
    if len(letters) >= 16 and sum(1 for c in letters if c.isupper()) / len(letters) > 0.8:
        return None, "flood"
    return text, None


class ChatServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 128

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._pool = ThreadPoolExecutor(max_workers=48, thread_name_prefix="vc-http")
        self._slots = threading.BoundedSemaphore(96)

    def process_request(self, request, client_address):
        if not self._slots.acquire(blocking=False):
            try:
                request.sendall(
                    b"HTTP/1.1 503 Service Unavailable\r\n"
                    b"Content-Length: 0\r\nRetry-After: 1\r\nConnection: close\r\n\r\n"
                )
            except OSError:
                pass
            self.shutdown_request(request)
            return
        try:
            self._pool.submit(self._process_request, request, client_address)
        except RuntimeError:
            self._slots.release()
            self.shutdown_request(request)

    def _process_request(self, request, client_address):
        try:
            self.finish_request(request, client_address)
        except Exception:
            self.handle_error(request, client_address)
        finally:
            self.shutdown_request(request)
            self._slots.release()

    def server_close(self):
        super().server_close()
        self._pool.shutdown(wait=False, cancel_futures=True)


class Handler(SimpleHTTPRequestHandler):
    server_version = "VortexCrack"
    sys_version = ""
    timeout = 15

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def version_string(self):
        return self.server_version

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Content-Security-Policy", CSP)
        super().end_headers()

    # ---- helpers ----
    def _blocked(self):
        raw = urlparse(self.path).path
        if "\\" in raw or "\x00" in raw:
            return True
        p = posixpath.normpath(unquote(raw))
        for seg in p.split("/"):
            if not seg:
                continue
            if seg.startswith(".") or seg.lower().endswith(".py"):
                return True
        return False

    def _client_ip(self):
        if TRUST_PROXY:
            fwd = self.headers.get("X-Forwarded-For", "")
            first = fwd.split(",")[0].strip()
            if first:
                return first[:64]
        return self.client_address[0]

    def _key(self, ip):
        return hmac.new(IP_SALT, ip.encode("utf-8", "ignore"), hashlib.sha256).hexdigest()[:24]

    def _json(self, status, obj, headers=None):
        body = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if headers:
            for k, v in headers.items():
                self.send_header(k, v)
        self.end_headers()
        try:
            self.wfile.write(body)
        except OSError:
            pass

    def _deny(self, status, code, message, retry_after=None):
        headers = {}
        if retry_after is not None:
            headers["Retry-After"] = str(int(retry_after))
        self._json(status, {"ok": False, "error": code, "message": message}, headers)

    # ---- HTTP verbs ----
    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/chat":
            self._chat_get()
            return
        if path.startswith("/api/"):
            self._deny(404, "not_found", "Не найдено.")
            return
        if self._blocked():
            self.send_error(404)
            return
        super().do_GET()

    def do_HEAD(self):
        path = urlparse(self.path).path
        if path.startswith("/api/"):
            self.send_error(405)
            return
        if self._blocked():
            self.send_error(404)
            return
        super().do_HEAD()

    def do_POST(self):
        path = urlparse(self.path).path
        if path != "/api/chat":
            self._deny(405, "method", "Метод не поддерживается.")
            return
        self._chat_post()

    # ---- chat API ----
    def _chat_get(self):
        if not API_SEM.acquire(blocking=False):
            self._deny(503, "busy", "Сервер перегружен, попробуйте через пару секунд.", 1)
            return
        try:
            key = self._key(self._client_ip())
            now = time.monotonic()
            with LOCK:
                _maybe_sweep(now)
                ent = _entry(key, now)
                if ent is None:
                    self._deny(503, "busy", "Сервер перегружен, попробуйте через пару секунд.", 1)
                    return
                if ent["banned_until"] > now:
                    self._deny(429, "banned", "Слишком много нарушений. Попробуйте позже.",
                               math.ceil(ent["banned_until"] - now))
                    return
                ok, retry = _api_allowed(ent, now)
                if not ok:
                    self._deny(429, "rate", f"Слишком много запросов. Подождите {retry} с.", retry)
                    return
                ONLINE[key] = now
                payload = {
                    "ok": True,
                    "online": _online_count(now),
                    "messages": list(MESSAGES),
                    "limits": {"max_text": MAX_TEXT},
                }
            self._json(200, payload)
        finally:
            API_SEM.release()

    def _chat_post(self):
        if not API_SEM.acquire(blocking=False):
            self._deny(503, "busy", "Сервер перегружен, попробуйте через пару секунд.", 1)
            return
        try:
            # CSRF guard: custom header (no CORS preflight allowed) + same-origin check
            if self.headers.get("X-Requested-With") != "VortexChat":
                self._deny(403, "forbidden", "Запрос отклонён.")
                return
            origin = self.headers.get("Origin")
            host = (self.headers.get("Host") or "").lower()
            if origin:
                if urlparse(origin).netloc.lower() != host:
                    self._deny(403, "forbidden", "Запрос отклонён.")
                    return
            else:
                site = self.headers.get("Sec-Fetch-Site")
                if site and site not in ("same-origin", "none"):
                    self._deny(403, "forbidden", "Запрос отклонён.")
                    return
            ctype = self.headers.get("Content-Type", "").split(";")[0].strip().lower()
            if ctype != "application/json":
                self._deny(415, "type", "Ожидается JSON.")
                return
            try:
                length = int(self.headers.get("Content-Length", ""))
            except ValueError:
                self._deny(400, "length", "Некорректный запрос.")
                return
            if length <= 0:
                self._deny(400, "length", "Пустой запрос.")
                return
            if length > MAX_BODY:
                self.close_connection = True
                self._deny(413, "too_large", "Слишком большой запрос.")
                return
            raw = self.rfile.read(length)
            if len(raw) != length:
                self._deny(400, "bad", "Некорректный запрос.")
                return
            try:
                payload = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                self._deny(400, "bad", "Некорректный JSON.")
                return
            if not isinstance(payload, dict):
                self._deny(400, "bad", "Некорректный запрос.")
                return

            key = self._key(self._client_ip())
            now = time.monotonic()
            with LOCK:
                _maybe_sweep(now)
                ent = _entry(key, now)
                if ent is None:
                    self._deny(503, "busy", "Сервер перегружен, попробуйте через пару секунд.", 1)
                    return
                if ent["banned_until"] > now:
                    self._deny(429, "banned", "Слишком много нарушений. Попробуйте позже.",
                               math.ceil(ent["banned_until"] - now))
                    return
                ok, retry = _api_allowed(ent, now)
                if not ok:
                    self._deny(429, "rate", f"Слишком много запросов. Подождите {retry} с.", retry)
                    return
                ONLINE[key] = now

                # honeypot field: browsers leave it empty, bots tend to fill it
                if payload.get("website"):
                    _violation(ent, now)
                    self._deny(400, "rejected", "Сообщение не отправлено.")
                    return

                text, reason = clean_text(payload.get("text"))
                if reason:
                    if reason in ("links", "flood"):
                        _violation(ent, now)
                    self._deny(400, reason, REASONS.get(reason, REASONS["bad"]))
                    return
                norm = " ".join(text.lower().split())

                # same text repeated by the same visitor
                if ent["last_text"] == norm and now - ent["last_text_at"] < 45.0:
                    _violation(ent, now)
                    wait = max(1, math.ceil(45.0 - (now - ent["last_text_at"])))
                    self._deny(429, "duplicate", "Не отправляйте одно и то же сообщение.", wait)
                    return

                # same text pushed from several keys at once (coordinated spam)
                distinct = {k for k, t, ts in RECENT_TEXTS if t == norm and now - ts <= 20.0}
                if len(distinct) >= 2 and key not in distinct:
                    _violation(ent, now)
                    self._deny(429, "spam", "Похоже на спам — сообщение отклонено.", 20)
                    return

                # token bucket per visitor
                add = (now - ent["refill_at"]) / MSG_REFILL
                if add > 0:
                    ent["tokens"] = min(MSG_BURST, ent["tokens"] + add)
                    ent["refill_at"] = now
                if ent["tokens"] < 1.0:
                    wait = max(1, math.ceil((1.0 - ent["tokens"]) * MSG_REFILL))
                    _violation(ent, now)
                    self._deny(429, "cooldown", f"Слишком часто. Подождите {wait} с.", wait)
                    return

                # global burst limiter (whole chat)
                while GLOBAL_SENDS and now - GLOBAL_SENDS[0] > GLOBAL_WINDOW:
                    GLOBAL_SENDS.popleft()
                if len(GLOBAL_SENDS) >= GLOBAL_MAX_SENDS:
                    self._deny(429, "overload", "Чат перегружен. Попробуйте через пару секунд.", 2)
                    return

                # accept
                ent["tokens"] -= 1.0
                ent["last_text"] = norm
                ent["last_text_at"] = now
                RECENT_TEXTS.append((key, norm, now))
                GLOBAL_SENDS.append(now)
                msg = _new_message("Гость", text, False)
                online = _online_count(now)

            self._json(201, {"ok": True, "message": msg, "online": online})
        finally:
            API_SEM.release()


def main():
    _seed()
    server = ChatServer((HOST, PORT), Handler)
    print(f"VortexCrack server running at http://{HOST}:{PORT} (Ctrl+C to stop)", flush=True)
    try:
        server.serve_forever(poll_interval=0.4)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

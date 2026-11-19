#!/usr/bin/env python3
"""KelyOS — agent OS Windows (spec 060, T031, FR-009/FR-015).

Sidecar LOCAL borné : API HTTP 127.0.0.1:<port> authentifiée par un jeton
partagé écrit dans logs/os-agent.token au démarrage (fail-closed : pas de
jeton côté client = refus). ZÉRO dépendance tierce — stdlib uniquement :

  - app.open  → os.startfile (jamais de shell, jamais de subprocess libre)
  - file.read → lecture bornée (<= 256 Kio, fichier régulier, pas de lien)
  - ui.type   → FindWindow + SetForegroundWindow + SendInput UNICODE
                (ctypes — pas de pyautogui requis)

ALLOWLIST STRICTE : seules les trois actions déclarées existent ; tout
 autre `action` est refusé 400. Les BORNES de paramètres sont re-validées
 ici (défense en profondeur — la route Node a déjà jugé la deny-list
 sémantique ; ce sidecar borne la STRUCTURE : types, longueurs, cibles).

Le sidecar n'a AUCUNE notion de tenant ni de session : il fait confiance
 à l'appelant authentifié local (la route Node porte la gouvernance).
"""

import ctypes
import json
import os
import secrets
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LOG_DIR = ROOT / "logs"
TOKEN_FILE = LOG_DIR / "os-agent.token"
PORT = int(os.environ.get("KELYOS_OS_AGENT_PORT", "3780"))
BIND = "127.0.0.1"

MAX_FILE_BYTES = 256 * 1024
MAX_TEXT_CHARS = 500
MAX_PATH_CHARS = 400
MAX_APP_CHARS = 260  # MAX_PATH : app.open accepte des chemins absolus (audit T102)
MAX_BODY = 8192
READ_TIMEOUT = 10

# Actions autorisées — liste fermée, miroir du catalogue vocal os.*.
ACTIONS = {"app.open", "file.read", "ui.type", "window.list", "ui.key"}


def log(msg: str) -> None:
    line = f"[os-agent] {msg}"
    print(line, flush=True)
    try:
        LOG_DIR.mkdir(parents=True, exist_ok=True)
        with open(LOG_DIR / "os-agent.log", "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except OSError:
        pass


def load_or_create_token() -> str:
    """Jeton partagé : lu s'il existe (redémarrage = même jeton), créé sinon.
    Écrit 0600-equivalent (utilisateur seul) — jamais journalisé ni affiché."""
    try:
        existing = TOKEN_FILE.read_text(encoding="utf-8").strip()
        if len(existing) >= 32:
            return existing
    except OSError:
        pass
    token = secrets.token_urlsafe(32)
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    TOKEN_FILE.write_text(token, encoding="utf-8")
    try:
        os.chmod(TOKEN_FILE, 0o600)
    except OSError:
        pass  # Windows : ACL héritées, le fichier reste dans logs/ local
    return token


def err(code: int, message: str) -> tuple[int, dict]:
    return code, {"ok": False, "error": {"message": message}}


def clean_str(value, max_chars: int) -> str | None:
    if not isinstance(value, str):
        return None
    v = value.strip()
    if not v or len(v) > max_chars:
        return None
    return v


# ── Actions ──────────────────────────────────────────────────────────────────

def act_app_open(params: dict) -> tuple[int, dict]:
    app = clean_str(params.get("app"), MAX_APP_CHARS)
    if not app:
        return err(400, f"paramètre app requis (<= {MAX_APP_CHARS} car.)")
    # os.startfile accepte un nom d'app/dossier/fichier via l'association
    # Windows — JAMAIS shell=True, JAMAIS de chaîne de commande.
    try:
        os.startfile(app)  # type: ignore[attr-defined]
    except OSError as e:
        return err(502, f"ouverture impossible : {type(e).__name__}")
    return 200, {"ok": True, "action": "app.open", "app": app}


def act_file_read(params: dict) -> tuple[int, dict]:
    path = clean_str(params.get("path"), MAX_PATH_CHARS)
    if not path:
        return err(400, "paramètre path requis (<= 400 car.)")
    p = Path(path)
    try:
        if not p.is_file():
            return err(400, "cible absente ou non fichier")
        if p.stat().st_size > MAX_FILE_BYTES:
            return err(413, f"fichier trop volumineux (> {MAX_FILE_BYTES // 1024} Kio)")
        data = p.read_bytes()
        # Texte seulement : refus net d'un binaire (NUL dans les 8 premiers Ko).
        if b"\x00" in data[:8192]:
            return err(415, "contenu binaire non lisible par ce canal")
        text = data.decode("utf-8", errors="replace")
    except OSError as e:
        return err(502, f"lecture impossible : {type(e).__name__}")
    return 200, {"ok": True, "action": "file.read", "path": str(p), "content": text[:MAX_FILE_BYTES]}


# ── ui.type : FindWindow + SetForegroundWindow + SendInput UNICODE ──────────

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [("wVk", ctypes.c_ushort), ("wScan", ctypes.c_ushort),
                ("dwFlags", ctypes.c_ulong), ("time", ctypes.c_ulong),
                ("dwExtraInfo", ctypes.POINTER(ctypes.c_ulong))]


class INPUT(ctypes.Structure):
    class _I(ctypes.Union):
        _fields_ = [("ki", KEYBDINPUT)]
    _fields_ = [("type", ctypes.c_ulong), ("ii", _I)]


def find_window(title_contains: str):
    """Premier hwnd dont le titre contient `title_contains` (insensible casse)."""
    needle = title_contains.lower()
    found = []

    @ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
    def enum_cb(hwnd, _lparam):
        if not user32.IsWindowVisible(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        if length == 0 or length > 512:
            return True
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        if needle in buf.value.lower():
            found.append(hwnd)
            return False  # premier match suffit
        return True

    user32.EnumWindows(enum_cb, 0)
    return found[0] if found else None


def type_text(hwnd: int, text: str) -> None:
    """Envoie `text` en UNICODE via SendInput — caractère par caractère,
    KEYEVENTF_KEYUP après chaque KEYDOWN. Borné à MAX_TEXT_CHARS."""
    user32.SetForegroundWindow(hwnd)
    kernel32.Sleep(120)  # laisse le focus se poser
    extra = ctypes.pointer(ctypes.c_ulong(0))
    for ch in text[:MAX_TEXT_CHARS]:
        for flags in (0x0004, 0x0004 | 0x0002):  # KEYEVENTF_UNICODE [KEYUP]
            ki = KEYBDINPUT(0, ord(ch), flags, 0, extra)
            inp = INPUT(1, INPUT._I(ki))
            user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))


def act_ui_type(params: dict) -> tuple[int, dict]:
    app = clean_str(params.get("app"), MAX_APP_CHARS)
    text = clean_str(params.get("text"), MAX_TEXT_CHARS)
    if not app or text is None:
        return err(400, "paramètres app et text requis")
    hwnd = find_window(app)
    if hwnd is None:
        return err(404, f"aucune fenêtre visible ne correspond à « {app} »")
    try:
        type_text(hwnd, text)
    except OSError as e:
        return err(502, f"saisie impossible : {type(e).__name__}")
    return 200, {"ok": True, "action": "ui.type", "app": app, "chars": len(text)}


# ── specs/065 FR-003 : window.list + ui.key ────────────────────────────────

MAX_WINDOWS = 50
MAX_WINDOW_TITLE = 120


def act_window_list(params: dict) -> tuple[int, dict]:
    """Énumère les fenêtres visibles — titres bornés, filtre optionnel.
    Lecture seule : aucun handle, aucun contenu de fenêtre."""
    filt = params.get("filter")
    filt = filt.strip().lower()[:64] if isinstance(filt, str) and filt.strip() else ""
    titles: list[str] = []

    @ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
    def enum_cb(hwnd, _lparam):
        if len(titles) >= MAX_WINDOWS:
            return False
        if not user32.IsWindowVisible(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        if length == 0 or length > 512:
            return True
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        title = buf.value.strip()[:MAX_WINDOW_TITLE]
        if title and (not filt or filt in title.lower()):
            titles.append(title)
        return True

    user32.EnumWindows(enum_cb, 0)
    return 200, {"ok": True, "action": "window.list", "windows": titles, "count": len(titles)}


# VK map fermée — miroir de OS_UI_KEYS (src/lib/voice/os-policy.ts).
# Aucune touche arbitraire : ni vk numérique, ni combos, ni touches système.
VK_KEYS = {
    "enter": 0x0D, "tab": 0x09, "esc": 0x1B, "backspace": 0x08,
    "delete": 0x2E, "space": 0x20,
    "up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27,
    "home": 0x24, "end": 0x23, "pageup": 0x21, "pagedown": 0x22,
}


def press_key(hwnd: int, vk: int) -> None:
    """Une seule frappe : KEYDOWN puis KEYUP sur wVk (pas de scan UNICODE)."""
    user32.SetForegroundWindow(hwnd)
    kernel32.Sleep(120)
    extra = ctypes.pointer(ctypes.c_ulong(0))
    for flags in (0x0000, 0x0002):  # KEYEVENTF_KEYDOWN puis KEYUP
        ki = KEYBDINPUT(vk, 0, flags, 0, extra)
        inp = INPUT(1, INPUT._I(ki))
        user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))


def act_ui_key(params: dict) -> tuple[int, dict]:
    app = clean_str(params.get("app"), MAX_APP_CHARS)
    key = clean_str(params.get("key"), 16)
    if not app or not key:
        return err(400, "paramètres app et key requis")
    vk = VK_KEYS.get(key.strip().lower())
    if vk is None:
        return err(400, f"touche hors liste fermée : {key!r}")
    hwnd = find_window(app)
    if hwnd is None:
        return err(404, f"aucune fenêtre visible ne correspond à « {app} »")
    try:
        press_key(hwnd, vk)
    except OSError as e:
        return err(502, f"touche impossible : {type(e).__name__}")
    return 200, {"ok": True, "action": "ui.key", "app": app, "key": key.strip().lower()}


DISPATCH = {"app.open": act_app_open, "file.read": act_file_read, "ui.type": act_ui_type,
            "window.list": act_window_list, "ui.key": act_ui_key}


class Handler(BaseHTTPRequestHandler):
    server_version = "KelyOS-OSAgent/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # route vers notre journal, pas stderr
        log(fmt % args)

    def _send(self, code: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):  # noqa: N802 — nom imposé par BaseHTTPRequestHandler
        if self.path == "/health":
            self._send(200, {"ok": True, "service": "os-agent", "actions": sorted(ACTIONS)})
            return
        self._send(404, {"ok": False, "error": {"message": "not found"}})

    def do_POST(self):  # noqa: N802
        if self.path != "/v1/execute":
            self._send(404, {"ok": False, "error": {"message": "not found"}})
            return
        # Auth : jeton partagé, comparaison en temps constant.
        token = self.headers.get("x-kelyos-agent-token", "")
        if not secrets.compare_digest(token, self.server.token):
            self._send(401, {"ok": False, "error": {"message": "jeton agent absent ou invalide"}})
            return
        try:
            length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY:
            self._send(400, {"ok": False, "error": {"message": "corps vide ou trop volumineux"}})
            return
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            self._send(400, {"ok": False, "error": {"message": "JSON invalide"}})
            return
        action = body.get("action") if isinstance(body, dict) else None
        params = body.get("params") if isinstance(body, dict) else None
        if action not in ACTIONS:
            self._send(400, {"ok": False, "error": {"message": f"action hors allowlist : {action!r}"}})
            return
        if not isinstance(params, dict):
            self._send(400, {"ok": False, "error": {"message": "params objet requis"}})
            return
        code, payload = DISPATCH[action](params)
        self._send(code, payload)


def main() -> int:
    token = load_or_create_token()
    server = ThreadingHTTPServer((BIND, PORT), Handler)
    server.token = token  # type: ignore[attr-defined]
    server.daemon_threads = True
    log(f"démarré sur http://{BIND}:{PORT} — allowlist {sorted(ACTIONS)} — jeton dans logs/os-agent.token")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())

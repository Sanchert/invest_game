#!/usr/bin/env python3
import argparse
import atexit
import ipaddress
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path
from typing import Iterable, List, Optional

import uvicorn

# --- ОПРЕДЕЛЕНИЕ ПУТЕЙ ---
if getattr(sys, 'frozen', False):
    APP_DIR = Path(sys.executable).parent
    INTERNAL_DIR = Path(sys._MEIPASS)
    BACKEND_DIR = INTERNAL_DIR / "backend"
else:
    APP_DIR = Path(__file__).resolve().parent
    BACKEND_DIR = APP_DIR / "backend"

DEFAULT_PORT = 8080
LAN_NETWORKS = [ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")]

TOKEN_FILE = APP_DIR / "tunnel_token.txt"   # API-токен fxTunnel (sk_fxtunnel_...)
URL_RE = re.compile(r"https?://[A-Za-z0-9.-]+\.fxtun\.(?:ru|dev)")

_tunnel_proc: Optional[subprocess.Popen] = None


# ---------------------------------------------------------------- локальные адреса
def usable(ip: str) -> bool:
    try:
        addr = ipaddress.IPv4Address(ip)
    except ValueError:
        return False
    return any(addr in network for network in LAN_NETWORKS)


def _score(ip: str, route_ip: Optional[str]) -> int:
    if ip.startswith("192.168.137.") or ip.startswith("10.42.0."):
        return 0
    if ip == route_ip:
        return 1
    if ip.startswith("192.168.56.") or ip.startswith("192.168.99."):
        return 6
    if ip.startswith("192.168."):
        return 2
    if ip.startswith("10."):
        return 3
    return 5


def rank_addresses(candidates: Iterable[str], route_ip: Optional[str] = None) -> List[str]:
    seen, ordered = set(), []
    for ip in candidates:
        if ip not in seen and usable(ip):
            seen.add(ip)
            ordered.append(ip)
    return sorted(ordered, key=lambda ip: _score(ip, route_ip))


def route_address() -> Optional[str]:
    for probe in ("10.255.255.255", "192.168.255.255", "8.8.8.8"):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.connect((probe, 9))
            return sock.getsockname()[0]
        except OSError:
            continue
        finally:
            sock.close()
    return None


def candidate_addresses() -> List[str]:
    found = []
    route = route_address()
    if route:
        found.append(route)
    try:
        found += [info[4][0] for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)]
    except OSError:
        pass
    return rank_addresses(found, route)


def choose(addresses: List[str], interactive: bool) -> str:
    if len(addresses) == 1 or not interactive:
        return addresses[0] if addresses else "127.0.0.1"
    print("\nНайдено несколько сетевых адресов этого компьютера:")
    for number, ip in enumerate(addresses, start=1):
        print(f"  {number}. {ip}" + ("   <- вероятнее всего" if number == 1 else ""))
    answer = input("Номер адреса, по которому игроки будут заходить (Enter = 1): ").strip()
    if answer.isdigit() and 1 <= int(answer) <= len(addresses):
        return addresses[int(answer) - 1]
    return addresses[0]


# ---------------------------------------------------------------- токен ведущего
def get_or_create_host_token(regenerate: bool = False) -> str:
    token_file = APP_DIR / ".host_token"
    if regenerate and token_file.exists():
        token_file.unlink()
    if token_file.exists():
        token = token_file.read_text(encoding="utf-8").strip()
        if token:
            return token
    token = secrets.token_urlsafe(16)
    token_file.write_text(token + "\n", encoding="utf-8")
    try:
        token_file.chmod(0o600)
    except OSError:
        pass
    print(f"Создан новый токен ведущего и сохранён в {token_file}")
    return token


# ---------------------------------------------------------------- fxTunnel
def find_fxtunnel() -> Optional[str]:
    exe = shutil.which("fxtunnel") or shutil.which("fxtunnel.exe")
    if exe:
        return exe
    candidates = []
    local = os.environ.get("LOCALAPPDATA")
    if local:
        candidates.append(Path(local) / "fxTunnel" / "fxtunnel.exe")
        candidates.append(Path(local) / "Programs" / "fxTunnel" / "fxtunnel.exe")
    candidates.append(APP_DIR / "fxtunnel.exe")
    candidates.append(APP_DIR / "fxtunnel")
    for c in candidates:
        if c.exists():
            return str(c)
    return None


def stop_tunnel() -> None:
    global _tunnel_proc
    p = _tunnel_proc
    _tunnel_proc = None
    if p is None:
        return
    try:
        p.terminate()
        p.wait(timeout=5)
    except Exception:
        try:
            p.kill()
        except Exception:
            pass


atexit.register(stop_tunnel)


def read_token_file() -> Optional[str]:
    if TOKEN_FILE.exists():
        t = TOKEN_FILE.read_text(encoding="utf-8").strip()
        if t:
            return t
    return None


def save_token_file(token: str) -> None:
    TOKEN_FILE.write_text(token.strip() + "\n", encoding="utf-8")
    try:
        TOKEN_FILE.chmod(0o600)
    except OSError:
        pass


def resolve_tunnel_token(arg_token: Optional[str]) -> Optional[str]:
    if arg_token and arg_token.strip():
        print("Токен fxTunnel: передан в командной строке.")
        return arg_token.strip()
    env = os.environ.get("FXTUNNEL_TOKEN")
    if env and env.strip():
        print("Токен fxTunnel: взят из переменной окружения FXTUNNEL_TOKEN.")
        return env.strip()
    file_token = read_token_file()
    if file_token:
        print(f"Токен fxTunnel: взят из {TOKEN_FILE}.")
        return file_token
    if not sys.stdin.isatty():
        return None

    print()
    print("Токен fxTunnel не найден.")
    print(f"Файл: {TOKEN_FILE}")
    print("Вставьте API-токен (начинается с sk_fxtunnel_...) и нажмите Enter.")
    t = input("Токен: ").strip()
    if not t:
        return None
    save_token_file(t)
    print(f"Токен сохранён в {TOKEN_FILE}. В следующий раз он подхватится автоматически.")
    return t


def start_tunnel(port: int, token: str) -> Optional[str]:
    exe = find_fxtunnel()
    if not exe:
        print("\n⚠ fxTunnel не найден.")
        print("  Установите его в PowerShell:  irm https://fxtun.ru/install.ps1 | iex")
        print("  или положите fxtunnel.exe рядом с игрой.")
        return None

    cmd = [exe, "http", str(port), "--token", token]
    env = os.environ.copy()
    env["FXTUNNEL_TOKEN"] = token

    print(f"Запускаю туннель: fxtunnel http {port} --token sk_***")
    try:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
            env=env,
        )
    except OSError as e:
        print(f"⚠ Не удалось запустить fxtunnel: {e}")
        return None

    global _tunnel_proc
    _tunnel_proc = proc

    found = {"https": None, "http": None}

    def reader():
        try:
            for line in proc.stdout:
                line = line.rstrip()
                if line:
                    print(f"  [fxtunnel] {line}")
                for m in URL_RE.finditer(line):
                    u = m.group(0)
                    if u.startswith("https://"):
                        if not found["https"]:
                            found["https"] = u
                    else:
                        if not found["http"]:
                            found["http"] = u
        except Exception:
            pass

    threading.Thread(target=reader, daemon=True).start()

    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if found["https"]:
            return found["https"]
        if proc.poll() is not None:
            break
        time.sleep(0.25)

    if found["https"]:
        return found["https"]
    if found["http"]:
        return found["http"]

    if proc.poll() is not None:
        print("⚠ fxtunnel завершился с ошибкой (см. лог [fxtunnel] выше).")
        print(f"   Проверьте токен в {TOKEN_FILE}.")
    else:
        print("⚠ Туннель запущен, но публичный адрес не удалось распознать.")
    stop_tunnel()
    return None


# ---------------------------------------------------------------- диалог и баннер
def ask_mode() -> str:
    print()
    print("Как запустить игру?")
    print("  1. Локальная сеть (этот компьютер и устройства в той же Wi-Fi/локальной сети)")
    print("  2. Через интернет (туннель fxTunnel — игроки заходят по ссылке из любой сети)")
    while True:
        ans = input("Выбор [1]: ").strip()
        if ans in ("", "1"):
            return "local"
        if ans == "2":
            return "tunnel"
        print("Введите 1 или 2.")


def banner(host_token: str, local_url: str, loopback_url: str,
           public_url: Optional[str]) -> str:
    line = "=" * 78
    host_local = f"{loopback_url}/#host_token={host_token}"
    if public_url:
        host_public = f"{public_url}/#host_token={host_token}"
        body = [
            "  Игра запущена (через интернет)!",
            "",
            f"  Публичный адрес для игроков:   {public_url}",
            f"  Публичная ссылка ведущего:     {host_public}",
            "",
            f"  Локальный адрес (запасной):    {local_url}",
            f"  Локальная ссылка ведущего:     {host_local}",
            "",
        ]
    else:
        body = [
            "  Игра запущена (локальная сеть)!",
            "",
            f"  Адрес для игроков:   {local_url}",
            f"  Ссылка ведущего:     {host_local}",
            "",
        ]
    body += [
        f"  Токен ведущего:      {host_token}",
        "",
        "  На табло (проектор) откройте ссылку ведущего — она авторизует",
        "  вас как ведущего и покажет QR-код и код комнаты.",
        f"  Токен ведущего сохранён в {APP_DIR / '.host_token'} и переживёт перезапуск.",
        "  Остановить игру: Ctrl+C в этом окне",
    ]
    return "\n".join(["", line, *body, line, ""])


# ---------------------------------------------------------------- main
def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Запуск игры")
    parser.add_argument("--ip", help="использовать этот локальный адрес")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="порт (по умолчанию 8080)")
    parser.add_argument("--no-open", action="store_true", help="не открывать браузер")
    parser.add_argument("--reset-token", action="store_true", help="сгенерировать новый токен ведущего")
    parser.add_argument("--mode", choices=["local", "tunnel"],
                        help="режим запуска; без флага — спросить (если консоль интерактивна), иначе local")
    parser.add_argument("--no-tunnel", action="store_true", help="то же, что --mode local")
    parser.add_argument("--tunnel-token",
                        help="API-токен fxTunnel (иначе tunnel_token.txt или FXTUNNEL_TOKEN)")
    args = parser.parse_args(argv)

    # 1. Режим
    mode = args.mode
    if args.no_tunnel:
        mode = "local"
    if not mode:
        mode = ask_mode() if sys.stdin.isatty() else "local"

    # 2. Туннель (если выбран) — до импорта backend, чтобы PUBLIC_URL был публичным
    public_url: Optional[str] = None
    if mode == "tunnel":
        token = resolve_tunnel_token(args.tunnel_token)
        if not token:
            print("⚠ Не удалось получить токен fxTunnel. Запускаю в локальной сети.")
            mode = "local"
        else:
            public_url = start_tunnel(args.port, token)
            if not public_url:
                print("⚠ Туннель не поднялся. Запускаю в локальной сети.")
                mode = "local"

    # 3. Локальный адрес
    ip = args.ip
    if not ip:
        addresses = candidate_addresses()
        if addresses:
            if mode == "tunnel":
                ip = addresses[0]  # в туннельном режиме спрашивать не нужно
            else:
                ip = choose(addresses, interactive=sys.stdin.isatty())
        else:
            ip = "127.0.0.1"
    local_url = f"http://{ip}:{args.port}"
    loopback_url = f"http://127.0.0.1:{args.port}"

    # 4. Токен ведущего и окружение бэкенда
    host_token = get_or_create_host_token(regenerate=args.reset_token)
    os.environ["PUBLIC_URL"] = public_url if public_url else local_url
    os.environ["HOST_TOKEN"] = host_token

    # 5. Импорт приложения (PyInstaller видит его только при прямом импорте)
    sys.path.insert(0, str(BACKEND_DIR))
    import main as backend_main

    # 6. Баннер, браузер, сервер
    print(banner(host_token, local_url, loopback_url, public_url))
    if not args.no_open:
        webbrowser.open(f"{loopback_url}/#host_token={host_token}")

    if public_url:
        print(f"Туннель активен: {public_url}  ->  {loopback_url}")
    else:
        print(f"Сервер запущен локально: {local_url}")

    try:
        uvicorn.run(
            backend_main.app,
            host="0.0.0.0",
            port=args.port,
            timeout_graceful_shutdown=5,
            timeout_keep_alive=5,
        )
    except KeyboardInterrupt:
        print("\nОстановка игры (Ctrl+C)...")
    finally:
        stop_tunnel()

    print("\nИгра остановлена. Нажмите Enter, чтобы закрыть окно...")
    try:
        input()
    except EOFError:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
    
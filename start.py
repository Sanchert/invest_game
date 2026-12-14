#!/usr/bin/env python3
import argparse
import ipaddress
import os
import secrets
import socket
import sys
import webbrowser
import uvicorn
from pathlib import Path
from typing import Iterable, List, Optional

# --- ОПРЕДЕЛЕНИЕ ПУТЕЙ ---
if getattr(sys, 'frozen', False):
    # Если это EXE, корневая папка - там, где лежит EXE
    APP_DIR = Path(sys.executable).parent
    # Внутренние файлы (исходники) во временной папке PyInstaller
    INTERNAL_DIR = Path(sys._MEIPASS)
    BACKEND_DIR = INTERNAL_DIR / "backend"
else:
    # Если запуск из исходников
    APP_DIR = Path(__file__).resolve().parent
    BACKEND_DIR = APP_DIR / "backend"

DEFAULT_PORT = 8080
LAN_NETWORKS = [ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")]

def usable(ip: str) -> bool:
    try:
        addr = ipaddress.IPv4Address(ip)
    except ValueError:
        return False
    return any(addr in network for network in LAN_NETWORKS)

def _score(ip: str, route_ip: Optional[str]) -> int:
    if ip.startswith("192.168.137.") or ip.startswith("10.42.0."): return 0
    if ip == route_ip: return 1
    if ip.startswith("192.168.56.") or ip.startswith("192.168.99."): return 6
    if ip.startswith("192.168."): return 2
    if ip.startswith("10."): return 3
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
    if route: found.append(route)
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

def banner(url: str, host_token: str) -> str:
    host_url = f"{url}/#host_token={host_token}"
    line = "=" * max(len(host_url) + 8, 60)
    return "\n".join([
        "",
        line,
        "  Игра запущена!",
        "",
        f"  Адрес для игроков:   {url}",
        f"  Ссылка ведущего:     {host_url}",
        f"  Токен ведущего:      {host_token}",
        "",
        "  На табло (проектор) откройте ссылку ведущего — она авторизует",
        "  вас как ведущего и покажет QR-код и код комнаты.",
        "  Токен сохранён в файле .host_token и переживёт перезапуск.",
        "  Остановить игру: Ctrl+C в этом окне",
        line,
        "",
    ])

def get_or_create_host_token(regenerate: bool = False) -> str:
    # Сохраняем токен рядом с EXE (в APP_DIR)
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

def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Запуск игры")
    parser.add_argument("--ip", help="использовать этот адрес")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="порт (по умолчанию 8080)")
    parser.add_argument("--no-open", action="store_true", help="не открывать браузер")
    parser.add_argument("--reset-token", action="store_true", help="сгенерировать новый токен")
    args = parser.parse_args(argv)

    ip = args.ip
    if not ip:
        addresses = candidate_addresses()
        ip = choose(addresses, interactive=sys.stdin.isatty()) if addresses else "127.0.0.1"

    url = f"http://{ip}:{args.port}"
    local_url = f"http://127.0.0.1:{args.port}"

    host_token = get_or_create_host_token(regenerate=args.reset_token)

    # Устанавливаем переменные окружения для приложения
    os.environ["PUBLIC_URL"] = url
    os.environ["HOST_TOKEN"] = host_token

    # Добавляем папку backend в sys.path, чтобы uvicorn нашел main.py
    sys.path.insert(0, str(BACKEND_DIR))
    
    # Импортируем приложение напрямую (а не по строке), чтобы PyInstaller его увидел
    import main as backend_main

    print(banner(url, host_token))
    if not args.no_open:
        webbrowser.open(f"{local_url}/#host_token={host_token}")

    print(f"Сервер запущен на {url}...")
    
    try:
        # Запускаем Uvicorn в том же потоке
        uvicorn.run(
            backend_main.app, 
            host="0.0.0.0", 
            port=args.port,
            timeout_graceful_shutdown=5,
            timeout_keep_alive=5
        )
    except KeyboardInterrupt:
        print("\nОстановка игры (Ctrl+C)...")
    
    print("\nИгра остановлена. Нажмите Enter, чтобы закрыть окно...")
    input()
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
import argparse
import ipaddress
import os
import secrets
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path
from typing import Iterable, List, Optional

ROOT = Path(__file__).resolve().parent
BACKEND_DIR = ROOT / "backend"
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
    if shutil.which("hostname") and not sys.platform.startswith("win"):
        try:
            out = subprocess.run(["hostname", "-I"], capture_output=True, text=True, timeout=5).stdout
            found += out.split()
        except (OSError, subprocess.SubprocessError):
            pass
    return rank_addresses(found, route)

def choose(addresses: List[str], interactive: bool) -> str:
    if len(addresses) == 1 or not interactive:
        return addresses[0]
    print("\nНайдено несколько сетевых адресов этого компьютера:")
    for number, ip in enumerate(addresses, start=1):
        print(f"  {number}. {ip}" + ("   <- вероятнее всего" if number == 1 else ""))
    answer = input("Номер адреса, по которому игроки будут заходить (Enter = 1): ").strip()
    if answer.isdigit() and 1 <= int(answer) <= len(addresses):
        return addresses[int(answer) - 1]
    return addresses[0]

def wait_until_ready(url: str, timeout: float = 15, interval: float = 0.5, out=sys.stdout) -> bool:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        try:
            with urllib.request.urlopen(url, timeout=1) as response:
                if response.status == 200:
                    return True
        except (urllib.error.URLError, OSError):
            pass
        out.write(".")
        out.flush()
        time.sleep(interval)
    return False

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
        "  Сбросить токен:  запустите скрипт с флагом --reset-token",
        "  Остановить игру: Ctrl+C в этом окне",
        line,
        "",
    ])

def get_or_create_host_token(regenerate: bool = False) -> str:
    """Возвращает постоянный HOST_TOKEN, создавая его при первом запуске.

    Токен хранится в файле .host_token рядом с run.py, чтобы ссылка ведущего
    и cookie не ломались при перезапуске игры.
    """
    token_file = ROOT / ".host_token"

    # 1) Явный сброс по флагу
    if regenerate and token_file.exists():
        token_file.unlink()

    # 2) Читаем существующий
    if token_file.exists():
        token = token_file.read_text(encoding="utf-8").strip()
        if token:
            return token

    # 3) Генерируем новый и сохраняем
    token = secrets.token_urlsafe(16)
    token_file.write_text(token + "\n", encoding="utf-8")
    try:
        token_file.chmod(0o600)
    except OSError:
        pass
    print(f"Создан новый токен ведущего и сохранён в {token_file}")
    return token

def build_frontend_if_needed():
    """Проверяет, нужно ли собирать фронтенд (если исходники новее сборки)."""
    frontend_dir = ROOT / "frontend"
    dist_dir = frontend_dir / "dist"
    src_dir = frontend_dir / "src"

    needs_build = False

    # Если папки dist вообще нет — точно собираем
    if not dist_dir.exists():
        needs_build = True
    else:
        # Берем время модификации index.html в dist
        dist_index = dist_dir / "index.html"
        dist_time = dist_index.stat().st_mtime if dist_index.exists() else 0

        # Проверяем, есть ли в src файлы новее, чем сборка
        if src_dir.exists():
            for root, _, files in os.walk(src_dir):
                for file in files:
                    if os.path.getmtime(os.path.join(root, file)) > dist_time:
                        needs_build = True
                        break
                if needs_build:
                    break
        
        # Также проверяем package.json и vite.config.js
        if not needs_build:
            for f in ["package.json", "vite.config.js", "index.html"]:
                f_path = frontend_dir / f
                if f_path.exists() and f_path.stat().st_mtime > dist_time:
                    needs_build = True
                    break

    if not needs_build:
        return True

    print("Сборка фронтенда (это займет 1-2 минуты)...")

    npm_cmd = "npm.cmd" if sys.platform.startswith("win") else "npm"
    if not shutil.which(npm_cmd):
        print("Ошибка: не найден Node.js/npm. Установите Node.js для сборки фронтенда.")
        return False

    try:
        subprocess.run([npm_cmd, "install"], cwd=frontend_dir, check=True)
        subprocess.run([npm_cmd, "run", "build"], cwd=frontend_dir, check=True)
        return True
    except subprocess.CalledProcessError:
        print("Ошибка при сборке фронтенда. Проверьте консоль выше.")
        return False

def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Запуск игры")
    parser.add_argument("--ip", help="использовать этот адрес")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="порт (по умолчанию 8080)")
    parser.add_argument("--no-open", action="store_true", help="не открывать браузер")
    parser.add_argument(
        "--reset-token", action="store_true",
        help="сгенерировать новый токен ведущего (старые ссылки перестанут работать)"
    )
    args = parser.parse_args(argv)

    # 1. Собираем фронтенд, если нужно
    if not build_frontend_if_needed():
        return 1

    ip = args.ip
    if not ip:
        addresses = candidate_addresses()
        ip = choose(addresses, interactive=sys.stdin.isatty()) if addresses else "localhost"

    url = f"http://{ip}:{args.port}"
    local_url = f"http://127.0.0.1:{args.port}"

    # Постоянный токен ведущего (переживает перезапуск)
    host_token = get_or_create_host_token(regenerate=args.reset_token)

    env = os.environ.copy()
    env["PUBLIC_URL"] = url
    env["HOST_TOKEN"] = host_token

    print(f"Запускаю игру...")

    # Запускаем uvicorn из папки backend
    cmd = [
        sys.executable, "-m", "uvicorn", "main:app",
        "--host", "0.0.0.0", "--port", str(args.port),
        "--timeout-graceful-shutdown", "5",   # не ждать дольше 5 секунд
        "--timeout-keep-alive", "5",          # закрывать keep-alive соединения через 5 секунд
    ]
    process = subprocess.Popen(cmd, cwd=BACKEND_DIR, env=env)

    try:
        sys.stdout.write("Ожидание сервера")
        if not wait_until_ready(f"{local_url}/api/health"):
            print("\nОшибка: сервер не отвечает. Проверьте консоль.")
            process.terminate()
            return 1
        print()

        print(banner(url, host_token))

        # Открываем браузер с токеном ведущего в URL
        if not args.no_open:
            webbrowser.open(f"{local_url}/#host_token={host_token}")

        # Ждем завершения процесса (Ctrl+C или запрос из веб-интерфейса)
        process.wait()
        
        # --- ДОБАВЛЕННЫЙ БЛОК ---
        # Если процесс завершился сам (через API), а не по Ctrl+C
        if process.returncode == 0:
            print("\nСервер остановлен через веб-интерфейс.")
        # ------------------------

    except KeyboardInterrupt:
        print("\nОстановка игры (Ctrl+C)...")
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            print("Процесс не завершился за 5 секунд, убиваю принудительно...")
            process.kill()
            process.wait()
        print("Игра остановлена.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

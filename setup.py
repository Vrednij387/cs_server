#!/usr/bin/env python3
"""
CS 1.6 Panel — Автоматичний встановлювач
Встановлює все необхідне на чистий Ubuntu/Debian VPS:
  - Node.js 20
  - PM2
  - SteamCMD + HLDS (CS 1.6 сервер)
  - Створює systemd сервіс для CS
  - Налаштовує .env
  - Встановлює npm залежності
  - Запускає панель через PM2

Запуск: sudo python3 setup.py
"""

import os
import sys
import subprocess
import getpass
import random
import string
import shutil
import time

# ─── Кольори ───

RED = "\033[91m"
GREEN = "\033[92m"
YELLOW = "\033[93m"
CYAN = "\033[96m"
BOLD = "\033[1m"
RESET = "\033[0m"


def log(msg):
    print(f"{GREEN}[✓]{RESET} {msg}")


def warn(msg):
    print(f"{YELLOW}[!]{RESET} {msg}")


def error(msg):
    print(f"{RED}[✗]{RESET} {msg}")


def header(msg):
    print(f"\n{CYAN}{BOLD}{'═' * 50}")
    print(f"  {msg}")
    print(f"{'═' * 50}{RESET}\n")


def run(cmd, check=True, capture=False, env=None):
    """Виконує команду в shell."""
    if capture:
        result = subprocess.run(cmd, shell=True, capture_output=True, text=True, env=env)
        if check and result.returncode != 0:
            error(f"Команда завершилась з помилкою: {cmd}")
            if result.stderr:
                print(result.stderr)
            sys.exit(1)
        return result
    else:
        result = subprocess.run(cmd, shell=True, env=env)
        if check and result.returncode != 0:
            error(f"Команда завершилась з помилкою: {cmd}")
            sys.exit(1)
        return result


def generate_secret(length=32):
    chars = string.ascii_letters + string.digits
    return "".join(random.choice(chars) for _ in range(length))


def ask(prompt, default=""):
    if default:
        val = input(f"{BOLD}{prompt}{RESET} [{default}]: ").strip()
        return val if val else default
    return input(f"{BOLD}{prompt}{RESET}: ").strip()


def ask_yes(prompt, default=True):
    suffix = "[Y/n]" if default else "[y/N]"
    val = input(f"{BOLD}{prompt}{RESET} {suffix}: ").strip().lower()
    if not val:
        return default
    return val in ("y", "yes", "так", "т")


# ─── Перевірки ───

def check_root():
    if os.geteuid() != 0:
        error("Скрипт потрібно запускати з sudo!")
        print(f"  Запусти: {CYAN}sudo python3 setup.py{RESET}")
        sys.exit(1)


def check_os():
    result = run("cat /etc/os-release 2>/dev/null || echo unknown", capture=True, check=False)
    output = result.stdout.lower()
    if "ubuntu" in output or "debian" in output:
        log("ОС: Ubuntu/Debian — підтримується")
        return True
    else:
        warn("Невідома ОС. Скрипт розрахований на Ubuntu/Debian.")
        if not ask_yes("Продовжити все одно?", default=False):
            sys.exit(0)
        return False


def get_real_user():
    """Отримує юзера який викликав sudo."""
    return os.environ.get("SUDO_USER", "root")


# ─── Встановлення компонентів ───

def install_dependencies():
    header("1/7 — Встановлення системних пакетів")
    run("apt-get update -y")
    run("apt-get install -y curl wget git software-properties-common lib32gcc-s1 lib32stdc++6 ca-certificates gnupg")
    log("Системні пакети встановлено")


def install_nodejs():
    header("2/7 — Встановлення Node.js 20")

    result = run("node --version 2>/dev/null", capture=True, check=False)
    if result.returncode == 0 and "v20" in result.stdout:
        log(f"Node.js вже встановлено: {result.stdout.strip()}")
        return

    if result.returncode == 0 and "v2" in result.stdout:
        log(f"Знайдено Node.js {result.stdout.strip()}, ОК")
        return

    run("mkdir -p /etc/apt/keyrings")
    run("curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg")
    run('echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_20.x nodistro main" > /etc/apt/sources.list.d/nodesource.list')
    run("apt-get update -y")
    run("apt-get install -y nodejs")

    result = run("node --version", capture=True)
    log(f"Node.js встановлено: {result.stdout.strip()}")


def install_pm2():
    header("3/7 — Встановлення PM2")

    result = run("pm2 --version 2>/dev/null", capture=True, check=False)
    if result.returncode == 0:
        log(f"PM2 вже встановлено: {result.stdout.strip()}")
        return

    run("npm install -g pm2")
    log("PM2 встановлено")


def install_steamcmd(steam_user):
    header("4/7 — Встановлення SteamCMD та CS 1.6 сервера")

    steam_home = f"/home/{steam_user}"
    steamcmd_dir = f"{steam_home}/steamcmd"
    cs_path = f"{steam_home}/cs16"

    # Створити юзера steam якщо не існує
    result = run(f"id {steam_user} 2>/dev/null", capture=True, check=False)
    if result.returncode != 0:
        log(f"Створюю користувача '{steam_user}'...")
        run(f"useradd -m -s /bin/bash {steam_user}")
    else:
        log(f"Користувач '{steam_user}' вже існує")

    # SteamCMD
    if not os.path.exists(f"{steamcmd_dir}/steamcmd.sh"):
        log("Завантажую SteamCMD...")
        run(f"mkdir -p {steamcmd_dir}")
        run(f"wget -qO {steamcmd_dir}/steamcmd_linux.tar.gz https://steamcdn-a.akamaihd.net/client/installer/steamcmd_linux.tar.gz")
        run(f"tar -xzf {steamcmd_dir}/steamcmd_linux.tar.gz -C {steamcmd_dir}")
        run(f"rm {steamcmd_dir}/steamcmd_linux.tar.gz")
        run(f"chown -R {steam_user}:{steam_user} {steamcmd_dir}")
        log("SteamCMD встановлено")
    else:
        log("SteamCMD вже встановлено")

    # CS 1.6 HLDS
    if not os.path.exists(f"{cs_path}/hlds_run"):
        log("Встановлюю CS 1.6 сервер через SteamCMD (це може зайняти 5-15 хвилин)...")
        warn("Завантаження ~1 ГБ. Будь ласка, зачекай.")

        steamcmd_script = f"""
login anonymous
force_install_dir {cs_path}
app_update 90 validate
quit
"""
        script_path = f"{steamcmd_dir}/cs_install.txt"
        with open(script_path, "w") as f:
            f.write(steamcmd_script)

        # SteamCMD іноді потребує кількох запусків
        for attempt in range(1, 4):
            warn(f"Спроба {attempt}/3...")
            result = run(
                f"su - {steam_user} -c '{steamcmd_dir}/steamcmd.sh +runscript {script_path}'",
                check=False,
            )
            if os.path.exists(f"{cs_path}/hlds_run"):
                break
            time.sleep(2)

        if not os.path.exists(f"{cs_path}/hlds_run"):
            error("Не вдалося встановити CS 1.6 сервер.")
            error("Спробуй вручну:")
            print(f"  su - {steam_user}")
            print(f"  {steamcmd_dir}/steamcmd.sh +login anonymous +force_install_dir {cs_path} +app_update 90 validate +quit")
            sys.exit(1)

        run(f"chown -R {steam_user}:{steam_user} {cs_path}")
        log("CS 1.6 сервер встановлено!")
    else:
        log(f"CS 1.6 сервер вже є в {cs_path}")

    return cs_path


def configure_cs_server(cs_path, rcon_password, steam_user):
    header("5/7 — Налаштування CS 1.6 сервера")

    server_cfg = os.path.join(cs_path, "cstrike", "server.cfg")

    config_content = f"""// CS 1.6 Server Configuration
// Згенеровано автоматично setup.py

hostname "CS 1.6 Server"
rcon_password "{rcon_password}"

// Logging (потрібно для живої консолі панелі)
log on
mp_logfile 1

// Базові налаштування
sv_lan 0
sv_region 3
maxplayers 32
mp_timelimit 30
mp_roundtime 2.5
mp_freezetime 3
mp_startmoney 800
mp_c4timer 35
mp_friendlyfire 0
mp_autoteambalance 1
mp_limitteams 1
mp_tkpunish 0
mp_forcechasecam 2
sv_alltalk 0
mp_autokick 0
mp_flashlight 1
"""

    if os.path.exists(server_cfg):
        warn(f"server.cfg вже існує: {server_cfg}")
        if ask_yes("Перезаписати?", default=False):
            with open(server_cfg, "w") as f:
                f.write(config_content)
            log("server.cfg оновлено")
        else:
            # Перевіримо чи є rcon_password
            with open(server_cfg, "r") as f:
                content = f.read()
            if "rcon_password" not in content:
                warn("rcon_password не знайдено в server.cfg! Додаю...")
                with open(server_cfg, "a") as f:
                    f.write(f'\nrcon_password "{rcon_password}"\nlog on\nmp_logfile 1\n')
            log("server.cfg залишено як є")
    else:
        os.makedirs(os.path.dirname(server_cfg), exist_ok=True)
        with open(server_cfg, "w") as f:
            f.write(config_content)
        log("server.cfg створено")

    run(f"chown -R {steam_user}:{steam_user} {cs_path}")


def create_systemd_service(steam_user, cs_path, service_name):
    header("6/7 — Створення systemd сервісу")

    service_file = f"/etc/systemd/system/{service_name}.service"

    service_content = f"""[Unit]
Description=Counter-Strike 1.6 Server
After=network.target

[Service]
Type=simple
User={steam_user}
WorkingDirectory={cs_path}
ExecStart={cs_path}/hlds_run -game cstrike +maxplayers 32 +map de_dust2 +port 27015 +ip 0.0.0.0
Restart=on-failure
RestartSec=5
KillSignal=SIGTERM

[Install]
WantedBy=multi-user.target
"""

    with open(service_file, "w") as f:
        f.write(service_content)

    run("systemctl daemon-reload")
    run(f"systemctl enable {service_name}")
    log(f"Сервіс '{service_name}' створено та увімкнено")

    # Sudoers для панелі
    real_user = get_real_user()
    sudoers_file = f"/etc/sudoers.d/cs-panel"
    sudoers_content = (
        f"{real_user} ALL=(ALL) NOPASSWD: "
        f"/usr/bin/systemctl start {service_name}, "
        f"/usr/bin/systemctl stop {service_name}, "
        f"/usr/bin/systemctl restart {service_name}, "
        f"/usr/bin/systemctl status {service_name}, "
        f"/usr/bin/systemctl is-active {service_name}, "
        f"/usr/bin/systemctl show {service_name}\n"
    )
    with open(sudoers_file, "w") as f:
        f.write(sudoers_content)
    os.chmod(sudoers_file, 0o440)
    log(f"Sudoers налаштовано для '{real_user}'")


def setup_panel(panel_dir, cs_path, rcon_password, panel_password, service_name, port):
    header("7/7 — Налаштування веб-панелі")

    real_user = get_real_user()

    # .env
    env_content = f"""# === Panel Settings ===
PORT={port}
PANEL_PASSWORD={panel_password}
SESSION_SECRET={generate_secret(48)}

# === RCON Connection ===
RCON_HOST=127.0.0.1
RCON_PORT=27015
RCON_PASSWORD={rcon_password}

# === CS 1.6 Server ===
CS_SERVICE_NAME={service_name}
CS_PATH={cs_path}
"""
    env_path = os.path.join(panel_dir, ".env")
    with open(env_path, "w") as f:
        f.write(env_content)
    os.chmod(env_path, 0o600)
    log(".env створено")

    # npm install
    log("Встановлюю npm залежності...")
    run(f"cd {panel_dir} && npm install")
    log("npm залежності встановлено")

    # Права
    run(f"chown -R {real_user}:{real_user} {panel_dir}")

    # PM2
    log("Запускаю панель через PM2...")
    run(f'su - {real_user} -c "cd {panel_dir} && pm2 start index.js --name cs-panel"')
    run(f'su - {real_user} -c "pm2 save"')

    # PM2 startup
    startup_result = run(f"env PATH=$PATH:/usr/bin pm2 startup systemd -u {real_user} --hp /home/{real_user} 2>/dev/null", check=False, capture=True)
    log("PM2 автозапуск налаштовано")

    log("Панель запущена!")


def open_firewall(port):
    """Відкриває порти у фаєрволі."""
    result = run("which ufw 2>/dev/null", capture=True, check=False)
    if result.returncode == 0:
        ufw_status = run("ufw status", capture=True, check=False)
        if "active" in ufw_status.stdout.lower():
            log("Відкриваю порти в UFW...")
            run(f"ufw allow {port}/tcp comment 'CS Panel'", check=False)
            run("ufw allow 27015/tcp comment 'CS 1.6 Server'", check=False)
            run("ufw allow 27015/udp comment 'CS 1.6 Server'", check=False)
            log("Порти відкрито в UFW")
            return
    log("UFW не активний — пропускаю налаштування фаєрвола")


# ─── Головна функція ───

def main():
    print(f"""
{CYAN}{BOLD}
   ██████╗███████╗  ██████╗  █████╗ ███╗   ██╗███████╗██╗
  ██╔════╝██╔════╝  ██╔══██╗██╔══██╗████╗  ██║██╔════╝██║
  ██║     ███████╗  ██████╔╝███████║██╔██╗ ██║█████╗  ██║
  ██║     ╚════██║  ██╔═══╝ ██╔══██║██║╚██╗██║██╔══╝  ██║
  ╚██████╗███████║  ██║     ██║  ██║██║ ╚████║███████╗███████╗
   ╚═════╝╚══════╝  ╚═╝     ╚═╝  ╚═╝╚═╝  ╚═══╝╚══════╝╚══════╝

  Автоматичний встановлювач — by Vrednij.cat
{RESET}""")

    check_root()
    check_os()

    panel_dir = os.path.dirname(os.path.abspath(__file__))
    log(f"Папка панелі: {panel_dir}")

    # Перевіряємо наявність файлів панелі
    if not os.path.exists(os.path.join(panel_dir, "package.json")):
        error("package.json не знайдено! Запускай скрипт з папки панелі.")
        sys.exit(1)

    # ─── Збираємо налаштування ───

    header("Налаштування")

    steam_user = ask("Ім'я Linux-юзера для CS сервера", "steam")
    service_name = ask("Назва systemd сервісу", "cs16")
    panel_port = ask("Порт веб-панелі", "3000")
    panel_password = ask("Пароль для входу в панель", "admin")
    rcon_password = ask("RCON пароль для CS сервера", generate_secret(12))

    cs_path = f"/home/{steam_user}/cs16"

    print(f"""
{BOLD}Підсумок:{RESET}
  Юзер CS сервера:   {steam_user}
  CS шлях:           {cs_path}
  Systemd сервіс:    {service_name}
  Панель порт:       {panel_port}
  Панель пароль:     {panel_password}
  RCON пароль:       {rcon_password}
""")

    if not ask_yes("Все вірно? Починаємо встановлення?"):
        warn("Скасовано.")
        sys.exit(0)

    # ─── Встановлення ───

    install_dependencies()
    install_nodejs()
    install_pm2()
    cs_path = install_steamcmd(steam_user)
    configure_cs_server(cs_path, rcon_password, steam_user)
    create_systemd_service(steam_user, cs_path, service_name)
    setup_panel(panel_dir, cs_path, rcon_password, panel_password, service_name, panel_port)
    open_firewall(panel_port)

    # ─── Готово ───

    real_user = get_real_user()
    local_ip = run("hostname -I | awk '{print $1}'", capture=True, check=False).stdout.strip() or "YOUR_IP"

    print(f"""
{GREEN}{BOLD}
╔══════════════════════════════════════════════════╗
║           Встановлення завершено!                ║
╚══════════════════════════════════════════════════╝{RESET}

  {BOLD}Веб-панель:{RESET}       http://{local_ip}:{panel_port}
  {BOLD}Пароль панелі:{RESET}    {panel_password}
  {BOLD}RCON пароль:{RESET}      {rcon_password}

  {BOLD}Керування CS сервером:{RESET}
    sudo systemctl start {service_name}
    sudo systemctl stop {service_name}
    sudo systemctl restart {service_name}
    sudo systemctl status {service_name}

  {BOLD}Керування панеллю:{RESET}
    pm2 status
    pm2 logs cs-panel
    pm2 restart cs-panel

  {BOLD}Логи CS сервера:{RESET}
    ls {cs_path}/cstrike/logs/

  {YELLOW}Не забудь запустити CS сервер:{RESET}
    sudo systemctl start {service_name}

  зроблено Vrednij.cat
""")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
Скачує популярні 2on2/FY/AIM/AWP карти для CS 1.6.
Запуск: sudo python3 download_maps.py
"""

import os
import re
import sys
import struct
import urllib.request
import urllib.error

CS_PATH = os.environ.get('CS_PATH', '/home/steam/cs16')
MAPS_DIR = os.path.join(CS_PATH, 'cstrike', 'maps')

RED = "\033[91m"
GREEN = "\033[92m"
YELLOW = "\033[93m"
CYAN = "\033[96m"
RESET = "\033[0m"

# ds-servers.com page URLs — script will extract CDN download link from HTML
MAP_PAGES = {
    "fy_pool_day": "https://en.ds-servers.com/goldsrc-res/r225/fy_pool_day.bsp",
    "fy_iceworld": "https://en.ds-servers.com/goldsrc-res/r389/fy_iceworld.bsp",
    "fy_snow": "https://en.ds-servers.com/goldsrc-res/r18129/fy_snow.bsp",
    "aim_map": "https://en.ds-servers.com/goldsrc-res/r11722/aim_map.bsp",
    "aim_headshot": "https://en.ds-servers.com/goldsrc-res/r18010/aim_headshot.bsp",
    "aim_deagle": "https://en.ds-servers.com/goldsrc-res/r17998/aim_deagle.bsp",
    "aim_ak-colt": "https://en.ds-servers.com/goldsrc-res/r544/aim_ak-colt.bsp",
    "awp_map": "https://en.ds-servers.com/goldsrc-res/r305/awp_map.bsp",
    "awp_india": "https://en.ds-servers.com/goldsrc-res/r17799/awp_india.bsp",
    "de_dust2_2x2": "https://en.ds-servers.com/goldsrc-res/r17994/de_dust2_2x2.bsp",
    "35hp_2": "https://en.ds-servers.com/goldsrc-res/r11405/35hp_2.bsp",
}

HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
}


def is_valid_bsp(data):
    """Check if data is a valid GoldSrc BSP file (starts with BSP version 30)."""
    if len(data) < 50000:
        return False
    if len(data) >= 4:
        version = struct.unpack('<I', data[:4])[0]
        if version == 30:
            return True
    return False


def extract_cdn_url(html):
    """Extract the CDN download URL from ds-servers.com page HTML."""
    # Look for store.node-*.ds-servers.com/file/... URLs
    match = re.search(r'https?://store\.node[^"\'<>\s]+\.bsp', html)
    if match:
        return match.group(0)
    # Also try any URL with /file/ path on ds-servers
    match = re.search(r'https?://[a-z0-9.-]*ds-servers\.com/file/[^"\'<>\s]+', html)
    if match:
        return match.group(0)
    return None


def fetch_url(url, timeout=30):
    """Fetch URL and return response data."""
    req = urllib.request.Request(url, headers=HEADERS)
    response = urllib.request.urlopen(req, timeout=timeout)
    return response.read()


def download_map(map_name, page_url):
    """Download a map: first get CDN URL from page, then download BSP."""
    dest = os.path.join(MAPS_DIR, f"{map_name}.bsp")

    # Check if already exists and is valid
    if os.path.exists(dest):
        with open(dest, 'rb') as f:
            data = f.read(4)
        if len(data) >= 4:
            version = struct.unpack('<I', data[:4])[0]
            if version == 30:
                size_kb = os.path.getsize(dest) // 1024
                print(f"  {GREEN}[✓]{RESET} {map_name} — вже встановлена ({size_kb} KB)")
                return True
            else:
                print(f"  {YELLOW}[!]{RESET} {map_name} — файл пошкоджений, перезавантажую...")
                os.remove(dest)

    # Step 1: Fetch the page to get CDN URL
    try:
        print(f"      Отримую сторінку: {page_url[:65]}...")
        html_data = fetch_url(page_url)
        html = html_data.decode('utf-8', errors='replace')

        cdn_url = extract_cdn_url(html)
        if not cdn_url:
            print(f"      {YELLOW}CDN URL не знайдено на сторінці{RESET}")
            # Debug: show URLs found in HTML
            all_urls = re.findall(r'https?://[^\s"\'<>]+', html)
            store_urls = [u for u in all_urls if 'store' in u or '/file/' in u]
            if store_urls:
                print(f"      {YELLOW}Знайдені URL: {store_urls[:3]}{RESET}")
            return False

        # Step 2: Download from CDN
        print(f"      CDN: {cdn_url[:70]}...")
        data = fetch_url(cdn_url, timeout=60)

        if is_valid_bsp(data):
            with open(dest, 'wb') as f:
                f.write(data)
            size_kb = len(data) // 1024
            print(f"  {GREEN}[✓]{RESET} {map_name} — скачано ({size_kb} KB)")
            return True
        else:
            size_kb = len(data) // 1024
            print(f"      {YELLOW}CDN відповідь не BSP ({size_kb} KB){RESET}")
            return False

    except (urllib.error.URLError, urllib.error.HTTPError, OSError) as e:
        print(f"      {RED}Помилка: {e}{RESET}")
        return False


def main():
    print(f"\n{CYAN}{'=' * 50}")
    print(f"  CS 1.6 — Завантаження карт 2on2")
    print(f"{'=' * 50}{RESET}\n")
    print(f"Папка карт: {MAPS_DIR}\n")

    if not os.path.exists(MAPS_DIR):
        print(f"{RED}Папка {MAPS_DIR} не існує!{RESET}")
        sys.exit(1)

    if not os.access(MAPS_DIR, os.W_OK):
        print(f"{RED}Немає прав на запис! Запусти: sudo python3 download_maps.py{RESET}")
        sys.exit(1)

    # Clean up invalid files first
    print(f"{YELLOW}Перевірка існуючих файлів...{RESET}")
    cleaned = 0
    for fname in os.listdir(MAPS_DIR):
        if not fname.endswith('.bsp'):
            continue
        fpath = os.path.join(MAPS_DIR, fname)
        size = os.path.getsize(fpath)
        if size < 50000:
            map_name = fname.replace('.bsp', '')
            if map_name in MAP_PAGES:
                print(f"  {YELLOW}[!]{RESET} Видаляю невалідний файл: {fname} ({size // 1024} KB)")
                os.remove(fpath)
                cleaned += 1

    if cleaned > 0:
        print(f"  Видалено {cleaned} невалідних файлів\n")
    else:
        print(f"  Все чисто\n")

    print(f"{CYAN}Завантаження карт:{RESET}\n")

    success = 0
    failed = 0
    skipped = 0
    failed_maps = []

    for map_name, page_url in MAP_PAGES.items():
        dest = os.path.join(MAPS_DIR, f"{map_name}.bsp")
        if os.path.exists(dest) and os.path.getsize(dest) > 50000:
            skipped += 1
            size_kb = os.path.getsize(dest) // 1024
            print(f"  {GREEN}[✓]{RESET} {map_name} — вже є ({size_kb} KB)")
            continue

        if download_map(map_name, page_url):
            success += 1
        else:
            failed += 1
            failed_maps.append(map_name)

    # Fix permissions
    os.system(f"chown -R steam:steam {MAPS_DIR} 2>/dev/null")
    os.system(f"chmod 644 {MAPS_DIR}/*.bsp 2>/dev/null")

    print(f"\n{CYAN}{'=' * 50}")
    print(f"  Результат")
    print(f"{'=' * 50}{RESET}")
    print(f"  Скачано:   {GREEN}{success}{RESET}")
    print(f"  Вже було:  {GREEN}{skipped}{RESET}")
    if failed > 0:
        print(f"  Невдало:   {RED}{failed}{RESET}")
        print(f"\n{YELLOW}Карти які не вдалось скачати:{RESET}")
        for m in failed_maps:
            print(f"  - {m}")
        print(f"\n{YELLOW}Скачайте вручну:{RESET}")
        print(f"  1. Шукайте на https://gamebanana.com/mods/cats/5443")
        print(f"  2. Або в Google: \"назва_карти.bsp cs 1.6 download\"")
        print(f"  3. Покладіть .bsp файл в: {MAPS_DIR}/")
        print(f"  4. Виконайте: sudo chown steam:steam {MAPS_DIR}/*.bsp")

    print()


if __name__ == "__main__":
    main()

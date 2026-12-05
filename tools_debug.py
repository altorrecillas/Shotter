#!/usr/bin/env python3
import sys, time
from playwright.sync_api import sync_playwright

url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8877"
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/chromium",
        args=["--no-sandbox","--enable-unsafe-swiftshader","--use-gl=angle","--use-angle=swiftshader","--disable-dev-shm-usage"])
    pg = b.new_page()
    pg.on("console", lambda m: print(f"[{m.type}] {m.text}"))
    pg.on("pageerror", lambda e: print(f"[pageerror] {e}"))
    pg.on("requestfailed", lambda r: print(f"[reqfail] {r.url} {r.failure}"))
    pg.goto(url, wait_until="networkidle")
    time.sleep(3)
    print("SHOTTER:", pg.evaluate("typeof window.__SHOTTER__"))
    b.close()
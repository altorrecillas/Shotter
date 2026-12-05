# Captura rápida in-game para verificar visuals.
# Uso: python3 tools_shot.py <salida.png> [yaw_deg] [wait_s]
import sys
from playwright.sync_api import sync_playwright

out = sys.argv[1] if len(sys.argv) > 1 else "/tmp/opencode/shot.png"
yaw = float(sys.argv[2]) if len(sys.argv) > 2 else 0.0
wait = float(sys.argv[3]) if len(sys.argv) > 3 else 4.0

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/chromium", args=[
        "--no-sandbox", "--enable-unsafe-swiftshader",
        "--use-gl=angle", "--use-angle=swiftshader", "--disable-dev-shm-usage",
    ])
    page = b.new_page(viewport={"width": 1280, "height": 720})
    page.add_init_script("localStorage.setItem('shotter_settings_v1', JSON.stringify({quality:'medium', scale:75}))")
    page.goto("http://127.0.0.1:8877/index.html", wait_until="load")
    page.wait_for_function("window.__SHOTTER__ && window.__SHOTTER__.state", timeout=60000)
    page.evaluate("window.__SHOTTER__.start()")
    page.wait_for_timeout(1500)
    page.evaluate("window.__SHOTTER__.setGod(true)")
    page.wait_for_timeout(int(wait * 1000))
    page.screenshot(path=out)
    b.close()
print("ok", out)
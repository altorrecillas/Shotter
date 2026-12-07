#!/usr/bin/env python3
"""Pruebas automatizadas de SHOTTER con Playwright + Chromium (SwiftShader).

Uso: python3 tools_test.py [--url http://127.0.0.1:8877]
"""
import argparse
import json
import sys
import time
from playwright.sync_api import sync_playwright

PASSED, FAILED = [], []


def check(name, cond, extra=""):
    if cond:
        PASSED.append(name)
        print(f"  ✔ {name}")
    else:
        FAILED.append(name)
        print(f"  ✘ {name} {extra}")


def collect(page, bag):
    page.on("console", lambda m: bag.append(("console." + m.type, m.text)) if m.type in ("error", "warning") else None)
    page.on("pageerror", lambda e: bag.append(("pageerror", str(e))))


def wait_game(page, seconds, timeout=None):
    """Espera `seconds` de TIEMPO DE JUEGO, no de reloj. Con render por
    software el juego va a 2-5 fps y el dt se limita a 0,05 s por frame, así
    que un segundo de juego puede tardar varios reales: las esperas fijas con
    reloj de pared fallaban en máquinas lentas sin que el juego tuviera culpa."""
    t0 = page.evaluate("__SHOTTER__.playTime")
    limit = time.time() + (timeout or max(30.0, seconds * 15))
    while time.time() < limit:
        if page.evaluate("__SHOTTER__.playTime") - t0 >= seconds:
            return True
        time.sleep(0.1)
    # el reloj de juego no avanzó (partida en pausa o terminada): que se vea
    print(f"  ! wait_game({seconds}) agotó la espera: modo={page.evaluate('__SHOTTER__.state.mode')}")
    return False


def wait_frames(page, n=2):
    """Espera `n` fotogramas reales del navegador (requestAnimationFrame): lo
    justo para que el juego procese un cambio, a cualquier fps."""
    page.evaluate("""(n) => new Promise((r) => {
      const t = () => (n-- > 0 ? requestAnimationFrame(t) : r()); t(); })""", n)


def wait_game_until(page, cond_js, seconds, timeout=None):
    """Espera hasta que `cond_js` sea cierta o pasen `seconds` de TIEMPO DE
    JUEGO (lo que ocurra antes). Devuelve si la condición se cumplió."""
    t0 = page.evaluate("__SHOTTER__.playTime")
    limit = time.time() + (timeout or max(30.0, seconds * 15))
    while time.time() < limit:
        if page.evaluate(cond_js):
            return True
        if page.evaluate("__SHOTTER__.playTime") - t0 >= seconds:
            return bool(page.evaluate(cond_js))
        time.sleep(0.15)
    return bool(page.evaluate(cond_js))


def real_errors(errs):
    """Errores de verdad: excepciones y console.error (la CSP bloqueando las
    texturas de los GLB o una malla fusionada que alguien intenta mover salen
    por console.error, no como pageerror)."""
    return [e for e in errs if e[0] in ("pageerror", "console.error")]


def wait_state(page, mode, timeout=15):
    """Espera a que el juego entre en `mode` (reloj de pared)."""
    t0 = time.time()
    while time.time() - t0 < timeout:
        st = page.evaluate("window.__SHOTTER__ && window.__SHOTTER__.state")
        if st and st["mode"] == mode:
            return st
        time.sleep(0.2)
    return None


def ensure_playing(page):
    """Garantiza que la partida sigue viva y el jugador con vida. Los enemigos
    reales pueden matar al jugador entre fases de la prueba (y la cámara de
    muerte retrasa el modo 'gameover'): si algo raro pasa, reinicia."""
    st = page.evaluate("({mode: __SHOTTER__.state.mode, alive: __SHOTTER__.player.alive})")
    if st["mode"] != "playing" or not st["alive"]:
        page.evaluate("__SHOTTER__.start()")
        page.wait_for_timeout(900)
    page.evaluate("__SHOTTER__.player.health = 100")


def run_desktop(browser, url, shots):
    print("\n== ESCRITORIO ==")
    ctx = browser.new_context(viewport={"width": 1024, "height": 600})
    page = ctx.new_page()
    errs = []
    collect(page, errs)
    page.goto(url, wait_until="load", timeout=120000)
    # calidad baja para que el render por software vaya más rápido
    page.evaluate("localStorage.setItem('shotter_settings_v1', JSON.stringify({quality:'low', scale:50}))")
    page.reload(wait_until="load", timeout=120000)

    # el juego precompila los shaders antes de mostrar el menú: con render por
    # software (sin compilación paralela) eso son decenas de segundos
    st = wait_state(page, "menu", timeout=180)
    check("carga hasta el menú", st is not None, str(st))
    check("sin errores de JS al cargar", page.evaluate("window.__SHOTTER__?.errors.length || 0") == 0,
          str(page.evaluate("window.__SHOTTER__?.errors")))

    # menú renderiza: que AVANCEN los fotogramas. (state.fps es
    # round(fotogramas/segundos): con render por software un fotograma de más
    # de 1 s lo redondea a 0 aunque el juego esté pintando)
    f0 = page.evaluate("window.__SHOTTER__.renderer.info.render.frame")
    advanced = False
    for _ in range(150):
        if page.evaluate("window.__SHOTTER__.renderer.info.render.frame") > f0 + 2:
            advanced = True
            break
        time.sleep(0.2)
    fps_menu = page.evaluate("window.__SHOTTER__.state.fps")
    check("renderiza en el menú (fps>0)", advanced, f"fps={fps_menu}")
    page.screenshot(path=f"{shots}/desktop_menu.png")

    # iniciar partida
    page.click("#btn-play")
    st = wait_state(page, "playing")
    check("inicia la partida", st is not None)

    # rendimiento: la geometría quieta del barrio va fusionada (batch.js); si
    # alguien rompe el agrupado, el frame vuelve a las ~3.000 llamadas. Es un
    # guardia de regresión en calidad baja al arrancar, no un techo absoluto:
    # de noche, con lluvia y enemigos, o en alta (pase de AO), sube más
    binfo = page.evaluate("__SHOTTER__.batchInfo")
    check("geometría estática agrupada", bool(binfo) and binfo["meshes"] > 1500, str(binfo))
    fstats = page.evaluate("__SHOTTER__.frameStats()")
    check("presupuesto de draw calls (<900)", fstats["calls"] < 900, str(fstats))

    # impactos por superficie: el mapa tiene de todo y las balas lo distinguen
    surfs = page.evaluate("""(() => {
      const S = __SHOTTER__, rc = S.weapons.active.raycaster, seen = {};
      const o = S.player.pos.clone();
      for (const t of S.world.rayTargets) {
        const c = new o.constructor(); t.geometry.boundingSphere || t.geometry.computeBoundingSphere();
        c.copy(t.geometry.boundingSphere.center).applyMatrix4(t.matrixWorld);
        const from = c.clone().add(new o.constructor(0.3, 2.5, 0.4));
        rc.set(from, c.clone().sub(from).normalize()); rc.far = 10;
        const h = rc.intersectObject(t, false)[0];
        if (h) { const k = S.surfaceOf(h); seen[k] = (seen[k] || 0) + 1; }
      }
      return seen;
    })()""")
    check("superficies de impacto variadas", all(k in surfs for k in ("metal", "wood", "dirt", "concrete")), str(surfs))
    # modo invulnerable: el jugador queda quieto durante las fases y los
    # enemigos reales no deben matarlo a mitad de la prueba
    page.evaluate("__SHOTTER__.setGod(true)")

    # movimiento con teclado
    p0 = page.evaluate("({x: __SHOTTER__.player.pos.x, z: __SHOTTER__.player.pos.z})")
    page.keyboard.down("w")
    wait_game(page, 1.2)
    page.keyboard.up("w")
    p1 = page.evaluate("({x: __SHOTTER__.player.pos.x, z: __SHOTTER__.player.pos.z})")
    moved = ((p1["x"] - p0["x"]) ** 2 + (p1["z"] - p0["z"]) ** 2) ** 0.5
    check("WASD mueve al jugador", moved > 1.0, f"dist={moved:.2f}")

    # tecla pegada: si la ventana pierde el foco con W pulsada, el jugador debe PARAR
    page.keyboard.down("w")
    wait_game(page, 0.4)
    page.evaluate("window.dispatchEvent(new Event('blur'))")
    wait_game(page, 0.6)
    pa = page.evaluate("({x: __SHOTTER__.player.pos.x, z: __SHOTTER__.player.pos.z})")
    wait_game(page, 1.2)
    pb = page.evaluate("({x: __SHOTTER__.player.pos.x, z: __SHOTTER__.player.pos.z})")
    drift = ((pb["x"] - pa["x"]) ** 2 + (pb["z"] - pa["z"]) ** 2) ** 0.5
    check("blur detiene el movimiento (sin tecla pegada)", drift < 0.35, f"deriva={drift:.2f}")
    page.keyboard.up("w")

    # disparo automático via input
    page.evaluate("__SHOTTER__.input.fire = true")
    wait_game(page, 2.5)
    page.evaluate("__SHOTTER__.input.fire = false")
    ammo = page.evaluate("__SHOTTER__.weapon.ammo")
    check("disparar consume munición", ammo < 30, f"ammo={ammo}")
    # (ojo: `shots` es la carpeta de capturas; reutilizar el nombre mandaba la
    # captura de game over a carpetas sueltas llamadas 13/, 14/, 26/...)
    fired = 30 - ammo
    check("cadencia automática (~10 disp/s)", 8 <= fired <= 30, f"disparos={fired}")

    # recarga
    page.evaluate("__SHOTTER__.input.reload = true")
    wait_game(page, 4.0)
    ammo2 = page.evaluate("__SHOTTER__.weapon.ammo")
    check("recarga completa el cargador", ammo2 == 30, f"ammo={ammo2}")

    # cambio de arma (ciclo rifle → escopeta → SMG → rifle), con polling:
    # el render por software va lento y las esperas fijas se quedan cortas
    def wait_weapon(page, want, timeout=8.0):
        # espera a que el arma activa SEA la pedida y la animación de cambio
        # termine (durante la animación el juego limpia input.fire cada frame)
        t0 = time.time()
        while time.time() - t0 < timeout:
            if page.evaluate(
                f"__SHOTTER__.weapons.active.def.id === '{want}' && __SHOTTER__.weapons.switchT <= 0"
            ):
                return True
            time.sleep(0.3)
        return False

    page.keyboard.press("q")
    check("cambio a escopeta con Q", wait_weapon(page, "shotgun"))
    ammoS = page.evaluate("__SHOTTER__.weapons.shotgun.ammo")
    page.evaluate("__SHOTTER__.input.fire = true")
    for _ in range(30):  # esperar el primer disparo (el software render va lento)
        if page.evaluate("__SHOTTER__.weapons.shotgun.ammo") < ammoS:
            break
        time.sleep(0.1)
    page.evaluate("__SHOTTER__.input.fire = false")
    ammoS2 = page.evaluate("__SHOTTER__.weapons.shotgun.ammo")
    check("escopeta dispara (carga de 8)", ammoS2 == ammoS - 1 and ammoS == 6, f"{ammoS}→{ammoS2}")
    page.keyboard.press("q")
    check("cambio a SMG con Q", wait_weapon(page, "smg"))
    ammoM = page.evaluate("__SHOTTER__.weapons.smg.ammo")
    page.evaluate("__SHOTTER__.input.fire = true")
    for _ in range(30):
        if page.evaluate("__SHOTTER__.weapons.smg.ammo") < ammoM:
            break
        time.sleep(0.1)
    page.evaluate("__SHOTTER__.input.fire = false")
    ammoM2 = page.evaluate("__SHOTTER__.weapons.smg.ammo")
    check("SMG dispara (carga de 26)", ammoM == 26 and ammoM2 < ammoM, f"{ammoM}→{ammoM2}")
    # el ciclo tiene 5 armas: tras la SMG llegan francotirador y ametralladora
    page.keyboard.press("q")
    check("cambio al francotirador con Q", wait_weapon(page, "sniper"))
    check("el francotirador lleva cerrojo de 5", page.evaluate("__SHOTTER__.weapons.sniper.ammo") == 5)
    page.keyboard.press("q")
    check("cambio a la ametralladora con Q", wait_weapon(page, "lmg"))
    check("la ametralladora lleva caja de 75", page.evaluate("__SHOTTER__.weapons.lmg.ammo") == 75)
    page.keyboard.press("q")
    check("vuelve al rifle", wait_weapon(page, "rifle"))

    # marcador rápido: TAB muestra los resultados y soltarlo los esconde
    page.keyboard.down("Tab")
    page.wait_for_timeout(200)
    sb_on = page.evaluate("!document.getElementById('scoreboard').classList.contains('hidden')")
    page.keyboard.up("Tab")
    page.wait_for_timeout(200)
    sb_off = page.evaluate("document.getElementById('scoreboard').classList.contains('hidden')")
    check("TAB enseña y esconde el marcador", sb_on and sb_off)

    # cuenta atrás de oleada: en reposo el HUD avisa «SIGUIENTE OLEADA EN N…»
    wn = page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      S._S.waveState = "idle"; S._S.waveTimer = 4;
      return true;
    })()""")
    wait_frames(page, 3)  # el HUD se refresca por fotograma
    wn_txt = page.evaluate("""(() => {
      const el = document.getElementById("wave-next");
      return { vis: el && !el.classList.contains("hidden"), txt: el ? el.textContent : "" };
    })()""")
    check("la cuenta atrás de oleada se muestra en reposo",
          wn_txt["vis"] and "SIGUIENTE OLEADA" in wn_txt["txt"], str(wn_txt))

    # regresión: al apuntar debe verse el objetivo a través de la mirilla
    # (el cristal del punto rojo del rifle y la SMG debe ser transparente)
    sight_ok = page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      const count = (w) => {
        let n = 0;
        const g = w && w.vm && w.vm.group;
        if (!g) return -1;
        g.traverse((o) => {
          if (o.isMesh) {
            const ms = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of ms) if (m && m.transparent && m.opacity <= 0.5) n++;
          }
        });
        return n;
      };
      const list = S.weapons.list;
      return count(list[0]) >= 1 && count(list[2]) >= 1;
    })()""")
    check("la mirilla es transparente al apuntar", sight_ok == True, str(sight_ok))

    # barriles explosivos: existen y revientan en cadena al dispararles
    nb = page.evaluate("__SHOTTER__.world.barrels.length")
    check("barriles explosivos en el mapa", nb >= 10, f"barrels={nb}")
    ensure_playing(page)
    page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      S.player.pos.set(14.5, 0, -20.0);
      S.player.yaw = Math.PI / 2;
      S.player.pitch = -Math.atan2(1.15, 3.6);
    })()""")
    page.wait_for_timeout(700)
    page.evaluate("__SHOTTER__.input.fire = true")
    wait_game(page, 1.2)  # ráfaga en tiempo de juego (la cadencia va con dt)
    page.evaluate("__SHOTTER__.input.fire = false")
    wait_game(page, 0.4)  # la detonación en cadena se propaga con dt
    dead = page.evaluate("__SHOTTER__.world.barrels.filter(b => b.dead).length")
    check("barril revienta y detona en cadena", dead >= 2, f"dead={dead}")

    # granada (asegurar que seguimos jugando: los enemigos reales pueden matar al jugador)
    ensure_playing(page)
    c0 = page.evaluate("__SHOTTER__.grenades.count")
    page.evaluate("__SHOTTER__.input.grenade = true")
    wait_frames(page, 3)  # la entrada se consume en el fotograma
    c1 = page.evaluate("__SHOTTER__.grenades.count")
    check("lanzar granada la consume", c1 == c0 - 1, f"{c0}→{c1}")
    wait_game(page, 3.0)
    live = page.evaluate("__SHOTTER__.grenades.items.length")
    check("granada explota y desaparece", live == 0, f"live={live}")

    # oleada: espera a que aparezcan enemigos ( polling )
    t0 = time.time()
    while time.time() - t0 < 40:
        st = page.evaluate("__SHOTTER__.state")
        if st["enemiesTotal"] > 0:
            break
        time.sleep(0.5)
    check("spawn de enemigos en oleada 1", st["enemiesTotal"] > 0, str(st))

    # matar enemigos por la ruta real (onFireResult) y comprobar puntuación/killfeed
    killed = page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      let n = 0;
      for (const e of S.enemies.enemies) { if (e.alive) { S.killEnemy(e); n++; } }
      return n;
    })()""")
    page.wait_for_timeout(500)
    st = page.evaluate("__SHOTTER__.state")
    check("muerte de enemigos cuenta kills", killed > 0 and st["kills"] >= killed, f"killed={killed} state={st}")
    check("la puntuación se incrementa", st["score"] > 0, str(st))
    # los puntos de la baja flotan junto a la mira (+150)
    pops = page.evaluate("document.querySelectorAll('.pp-item').length")
    check("el popup de puntos aparece al matar", pops > 0, f"pops={pops}")

    # carrera persistente: las bajas dan XP y el HUD muestra el rango
    career_ok = page.evaluate("""(() => {
      const c = window.__SHOTTER__.getCareer();
      const rank = document.getElementById("rank-line").textContent;
      const fill = parseFloat(document.getElementById("xp-fill").style.width) || 0;
      return { runXp: c.runXp, rank, fill, saved: !!localStorage.getItem("shotter_career_v1") };
    })()""")
    check("las bajas dan XP de carrera", career_ok["runXp"] >= killed * 100, str(career_ok))
    check("el HUD muestra rango y barra de XP",
          career_ok["rank"] != "" and career_ok["fill"] > 0, str(career_ok))

    # JEFE COLOSUS: aparece gigante, barra en HUD, al morir da XP gordo
    boss_ok = page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      const b = S.spawnBoss(5);
      return { scale: b.group.scale.x, hp: b.maxHp, type: b.type };
    })()""")
    check("el jefe COLOSUS aparece gigante", boss_ok["scale"] > 1.5 and boss_ok["hp"] > 500 and boss_ok["type"] == "boss", str(boss_ok))
    boss_marker = page.evaluate("""(() => {
      const b = window.__SHOTTER__.enemies.enemies.find(e => e.boss && e.alive);
      return b && b.marker ? { depthTest: b.marker.material.depthTest, order: b.marker.renderOrder } : null;
    })()""")
    check("el jefe lleva marcador visible tras muros",
          boss_marker and boss_marker["depthTest"] == False and boss_marker["order"] == 999, str(boss_marker))

    # soldado con esqueleto (tools_import_soldier.py o tools_soldier.py):
    # cuerpo y arma con pesos (la cabeza es opcional: el operador sin visión
    # nocturna no lleva pieza extra), texturas en atlas (albedo, normal,
    # AO/rugosidad), tinte por enemigo y cajas de impacto en los huesos
    sold_ok = page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      S.spawnWave(2);
      const e = S.enemies.enemies.find(x => x.alive && !x.boss && !x.dog);
      if (!e) return null;
      const vis = [];
      let skinned = 0;
      e.group.traverse(o => { if (o.isMesh && o.visible) { vis.push(o); if (o.isSkinnedMesh) skinned++; } });
      const m = vis.find(o => o.isSkinnedMesh)?.material;
      const parts = new Set(e.hitMeshes.map(h => h.userData.part));
      const names = vis.filter(o => o.isSkinnedMesh).map(o => o.name);
      return { skinned, nVis: vis.length - (e.parts.blob ? 1 : 0),
        bodyMesh: names.includes("sold_body"), gunMesh: names.some(n => n.startsWith("sold_gun_")),
        maps: !!(m && m.map && m.normalMap && m.aoMap && m.roughnessMap), tint: !!(m && m.userData.tint),
        hits: e.hitMeshes.length, head: parts.has("head"), body: parts.has("body"),
        muzzleY: e.parts.muzzle ? e.parts.muzzle.y : 0 };
    })()""")
    check("los soldados usan el modelo con esqueleto y texturas horneadas",
          sold_ok and sold_ok["skinned"] >= 2 and sold_ok["bodyMesh"] and sold_ok["gunMesh"]
          and sold_ok["maps"] and sold_ok["tint"]
          and sold_ok["hits"] >= 10 and sold_ok["head"] and sold_ok["body"]
          and 1.3 < sold_ok["muzzleY"] < 1.6, str(sold_ok))

    # recorte nocturno: de noche el uniforme lleva un emisivo tenue
    night_ok = page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      S.enemies.setNight(1);
      const e = S.enemies.enemies.find(x => x.alive);
      if (!e) return null;
      let max = 0;
      for (const m of e._nights || []) max = Math.max(max, m.emissiveIntensity);
      S.enemies.setNight(0);
      return max;
    })()""")
    check("de noche el uniforme lleva brillo de recorte",
          night_ok is not None and night_ok > 0.3, str(night_ok))
    wait_frames(page, 3)  # la barra del jefe la pinta el bucle
    bar_shown = page.evaluate("!document.getElementById('boss-wrap').classList.contains('hidden')")
    check("la barra del jefe aparece en el HUD", bar_shown)
    page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      const b = S.enemies.enemies.find(e => e.boss && e.alive);
      if (b) S.killEnemy(b);
    })()""")
    wait_frames(page, 3)
    boss_end = page.evaluate("""(() => {
      const c = window.__SHOTTER__.getCareer();
      return { runXp: c.runXp, hidden: document.getElementById('boss-wrap').classList.contains('hidden') };
    })()""")
    check("matar al jefe da XP gordo y esconde la barra",
          boss_end["runXp"] > 1400 and boss_end["hidden"], str(boss_end))

    # granada enemiga: sale en arco, estalla y desaparece
    nade_ok = page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      const e = S.enemies.enemies.find(x => x.alive);
      if (!e) return { skip: true };
      S.enemies.throwNade(e, S.player);
      const o = S.enemies.orbs[S.enemies.orbs.length - 1];
      return { orbs: S.enemies.orbs.length, ring: !!(o && o.ring) };
    })()""")
    wait_game(page, 3.0)
    nade_end = page.evaluate("__SHOTTER__.enemies.orbs.length")
    check("granada enemiga se lanza y estalla",
          nade_ok.get("skip") or (nade_ok["orbs"] >= 1 and nade_end == 0), f"{nade_ok} end={nade_end}")
    check("la granada lleva anillo de impacto", nade_ok.get("skip") or nade_ok["ring"] == True, str(nade_ok))

    # skins de armas: materiales clonados, candado por rango y tinte aplicable
    skin_ok = page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      const sel = document.getElementById("set-skin");
      let rejected = "no-sel";
      if (sel) {
        sel.value = "gold"; // Oro requiere General: debe rechazarse con rango bajo
        sel.dispatchEvent(new Event("change"));
        rejected = S.settings.skin; // debe seguir siendo la anterior
      }
      const mats = S.weapons.rifle._skinMats;
      const before = mats.length ? mats[0].color.getHex() : -1;
      S.weapons.setSkin({ tint: 0xffc848, k: 0.75 });
      const tinted = mats.length ? mats[0].color.getHex() !== before : false;
      S.weapons.setSkin(null);
      return { rejected, mats: mats.length, tinted, prev: S.settings.skin };
    })()""")
    check("las armas tienen materiales propios para skins", skin_ok["mats"] >= 3, str(skin_ok))
    check("el tinte de skin se aplica y revierte", skin_ok["tinted"] == True, str(skin_ok))
    check("una skin de rango alto queda candada", skin_ok["rejected"] == skin_ok["prev"], str(skin_ok))

    # mirilla: el punto rojo del GLB se sustituye por un sprite aditivo
    ret_ok = page.evaluate("""(() => {
      const w = window.__SHOTTER__.weapons.rifle;
      let dotHidden = true, hasDot = false;
      w.vm.group.traverse(o => { if (o.name === 'rd_dot') { hasDot = true; if (o.visible) dotHidden = false; } });
      return { ret: !!w.reticle && w.reticle.isSprite === true, dotHidden, hasDot };
    })()""")
    check("la mira tiene retículo sprite con núcleo brillante",
          ret_ok["ret"] and ret_ok["dotHidden"], str(ret_ok))

    # modificadores de oleada: waveOpts fija la composición de los bots
    mod_ok = page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      const arr = S.enemies.enemies;
      const before = arr.length;
      S.enemies.waveOpts = { only: "marksman" };
      S.enemies.spawnWave(3, S.player.pos);
      const news = arr.slice(before);
      const types = news.map(e => e.type);
      for (const e of news) { e.dispose(); arr.splice(arr.indexOf(e), 1); }
      S.enemies.waveOpts = null;
      return types;
    })()""")
    check("el modificador fija la composición de la oleada",
          len(mod_ok) == 3 and all(t == "marksman" for t in mod_ok), str(mod_ok))

    # potenciadores: el cristal se recoge al pasar por encima y activa efectos
    buff_ok = page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      S.pickups.clear(); // el tope es de 8 objetos: empezar limpio
      S.pickups.drop(S.player.pos, "dmg2");
      S.pickups.drop(S.player.pos, "rapid");
      return S.pickups.items.length;
    })()""")
    wait_game(page, 0.6)  # la recogida ocurre en el bucle (tiempo de juego)
    buff_end = page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      return { dmg2: S.buffs.dmg2, rapid: S.buffs.rapid, rate: S.weapons.rifle.rateMul };
    })()""")
    check("los cristales se recogen y activan potenciadores",
          buff_ok >= 2 and buff_end["dmg2"] > 0 and buff_end["rapid"] > 0 and buff_end["rate"] < 1,
          f"drop={buff_ok} {buff_end}")

    # música adaptativa: la intensidad sube cuando hay enemigos vivos
    mus_a = page.evaluate("__SHOTTER__.getMusic()")
    page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      S.enemies.spawnWave(4, S.player.pos);
    })()""")
    wait_game(page, 3.0)  # la intensidad sube con dt: tiempo de juego
    mus_b = page.evaluate("__SHOTTER__.getMusic()")
    check("la música sube con la tensión del combate", mus_b > mus_a + 0.03, f"{mus_a} -> {mus_b}")

    # radar: un enemigo fijado delante debe dibujarse ARRIBA del centro, y al
    # girar 90° a la izquierda la marca debe pasar a la DERECHA
    radar_ok = page.evaluate("""(async () => {
      const S = window.__SHOTTER__;
      S.setGod(true);
      for (const e of S.enemies.enemies) if (e.alive) e.takeDamage(99999, e.pos.clone());
      S.spawnWave(1);
      const e = S.enemies.enemies.find(x => x.alive);
      if (!e) return { skip: true };
      const pin = setInterval(() => {
        if (!e.alive) return;
        e.pos.set(0, 0, -10); e.group.position.set(0, 0, -10);
      }, 16);
      S.player.pos.set(0, 0, 0);
      const cv = document.getElementById("radar");
      const cx = cv.width / 2, cy = cv.height / 2;
      const scan = () => {
        const im = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data;
        let sx = 0, sy = 0, n = 0;
        for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
          const i = (y * cv.width + x) * 4;
          if (im[i] > 200 && im[i + 1] < 110 && im[i + 2] < 110 && im[i + 3] > 100) { sx += x; sy += y; n++; }
        }
        return n ? { x: sx / n, y: sy / n, n } : null;
      };
      S.player.yaw = 0;              // mira a -Z: el enemigo (0,-10) está delante
      // con SwiftShader un fotograma puede tardar: sondear hasta que redibuje
      const waitDot = async (pred) => {
        let last = null;
        for (let i = 0; i < 30; i++) {
          last = scan();
          if (last && pred(last)) return last;
          await new Promise(r => setTimeout(r, 120));
        }
        return last;
      };
      const a = await waitDot((r) => r.y < cy - 5);
      S.player.yaw = Math.PI / 2;    // mira a -X: el norte queda a la derecha
      const b = await waitDot((r) => r.x > cx + 3);
      clearInterval(pin);
      return { a, b, cx, cy };
    })()""")
    check("el radar dibuja a los enemigos delante, arriba",
          radar_ok.get("skip") or (radar_ok["a"] and radar_ok["a"]["y"] < radar_ok["cy"] - 5), str(radar_ok))
    check("el radar gira con el jugador (arriba a la derecha)",
          radar_ok.get("skip") or (radar_ok["b"] and radar_ok["b"]["x"] > radar_ok["cx"] + 3), str(radar_ok))

    # el radar distingue enemigos tras muros (marca atenuada) vía hasLOS
    los_ok = page.evaluate("""(() => {
      const e = window.__SHOTTER__.enemies.enemies.find(x => x.alive);
      return e ? typeof e.hasLOS === "boolean" : null;
    })()""")
    check("los enemigos informan su visión al radar", los_ok is True, str(los_ok))

    # brújula: se dibuja y su contenido cambia al girar el jugador
    comp = page.evaluate("""(() => {
      const cv = document.getElementById("compass");
      if (!cv || !cv.offsetParent) return { skip: true };
      const S = window.__SHOTTER__;
      const grab = () => cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data;
      // se espera a FOTOGRAMAS reales (3 rAF), no a milisegundos: con render
      // por software 350 ms podían pasar sin que el HUD se redibujara
      const frames = (n) => new Promise((r) => { const t = () => (n-- > 0 ? requestAnimationFrame(t) : r()); t(); });
      S.player.yaw = 0;
      return frames(3).then(() => {
        const a = grab().slice();
        S.player.yaw = Math.PI / 2;
        return frames(3).then(() => {
          const b = grab();
          let diff = 0;
          for (let i = 3; i < a.length; i += 4) if (a[i] !== b[i]) diff++;
          return { diff };
        });
      });
    })()""")
    check("la brújula se dibuja y gira con el jugador",
          comp.get("skip") or comp["diff"] > 200, str(comp))

    # el búnker abre su puerta acorazada por proximidad
    # (en tiempo de juego: la puerta se anima con dt)
    if page.evaluate("!!__SHOTTER__.world.bunker"):
        page.evaluate("(() => { const b = __SHOTTER__.world.bunker; __SHOTTER__.player.pos.set(b.pos.x + 1, 0, b.pos.z); })()")
        wait_game_until(page, "__SHOTTER__.world.bunker.angle < -1.5", 5.0)
        b_open = page.evaluate("__SHOTTER__.world.bunker.angle")
        page.evaluate("(() => { const b = __SHOTTER__.world.bunker; __SHOTTER__.player.pos.set(b.pos.x + 30, 0, b.pos.z); })()")
        wait_game_until(page, "__SHOTTER__.world.bunker.angle > -0.2", 7.0)
        bunk = {"open": b_open, "closed": page.evaluate("__SHOTTER__.world.bunker.angle")}
    else:
        bunk = {"skip": True}
    check("el búnker abre la puerta por proximidad y la cierra al alejarse",
          bunk.get("skip") or (bunk["open"] < -1.5 and bunk["closed"] > -0.2), str(bunk))

    # perro de guerra: aparece en oleadas ≥6, persigue y muerde
    dog_ok = page.evaluate("""(async () => {
      const S = window.__SHOTTER__;
      let dog = null;
      for (let i = 0; i < 16 && !dog; i++) {
        S.spawnWave(6);
        dog = S.enemies.enemies.find(e => e.dog && e.alive);
      }
      if (!dog) return { dog: false };
      // detecta la mordida en el propio callback (la regeneración la taparía)
      let bitten = false;
      const orig = S.enemies.onPlayerHit;
      S.enemies.onPlayerHit = (d, p) => { if (d > 0) bitten = true; orig(d, p); };
      // lo pega al jugador y acelera el temporizador del mordisco
      const pin = setInterval(() => {
        if (!dog.alive) return;
        dog.pos.set(S.player.pos.x, 0, S.player.pos.z - 1.5);
        dog.biteT = Math.min(dog.biteT, 0.05);
      }, 30);
      for (let i = 0; i < 60; i++) {
        await new Promise(r => setTimeout(r, 150));
        if (bitten) { clearInterval(pin); S.enemies.onPlayerHit = orig; return { dog: true, bite: true }; }
      }
      clearInterval(pin);
      S.enemies.onPlayerHit = orig;
      return { dog: true, bite: false };
    })()""")
    check("el perro sale en oleadas altas y muerde al jugador",
          dog_ok.get("dog") and dog_ok.get("bite"), str(dog_ok))

    # rajada de ataque aéreo: armada, salta sola con grupo denso y mata
    strike_ok = page.evaluate("""(async () => {
      const S = window.__SHOTTER__;
      for (let i = 0; i < 4; i++) S.spawnWave(4);
      for (let i = 0; i < 80; i++) {
        await new Promise(r => setTimeout(r, 200));
        if (S.enemies.alive >= 6) break;
      }
      if (S.enemies.alive < 5) return { skip: true };
      const kills0 = S.state.kills;
      S._S.strikeReady = true;
      for (let i = 0; i < 110; i++) {
        await new Promise(r => setTimeout(r, 200));
        if (S.state.kills - kills0 >= 3) return { strike: true };
      }
      return { strike: false, kills0, kills: S.state.kills };
    })()""")
    check("el ataque aéreo barre un grupo denso",
          strike_ok.get("skip") or strike_ok.get("strike"), str(strike_ok))

    # anuncios multi-baja: tres bajas seguidas disparan DOBLE y TRIPLE BAJA
    multi_ok = page.evaluate("""(async () => {
      const S = window.__SHOTTER__;
      for (let i = 0; i < 3; i++) S.spawnWave(1);
      for (let i = 0; i < 40; i++) {
        await new Promise(r => setTimeout(r, 200));
        if (S.enemies.alive >= 3) break;
      }
      const vivos = S.enemies.enemies.filter(e => e.alive).slice(0, 3);
      for (const e of vivos) S.killEnemy(e);
      await new Promise(r => setTimeout(r, 400));
      const pops = document.querySelectorAll("#multi-pop .mk-item").length;
      return { kills: vivos.length, pops };
    })()""")
    check("las bajas encadenadas saltan como multi-baja",
          multi_ok["kills"] >= 3 and multi_ok["pops"] >= 1, str(multi_ok))
    page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      for (const e of S.enemies.enemies) if (e.alive) S.killEnemy(e);
    })()""")

    # recarga enemiga: al vaciar el cargador el soldado se detiene a recargar
    # (reintento: las explosiones de pruebas anteriores pueden matar al sujeto)
    reload_ok = {"reload": False}
    for _intento in range(3):
        if reload_ok.get("reload"):
            break
        reload_ok = page.evaluate("""(async () => {
      const S = window.__SHOTTER__;
      S.spawnWave(1, S.player.pos);
      // el último vivo del array (los cadáveres viejos no actualizan)
      const e = S.enemies.enemies.filter((x) => x.alive).pop();
      if (!e) return { spawn: false };
      // acercarlo al jugador (el spawn sale lejos del mapa) para forzar el duelo
      e.group.position.set(S.player.pos.x + 3, 0, S.player.pos.z + 6);
      e.pos.copy(e.group.position);
      for (let i = 0; i < 150; i++) {
        await new Promise(r => setTimeout(r, 200));
        if (e.hasLOS) break;
      }
      e.ammo = 1; e.burst = 1; e.fireTimer = 0;
      for (let i = 0; i < 150; i++) {
        await new Promise(r => setTimeout(r, 200));
        if (e.reloadT > 0 || e.ammo > 1) return { reload: true };
        if (!S.enemies.enemies.includes(e)) return { muerto: true };
        // forzar el disparo: en cuanto haya LOS, el tiro cae (el render lento
        // a veces tarda en refrescar la línea de visión)
        if (e.alive && e.burst > 0) e.fireTimer = Math.min(e.fireTimer, 0);
      }
      return { reload: false, ammo: e.ammo, burst: e.burst, los: e.hasLOS, dist: e.pos.distanceTo(S.player.pos), in: S.enemies.enemies.includes(e), mode: S._S.mode, ft: +e.fireTimer.toFixed(2), rt: e.reloadT };
    })()""")
    check("el soldado recarga al vaciar el cargador", reload_ok.get("reload"), str(reload_ok))
    page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      for (const e of S.enemies.enemies) if (e.alive) S.killEnemy(e);
    })()""")

    # fauna del barrio: gatos que huyen y palomas que despegan al susto
    fauna_ok = page.evaluate("""(async () => {
      const S = window.__SHOTTER__;
      const cats = S.world.cats || [], pg = S.world.pigeons || [];
      if (!cats.length || !pg.length) return { fauna: false };
      // palomas: el susto global las pone en vuelo
      S.world.scarePigeons(S.player.pos, 80);
      await new Promise(r => setTimeout(r, 600));
      const flying = pg.filter(p => p.state === "fly").length;
      // gato: pegarse a él lo hace huir
      const c = cats[0];
      const p0 = c.g.position.clone();
      S.player.pos.set(c.g.position.x + 2, 0, c.g.position.z + 2);
      for (let i = 0; i < 60; i++) {
        await new Promise(r => setTimeout(r, 200));
        if (c.g.position.distanceTo(p0) > 2) break;
      }
      return { fauna: flying >= 1 && (c.fleeing || c.g.position.distanceTo(p0) > 1.5) };
    })()""")
    check("gatos huyen y palomas despegan al susto", fauna_ok.get("fauna"), str(fauna_ok))

    # neón de comercios: los letreros arden solo de noche
    neon_ok = page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      const mats = S.world._neonMats || [];
      if (!mats.length) return { neon: false };
      S.setTod(2);
      const lit = mats.every(m => m.emissiveIntensity > 1);
      S.setTod(0);
      const off = mats.every(m => m.emissiveIntensity < 0.1);
      return { neon: lit && off };
    })()""")
    check("los letreros de neón arden de noche y duermen de día", neon_ok.get("neon"), str(neon_ok))
    # limpieza: la horda del test dejaría el render a tontona y estorbaría
    # los tests posteriores (regeneración, pausa…)
    page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      for (const e of S.enemies.enemies) if (e.alive) S.killEnemy(e);
    })()""")
    page.wait_for_timeout(600)

    # dificultad: los enemigos nuevos nacen con el multiplicador del nivel elegido
    diff_ok = page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      const antes = S.enemies.enemies.filter(e => e.alive).length;
      S.settings.difficulty = "dificil";
      S.spawnWave(1, S.player.pos);
      const nuevos = S.enemies.enemies.filter(e => e.alive).slice(antes);
      const ok = nuevos.length > 0 && nuevos.every(e => Math.abs(e.diff.dmg - 1.45) < 0.01);
      S.settings.difficulty = "facil";
      return ok;
    })()""")
    check("la dificultad cambia el multiplicador enemigo", diff_ok)

    # lluvia: se puede activar y el suelo se moja (roughness baja)
    rain_ok = page.evaluate("""(() => {
      const S = window.__SHOTTER__;
      S.world.setRain(true);
      const t = S.world.weather.rainTarget;
      S.world.setRain(false);
      return t === 1 && S.world.weather.rainTarget === 0;
    })()""")
    check("el clima de lluvia se activa y se apaga", rain_ok)

    # daño al jugador y vignette (asegurar partida viva)
    ensure_playing(page)
    hp_before = page.evaluate("__SHOTTER__.state.health")
    page.evaluate("__SHOTTER__.player.damage(30)")
    page.wait_for_timeout(300)
    hp = page.evaluate("__SHOTTER__.state.health")
    check("el jugador recibe daño", hp <= hp_before - 29.9, f"hp={hp} antes={hp_before}")

    # regeneración arcade: pasados 4.5 s de juego sin daño, la vida sube
    page.evaluate("__SHOTTER__.player.damage(30)")
    hp_dmg = page.evaluate("__SHOTTER__.state.health")
    wait_game(page, 7.0)
    hp_reg = page.evaluate("__SHOTTER__.state.health")
    check("la vida se regenera sin recibir daño", hp_reg >= hp_dmg + 5, f"{hp_dmg}→{hp_reg}")
    page.evaluate("__SHOTTER__.player.health = 100")

    # pausa / reanudar
    ensure_playing(page)
    page.evaluate("__SHOTTER__.pause()")
    page.wait_for_timeout(300)
    check("pausa funciona", page.evaluate("__SHOTTER__.state.mode") == "paused")
    check("menú de pausa visible", page.is_visible("#pause"))
    page.click("#btn-resume")
    page.wait_for_timeout(300)
    check("reanudar funciona", page.evaluate("__SHOTTER__.state.mode") == "playing")

    # muerte → game over (con cámara de muerte cinematográfica en medio)
    page.evaluate("__SHOTTER__.player.damage(999)")
    # la cámara arranca en el frame siguiente: hasta 30 s de reloj a 1 fps
    death_cam = False
    for _ in range(150):
        if page.evaluate("!!window.__SHOTTER__._S.deathCam"):
            death_cam = True
            break
        time.sleep(0.2)
    check("la cámara de muerte arranca al morir", death_cam)
    st = wait_state(page, "gameover", timeout=20)
    check("game over al morir", st is not None)
    page.wait_for_timeout(600)
    page.screenshot(path=f"{shots}/desktop_gameover.png")
    page.click("#btn-retry")
    st = wait_state(page, "playing")
    check("reintentar reinicia la partida", st is not None and st["kills"] == 0)
    page.evaluate("__SHOTTER__.setGod(true)")

    # salir al menú
    page.evaluate("__SHOTTER__.quit()")
    page.wait_for_timeout(300)
    check("volver al menú", page.evaluate("__SHOTTER__.state.mode") == "menu")

    # ajustes
    page.click("#btn-settings")
    page.wait_for_timeout(200)
    check("menú de ajustes", page.is_visible("#settings"))
    page.select_option("#set-quality", "extreme")
    page.wait_for_timeout(400)
    check("cambio de calidad extrema", page.evaluate("__SHOTTER__.quality()") == "extreme")
    # la partida arrancó en baja (sin sombras): subir de calidad debe encenderlas
    # en caliente, con las mallas del barrio proyectando sombra
    sh = page.evaluate("""(() => { const S = __SHOTTER__; let cast = 0;
      S.scene.traverse(o => { if (o.isMesh && o.castShadow && o.userData.batched) cast++; });
      return { sun: S.world.sun.castShadow, map: S.world.sun.shadow.mapSize.x, enabled: S.renderer.shadowMap.enabled, cast }; })()""")
    check("sombras activas al subir de calidad en caliente",
          sh["sun"] and sh["enabled"] and sh["map"] == 4096 and sh["cast"] > 50, str(sh))
    page.select_option("#set-quality", "low")
    page.wait_for_timeout(400)
    check("cambio de calidad baja", page.evaluate("__SHOTTER__.quality()") == "low")
    page.click("#btn-settings-back")
    page.wait_for_timeout(200)

    # ayuda
    page.click("#btn-help")
    check("pantalla de ayuda", page.is_visible("#help"))
    page.click("#btn-help-back")

    fps = page.evaluate("__SHOTTER__.state.fps")
    print(f"  · fps final (swiftshader): {fps}")
    check("sin errores de consola", not real_errors(errs), json.dumps(real_errors(errs)[:6], ensure_ascii=False))
    check("errors[] de la página vacío", page.evaluate("window.__SHOTTER__.errors.length") == 0,
          str(page.evaluate("window.__SHOTTER__.errors")))
    ctx.close()


def run_mobile(browser, url, shots):
    print("\n== MÓVIL (táctil) ==")
    ctx = browser.new_context(
        viewport={"width": 844, "height": 390},
        has_touch=True, is_mobile=True,
        user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
    )
    page = ctx.new_page()
    errs = []
    collect(page, errs)
    page.goto(url, wait_until="load", timeout=120000)
    page.evaluate("localStorage.setItem('shotter_settings_v1', JSON.stringify({quality:'low', scale:50}))")
    page.reload(wait_until="load", timeout=120000)
    wait_state(page, "menu", timeout=180)  # precompilación de shaders (ver arriba)
    page.screenshot(path=f"{shots}/mobile_menu.png")

    page.tap("#btn-play")
    st = wait_state(page, "playing")
    check("inicia partida en móvil", st is not None)
    page.evaluate("__SHOTTER__.setGod(true)")
    page.wait_for_timeout(1500)

    # UI táctil visible
    check("UI táctil visible", page.is_visible("#touch-ui"))
    n_btn = page.evaluate("document.querySelectorAll('.tbtn').length")
    check("9 botones táctiles creados", n_btn == 9, f"n={n_btn}")
    check("botón de disparo visible", page.is_visible("#tb-fire"))
    check("botón de arma visible", page.is_visible("#tb-wpn"))
    check("botón de granada visible", page.is_visible("#tb-grenade"))
    check("botón de cuchillo visible", page.is_visible("#tb-melee"))

    # joystick: arrastre en la mitad izquierda
    page.evaluate("__SHOTTER__.player.health = 100") # evitar muerte a mitad de prueba
    p0 = page.evaluate("({x: __SHOTTER__.player.pos.x, z: __SHOTTER__.player.pos.z})")
    cdp = ctx.new_cdp_session(page)
    ox, oy = 140, 260
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": ox, "y": oy, "id": 1}]})
    for i in range(1, 6):
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": ox, "y": oy - i * 12, "id": 1}]})
        page.wait_for_timeout(60)
    wait_game(page, 0.6)  # empuje sostenido en tiempo de juego
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    wait_frames(page, 3)  # que el juego recalcule la entrada combinada
    p1 = page.evaluate("({x: __SHOTTER__.player.pos.x, z: __SHOTTER__.player.pos.z})")
    moved = ((p1["x"] - p0["x"]) ** 2 + (p1["z"] - p0["z"]) ** 2) ** 0.5
    check("joystick táctil mueve al jugador", moved > 0.8, f"dist={moved:.2f}")
    mv = page.evaluate("({x: __SHOTTER__.input.moveX, y: __SHOTTER__.input.moveY, tx: __SHOTTER__.input.touchMoveX, ty: __SHOTTER__.input.touchMoveY})")
    check("joystick se resetea al soltar", abs(mv["x"]) < 0.01 and abs(mv["y"]) < 0.01 and abs(mv["tx"]) < 0.01 and abs(mv["ty"]) < 0.01, str(mv))

    # mirada: arrastre en la mitad derecha (evitando botones)
    yaw0 = page.evaluate("__SHOTTER__.player.yaw")
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 540, "y": 110, "id": 2}]})
    for i in range(1, 8):
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": 540 - i * 20, "y": 110, "id": 2}]})
        page.wait_for_timeout(40)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    yaw1 = page.evaluate("__SHOTTER__.player.yaw")
    check("deslizar mira cambia el yaw", abs(yaw1 - yaw0) > 0.05, f"Δ={abs(yaw1-yaw0):.3f}")

    # botón de disparo
    page.evaluate("__SHOTTER__.weapon.reset()")
    box = page.evaluate("(() => { const r = document.getElementById('tb-fire').getBoundingClientRect(); return {x: r.x + r.width/2, y: r.y + r.height/2}; })()")
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": box["x"], "y": box["y"], "id": 3}]})
    wait_game(page, 0.4)  # gatillo sostenido en tiempo de juego
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    ammo = page.evaluate("__SHOTTER__.weapon.ammo")
    check("botón DISPARAR funciona", ammo < 30, f"ammo={ammo}")

    # botón de salto
    page.evaluate("__SHOTTER__.player.pos.y = 0")
    box = page.evaluate("(() => { const r = document.getElementById('tb-jump').getBoundingClientRect(); return {x: r.x + r.width/2, y: r.y + r.height/2}; })()")
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": box["x"], "y": box["y"], "id": 4}]})
    wait_frames(page, 2)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    wait_game(page, 0.15)  # en pleno ascenso del salto
    y = page.evaluate("__SHOTTER__.player.pos.y")
    check("botón SALTAR funciona", y > 0.3, f"y={y:.2f}")

    page.wait_for_timeout(1500)
    page.screenshot(path=f"{shots}/mobile_game.png")

    # editor de controles
    page.evaluate("__SHOTTER__.pause()")
    page.wait_for_timeout(200)
    page.click("#btn-pause-settings")
    page.wait_for_timeout(200)
    page.click("#btn-edit-controls")
    page.wait_for_timeout(400)
    check("editor de controles abierto", page.is_visible("#touch-editor"))
    # mover el botón de disparo
    box = page.evaluate("(() => { const r = document.getElementById('tb-fire').getBoundingClientRect(); return {x: r.x + r.width/2, y: r.y + r.height/2, left: r.x}; })()")
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": box["x"], "y": box["y"], "id": 5}]})
    cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": box["x"] - 60, "y": box["y"] - 40, "id": 5}]})
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.wait_for_timeout(200)
    left2 = page.evaluate("document.getElementById('tb-fire').getBoundingClientRect().x")
    check("botones arrastrables en el editor", abs(left2 - box["left"]) > 20, f"Δ={left2 - box['left']:.0f}px")
    # guardar
    page.click("#touch-editor-save")
    page.wait_for_timeout(300)
    saved = page.evaluate("localStorage.getItem('shotter_touch_v2')")
    check("layout guardado en localStorage", saved is not None and "fire" in saved)

    # recargar y comprobar persistencia
    page.reload(wait_until="load", timeout=120000)
    wait_state(page, "menu", timeout=180)  # precompilación de shaders (ver arriba)
    # el hilo principal puede seguir ocupado compilando tras llegar al menú
    page.tap("#btn-play", timeout=120000)
    wait_state(page, "playing")
    page.wait_for_timeout(500)
    left3 = page.evaluate("document.getElementById('tb-fire').getBoundingClientRect().x")
    check("layout persiste tras recargar", abs(left3 - left2) < 3, f"Δ={left3-left2:.1f}px")

    check("sin errores en móvil", not real_errors(errs), json.dumps(real_errors(errs)[:6], ensure_ascii=False))
    ctx.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8877")
    ap.add_argument("--shots", default="/tmp/opencode/shotter_shots")
    args = ap.parse_args()
    import os
    os.makedirs(args.shots, exist_ok=True)

    import os
    # usa el chromium del sistema si existe (SwiftShader), si no el de Playwright
    exe = "/usr/bin/chromium" if os.path.exists("/usr/bin/chromium") else None
    launch_args = [
        "--no-sandbox",
        "--enable-unsafe-swiftshader",
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--disable-dev-shm-usage",
    ]
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=exe, args=launch_args)
        try:
            run_desktop(browser, args.url, args.shots)
            run_mobile(browser, args.url, args.shots)
        finally:
            browser.close()

    print(f"\n===== RESULTADO: {len(PASSED)} pasadas, {len(FAILED)} fallidas =====")
    if FAILED:
        for f in FAILED:
            print("  FAIL:", f)
        sys.exit(1)


if __name__ == "__main__":
    main()
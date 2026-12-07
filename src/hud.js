// HUD: cruz dinámica, radar, killfeed, banners y viñetas
import { settings } from "./settings.js";

export class HUD {
  constructor() {
    this.el = {
      hud: document.getElementById("hud"),
      crosshair: document.getElementById("crosshair"),
      hitmarker: document.getElementById("hitmarker"),
      radar: document.getElementById("radar"),
      waveBanner: document.getElementById("wave-banner"),
      waveText: document.getElementById("wave-text"),
      killfeed: document.getElementById("killfeed"),
      healthFill: document.getElementById("health-fill"),
      healthNum: document.getElementById("health-num"),
      ammoNum: document.getElementById("ammo-num"),
      ammoReserve: document.getElementById("ammo-reserve"),
      weaponName: document.getElementById("weapon-name"),
      reloadHint: document.getElementById("reload-hint"),
      scoreNum: document.getElementById("score-num"),
      killsNum: document.getElementById("kills-num"),
      damageVig: document.getElementById("damage-vignette"),
      lowhpVig: document.getElementById("lowhp-vignette"),
      damageDir: document.getElementById("damage-dir"),
      grenadeNum: document.getElementById("grenade-num"),
      pauseMobile: document.getElementById("btn-pause-mobile"),
      boardMobile: document.getElementById("btn-board-mobile"),
      rankLine: document.getElementById("rank-line"),
      xpFill: document.getElementById("xp-fill"),
      compass: document.getElementById("compass"),
      pointsPop: document.getElementById("points-pop"),
      scopeVig: document.getElementById("scope-vig"),
    };
    this.radarCtx = this.el.radar.getContext("2d");
    this._hitT = 0;
    this._bannerT = 0;
    this._vigT = 0;
    this._killStreak = 0;
  }

  show(on) {
    this.el.hud.classList.toggle("hidden", !on || !settings.hud);
    document.getElementById("wave-next")?.classList.toggle("hidden", !on);
    this.el.pauseMobile.classList.toggle("hidden", !(on && isTouchDevice()));
    this.el.boardMobile.classList.toggle("hidden", !(on && isTouchDevice()));
  }

  update(dt, state) {
    // cruz de puntería: separación según spread
    const spreadPx = 4 + state.spread * 900 * (state.ads ? 0.5 : 1);
    this.el.crosshair.style.setProperty("--spread", spreadPx.toFixed(1) + "px");
    this.el.crosshair.style.opacity = this._scopeOn ? 0 : state.ads ? 0.35 : 1;

    // vida
    const hp = Math.max(0, Math.round(state.health));
    this.el.healthFill.style.width = (hp / state.maxHealth * 100) + "%";
    this.el.healthFill.style.background = hp > 50
      ? "linear-gradient(90deg,#37d067,#8dffab)"
      : hp > 25 ? "linear-gradient(90deg,#d0a537,#ffe08a)" : "linear-gradient(90deg,#d03737,#ff8a8a)";
    this.el.healthNum.textContent = hp;
    this.el.lowhpVig.classList.toggle("hidden", !(hp > 0 && hp <= 30));

    // munición
    this.el.ammoNum.textContent = state.ammo;
    this.el.ammoReserve.textContent = "/ " + state.reserve;
    this.el.ammoNum.style.color = state.ammo === 0 ? "#ff5252" : state.ammo < 8 ? "#ffd766" : "";
    this.el.reloadHint.classList.toggle("hidden", !state.reloading);

    // puntuación
    this.el.scoreNum.textContent = state.score;
    this.el.killsNum.textContent = state.kills + " ☠";

    // hitmarker
    if (this._hitT > 0) {
      this._hitT -= dt;
      if (this._hitT <= 0) this.el.hitmarker.classList.add("hidden");
    }

    // banner de oleada
    if (this._bannerT > 0) {
      this._bannerT -= dt;
      if (this._bannerT <= 0) this.el.waveBanner.classList.add("hidden");
    }

    // viñeta de daño
    if (this._vigT > 0) {
      this._vigT -= dt;
      if (this._vigT <= 0) this.el.damageVig.style.opacity = 0;
    }

    this._drawRadar(state);
    this._drawCompass(state);
  }

  // tira de rumbos: ticks cada 15°, cardinales cada 45°, aguja al centro
  _drawCompass(state) {
    const cv = this.el.compass;
    if (!cv || !cv.offsetParent) return; // oculta (móvil) ni se dibuja
    const ctx = cv.getContext("2d");
    const W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H);
    // rumbo en grados: yaw 0 mira a -Z = Norte; girar a la derecha suma
    const heading = ((-state.yaw * 180 / Math.PI) % 360 + 360) % 360;
    const span = 120;                    // grados visibles
    const pxPerDeg = W / span;
    const cx = W / 2;
    const CARD = { 0: "N", 45: "NE", 90: "E", 135: "SE", 180: "S", 225: "SO", 270: "O", 315: "NO" };
    const first = Math.ceil((heading - span / 2) / 15) * 15;
    ctx.textAlign = "center";
    for (let a = first; a <= heading + span / 2; a += 15) {
      const am = ((a % 360) + 360) % 360;
      const x = cx + (a - heading) * pxPerDeg;
      const card = CARD[am];
      if (card) {
        ctx.fillStyle = am % 90 === 0 ? "#e8f0f6" : "rgba(200,214,224,0.8)";
        ctx.font = am % 90 === 0 ? "700 13px 'Segoe UI',sans-serif" : "10px 'Segoe UI',sans-serif";
        ctx.fillText(card, x, 13);
        ctx.strokeStyle = "rgba(220,232,240,0.85)";
        ctx.lineWidth = 1.5;
      } else {
        ctx.strokeStyle = "rgba(190,205,215,0.4)";
        ctx.lineWidth = 1;
      }
      ctx.beginPath();
      ctx.moveTo(x, 18); ctx.lineTo(x, am % 45 === 0 ? 26 : 23);
      ctx.stroke();
    }
    // desvanecer los bordes
    ctx.globalCompositeOperation = "destination-out";
    const fade = ctx.createLinearGradient(0, 0, W, 0);
    fade.addColorStop(0, "rgba(0,0,0,1)");
    fade.addColorStop(0.18, "rgba(0,0,0,0)");
    fade.addColorStop(0.82, "rgba(0,0,0,0)");
    fade.addColorStop(1, "rgba(0,0,0,1)");
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = "source-over";
    // aguja central
    ctx.fillStyle = "#ffd766";
    ctx.beginPath();
    ctx.moveTo(cx - 5, H - 1); ctx.lineTo(cx + 5, H - 1); ctx.lineTo(cx, H - 8);
    ctx.closePath(); ctx.fill();
  }

  hitmarker(kill = false) {
    this._hitT = 0.18;
    this.el.hitmarker.classList.remove("hidden");
    this.el.hitmarker.classList.toggle("kill", kill);
  }

  damageFlash() {
    this._vigT = 0.5;
    this.el.damageVig.style.opacity = 1;
  }

  setWeaponName(name) {
    document.getElementById("weapon-name").textContent = name;
  }

  setGrenades(n) {
    this.el.grenadeNum.textContent = n;
    // en táctil el contador va como insignia del botón de granada
    const badge = document.getElementById("tb-grenade-n");
    if (badge) {
      badge.textContent = n;
      badge.parentElement.classList.toggle("empty", n <= 0);
    }
  }

  // arco rojo indicando de dónde viene el daño
  damageDir(fromPos, px, pz, yaw) {
    const vx = fromPos.x - px, vz = fromPos.z - pz;
    const fwdX = -Math.sin(yaw), fwdZ = -Math.cos(yaw);
    const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
    const f = vx * fwdX + vz * fwdZ;
    const r = vx * rightX + vz * rightZ;
    const ang = Math.atan2(r, f) * 180 / Math.PI;
    this.el.damageDir.style.transform = `rotate(${ang}deg)`;
    this.el.damageDir.style.opacity = 1;
    clearTimeout(this._dirT);
    this._dirT = setTimeout(() => { this.el.damageDir.style.opacity = 0; }, 700);
  }

  showWave(n) {
    this.showBanner("OLEADA " + n);
    this._bannerT = 2.6;
  }

  showBanner(text) {
    this.el.waveText.textContent = text;
    this.el.waveBanner.classList.remove("hidden");
    this.el.waveBanner.style.animation = "none";
    void this.el.waveBanner.offsetWidth; // reiniciar animación
    this.el.waveBanner.style.animation = "";
  }

  // rango actual + progreso de XP (0..1) bajo la puntuación
  setXp(rankName, pct) {
    this.el.rankLine.textContent = rankName;
    this.el.xpFill.style.width = Math.round(pct * 100) + "%";
  }

  // barra de vida del jefe (frac 0..1; enraged la pinta en rojo vivo)
  setBoss(frac, enraged = false) {
    const w = document.getElementById("boss-wrap");
    w.classList.remove("hidden");
    w.classList.toggle("enraged", enraged);
    document.getElementById("boss-fill").style.width = Math.max(0, frac * 100) + "%";
  }

  hideBoss() {
    document.getElementById("boss-wrap").classList.add("hidden");
  }

  // lista de enemigos para el radar: buffer reutilizado (sin basura por frame)
  radarList(enemies) {
    const buf = this._radarBuf || (this._radarBuf = []);
    buf.length = 0;
    for (const e of enemies) {
      let it = buf[buf.length];
      if (!it) it = buf[buf.length] = { x: 0, z: 0, alive: false, los: false };
      it.x = e.pos.x; it.z = e.pos.z; it.alive = e.alive; it.los = e.hasLOS;
    }
    return buf;
  }

  // aviso breve en el centro (granada enemiga, coloso enfurecido, potenciador)
  toast(text, ms = 2200) {
    const t = document.getElementById("toast");
    t.textContent = text;
    t.classList.remove("hidden");
    t.style.animation = "none";
    void t.offsetWidth;
    t.style.animation = "";
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => t.classList.add("hidden"), ms);
  }

  // potenciadores activos con su cuenta atrás
  setBuffs(dmg2, rapid) {
    const el = document.getElementById("buff-line");
    if (dmg2 <= 0 && rapid <= 0) { el.classList.add("hidden"); return; }
    const parts = [];
    if (dmg2 > 0) parts.push(`🔥 ×2 DAÑO ${Math.ceil(dmg2)}s`);
    if (rapid > 0) parts.push(`⚡ CADENCIA ${Math.ceil(rapid)}s`);
    el.textContent = parts.join("  ·  ");
    el.classList.remove("hidden");
  }

  // ocultación de mira: solo el SR-9 apuntando del todo y sin recargar
  setScope(on) {
    if (this._scopeOn === on) return;
    this._scopeOn = on;
    this.el.scopeVig.classList.toggle("hidden", !on);
  }

  // puntos flotantes junto a la mira: suben y se desvanecen (+150 dorado)
  points(n) {
    if (!this.el.pointsPop) return;
    const item = document.createElement("div");
    item.className = "pp-item";
    item.textContent = `+${n}`;
    item.style.marginLeft = `${Math.random() * 44 - 22}px`;
    this.el.pointsPop.appendChild(item);
    setTimeout(() => item.remove(), 1400);
  }

  // anuncios multi-baja encadenados: DOBLE / TRIPLE / MASACRE...
  multiKill(text) {
    if (!this.el.multiPop) {
      this.el.multiPop = document.getElementById("multi-pop");
    }
    if (!this.el.multiPop) return;
    const item = document.createElement("div");
    item.className = "mk-item";
    item.textContent = text;
    this.el.multiPop.appendChild(item);
    setTimeout(() => item.remove(), 1750);
  }

  kill(headshot, streak = 0, elite = false, boss = false) {
    const item = document.createElement("div");
    item.className = "kf-item";
    const extra = streak >= 3 ? ` <b>¡RACHA x${streak}!</b>` : "";
    const who = boss ? '<span class="hs">⚠ COLOSUS</span>'
      : elite ? '<span class="hs">★ ÉLITE</span>' : "ENEMIGO";
    item.innerHTML = `<b>TÚ</b> ${headshot ? '<span class="hs">[⊕]</span>' : "→"} ${who}${extra}`;
    this.el.killfeed.prepend(item);
    while (this.el.killfeed.children.length > 4) this.el.killfeed.lastChild.remove();
    setTimeout(() => item.remove(), 4200);
  }

  _drawRadar(state) {
    const ctx = this.radarCtx;
    const W = this.el.radar.width, H = this.el.radar.height;
    const cx = W / 2, cy = H / 2;
    ctx.clearRect(0, 0, W, H);

    // fondo
    ctx.beginPath();
    ctx.arc(cx, cy, W / 2 - 2, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(8,14,18,0.55)";
    ctx.fill();
    ctx.strokeStyle = "rgba(140,190,220,0.5)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // anillos
    ctx.strokeStyle = "rgba(140,190,220,0.18)";
    ctx.lineWidth = 1;
    for (const r of [W / 6, W / 3]) {
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx, 4); ctx.lineTo(cx, H - 4);
    ctx.moveTo(4, cy); ctx.lineTo(W - 4, cy);
    ctx.stroke();

    const range = 60;               // metros visibles
    const scale = (W / 2 - 6) / range;
    const yaw = state.yaw;
    // ejes del jugador: derecha = (cos yaw, -sin yaw), delante = (-sin yaw, -cos yaw)
    // (convención de la cámara: yaw 0 mira a -Z). El canvas tiene y hacia abajo,
    // por eso el componente "delante" se suma tal cual: delante (dz<0) → arriba.
    const cs = Math.cos(yaw), sn = Math.sin(yaw);

    for (const e of state.enemies) {
      const dx = e.x - state.px, dz = e.z - state.pz;
      const d = Math.hypot(dx, dz);
      if (d > range) continue;
      // proyectar la posición relativa a los ejes del jugador
      const rx = dx * cs - dz * sn;
      const rz = dx * sn + dz * cs;
      const ex = cx + rx * scale;
      const ey = cy + rz * scale;
      ctx.beginPath();
      // sin línea de visión la marca se atenúa y encoge: "avistado débil",
      // como el radar táctico de los FPS reales
      if (e.alive && e.los === false) {
        ctx.arc(ex, ey, 2, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255,77,77,0.28)";
      } else {
        ctx.arc(ex, ey, e.alive ? 3.2 : 2, 0, Math.PI * 2);
        ctx.fillStyle = e.alive ? "#ff4d4d" : "rgba(255,77,77,0.3)";
      }
      ctx.fill();
    }

    // jugador (flecha central)
    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    ctx.moveTo(0, -7); ctx.lineTo(5, 6); ctx.lineTo(0, 3); ctx.lineTo(-5, 6);
    ctx.closePath();
    ctx.fillStyle = "#7fd4ff";
    ctx.fill();
    ctx.restore();
  }
}

export function isTouchDevice() {
  return (navigator.maxTouchPoints || 0) > 0 || "ontouchstart" in window;
}
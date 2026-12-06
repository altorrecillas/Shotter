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
      rankLine: document.getElementById("rank-line"),
      xpFill: document.getElementById("xp-fill"),
    };
    this.radarCtx = this.el.radar.getContext("2d");
    this._hitT = 0;
    this._bannerT = 0;
    this._vigT = 0;
    this._killStreak = 0;
  }

  show(on) {
    this.el.hud.classList.toggle("hidden", !on || !settings.hud);
    this.el.pauseMobile.classList.toggle("hidden", !(on && isTouchDevice()));
  }

  update(dt, state) {
    // cruz de puntería: separación según spread
    const spreadPx = 4 + state.spread * 900 * (state.ads ? 0.5 : 1);
    this.el.crosshair.style.setProperty("--spread", spreadPx.toFixed(1) + "px");
    this.el.crosshair.style.opacity = state.ads ? 0.35 : 1;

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
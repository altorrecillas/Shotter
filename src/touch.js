// Controles táctiles personalizables: joystick, zona de mirada y botones arrastrables
import { settings, loadTouchLayout, saveTouchLayout } from "./settings.js";
import { sfx } from "./audio.js";

// Iconos SVG propios (24×24, trazo currentColor): nada de glifos Unicode, que
// en cada móvil salen con una fuente distinta, como emoji de colores o como
// cuadros vacíos.
const ICONS = {
  fire: '<path fill="currentColor" stroke="none" d="M12 1.6c2.3 1.7 3.4 4.4 3.4 7.2V16H8.6V8.8c0-2.8 1.1-5.5 3.4-7.2zM8.2 17.4h7.6v4.2H8.2z"/>',
  ads: '<circle cx="12" cy="12" r="7.2"/><path d="M12 1.8v5.4M12 16.8v5.4M1.8 12h5.4M16.8 12h5.4"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/>',
  reload: '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20.2 3.6v5h-5"/>',
  jump: '<path d="M12 16.5V4.5M6.5 10l5.5-5.5 5.5 5.5M5 20.5h14"/>',
  crouch: '<path d="M12 3.5v12M6.5 10l5.5 5.5 5.5-5.5M5 20.5h14"/>',
  sprint: '<circle cx="14.6" cy="4.2" r="2" fill="currentColor" stroke="none"/><path d="M13.6 7.6 11 13.2l3.4 3.2-.9 5M11 13.2l-3 3.2H4.6M12.8 9.2l4.2 2.6M12.6 8.4 8.4 9.6"/>',
  wpn: '<path d="M4 8h14M14.5 4.5 18 8l-3.5 3.5M20 16H6M9.5 12.5 6 16l3.5 3.5"/>',
  grenade: '<circle cx="11" cy="14.5" r="6.2"/><path d="M8.8 8.6V5.4h4.4v3.2M13.2 5.4h4"/><circle cx="18.6" cy="5.4" r="1.6"/>',
  melee: '<path d="M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2"/>',
};
const svg = (id) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[id]}</svg>`;

// Distribución por defecto en píxeles de referencia (pantalla de 390 px de
// alto), anclada a un borde para que el racimo de la derecha no se deforme con
// la proporción del móvil: ax = 0 izquierda, 0.5 centro, 1 derecha; dx =
// distancia horizontal al ancla hacia dentro (en el centro, con signo); dy =
// altura del centro sobre el borde inferior. Todo escala con el alto real.
const DEFAULT_BUTTONS = [
  { id: "fire",    label: "DISPARAR", ax: 1,   dx: 112,  dy: 128, size: 88, opacity: 0.85 },
  { id: "ads",     label: "APUNTAR",  ax: 1,   dx: 214,  dy: 100, size: 60, opacity: 0.8 },
  { id: "reload",  label: "RECARGAR", ax: 1,   dx: 204,  dy: 200, size: 52, opacity: 0.8 },
  { id: "jump",    label: "SALTAR",   ax: 1,   dx: 48,   dy: 212, size: 54, opacity: 0.8 },
  { id: "crouch",  label: "AGACHAR",  ax: 1,   dx: 46,   dy: 50,  size: 52, opacity: 0.8 },
  { id: "melee",   label: "CUCHILLO", ax: 1,   dx: 150,  dy: 40,  size: 48, opacity: 0.75 },
  { id: "grenade", label: "GRANADA",  ax: 1,   dx: 118,  dy: 248, size: 50, opacity: 0.75 },
  { id: "wpn",     label: "ARMA",     ax: 0.5, dx: -150, dy: 40,  size: 48, opacity: 0.75 },
  { id: "sprint",  label: "ESPRINT",  ax: 0,   dx: 196,  dy: 222, size: 50, opacity: 0.75 },
];
const JOY_DEFAULT = { ax: 0, dx: 134, dy: 126, radius: 60 };
const REF_H = 390;
// botones que se quedan encendidos (conmutadores) y cómo se lee su estado
const LATCHED = {
  ads: (i) => i.ads,
  crouch: (i) => i.crouch,
  sprint: (i) => i.sprintToggle || i.joySprint,
};

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export class TouchControls {
  constructor(container, input, camera) {
    this.container = container;
    this.input = input;
    this.camera = camera;
    this.enabled = false;
    this.editing = false;
    this.selected = null;
    this._latched = {};
    this._cook = 0;
    this.safe = { l: 0, r: 0, b: 0 };
    this.k = 1;

    this.layout = loadTouchLayout() || null;
    this.buttons = this._resolveButtons();

    this._buildDom();
    this._bindGlobal();
  }

  _resolveButtons() {
    const left = settings.lefthanded;
    const saved = this.layout?.buttons;
    const wasMirrored = !!this.layout?.mirrored;
    return DEFAULT_BUTTONS.map((def) => {
      const b = { ...def, x: 0, y: 0, hidden: false, auto: true };
      const s = saved?.find((x) => x.id === def.id);
      if (s) {
        b.size = s.size; b.opacity = s.opacity; b.hidden = s.hidden;
        if (!s.auto) {
          b.auto = false; b.x = s.x; b.y = s.y;
          // si el usuario activó/desactivó "controles zurdos", espejar las posiciones guardadas
          if (left !== wasMirrored) b.x = 1 - b.x;
        }
      }
      return b;
    });
  }

  // márgenes del notch y de las esquinas redondeadas (env(safe-area-inset-*))
  _readSafe() {
    if (!this._probe) {
      const p = document.createElement("div");
      p.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;" +
        "padding:0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
      document.body.appendChild(p);
      this._probe = p;
    }
    const cs = getComputedStyle(this._probe);
    this.safe = { l: parseFloat(cs.paddingLeft) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0 };
  }

  // posición por defecto (fracción del viewport) de un elemento anclado
  _anchored(def, w, h) {
    const k = this.k, s = this.safe;
    let x;
    if (def.ax === 1) x = w - s.r - def.dx * k;
    else if (def.ax === 0) x = s.l + def.dx * k;
    else x = w / 2 + def.dx * k;
    const y = h - s.b - def.dy * k;
    let fx = x / w;
    if (settings.lefthanded) fx = 1 - fx;
    return { x: fx, y: y / h };
  }

  _buildDom() {
    const ui = document.createElement("div");
    ui.id = "touch-ui";
    this.ui = ui;

    // zona de joystick (izquierda; derecha con controles zurdos)
    this.joyZone = document.createElement("div");
    this.joyZone.id = "joy-zone";
    ui.appendChild(this.joyZone);

    // zona de mirada: el resto de la pantalla
    this.lookZone = document.createElement("div");
    this.lookZone.id = "look-zone";
    ui.appendChild(this.lookZone);

    // base y stick del joystick: en reposo se queda como guía tenue
    this.joyBase = document.createElement("div");
    this.joyBase.id = "joy-base";
    this.joyStick = document.createElement("div");
    this.joyStick.id = "joy-stick";
    ui.appendChild(this.joyBase);
    ui.appendChild(this.joyStick);

    // botones
    this.btnEls = {};
    for (const b of this.buttons) {
      const el = document.createElement("div");
      el.className = "tbtn";
      el.id = "tb-" + b.id;
      el.setAttribute("role", "button");
      el.setAttribute("aria-label", b.label);
      el.innerHTML = svg(b.id) + `<span class="lbl">${b.label}</span>`;
      if (b.id === "grenade") {
        el.insertAdjacentHTML("beforeend", '<span class="badge" id="tb-grenade-n">2</span><span class="cook"></span>');
      }
      ui.appendChild(el);
      this.btnEls[b.id] = el;
    }

    ui.style.display = "none";
    this.container.appendChild(ui);
    this._applyLayout();
    this._bindTouchEvents();
  }

  _place(b) {
    const el = this.btnEls[b.id];
    const w = window.innerWidth, h = window.innerHeight;
    const px = b.size * this.k;
    el.style.width = el.style.height = px + "px";
    el.style.left = (b.x * w - px / 2) + "px";
    el.style.top = (b.y * h - px / 2) + "px";
  }

  _applyLayout() {
    const w = window.innerWidth, h = window.innerHeight;
    this.k = clamp(Math.min(w, h) / REF_H, 0.8, 1.45);
    this._readSafe();
    for (const b of this.buttons) {
      if (b.auto) Object.assign(b, this._anchored(b, w, h));
      const el = this.btnEls[b.id];
      this._place(b);
      el.style.opacity = this.editing ? Math.max(0.55, b.opacity) : b.opacity;
      el.style.display = b.hidden && !this.editing ? "none" : "flex";
      el.classList.toggle("off", !!b.hidden);
    }
    // zonas: el joystick ocupa el 45 % del lado de la mano izquierda
    const left = settings.lefthanded;
    const jw = w * 0.45;
    Object.assign(this.joyZone.style, { left: (left ? w - jw : 0) + "px", top: "0px", width: jw + "px", height: h + "px" });
    Object.assign(this.lookZone.style, { left: (left ? 0 : jw) + "px", top: "0px", width: w - jw + "px", height: h + "px" });
    this.joyRadius = JOY_DEFAULT.radius * this.k;
    const jp = this._anchored(JOY_DEFAULT, w, h);
    this.joyHome = { x: jp.x * w, y: jp.y * h };
    if (this.joyPointer == null) this._restJoy();
  }

  // joystick en reposo: guía tenue en su sitio (fijo o flotante)
  _restJoy() {
    this._placeJoy(this.joyHome.x, this.joyHome.y);
    this.joyBase.classList.add("idle");
    this.joyStick.classList.add("idle");
  }

  _placeJoy(cx, cy) {
    const r = this.joyRadius;
    this.joyBase.style.width = this.joyBase.style.height = r * 2 + "px";
    this.joyBase.style.left = cx - r + "px";
    this.joyBase.style.top = cy - r + "px";
    this._stickAt(cx, cy);
  }

  _stickAt(cx, cy) {
    const s = this.joyRadius * 0.42;
    this.joyStick.style.width = this.joyStick.style.height = s * 2 + "px";
    this.joyStick.style.left = cx - s + "px";
    this.joyStick.style.top = cy - s + "px";
  }

  _bindTouchEvents() {
    // ---- Joystick ----
    this.joyPointer = null;
    let joyOrigin = { x: 0, y: 0 };

    const onJoyDown = (e) => {
      if (this.joyPointer !== null || !this.enabled || this.editing) return;
      this.joyPointer = e.pointerId;
      joyOrigin = settings.fixedjoy ? { ...this.joyHome } : { x: e.clientX, y: e.clientY };
      this._placeJoy(joyOrigin.x, joyOrigin.y);
      this.joyBase.classList.remove("idle");
      this.joyStick.classList.remove("idle");
      e.preventDefault();
    };
    const onJoyMove = (e) => {
      if (e.pointerId !== this.joyPointer) return;
      const r = this.joyRadius;
      let dx = e.clientX - joyOrigin.x;
      let dy = e.clientY - joyOrigin.y;
      const len = Math.hypot(dx, dy);
      if (len > r) { dx = (dx / len) * r; dy = (dy / len) * r; }
      this._stickAt(joyOrigin.x + dx, joyOrigin.y + dy);
      const dead = 0.14;
      let nx = dx / r, ny = dy / r;
      const mag = Math.hypot(nx, ny);
      if (mag < dead) { nx = ny = 0; }
      else {
        const k = (mag - dead) / (1 - dead) / mag;
        nx *= k; ny *= k;
      }
      this.input.touchMoveX = nx;
      this.input.touchMoveY = -ny;
      // esprint automático al empujar a fondo hacia delante
      this.input.joySprint = ny < -0.93;
      e.preventDefault();
    };
    const onJoyUp = (e) => {
      if (e.pointerId !== this.joyPointer) return;
      this.joyPointer = null;
      this.input.touchMoveX = 0;
      this.input.touchMoveY = 0;
      this.input.joySprint = false;
      this._restJoy();
      e.preventDefault();
    };

    this.joyZone.addEventListener("pointerdown", onJoyDown);
    window.addEventListener("pointermove", onJoyMove, { passive: false });
    window.addEventListener("pointerup", onJoyUp);
    window.addEventListener("pointercancel", onJoyUp);

    // ---- Mirada ----
    let lookPointer = null;
    let lastLook = { x: 0, y: 0 };
    this.lookZone.addEventListener("pointerdown", (e) => {
      if (lookPointer !== null || !this.enabled || this.editing) return;
      lookPointer = e.pointerId;
      lastLook = { x: e.clientX, y: e.clientY };
      e.preventDefault();
    });
    window.addEventListener("pointermove", (e) => {
      if (e.pointerId !== lookPointer) return;
      const dx = e.clientX - lastLook.x;
      const dy = e.clientY - lastLook.y;
      lastLook = { x: e.clientX, y: e.clientY };
      // el bucle aplica la sensibilidad general (sens); aquí entra la táctil
      const ts = settings.tsens / Math.max(1, settings.sens);
      this.input.lookDX += dx * ts;
      this.input.lookDY += dy * ts;
    }, { passive: true });
    const lookUp = (e) => { if (e.pointerId === lookPointer) lookPointer = null; };
    window.addEventListener("pointerup", lookUp);
    window.addEventListener("pointercancel", lookUp);

    // ---- Botones ----
    const bind = (id) => {
      const el = this.btnEls[id];
      const down = (e) => {
        if (!this.enabled || this.editing) return;
        e.preventDefault(); e.stopPropagation();
        el.setPointerCapture?.(e.pointerId);
        el.classList.add("active");
        this._press(id, true);
      };
      const up = () => {
        el.classList.remove("active");
        this._press(id, false);
      };
      el.addEventListener("pointerdown", down);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
      el.addEventListener("lostpointercapture", up);
    };
    for (const b of this.buttons) bind(b.id);
  }

  _press(id, down) {
    const i = this.input;
    switch (id) {
      case "fire": i.fire = down; break;
      case "ads": if (down) { i.ads = !i.ads; sfx.click(); } break;
      case "jump": if (down) i.jump = true; break;
      case "reload": if (down) i.reload = true; break;
      case "crouch": if (down) i.crouch = !i.crouch; break;
      case "sprint": if (down) i.sprintToggle = !i.sprintToggle; break;
      case "wpn": if (down) i.wpnSwitch = true; break;
      case "grenade": if (down) i.grenade = true; break;
      case "melee": if (down) i.melee = true; break;
    }
  }

  // cada fotograma: enciende los conmutadores (apuntar, agachado, esprint)
  // según el estado real, que también cambian el teclado y el propio juego
  sync() {
    if (!this.enabled) return;
    for (const id in LATCHED) {
      const on = !!LATCHED[id](this.input);
      if (this._latched[id] !== on) {
        this._latched[id] = on;
        this.btnEls[id].classList.toggle("on", on);
      }
    }
  }

  // anillo de mecha mientras se cocina la granada (0..1)
  setCook(f) {
    f = Math.round(clamp(f, 0, 1) * 50) / 50;
    if (f === this._cook) return;
    this._cook = f;
    const el = this.btnEls.grenade;
    el.style.setProperty("--cook", f);
    el.classList.toggle("cooking", f > 0);
  }

  // ---------------- Editor de layout ----------------
  enterEdit() {
    this.editing = true;
    this.enabled = false;
    this.ui.style.display = "";
    document.body.classList.add("editing-touch", "touch-on");
    this._applyLayout();
    this._bindEditor();
  }

  exitEdit() {
    this.editing = false;
    this._select(null);
    document.body.classList.remove("editing-touch");
    this._applyLayout();
    // del editor se vuelve al menú: los controles no se quedan encima
    this.ui.style.display = this.enabled ? "" : "none";
  }

  _select(b) {
    for (const id in this.btnEls) this.btnEls[id].classList.remove("selected");
    this.selected = b;
    if (b) {
      this.btnEls[b.id].classList.add("selected");
      document.getElementById("touch-editor-panel").classList.remove("hidden");
      document.getElementById("edit-size").value = b.size;
      document.getElementById("edit-opacity").value = Math.round(b.opacity * 100);
      document.getElementById("edit-hide").textContent = b.hidden ? "MOSTRAR" : "OCULTAR";
    } else {
      document.getElementById("touch-editor-panel").classList.add("hidden");
    }
  }

  _bindEditor() {
    if (this._editorBound) return;
    this._editorBound = true;
    let dragBtn = null, dragOff = { x: 0, y: 0 }, moved = false;

    for (const id in this.btnEls) {
      const el = this.btnEls[id];
      el.addEventListener("pointerdown", (e) => {
        if (!this.editing) return;
        e.preventDefault(); e.stopPropagation();
        el.setPointerCapture?.(e.pointerId);
        // se busca en cada toque: restablecer o cambiar a zurdo crea objetos nuevos
        dragBtn = this.buttons.find((x) => x.id === id);
        moved = false;
        const r = el.getBoundingClientRect();
        dragOff = { x: e.clientX - (r.left + r.width / 2), y: e.clientY - (r.top + r.height / 2) };
      });
    }
    window.addEventListener("pointermove", (e) => {
      if (!dragBtn || !this.editing) return;
      moved = true;
      const w = window.innerWidth, h = window.innerHeight;
      dragBtn.x = clamp((e.clientX - dragOff.x) / w, 0.02, 0.98);
      dragBtn.y = clamp((e.clientY - dragOff.y) / h, 0.02, 0.98);
      dragBtn.auto = false;
      this._place(dragBtn);
    });
    window.addEventListener("pointerup", () => {
      if (!dragBtn || !this.editing) return;
      if (!moved) this._select(dragBtn === this.selected ? null : dragBtn);
      dragBtn = null;
    });

    document.getElementById("edit-size").addEventListener("input", (e) => {
      if (!this.selected) return;
      this.selected.size = +e.target.value;
      this._place(this.selected);
    });
    document.getElementById("edit-opacity").addEventListener("input", (e) => {
      if (!this.selected) return;
      this.selected.opacity = +e.target.value / 100;
      this.btnEls[this.selected.id].style.opacity = Math.max(0.55, this.selected.opacity);
    });
    document.getElementById("edit-hide").addEventListener("click", () => {
      if (!this.selected) return;
      this.selected.hidden = !this.selected.hidden;
      this._select(null);
      this._applyLayout();
    });
    document.getElementById("edit-deselect").addEventListener("click", () => this._select(null));
    document.getElementById("touch-editor-reset").addEventListener("click", () => {
      sfx.click();
      this._select(null);
      this.resetLayout();
    });
  }

  save() {
    this.layout = {
      v: 2,
      mirrored: settings.lefthanded,
      buttons: this.buttons.map(({ id, auto, x, y, size, opacity, hidden }) => ({ id, auto, x, y, size, opacity, hidden })),
    };
    saveTouchLayout(this.layout);
  }

  resetLayout() {
    this.layout = null;
    saveTouchLayout(null);
    this.buttons = this._resolveButtons();
    this._applyLayout();
  }

  // corta toda entrada táctil en curso (al pausar, perder foco, etc.)
  resetAll() {
    this.joyPointer = null;
    const i = this.input;
    i.touchMoveX = 0; i.touchMoveY = 0;
    i.joySprint = false;
    i.fire = false;
    for (const id in this.btnEls) this.btnEls[id].classList.remove("active");
    this.setCook(0);
    this._restJoy();
  }

  setEnabled(on) {
    this.enabled = on && !this.editing;
    this.ui.style.display = on || this.editing ? "" : "none";
    // touch-on: HUD en disposición táctil (se queda también en pausa y en el
    // editor); touch-play: solo con la partida en marcha (aviso de girar)
    if (on) document.body.classList.add("touch-on");
    document.body.classList.toggle("touch-play", !!on);
    if (!on) {
      this.resetAll();
      this.input.moveX = 0; this.input.moveY = 0;
    } else {
      this._applyLayout();
    }
  }

  refreshLayout() {
    this.buttons = this._resolveButtons();
    this._applyLayout();
  }

  _bindGlobal() {
    window.addEventListener("resize", () => this._applyLayout());
    window.addEventListener("orientationchange", () => setTimeout(() => this._applyLayout(), 250));
  }
}

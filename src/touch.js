// Controles táctiles personalizables: joystick, zona de mirada y botones arrastrables
import { settings, loadTouchLayout, saveTouchLayout } from "./settings.js";
import { sfx } from "./audio.js";

// Posiciones por defecto como fracción del viewport (centro del botón), mano derecha
const DEFAULT_BUTTONS = [
  { id: "fire",   label: "DISPARAR",  ico: "◎", x: 0.875, y: 0.66, size: 96, opacity: 0.8, hidden: false },
  { id: "ads",    label: "APUNTAR",   ico: "⊕", x: 0.72,  y: 0.78, size: 62, opacity: 0.7, hidden: false },
  { id: "jump",   label: "SALTAR",    ico: "⤒", x: 0.9,   y: 0.44, size: 58, opacity: 0.7, hidden: false },
  { id: "reload", label: "RECARGA",   ico: "↻", x: 0.735, y: 0.55, size: 56, opacity: 0.7, hidden: false },
  { id: "crouch", label: "AGACHAR",   ico: "▼", x: 0.615, y: 0.87, size: 56, opacity: 0.7, hidden: false },
  { id: "sprint", label: "ESPRINT",   ico: "»", x: 0.295, y: 0.87, size: 56, opacity: 0.7, hidden: false },
  { id: "wpn",    label: "ARMA",      ico: "⭦", x: 0.6,   y: 0.62, size: 52, opacity: 0.65, hidden: false },
  { id: "grenade",label: "GRENA",     ico: "◉", x: 0.615, y: 0.44, size: 52, opacity: 0.65, hidden: false },
  { id: "melee",  label: "CUCHILLO",  ico: "⚔", x: 0.79,  y: 0.47, size: 52, opacity: 0.65, hidden: false },
];

const JOY_DEFAULT = { x: 0.16, y: 0.7, radius: 62 };

export class TouchControls {
  constructor(container, input, camera) {
    this.container = container;
    this.input = input;
    this.camera = camera;
    this.enabled = false;
    this.editing = false;
    this.selected = null;

    this.layout = loadTouchLayout() || null;
    this.buttons = this._resolveButtons();
    this.joy = this.layout?.joy ? { ...this.layout.joy } : { ...JOY_DEFAULT };

    this._buildDom();
    this._bindGlobal();
  }

  _resolveButtons() {
    const left = settings.lefthanded;
    const saved = this.layout?.buttons;
    const wasMirrored = !!this.layout?.mirrored;
    return DEFAULT_BUTTONS.map((def) => {
      let b;
      if (saved) {
        const s = saved.find((x) => x.id === def.id);
        b = s ? { ...def, ...s } : { ...def };
        // si el usuario activó/desactivó "controles zurdos", espejar las posiciones guardadas
        if (left !== wasMirrored) b.x = 1 - b.x;
      } else {
        b = { ...def };
        if (left) b.x = 1 - b.x;
      }
      return b;
    });
  }

  _buildDom() {
    const ui = document.createElement("div");
    ui.id = "touch-ui";
    this.ui = ui;

    // zona de joystick (semifondo invisible a la izquierda)
    this.joyZone = document.createElement("div");
    this.joyZone.id = "joy-zone";
    ui.appendChild(this.joyZone);

    // zona de mirada (derecha)
    this.lookZone = document.createElement("div");
    this.lookZone.id = "look-zone";
    ui.appendChild(this.lookZone);

    // base y stick del joystick
    this.joyBase = document.createElement("div");
    this.joyBase.id = "joy-base";
    this.joyStick = document.createElement("div");
    this.joyStick.id = "joy-stick";
    this.joyBase.style.display = "none";
    this.joyStick.style.display = "none";
    ui.appendChild(this.joyBase);
    ui.appendChild(this.joyStick);

    // botones
    this.btnEls = {};
    for (const b of this.buttons) {
      const el = document.createElement("div");
      el.className = "tbtn";
      el.id = "tb-" + b.id;
      el.innerHTML = `<span class="ico">${b.ico}</span><span>${b.label}</span>`;
      ui.appendChild(el);
      this.btnEls[b.id] = el;
    }

    ui.style.display = "none";
    this.container.appendChild(ui);
    this._applyLayout();
    this._bindTouchEvents();
  }

  _applyLayout() {
    const w = window.innerWidth, h = window.innerHeight;
    for (const b of this.buttons) {
      const el = this.btnEls[b.id];
      el.style.width = el.style.height = b.size + "px";
      el.style.left = (b.x * w - b.size / 2) + "px";
      el.style.top = (b.y * h - b.size / 2) + "px";
      el.style.opacity = b.opacity;
      el.style.display = b.hidden && !this.editing ? "none" : "flex";
      el.style.fontSize = Math.max(9, b.size * 0.14) + "px";
    }
    // zona de joystick
    if (settings.fixedjoy) {
      const r = this.joy.radius;
      this.joyZone.style.left = "0px";
      this.joyZone.style.top = "0px";
      this.joyZone.style.width = w * 0.45 + "px";
      this.joyZone.style.height = h + "px";
      this._placeJoyFixed(this.joy.x * w, this.joy.y * h);
    } else {
      this.joyZone.style.left = "0px";
      this.joyZone.style.top = "0px";
      this.joyZone.style.width = w * 0.45 + "px";
      this.joyZone.style.height = h + "px";
    }
    // zona de mirada: el resto
    this.lookZone.style.left = w * 0.45 + "px";
    this.lookZone.style.top = "0px";
    this.lookZone.style.width = w * 0.55 + "px";
    this.lookZone.style.height = h + "px";
  }

  _placeJoyFixed(cx, cy) {
    const r = this.joy.radius;
    this.joyBase.style.display = "block";
    this.joyStick.style.display = "block";
    this.joyBase.style.width = this.joyBase.style.height = r * 2 + "px";
    this.joyBase.style.left = cx - r + "px";
    this.joyBase.style.top = cy - r + "px";
    this._stickAt(cx, cy);
  }

  _stickAt(cx, cy) {
    const s = this.joy.radius * 0.44;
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
      const w = window.innerWidth, h = window.innerHeight;
      if (settings.fixedjoy) {
        joyOrigin = { x: this.joy.x * w, y: this.joy.y * h };
      } else {
        joyOrigin = { x: e.clientX, y: e.clientY };
      }
      this._placeJoyFixed(joyOrigin.x, joyOrigin.y);
      this.joyBase.style.opacity = "1";
      e.preventDefault();
    };
    const onJoyMove = (e) => {
      if (e.pointerId !== this.joyPointer) return;
      const r = this.joy.radius;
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
      this.joyBase.style.display = settings.fixedjoy ? "block" : "none";
      this.joyStick.style.display = settings.fixedjoy ? "block" : "none";
      if (settings.fixedjoy) this._placeJoyFixed(this.joy.x * window.innerWidth, this.joy.y * window.innerHeight);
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
      this.input.lookDX += dx;
      this.input.lookDY += dy;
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
      const up = (e) => {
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

  // ---------------- Editor de layout ----------------
  enterEdit() {
    this.editing = true;
    this.enabled = false;
    this.ui.style.display = "";
    document.body.classList.add("editing-touch");
    for (const b of this.buttons) {
      const el = this.btnEls[b.id];
      el.style.display = "flex";
      el.style.opacity = Math.max(0.5, b.opacity);
    }
    this._bindEditor();
  }

  exitEdit() {
    this.editing = false;
    this._select(null);
    document.body.classList.remove("editing-touch");
    this._applyLayout();
  }

  _select(b) {
    for (const id in this.btnEls) this.btnEls[id].classList.remove("selected");
    this.selected = b;
    if (b) {
      this.btnEls[b.id].classList.add("selected");
      document.getElementById("touch-editor-panel").classList.remove("hidden");
      document.getElementById("edit-size").value = b.size;
      document.getElementById("edit-opacity").value = Math.round(b.opacity * 100);
    } else {
      document.getElementById("touch-editor-panel").classList.add("hidden");
    }
  }

  _bindEditor() {
    if (this._editorBound) return;
    this._editorBound = true;
    let dragBtn = null, dragOff = { x: 0, y: 0 }, moved = false;

    for (const b of this.buttons) {
      const el = this.btnEls[b.id];
      el.addEventListener("pointerdown", (e) => {
        if (!this.editing) return;
        e.preventDefault(); e.stopPropagation();
        el.setPointerCapture?.(e.pointerId);
        dragBtn = b;
        moved = false;
        const r = el.getBoundingClientRect();
        dragOff = { x: e.clientX - (r.left + r.width / 2), y: e.clientY - (r.top + r.height / 2) };
      });
    }
    window.addEventListener("pointermove", (e) => {
      if (!dragBtn || !this.editing) return;
      moved = true;
      const w = window.innerWidth, h = window.innerHeight;
      const x = THREE_clamp((e.clientX - dragOff.x) / w, 0.02, 0.98);
      const y = THREE_clamp((e.clientY - dragOff.y) / h, 0.02, 0.98);
      dragBtn.x = x; dragBtn.y = y;
      const el = this.btnEls[dragBtn.id];
      el.style.left = (x * w - dragBtn.size / 2) + "px";
      el.style.top = (y * h - dragBtn.size / 2) + "px";
    });
    window.addEventListener("pointerup", (e) => {
      if (!dragBtn || !this.editing) return;
      if (!moved) this._select(dragBtn === this.selected ? null : dragBtn);
      dragBtn = null;
    });

    document.getElementById("edit-size").addEventListener("input", (e) => {
      if (!this.selected) return;
      this.selected.size = +e.target.value;
      const el = this.btnEls[this.selected.id];
      el.style.width = el.style.height = this.selected.size + "px";
      const w = window.innerWidth, h = window.innerHeight;
      el.style.left = (this.selected.x * w - this.selected.size / 2) + "px";
      el.style.top = (this.selected.y * h - this.selected.size / 2) + "px";
      el.style.fontSize = Math.max(9, this.selected.size * 0.14) + "px";
    });
    document.getElementById("edit-opacity").addEventListener("input", (e) => {
      if (!this.selected) return;
      this.selected.opacity = +e.target.value / 100;
      this.btnEls[this.selected.id].style.opacity = this.selected.opacity;
    });
    document.getElementById("edit-hide").addEventListener("click", () => {
      if (!this.selected) return;
      this.selected.hidden = true;
      this._select(null);
      this._applyLayout();
    });
    document.getElementById("edit-deselect").addEventListener("click", () => this._select(null));
  }

  save() {
    this.layout = {
      mirrored: settings.lefthanded,
      joy: { ...this.joy },
      buttons: this.buttons.map(({ id, x, y, size, opacity, hidden }) => ({ id, x, y, size, opacity, hidden })),
    };
    saveTouchLayout(this.layout);
  }

  resetLayout() {
    this.layout = null;
    saveTouchLayout(null);
    try { localStorage.removeItem("shotter_touch_v1"); } catch { /* ignorar */ }
    this.buttons = this._resolveButtons();
    for (const b of this.buttons) {
      const el = this.btnEls[b.id];
      el.style.display = "flex";
    }
    this._applyLayout();
  }

  // corta toda entrada táctil en curso (al pausar, perder foco, etc.)
  resetAll() {
    this.joyPointer = null;
    const i = this.input;
    i.touchMoveX = 0; i.touchMoveY = 0;
    i.joySprint = false;
    i.fire = false;
    this.joyBase.style.display = settings.fixedjoy && this.enabled ? "block" : "none";
    this.joyStick.style.display = settings.fixedjoy && this.enabled ? "block" : "none";
    if (settings.fixedjoy && this.enabled) {
      this._placeJoyFixed(this.joy.x * window.innerWidth, this.joy.y * window.innerHeight);
    }
  }

  setEnabled(on) {
    this.enabled = on && !this.editing;
    this.ui.style.display = on || this.editing ? "" : "none";
    if (!on) {
      this.resetAll();
      this.input.moveX = 0; this.input.moveY = 0;
    } else if (settings.fixedjoy) {
      this._placeJoyFixed(this.joy.x * window.innerWidth, this.joy.y * window.innerHeight);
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

function THREE_clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
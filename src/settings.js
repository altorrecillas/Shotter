// Ajustes persistentes + perfiles de calidad
// Versión del juego: se muestra en la esquina del panel de AJUSTES.
// Súbelo en cada tanda de cambios.
export const VERSION = "1.75";
const LS_KEY = "shotter_settings_v1";
const LS_TOUCH = "shotter_touch_v1";

export const isMobile = (() => {
  const ua = navigator.userAgent || "";
  const touch = (navigator.maxTouchPoints || 0) > 0 && ("ontouchstart" in window || navigator.maxTouchPoints > 0);
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (touch && Math.min(screen.width, screen.height) < 900);
})();

const DEFAULTS = {
  quality: "auto",          // auto | low | medium | high | extreme
  difficulty: "facil",      // facil | normal | dificil
  scale: 100,               // % resolución
  sens: 100,                // % sensibilidad ratón/teclado
  tsens: 100,               // % sensibilidad táctil
  fov: 75,                  // campo de visión base (grados)
  inverty: false,
  aimassist: true,
  lefthanded: false,
  fixedjoy: false,
  vol: 70,
  hud: true,
  shake: 100,               // % sacudida de cámara (accesibilidad)
  skin: "std",               // skin de armas (se desbloquea por rango)
};

export let settings = { ...DEFAULTS };

export function loadSettings() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) settings = { ...DEFAULTS, ...JSON.parse(raw) };
  } catch { /* almacenamiento no disponible */ }
  return settings;
}

export function saveSettings() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(settings)); } catch { /* ignorar */ }
}

export function loadTouchLayout() {
  try {
    const raw = localStorage.getItem(LS_TOUCH);
    if (raw) return JSON.parse(raw);
  } catch { /* ignorar */ }
  return null;
}

export function saveTouchLayout(layout) {
  try { localStorage.setItem(LS_TOUCH, JSON.stringify(layout)); } catch { /* ignorar */ }
}

// Perfiles de calidad. `pixelRatio` se multiplica por el devicePixelRatio y por `scale`.
export const QUALITY_PRESETS = {
  low:     { pixelRatio: 0.75, shadows: false, shadowSize: 1024, bloom: false, fogNear: 30, fogFar: 130, enemiesCap: 10, particles: 0.5, antialias: false },
  medium:  { pixelRatio: 1.0,  shadows: true,  shadowSize: 1024, bloom: false, fogNear: 40, fogFar: 190, enemiesCap: 14, particles: 0.75, antialias: false },
  high:    { pixelRatio: 1.5,  shadows: true,  shadowSize: 2048, bloom: true,  fogNear: 55, fogFar: 260, enemiesCap: 18, particles: 1.0, antialias: true },
  extreme: { pixelRatio: 2.0,  shadows: true,  shadowSize: 4096, bloom: true,  fogNear: 70, fogFar: 340, enemiesCap: 24, particles: 1.0, antialias: true },
};

export function pickAutoQuality() {
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 4;
  if (isMobile) {
    // Dispositivos móviles: media por defecto, alta si parece potente
    return (cores >= 8 && mem >= 6) ? "high" : "medium";
  }
  if (cores >= 8) return "high";
  return "medium";
}

export function resolveQuality() {
  const q = settings.quality === "auto" ? pickAutoQuality() : settings.quality;
  return { name: q, ...QUALITY_PRESETS[q] };
}

// Multiplicadores por dificultad. Fácil recarga antes, los bots fallan más
// y golpean más flojo; Difícil aprieta todo y paga más puntos.
export const DIFFICULTY = {
  facil:   { dmg: 0.55, acc: 0.70, speed: 0.82, waveSize: 0.65, regenDelay: 3.0, regenRate: 40, score: 0.75, fireDelay: 1.5 },
  normal:  { dmg: 1.0,  acc: 1.0,  speed: 1.0,  waveSize: 1.0,  regenDelay: 4.5, regenRate: 28, score: 1.0,  fireDelay: 1.0 },
  dificil: { dmg: 1.45, acc: 1.18, speed: 1.12, waveSize: 1.4,  regenDelay: 6.5, regenRate: 20, score: 1.4,  fireDelay: 0.75 },
};

export function resolveDifficulty() {
  return DIFFICULTY[settings.difficulty] || DIFFICULTY.normal;
}
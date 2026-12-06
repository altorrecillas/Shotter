// Carrera persistente del jugador: XP, rangos y estadísticas de por vida.
// Se guarda en localStorage y sobrevive entre partidas.
const LS_KEY = "shotter_career_v1";

// Umbrales de XP por rango (acumulados). Subir de rango debe sentirse ganado.
export const RANKS = [
  { name: "RECLUTA", xp: 0 },
  { name: "SOLDADO", xp: 400 },
  { name: "CABO", xp: 1000 },
  { name: "SARGENTO", xp: 2000 },
  { name: "TENIENTE", xp: 3500 },
  { name: "CAPITÁN", xp: 5500 },
  { name: "MAYOR", xp: 8000 },
  { name: "CORONEL", xp: 11500 },
  { name: "GENERAL", xp: 16000 },
  { name: "LEYENDA", xp: 22000 },
];

const DEFAULTS = {
  xp: 0,
  kills: 0,
  headshots: 0,
  elites: 0,
  bosses: 0,
  games: 0,
  bestWave: 0,
  bestScore: 0,
};

export function loadCareer() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch { /* perfil corrupto: empezar de cero */ }
  return { ...DEFAULTS };
}

export function saveCareer(c) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(c)); } catch { /* modo privado */ }
}

// Info del rango a partir del XP total
export function rankInfo(xp) {
  let i = 0;
  while (i < RANKS.length - 1 && xp >= RANKS[i + 1].xp) i++;
  const cur = RANKS[i];
  const next = RANKS[i + 1] || null;
  const into = xp - cur.xp;
  const need = next ? next.xp - cur.xp : 1;
  return {
    index: i,
    name: cur.name,
    next: next ? next.name : null,
    pct: next ? Math.min(1, into / need) : 1,
    into, need,
    toNext: next ? next.xp - xp : 0,
  };
}

// XP de una baja: la puntería y la valentía pagan más
export function xpForKill({ headshot = false, elite = false, streak = 0 } = {}) {
  let xp = 100;
  if (headshot) xp += 60;
  if (streak >= 3) xp += Math.min(100, streak * 10);
  if (elite) xp *= 2;
  return Math.round(xp);
}

// Skins de armas: recompensa visible al subir de rango (rank = índice en RANKS)
export const SKINS = [
  { id: "std",     name: "Standard",     rank: 0, tint: null },
  { id: "desert",  name: "Desierto",     rank: 2, tint: 0xc8a870, k: 0.5 },
  { id: "urban",   name: "Lobo urbano",  rank: 4, tint: 0x93a2b5, k: 0.55 },
  { id: "crimson", name: "Carmesí",      rank: 6, tint: 0xc03028, k: 0.6 },
  { id: "gold",    name: "Oro",          rank: 8, tint: 0xffc848, k: 0.75 },
];

// Bono por superar una oleada
export function xpForWave(wave) {
  return 120 + wave * 30;
}
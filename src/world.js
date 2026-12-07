// Mundo: arena procedural urbano-desértica, versión detallada (parte 1: texturas, luces, suelo, edificios)
import * as THREE from "three";
import { sfx } from "./audio.js";
import { SUN_DIR } from "./sky.js";

export const SHADOW_HALF = 62; // semiancho del encuadre de sombras del sol (m)
import { disposeTree } from "./fx.js";
import { applyWeathering, setWeatherQuality } from "./weathering.js";

// ---------- utilidades de textura procedural ----------
function canvasTexture(size, draw, repeat = 1) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function noiseOn(g, s, alpha, dark, light, density = 0.35) {
  for (let i = 0; i < s * s * density; i++) {
    const v = Math.floor(dark + Math.random() * (light - dark));
    g.fillStyle = `rgba(${v},${v},${v},${alpha})`;
    g.fillRect(Math.random() * s, Math.random() * s, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
}

// mapa de normales a partir de un lienzo de alturas (relieve procedural)
function normalFromHeight(heightCanvas, strength = 2.0) {
  const s = heightCanvas.width;
  const src = heightCanvas.getContext("2d").getImageData(0, 0, s, s).data;
  const out = document.createElement("canvas");
  out.width = out.height = s;
  const og = out.getContext("2d");
  const img = og.createImageData(s, s);
  const h = (x, y) => src[(((y + s) % s) * s + ((x + s) % s)) * 4] / 255;
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const dx = (h(x + 1, y) - h(x - 1, y)) * strength;
      const dy = (h(x, y + 1) - h(x, y - 1)) * strength;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const i = (y * s + x) * 4;
      img.data[i] = (-dx * inv * 0.5 + 0.5) * 255;
      img.data[i + 1] = (dy * inv * 0.5 + 0.5) * 255;
      img.data[i + 2] = (inv * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  og.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(out); // espacio lineal: correcto para normales
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

// relieve del asfalto: grano + grietas sin líneas de juntas
function makeRoadNormal() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = "#808080";
  g.fillRect(0, 0, 256, 256);
  noiseOn(g, 256, 0.5, 40, 220, 0.8);
  g.strokeStyle = "rgba(20,20,20,0.8)";
  g.lineWidth = 2;
  for (let i = 0; i < 12; i++) {
    g.beginPath();
    let x = Math.random() * 256, y = Math.random() * 256;
    g.moveTo(x, y);
    for (let j = 0; j < 4; j++) { x += (Math.random() - 0.5) * 60; y += (Math.random() - 0.5) * 60; g.lineTo(x, y); }
    g.stroke();
  }
  return c;
}

// relieve de la acera: juntas de las losas (mismo patrón que la textura)
function makeSidewalkNormal() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = "#8c8c8c";
  g.fillRect(0, 0, 256, 256);
  noiseOn(g, 256, 0.35, 90, 180, 0.5);
  g.strokeStyle = "rgba(10,10,10,0.9)";
  g.lineWidth = 3;
  for (let i = 0; i <= 4; i++) {
    g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64, 256); g.stroke();
    g.beginPath(); g.moveTo(0, i * 64); g.lineTo(256, i * 64); g.stroke();
  }
  return c;
}

function makeGroundTexture() {
  return canvasTexture(1024, (g, s) => {
    g.fillStyle = "#93815c";
    g.fillRect(0, 0, s, s);
    const tints = ["125,108,76", "158,140,104", "138,124,92", "112,98,70", "170,152,112", "104,92,66"];
    for (let i = 0; i < 160; i++) {
      const x = Math.random() * s, y = Math.random() * s, r = 14 + Math.random() * 110;
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      const c = tints[Math.floor(Math.random() * tints.length)];
      grad.addColorStop(0, `rgba(${c},${0.15 + Math.random() * 0.2})`);
      grad.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = grad;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    noiseOn(g, s, 0.05, 50, 210, 0.5);
    // grietas finas
    g.strokeStyle = "rgba(58,48,32,0.32)";
    g.lineWidth = 1;
    for (let i = 0; i < 70; i++) {
      g.beginPath();
      let x = Math.random() * s, y = Math.random() * s;
      g.moveTo(x, y);
      for (let j = 0; j < 6; j++) { x += (Math.random() - 0.5) * 46; y += (Math.random() - 0.5) * 46; g.lineTo(x, y); }
      g.stroke();
    }
    // gravilla clara
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `rgba(${200 + Math.random() * 40},${190 + Math.random() * 30},${160 + Math.random() * 30},${0.12 + Math.random() * 0.2})`;
      g.fillRect(Math.random() * s, Math.random() * s, 1.5, 1.5);
    }
  }, 22);
}

function makeGroundRoughness() {
  return canvasTexture(512, (g, s) => {
    g.fillStyle = "#e8e8e8";
    g.fillRect(0, 0, s, s);
    noiseOn(g, s, 0.25, 120, 255, 0.5);
  }, 22);
}

function makeRoadTexture() {
  return canvasTexture(512, (g, s) => {
    g.fillStyle = "#3a3d42";
    g.fillRect(0, 0, s, s);
    // parches de asfalto reparado
    for (let i = 0; i < 26; i++) {
      g.fillStyle = `rgba(${30 + Math.random() * 40},${30 + Math.random() * 40},${34 + Math.random() * 40},${0.25 + Math.random() * 0.3})`;
      g.fillRect(Math.random() * s, Math.random() * s, 30 + Math.random() * 120, 20 + Math.random() * 90);
    }
    noiseOn(g, s, 0.09, 15, 130, 0.6);
    // grietas
    g.strokeStyle = "rgba(15,15,18,0.5)";
    g.lineWidth = 1.4;
    for (let i = 0; i < 18; i++) {
      g.beginPath();
      let x = Math.random() * s, y = Math.random() * s;
      g.moveTo(x, y);
      for (let j = 0; j < 5; j++) { x += (Math.random() - 0.5) * 70; y += (Math.random() - 0.5) * 70; g.lineTo(x, y); }
      g.stroke();
    }
    // línea central discontinua
    g.fillStyle = "rgba(214,196,110,0.75)";
    for (let x = 10; x < s; x += 74) g.fillRect(x, s / 2 - 3, 40, 6);
    // bordes
    g.fillStyle = "rgba(200,200,195,0.35)";
    g.fillRect(0, 8, s, 4);
    g.fillRect(0, s - 12, s, 4);
  }, 1);
}

function makeSidewalkTexture() {
  return canvasTexture(256, (g, s) => {
    g.fillStyle = "#9b968a";
    g.fillRect(0, 0, s, s);
    noiseOn(g, s, 0.07, 90, 200, 0.5);
    // juntas de las losas
    g.strokeStyle = "rgba(60,58,52,0.55)";
    g.lineWidth = 2;
    for (let i = 0; i <= 4; i++) {
      g.beginPath(); g.moveTo(i * s / 4, 0); g.lineTo(i * s / 4, s); g.stroke();
      g.beginPath(); g.moveTo(0, i * s / 4); g.lineTo(s, i * s / 4); g.stroke();
    }
    // manchas de aceite
    for (let i = 0; i < 8; i++) {
      g.fillStyle = `rgba(40,38,34,${0.1 + Math.random() * 0.15})`;
      g.beginPath();
      g.ellipse(Math.random() * s, Math.random() * s, 8 + Math.random() * 22, 6 + Math.random() * 14, Math.random() * 3, 0, Math.PI * 2);
      g.fill();
    }
  }, 1);
}

// relieve de estuco para fachadas: grano fino con manchas
function makeFacadeNormal() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = "#808080";
  g.fillRect(0, 0, 256, 256);
  noiseOn(g, 256, 0.45, 70, 190, 0.9);
  for (let i = 0; i < 30; i++) {
    g.fillStyle = `rgba(${Math.random() > 0.5 ? "200,200,200" : "60,60,60"},0.12)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 8 + Math.random() * 30, 8 + Math.random() * 30);
  }
  return c;
}

// relieve del suelo de tierra
function makeGroundNormal() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = "#808080";
  g.fillRect(0, 0, 256, 256);
  noiseOn(g, 256, 0.5, 60, 200, 0.9);
  for (let i = 0; i < 40; i++) {  // piedritas
    g.fillStyle = "rgba(230,230,230,0.35)";
    g.beginPath();
    g.arc(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 2.5, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}

function makeFacadeTexture(base, opts = {}) {
  // dos lienzos a la vez: el de color y uno emissive con las ventanas
  // encendidas (se activan de noche con emissiveIntensity)
  const ec = document.createElement("canvas");
  ec.width = ec.height = 512;
  const g2 = ec.getContext("2d");
  g2.fillStyle = "#000";
  g2.fillRect(0, 0, 512, 512);

  const tex = canvasTexture(512, (g, s) => {
    g.fillStyle = base;
    g.fillRect(0, 0, s, s);
    // vary tonal patches
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(${Math.random() > 0.5 ? "255,245,225" : "60,50,35"},${0.03 + Math.random() * 0.05})`;
      g.fillRect(Math.random() * s, Math.random() * s, 20 + Math.random() * 90, 20 + Math.random() * 90);
    }
    noiseOn(g, s, 0.045, 0, 130, 0.4);
    const cols = opts.cols || 4, rows = opts.rows || 5;
    const cw = s / cols, ch = s / rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const x = i * cw + cw * 0.2, y = j * ch + ch * 0.22, w = cw * 0.6, hh = ch * 0.5;
      // marco
      g.fillStyle = "rgba(70,60,45,0.85)";
      g.fillRect(x - 3, y - 3, w + 6, hh + 6);
      // cristal con degradado
      const grad = g.createLinearGradient(x, y, x + w, y + hh);
      grad.addColorStop(0, "rgba(96,128,150,0.95)");
      grad.addColorStop(0.5, "rgba(38,52,66,0.95)");
      grad.addColorStop(1, "rgba(24,32,42,0.95)");
      g.fillStyle = grad;
      g.fillRect(x, y, w, hh);
      // reflejo diagonal
      g.fillStyle = "rgba(190,215,235,0.18)";
      g.beginPath();
      g.moveTo(x, y + hh * 0.7); g.lineTo(x + w * 0.55, y); g.lineTo(x + w * 0.8, y); g.lineTo(x, y + hh * 0.95);
      g.closePath(); g.fill();
      // alféizar
      g.fillStyle = "rgba(150,135,110,0.9)";
      g.fillRect(x - 5, y + hh + 2, w + 10, 5);
      // algunas ventanas tapadas con tablas
      const boarded = Math.random() < 0.12;
      if (boarded) {
        g.fillStyle = "rgba(120,100,70,0.95)";
        g.fillRect(x, y, w, hh);
        continue;
      }
      // ¿ventana encendida de noche? (~35 %, luz cálida con variación)
      if (Math.random() < 0.35) {
        const warm = 0.55 + Math.random() * 0.45;
        const eg = g2.createLinearGradient(x, y, x, y + hh);
        eg.addColorStop(0, `rgba(${Math.round(255 * warm)},${Math.round(196 * warm)},${Math.round(110 * warm)},1)`);
        eg.addColorStop(1, `rgba(${Math.round(200 * warm)},${Math.round(140 * warm)},${Math.round(70 * warm)},1)`);
        g2.fillStyle = eg;
        g2.fillRect(x + 2, y + 2, w - 4, hh - 4);
      }
    }
    // (la suciedad del arranque del muro la pone weathering.js en espacio de
    // mundo: aquí se repetiría en cada tesela de ventanas)
  }, 1);

  const emissive = new THREE.CanvasTexture(ec);
  emissive.wrapS = emissive.wrapT = THREE.RepeatWrapping;
  emissive.anisotropy = 4;
  emissive.colorSpace = THREE.SRGBColorSpace;
  return { map: tex, emissive };
}

function makeCrateTexture() {
  return canvasTexture(256, (g, s) => {
    g.fillStyle = "#7d5f36";
    g.fillRect(0, 0, s, s);
    // tablas
    g.strokeStyle = "rgba(50,34,16,0.65)";
    g.lineWidth = 3;
    for (let i = 1; i < 5; i++) { g.beginPath(); g.moveTo(0, i * s / 5); g.lineTo(s, i * s / 5); g.stroke(); }
    noiseOn(g, s, 0.08, 30, 150, 0.5);
    // clavos
    g.fillStyle = "rgba(40,30,20,0.8)";
    for (let i = 0; i < 12; i++) { g.beginPath(); g.arc(Math.random() * s, Math.random() * s, 2.2, 0, 7); g.fill(); }
    // marco
    g.strokeStyle = "rgba(45,30,15,0.85)";
    g.lineWidth = 10;
    g.strokeRect(5, 5, s - 10, s - 10);
    // estencil
    g.fillStyle = "rgba(35,25,12,0.55)";
    g.font = `bold ${s * 0.16}px sans-serif`;
    g.textAlign = "center";
    g.fillText("7.62", s / 2, s * 0.56);
  }, 1);
}

function makeSandbagTexture() {
  return canvasTexture(256, (g, s) => {
    g.fillStyle = "#a08d64";
    g.fillRect(0, 0, s, s);
    // hileras de sacos
    const rows = 4, bh = s / rows;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * s / 6;
      for (let c = -1; c < 4; c++) {
        const x = c * s / 3 + off, y = r * bh;
        const grad = g.createLinearGradient(x, y, x, y + bh);
        const tone = 150 + Math.random() * 40;
        grad.addColorStop(0, `rgb(${tone},${tone * 0.88},${tone * 0.62})`);
        grad.addColorStop(1, `rgb(${tone * 0.7},${tone * 0.62},${tone * 0.44})`);
        g.fillStyle = grad;
        g.beginPath();
        if (g.roundRect) g.roundRect(x + 2, y + 2, s / 3 - 4, bh - 4, 10);
        else g.rect(x + 2, y + 2, s / 3 - 4, bh - 4);
        g.fill();
        g.strokeStyle = "rgba(70,58,38,0.5)";
        g.lineWidth = 2;
        g.stroke();
      }
    }
    noiseOn(g, s, 0.06, 60, 180, 0.4);
  }, 1);
}

function makePlankTexture() {
  return canvasTexture(256, (g, s) => {
    g.fillStyle = "#6e5636";
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 6; i++) {
      const tone = 90 + Math.random() * 45;
      g.fillStyle = `rgb(${tone + 20},${tone},${tone * 0.6})`;
      g.fillRect(0, i * s / 6 + 1, s, s / 6 - 2);
    }
    noiseOn(g, s, 0.09, 30, 140, 0.5);
  }, 1);
}

// PRNG determinista
export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- geometría compartida ----------
export const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

// ---------- colisión ----------
export function resolveCollision(pos, radius, feetY, colliders) {
  let grounded = null;
  for (const c of colliders) {
    const nearX = Math.max(c.minX, Math.min(pos.x, c.maxX));
    const nearZ = Math.max(c.minZ, Math.min(pos.z, c.maxZ));
    const dx = pos.x - nearX, dz = pos.z - nearZ;
    const d2 = dx * dx + dz * dz;
    if (d2 >= radius * radius) continue;
    if (feetY >= c.top - 0.35) {
      if (!grounded || c.top > grounded) grounded = c.top;
      continue;
    }
    const d = Math.sqrt(d2) || 0.0001;
    const push = radius - d;
    if (d > 0.0001) {
      pos.x += (dx / d) * push;
      pos.z += (dz / d) * push;
    } else {
      const cx = (c.minX + c.maxX) / 2, cz = (c.minZ + c.maxZ) / 2;
      const ox = (c.maxX - c.minX) / 2 + radius - Math.abs(pos.x - cx);
      const oz = (c.maxZ - c.minZ) / 2 + radius - Math.abs(pos.z - cz);
      if (ox < oz) pos.x += pos.x > cx ? ox : -ox;
      else pos.z += pos.z > cz ? oz : -oz;
    }
  }
  return grounded;
}

// ---------- construcción del mundo ----------
export function createWorld(scene, quality) {
  setWeatherQuality(quality);
  const world = { colliders: [], rayTargets: [], spawnPoints: [], losOnly: [], limit: 105, beacons: [], todK: 0 };
  // ¿es calzada? (las calles centrales; el resto es tierra y hierba)
  world.isRoad = (x, z) =>
    (Math.abs(z) < 7 && Math.abs(x) < world.limit) ||
    (Math.abs(x) < 7 && Math.abs(z) < world.limit);
  const rng = mulberry32(1337);
  // las mallas declaran SIEMPRE si proyectan/reciben sombra: con una calidad
  // sin sombras el renderer ni las pinta (shadowMap apagado = coste cero), y
  // así un cambio de calidad en caliente las enciende sin reconstruir el mundo
  // (antes, arrancar en baja dejaba el juego sin sombras aunque subieras a alta)
  const S = true;

  // ===== luces =====
  const hemi = new THREE.HemisphereLight(0xcfe0f2, 0x9a8a66, 0.95);
  scene.add(hemi);
  const fill = new THREE.DirectionalLight(0xa8c0e0, 0.5);
  fill.position.set(-50, 40, -60);
  scene.add(fill);
  const sun = new THREE.DirectionalLight(0xffe2b8, 3.1);
  sun.position.copy(SUN_DIR).multiplyScalar(120);
  {
    sun.castShadow = quality.shadows;
    sun.shadow.mapSize.set(quality.shadowSize, quality.shadowSize);
    // encuadre ceñido (±62 m en espacio de luz): main.js lo adelanta hacia
    // donde mira el jugador y lo fija a la rejilla de texeles. Con 2048 px son
    // ~6 cm por texel (antes ±95 m centrado: ~9 cm, y medio mapa a la espalda)
    sun.shadow.camera.left = -SHADOW_HALF; sun.shadow.camera.right = SHADOW_HALF;
    sun.shadow.camera.top = SHADOW_HALF; sun.shadow.camera.bottom = -SHADOW_HALF;
    sun.shadow.camera.near = 20; sun.shadow.camera.far = 300;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = 3;
  }
  scene.add(sun);
  scene.add(sun.target);
  world.sun = sun;
  scene.fog = new THREE.Fog(0xc8d4dc, quality.fogNear, quality.fogFar);

  // ===== materiales =====
  // uniform de viento compartido: lo actualiza el bucle de main.js
  world.grassU = { value: 0 };
  const facadeColors = ["#c9b18a", "#b3986f", "#d4c09a", "#a3835f", "#c2a878", "#b5a184", "#9d8a68", "#cbb894"];
  const facadeMats = facadeColors.map((c, i) => {
    const ft = makeFacadeTexture(c, { cols: 3 + (i % 3), rows: 4 + (i % 3) });
    const fn = normalFromHeight(makeFacadeNormal(), 0.8);
    fn.wrapS = fn.wrapT = THREE.RepeatWrapping;
    fn.repeat.set(3, 3); // grano fino de estuco
    const fm = new THREE.MeshStandardMaterial({
      map: ft.map, emissiveMap: ft.emissive,
      emissive: new THREE.Color(0xffffff), emissiveIntensity: 0, // se enciende de noche
      normalMap: fn, normalScale: new THREE.Vector2(0.5, 0.5),
      roughness: 0.88,
    });
    fm.userData.grid = { cols: 3 + (i % 3), rows: 4 + (i % 3) }; // ventanas por tesela
    return applyWeathering(fm, "facade");
  });
  world.facadeMats = facadeMats;
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x6f604a, roughness: 1 });
  applyWeathering(roofMat, "trim"); // desgaste en espacio de mundo
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x8a7a60, roughness: 0.9 });
  applyWeathering(trimMat, "trim"); // desgaste en espacio de mundo
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x4a3826, roughness: 0.7 });
  applyWeathering(doorMat, "prop"); // desgaste en espacio de mundo
  doorMat.userData.surface = "wood"; // impactos (fx.surfaceOf)
  const acMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.6, roughness: 0.5 });
  applyWeathering(acMat, "metal"); // desgaste en espacio de mundo
  const awningMats = [0x9c3d2e, 0x2e6b8a, 0x7a6b2e, 0x3d7a4f, 0x8a4a6b]
    .map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 }));
  const crateMat = new THREE.MeshStandardMaterial({ map: makeCrateTexture(), roughness: 0.85 });
  applyWeathering(crateMat, "prop"); // desgaste en espacio de mundo
  crateMat.userData.surface = "wood"; // impactos (fx.surfaceOf)
  const sandbagMat = new THREE.MeshStandardMaterial({ map: makeSandbagTexture(), roughness: 0.95 });
  applyWeathering(sandbagMat, "prop"); // desgaste en espacio de mundo
  sandbagMat.userData.surface = "dirt"; // impactos (fx.surfaceOf)
  const plankMat = new THREE.MeshStandardMaterial({ map: makePlankTexture(), roughness: 0.9 });
  applyWeathering(plankMat, "prop"); // desgaste en espacio de mundo
  plankMat.userData.surface = "wood"; // impactos (fx.surfaceOf)
  const metalDark = new THREE.MeshStandardMaterial({ color: 0x33383e, metalness: 0.75, roughness: 0.4 });
  applyWeathering(metalDark, "metal"); // desgaste en espacio de mundo
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0xa5a094, roughness: 0.95 });
  applyWeathering(concreteMat, "concrete"); // desgaste en espacio de mundo
  const groundNrm = normalFromHeight(makeGroundNormal(), 1.0);
  groundNrm.wrapS = groundNrm.wrapT = THREE.RepeatWrapping;
  groundNrm.repeat.set(26, 26);
  const groundMat = new THREE.MeshStandardMaterial({
    map: makeGroundTexture(), roughnessMap: makeGroundRoughness(), roughness: 0.96, metalness: 0,
    normalMap: groundNrm, normalScale: new THREE.Vector2(0.6, 0.6),
  });
  applyWeathering(groundMat, "ground"); // desgaste en espacio de mundo
  groundMat.userData.surface = "dirt"; // impactos (fx.surfaceOf)
  const roadTex = makeRoadTexture();
  roadTex.repeat.set(11, 1);
  const roadNrm = normalFromHeight(makeRoadNormal(), 1.6);
  roadNrm.repeat.set(11, 1);
  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex, normalMap: roadNrm, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.92,
  });
  applyWeathering(roadMat, "road"); // desgaste en espacio de mundo
  // (las aceras reales usan swMatH/swMatV más abajo; aquí no hacía falta
  // construir un tercer juego de texturas de acera que nadie pintaba)

  // ===== tiempo: lluvia con suelo mojado =====
  world.weather = { rain: 0, rainTarget: 0, sand: 0, sandTarget: 0, fog: 0, fogTarget: 0 };
  // la niebla depende de la hora, la lluvia, la arena y el banco de niebla
  const rainFogC = new THREE.Color(0x6d7880);
  const sandFogC = new THREE.Color(0xb59a6b);
  const fogBankC = new THREE.Color(0x9aa4ac);
  function applyFog() {
    const k = world.todK ?? 0;
    const night = THREE.MathUtils.clamp(k - 1, 0, 1);
    const r = world.weather.rain;
    const sd = world.weather.sand;
    const fg = world.weather.fog;
    scene.fog.near = fogBaseNear * (1 - night * 0.35) * (1 - r * 0.4) * (1 - sd * 0.78) * (1 - fg * 0.85);
    scene.fog.far = fogBaseFar * (1 - night * 0.3) * (1 - r * 0.35) * (1 - sd * 0.74) * (1 - fg * 0.8);
    // con lluvia gris plomiza; con arena ocre densa; el banco, gris lechoso
    scene.fog.color.copy(world._fogBase || rainFogC)
      .lerp(rainFogC, r * 0.3).lerp(sandFogC, sd * 0.9).lerp(fogBankC, fg * 0.7);
  }
  // banco de niebla: entra y sale suave (el modificador lo enciende y apaga)
  world.setFogBank = (on) => { world.weather.fogTarget = on ? 1 : 0; };
  world.updateFogBank = (dt) => {
    const w = world.weather;
    if (w.fog === w.fogTarget) return;
    w.fog += (w.fogTarget - w.fog) * Math.min(1, dt * 0.5);
    if (Math.abs(w.fogTarget - w.fog) < 0.01) w.fog = w.fogTarget;
    applyFog();
  };
  // parpadeo eléctrico: de noche un letrero falla cada pocos segundos
  world._neonFlick = { t: 3, sign: null, ft: 0 };
  world.updateNeon = (dt) => {
    const f = world._neonFlick;
    const night = world._neonNight ?? 0;
    if (night < 0.5 || !world._neonMats || !world._neonMats.length) return;
    if (!f.sign) {
      f.t -= dt;
      if (f.t <= 0) {
        f.sign = world._neonMats[Math.floor(Math.random() * world._neonMats.length)];
        f.ft = 0.55; // medio segundo de titileo
        f.t = 4 + Math.random() * 6;
      }
      return;
    }
    f.ft -= dt;
    // el tubo tiembla entre casi apagado y full (al brillo de la hora actual)
    f.sign.emissiveIntensity = (performance.now() % 90) < 45 ? 0.15 : 1.6 * night;
    if (f.ft <= 0) { f.sign.emissiveIntensity = 1.6 * night; f.sign = null; }
  };

  // una explosión cerca despierta la alarma de algún coche aparcado
  world.alarmAt = (pos) => {
    const cars = world._cars;
    if (!cars) return;
    for (const c of cars) {
      if (c.pos.distanceTo(pos) < 7.5) {
        sfx.carAlarm(c.pos.distanceTo(pos));
        c.t = 6; // 6 s de bip-bip con intermitentes
      }
    }
  };
  world.updateCarAlarms = (dt) => {
    for (const c of world._cars || []) {
      if (c.t <= 0 && !c.blinkA.visible) continue;
      c.t -= dt;
      const on = c.t > 0 && (performance.now() % 800) < 400;
      // con visible=false la malla ni entra en el pass transparente
      c.blinkA.visible = on;
      c.blinkB.visible = on;
    }
  };
  // ===== tormenta de arena: banco de granos ocre empujado por el viento =====
  {
    // la tormenta de arena se recorta con la calidad: en low/medium los
    // 520 granos con overdraw costaban FPS en el móvil sin cambiarse apenas
    const N = Math.max(160, Math.floor(520 * quality.particles));
    const pos = new Float32Array(N * 3);
    const seed = [];
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 44;
      pos[i * 3 + 1] = Math.random() * 8;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 44;
      seed.push(Math.random());
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xcbb083, size: 0.13, transparent: true, opacity: 0,
      depthWrite: false, fog: false, sizeAttenuation: true,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.visible = false;
    scene.add(pts);
    world.setSand = (on) => { world.weather.sandTarget = on ? 1 : 0; };
    world.updateSand = (dt, pp) => {
      const w = world.weather;
      if (w.sand === w.sandTarget && !pts.visible) return;
      w.sand += (w.sandTarget - w.sand) * Math.min(1, dt * 0.4);
      if (Math.abs(w.sandTarget - w.sand) < 0.01) w.sand = w.sandTarget;
      applyFog();
      // el polvo del aire recorta la luz del sol mientras dura la tormenta
      if (world._sunTodI !== undefined) sun.intensity = world._sunTodI * (1 - w.sand * 0.5);
      const on = w.sand > 0.01;
      pts.visible = on;
      if (!on) return;
      mat.opacity = w.sand * 0.65;
      // el banco gira con el jugador: las partículas se envuelven en su caja
      const t = performance.now() * 0.001;
      for (let i = 0; i < N; i++) {
        const s = seed[i];
        let x = pos[i * 3] + (9 + s * 8) * dt;                  // viento fuerte a +X
        let y = pos[i * 3 + 1] + Math.sin(t * (1.5 + s) + s * 9) * 0.7 * dt;
        let z = pos[i * 3 + 2] + Math.sin(t * 0.8 + s * 5) * 1.6 * dt;
        if (x - pp.x > 22) x -= 44; else if (x - pp.x < -22) x += 44;
        if (z - pp.z > 22) z -= 44; else if (z - pp.z < -22) z += 44;
        if (y > 8) y = 0.2; else if (y < 0.1) y = 7.5;
        pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
      }
      geo.attributes.position.needsUpdate = true;
    };
  }
  {
    // igual que la arena: menos gotas con poca calidad (móvil)
    const N = Math.max(200, Math.floor(650 * quality.particles));
    const rainPos = new Float32Array(N * 6);
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: 0xa8bccd, transparent: true, opacity: 0, fog: false,
    });
    const rainLines = new THREE.LineSegments(rainGeo, rainMat);
    rainLines.frustumCulled = false;
    rainLines.visible = false;
    scene.add(rainLines);
    const drops = [];
    for (let i = 0; i < N; i++) {
      drops.push({ x: (Math.random() - 0.5) * 34, y: Math.random() * 13, z: (Math.random() - 0.5) * 34, v: 10 + Math.random() * 5 });
    }
    // salpicaduras: anillos breves en el suelo cerca del jugador
    const SPN = Math.max(12, Math.floor(36 * quality.particles));
    const splashGeo = new THREE.RingGeometry(0.05, 0.1, 10);
    splashGeo.rotateX(-Math.PI / 2);
    const splashMat = new THREE.MeshBasicMaterial({
      color: 0xbccfe0, transparent: true, opacity: 0, depthWrite: false, fog: false,
    });
    const splashes = new THREE.InstancedMesh(splashGeo, splashMat, SPN);
    splashes.visible = false; // solo con lluvia
    splashes.frustumCulled = false;
    scene.add(splashes);
    const splashState = [];
    for (let i = 0; i < SPN; i++) splashState.push({ t: Math.random(), x: 0, z: 0 });
    const sm4 = new THREE.Matrix4(), sq = new THREE.Quaternion(), ssc = new THREE.Vector3(),
      _splashPos = new THREE.Vector3();
    world.setRain = (on) => { world.weather.rainTarget = on ? 1 : 0; };
    world.boltT = 0; world.boltNext = 6; // relámpagos
    world.onThunder = null; // main.js engancha el audio
    world.updateRain = (dt, pp) => {
      const w = world.weather;
      if (w.rain === w.rainTarget && !rainLines.visible) return;
      w.rain += (w.rainTarget - w.rain) * Math.min(1, dt * 0.45);
      if (Math.abs(w.rainTarget - w.rain) < 0.01) w.rain = w.rainTarget;
      applyFog();
      const on = w.rain > 0.01;
      rainLines.visible = on;
      // el suelo mojado brilla y se oscurece (calles y aceras primero)
      roadMat.roughness = 0.92 - w.rain * 0.6;
      groundMat.roughness = 0.96 - w.rain * 0.5;
      roadMat.color.setScalar(1 - w.rain * 0.35);
      // la calzada vertical y las aceras por tramos también se mojan
      roadVMat.roughness = 0.92 - w.rain * 0.6;
      roadVMat.color.setScalar(1 - w.rain * 0.35);
      roadVMat.metalness = w.rain * 0.3;
      swMatH.roughness = 0.9 - w.rain * 0.5;
      swMatV.roughness = 0.9 - w.rain * 0.5;
      // los charcos se hinch de agua: casi espejo
      if (world.puddleMat) {
        world.puddleMat.roughness = 0.03 - w.rain * 0.02;
        world.puddleMat.opacity = 0.85 + w.rain * 0.12;
      }
      // algo de metalness: las farolas y el cielo dejan reflejo especular en el agua
      roadMat.metalness = w.rain * 0.3;
      groundMat.metalness = w.rain * 0.12;
      // relámpagos: solo con lluvia fuerte; doble parpadeo + trueno retardado
      if (w.rain > 0.75) {
        world.boltNext -= dt;
        if (world.boltNext <= 0) {
          world.boltNext = 7 + Math.random() * 9;
          world.boltT = 0.5;
          if (world.onThunder) world.onThunder(0.7 + Math.random() * 1.6);
        }
      }
      if (world.boltT > 0) {
        const f = Math.abs(Math.sin(world.boltT * 45)) * 1.8 * Math.min(1, world.boltT * 2.2);
        hemi.intensity = (world._hemiBase ?? hemi.intensity) + f;
        world.boltT -= dt;
        if (world.boltT <= 0) hemi.intensity = world._hemiBase ?? hemi.intensity;
      }
      if (!on) {
        splashMat.opacity = 0;
        splashes.visible = false; // sin lluvia ni un anillo gastado
        return;
      }
      rainMat.opacity = w.rain * 0.38;
      // salpicaduras: cada anillo vive ~0.4 s y reaparece cerca del jugador
      splashMat.opacity = w.rain * 0.16;
      splashes.visible = true;
      for (let i = 0; i < SPN; i++) {
        const s = splashState[i];
        s.t += dt * 2.5;
        if (s.t > 1) {
          s.t = 0;
          s.x = pp.x + (Math.random() - 0.5) * 18;
          s.z = pp.z + (Math.random() - 0.5) * 18;
        }
        const g = 0.35 + s.t * 0.75;
        ssc.set(g, 1, g);
        sm4.compose(_splashPos.set(s.x, 0.03, s.z), sq, ssc);
        splashes.setMatrixAt(i, sm4);
      }
      splashes.instanceMatrix.needsUpdate = true;
      const a = rainGeo.attributes.position.array;
      for (let i = 0; i < N; i++) {
        const d = drops[i];
        d.y -= dt * d.v;
        d.x += dt * 1.4; // brisa lateral
        if (d.y < 0 || Math.abs(d.x) > 18) {
          d.y = 11 + Math.random() * 3;
          d.x = (Math.random() - 0.5) * 34;
          d.z = (Math.random() - 0.5) * 34;
        }
        const j = i * 6;
        a[j] = pp.x + d.x; a[j + 1] = d.y; a[j + 2] = pp.z + d.z;
        a[j + 3] = pp.x + d.x - 0.05; a[j + 4] = d.y + 0.42; a[j + 5] = pp.z + d.z;
      }
      rainGeo.attributes.position.needsUpdate = true;
    };
  }

  // helper: caja escalada desde geometría unitaria compartida
  function box(mat, sx, sy, sz, x, y, z, ry = 0, noRay = false) {
    const m = new THREE.Mesh(UNIT_BOX, mat);
    m.scale.set(sx, sy, sz);
    m.position.set(x, y, z);
    if (ry) m.rotation.y = ry;
    m.castShadow = S; m.receiveShadow = S;
    scene.add(m);
    if (!noRay) world.rayTargets.push(m);
    return m;
  }
  function collider(x, z, w, d, top) {
    world.colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, top });
  }

  // sombra de contacto (pseudo-AO): mancha radial oscura que "ancla" el prop al suelo
  const aoTex = canvasTexture(128, (g, s) => {
    const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grad.addColorStop(0, "rgba(0,0,0,0.5)");
    grad.addColorStop(0.65, "rgba(0,0,0,0.25)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grad; g.fillRect(0, 0, s, s);
  });
  const aoMat = new THREE.MeshBasicMaterial({ map: aoTex, transparent: true, depthWrite: false });
  const aoGeo = new THREE.PlaneGeometry(1, 1);
  aoGeo.rotateX(-Math.PI / 2);
  function ao(x, z, rx, rz) {
    const m = new THREE.Mesh(aoGeo, aoMat);
    m.position.set(x, 0.015, z);
    m.scale.set(rx * 2, 1, (rz ?? rx) * 2);
    m.renderOrder = 1;
    scene.add(m);
    return m;
  }


  // ===== suelo, calles y aceras =====
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(260, 260), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = S;
  scene.add(ground);
  world.rayTargets.push(ground);

  const roadH = new THREE.Mesh(new THREE.PlaneGeometry(220, 14), roadMat);
  roadH.rotation.x = -Math.PI / 2;
  roadH.position.y = 0.02;
  roadH.receiveShadow = S;
  scene.add(roadH);
  world.rayTargets.push(roadH);

  // clon del asfalto horizontal: misma imagen en CPU, solo cambia la rotación
  const roadVTex = roadTex.clone();
  roadVTex.repeat.set(11, 1);
  roadVTex.rotation = Math.PI / 2;
  roadVTex.center.set(0.5, 0.5);
  roadVTex.needsUpdate = true;
  const roadVMat = new THREE.MeshStandardMaterial({
    map: roadVTex, normalMap: roadNrm, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.92,
  });
  applyWeathering(roadVMat, "road"); // desgaste en espacio de mundo
  const roadV = new THREE.Mesh(new THREE.PlaneGeometry(14, 220), roadVMat);
  roadV.rotation.x = -Math.PI / 2;
  roadV.position.y = 0.021;
  roadV.receiveShadow = S;
  scene.add(roadV);
  world.rayTargets.push(roadV);

  // ===== charcos permanentes: discos planos muy reflectantes sobre la calzada =====
  {
    // agua de verdad: dieléctrica (metalness 0) y oscura. El reflejo lo pone
    // el Fresnel: casi espejo del cielo en rasante, asfalto mojado mirando
    // hacia abajo. Antes, metálica y clara: discos grises de pintura.
    // Borde irregular y suave con un alphaMap (nada de círculos perfectos).
    const pudAlpha = canvasTexture(128, (g, s) => {
      g.fillStyle = "#000"; g.fillRect(0, 0, s, s);
      const c = s / 2;
      for (let i = 0; i < 26; i++) {
        const a = Math.random() * Math.PI * 2, r = Math.random() * s * 0.2;
        const x = c + Math.cos(a) * r, y = c + Math.sin(a) * r, rr = s * (0.12 + Math.random() * 0.16);
        const gr = g.createRadialGradient(x, y, 0, x, y, rr);
        gr.addColorStop(0, "rgba(255,255,255,0.9)");
        gr.addColorStop(0.6, "rgba(255,255,255,0.55)");
        gr.addColorStop(1, "rgba(255,255,255,0)");
        g.fillStyle = gr;
        g.beginPath(); g.arc(x, y, rr, 0, Math.PI * 2); g.fill();
      }
    });
    pudAlpha.colorSpace = THREE.NoColorSpace;
    pudAlpha.wrapS = pudAlpha.wrapT = THREE.ClampToEdgeWrapping;
    const pudMat = new THREE.MeshStandardMaterial({
      color: 0x161b20, roughness: 0.03, metalness: 0.0,
      transparent: true, opacity: 0.85, alphaMap: pudAlpha, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1,
    });
    world.puddleMat = pudMat;
    const pudGeo = new THREE.CircleGeometry(1, 14);
    pudGeo.rotateX(-Math.PI / 2);
    const PUD = 18;
    const puddles = new THREE.InstancedMesh(pudGeo, pudMat, PUD);
    const m4p = new THREE.Matrix4(), qp = new THREE.Quaternion(), eu2 = new THREE.Euler(), scp = new THREE.Vector3();
    for (let i = 0; i < PUD; i++) {
      // mitad en la calzada horizontal, mitad en la vertical
      let px, pz;
      if (i % 2 === 0) { px = (rng() - 0.5) * 180; pz = (rng() - 0.5) * 11; }
      else { pz = (rng() - 0.5) * 180; px = (rng() - 0.5) * 11; }
      eu2.set(0, rng() * Math.PI, 0);
      qp.setFromEuler(eu2);
      scp.set(0.45 + rng() * 0.9, 1, 0.3 + rng() * 0.6);
      m4p.compose(new THREE.Vector3(px, 0.032, pz), qp, scp);
      puddles.setMatrixAt(i, m4p);
    }
    puddles.instanceMatrix.needsUpdate = true;
    scene.add(puddles);
  }

  // aceras a lo largo de las calles (con hueco en el cruce central)
  const swTexH = makeSidewalkTexture(); swTexH.repeat.set(40, 1);
  // clon: misma imagen, distinto repeat — un canvas menos en VRAM
  const swTexV = swTexH.clone(); swTexV.repeat.set(1, 40);
  swTexV.needsUpdate = true;
  const swMatH = new THREE.MeshStandardMaterial({ map: swTexH, roughness: 0.9 });
  applyWeathering(swMatH, "sidewalk"); // desgaste en espacio de mundo
  const swMatV = new THREE.MeshStandardMaterial({ map: swTexV, roughness: 0.9 });
  applyWeathering(swMatV, "sidewalk"); // desgaste en espacio de mundo
  for (const side of [-1, 1]) {
    // horizontal: dos tramos separados por el cruce
    for (const seg of [-1, 1]) {
      const len = 96;
      box(swMatH, len, 0.14, 3, seg * (11 + len / 2), 0.07, side * 8.5, 0, true);
      box(swMatH, len, 0.16, 0.3, seg * (11 + len / 2), 0.08, side * 7.1, 0, true); // bordillo
    }
    // vertical
    for (const seg of [-1, 1]) {
      const len = 96;
      box(swMatV, 3, 0.14, len, side * 8.5, 0.07, seg * (11 + len / 2), 0, true);
      box(swMatV, 0.3, 0.16, len, side * 7.1, 0.08, seg * (11 + len / 2), 0, true);
    }
  }

  // paso de peatones (cebras) en el cruce
  // pintura vieja: blanco roto, desconchones por donde asoma el asfalto y
  // las rodadas de los coches comiéndose las bandas (alphaTest: borde nítido)
  // lienzo 128×512: la banda mide 1,1 × 4,6 m y así el píxel es casi cuadrado
  const zebraTex = (() => {
    const c = document.createElement("canvas");
    c.width = 128; c.height = 512;
    const g = c.getContext("2d");
    g.fillStyle = "rgba(226,222,208,1)"; g.fillRect(0, 0, 128, 512);
    for (let i = 0; i < 1600; i++) {
      const v = 170 + Math.random() * 70;
      g.fillStyle = `rgba(${v},${v * 0.98},${v * 0.92},0.3)`;
      g.fillRect(Math.random() * 128, Math.random() * 512, 1 + Math.random() * 4, 1 + Math.random() * 4);
    }
    g.globalCompositeOperation = "destination-out";
    // rodadas: la pintura solo se pierde donde se acumulan muchas pasadas
    for (const u of [0.3, 0.72]) {
      for (let i = 0; i < 140; i++) {
        const x = 128 * u + (Math.random() - 0.5) * 30, y = Math.random() * 512;
        g.fillStyle = `rgba(0,0,0,${0.12 + Math.random() * 0.3})`;
        g.beginPath(); g.ellipse(x, y, 1 + Math.random() * 3, 4 + Math.random() * 16, 0, 0, Math.PI * 2); g.fill();
      }
    }
    // desconchones sueltos, pequeños
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(0,0,0,${0.6 + Math.random() * 0.4})`;
      g.beginPath(); g.arc(Math.random() * 128, Math.random() * 512, 1 + Math.random() * 3.5, 0, Math.PI * 2); g.fill();
    }
    g.globalCompositeOperation = "source-over";
    const t = new THREE.CanvasTexture(c);
    t.anisotropy = 8;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  zebraTex.wrapS = zebraTex.wrapT = THREE.ClampToEdgeWrapping;
  const zebraMat = new THREE.MeshStandardMaterial({ map: zebraTex, alphaTest: 0.45, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 });
  applyWeathering(zebraMat, "road"); // misma variación de tono que el asfalto
  for (let i = -3; i <= 3; i++) {
    const z1 = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 4.6), zebraMat);
    z1.rotation.x = -Math.PI / 2;
    z1.position.set(i * 1.9, 0.03, 0);
    scene.add(z1);
    const z2 = z1.clone();
    z2.rotation.z = Math.PI / 2;
    z2.position.set(0, 0.03, i * 1.9);
    scene.add(z2);
  }

  // sumideros
  const manholeMat = new THREE.MeshStandardMaterial({ color: 0x2c2e30, metalness: 0.7, roughness: 0.55 });
  for (const [x, z] of [[20, 3], [-34, -3], [3, 26], [-3, -40], [48, -3]]) {
    const mh = new THREE.Mesh(new THREE.CircleGeometry(0.55, 18), manholeMat);
    mh.rotation.x = -Math.PI / 2;
    mh.position.set(x, 0.032, z);
    scene.add(mh);
  }

  // ===== basura callejera: contenedores, bolsas y cartón junto a las aceras =====
  {
    const dumpsterMat = new THREE.MeshStandardMaterial({ color: 0x2e4636, roughness: 0.7, metalness: 0.35 });
    applyWeathering(dumpsterMat, "metal"); // desgaste en espacio de mundo
    const dumpsterMat2 = new THREE.MeshStandardMaterial({ color: 0x3a3f45, roughness: 0.7, metalness: 0.35 });
    const lidMat = new THREE.MeshStandardMaterial({ color: 0x22332a, roughness: 0.65, metalness: 0.4 });
    applyWeathering(lidMat, "metal"); // desgaste en espacio de mundo
    const bagMat = new THREE.MeshStandardMaterial({ color: 0x1c1e21, roughness: 0.6, metalness: 0.15 });
    bagMat.userData.surface = "soft"; // impactos (fx.surfaceOf)
    const bagMat2 = new THREE.MeshStandardMaterial({ color: 0x2a2620, roughness: 0.75 });
    const cardboardMat = new THREE.MeshStandardMaterial({ color: 0x9a7d4e, roughness: 0.95 });
    cardboardMat.userData.surface = "wood"; // impactos (fx.surfaceOf)
    const paperMat = new THREE.MeshStandardMaterial({ color: 0xc9c4b4, roughness: 1, side: THREE.DoubleSide });
    const dumpster = (x, z, rotY, mat) => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.15, 1.15), mat);
      body.position.y = 0.72; body.castShadow = S; body.receiveShadow = S;
      const lid = new THREE.Mesh(new THREE.BoxGeometry(2.25, 0.07, 1.05), lidMat);
      lid.position.set(0, 1.34, -0.18); lid.rotation.x = -0.5; lid.castShadow = S;
      const rail = new THREE.Mesh(new THREE.BoxGeometry(2.34, 0.09, 1.19), metalDark);
      rail.position.y = 1.24;
      g.add(body, lid, rail);
      for (const wx of [-0.85, 0.85]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 10), metalDark);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(wx, 0.11, 0.45);
        g.add(wheel);
      }
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      scene.add(g);
      const along = Math.abs(Math.cos(rotY)) > 0.5;
      collider(x, z, along ? 2.3 : 1.2, along ? 1.2 : 2.3, 1.3);
      ao(x, z, 1.5);
      return g;
    };
    const bag = (x, z, m2) => {
      const b = new THREE.Mesh(new THREE.IcosahedronGeometry(0.3, 1), m2 ? bagMat2 : bagMat);
      const s = 0.7 + rng() * 0.6;
      b.scale.set(s, s * 0.72, s * 0.9);
      b.rotation.set(rng() * 3, rng() * 3, rng() * 3);
      b.position.set(x, 0.2 * s, z);
      b.castShadow = S; b.receiveShadow = S;
      scene.add(b);
    };
    const carton = (x, z, ry) => {
      const c = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.4, 0.45), cardboardMat);
      c.position.set(x, 0.2, z);
      c.rotation.y = ry;
      c.castShadow = S;
      scene.add(c);
    };
    // contenedores pegados a la fachada + bolsa junto a cada uno
    dumpster(-17, 9.3, 0, dumpsterMat);
    bag(-15.4, 9.5); bag(-18.8, 9.6, true);
    dumpster(21, -9.3, Math.PI, dumpsterMat2);
    bag(19.3, -9.6, true); bag(22.9, -9.4);
    dumpster(33, 9.3, 0, dumpsterMat);
    bag(31.2, 9.5, true);
    dumpster(-38, -9.3, Math.PI, dumpsterMat2);
    bag(-36.3, -9.5);
    // bolsas sueltas y cartón en esquinas y portal
    bag(-11, -12); bag(-10.4, -12.6, true);
    carton(-11.8, -12.2, 0.5);
    bag(14, 12); carton(14.8, 12.4, -0.4);
    bag(-25, -7); bag(38, 14, true);
    // papeles pegados al suelo (sin colisión, puro detalle)
    const paperGeo = new THREE.PlaneGeometry(0.24, 0.18);
    for (let i = 0; i < 26; i++) {
      const p = new THREE.Mesh(paperGeo, paperMat);
      const alongX = rng() > 0.5;
      const t = (rng() - 0.5) * 90;
      const off = (rng() > 0.5 ? 1 : -1) * (7.3 + rng() * 2.2);
      p.rotation.x = -Math.PI / 2;
      p.rotation.z = rng() * 3;
      p.position.set(alongX ? t : off, 0.045, alongX ? off : t);
      scene.add(p);
    }
  }

  // ===== edificios =====
  // textura de suciedad para la base de las fachadas (manchas radiales oscuras)
  const grimeTex = (() => {
    const c = document.createElement("canvas");
    c.width = 128; c.height = 64;
    const g = c.getContext("2d");
    for (let i = 0; i < 9; i++) {
      const x = Math.random() * 128, y = 20 + Math.random() * 44, r = 8 + Math.random() * 22;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, "rgba(10,9,7,0.75)");
      gr.addColorStop(0.6, "rgba(12,11,8,0.35)");
      gr.addColorStop(1, "rgba(12,11,8,0)");
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // goteo vertical desde arriba (como una fachada que escurre)
    for (let i = 0; i < 5; i++) {
      const x = Math.random() * 128;
      const gr = g.createLinearGradient(0, 0, 0, 64);
      gr.addColorStop(0, "rgba(10,10,8,0.5)");
      gr.addColorStop(1, "rgba(10,10,8,0)");
      g.fillStyle = gr;
      g.fillRect(x, 0, 3 + Math.random() * 5, 40 + Math.random() * 24);
    }
    const t = new THREE.CanvasTexture(c);
    return t;
  })();
  const grimeMat = new THREE.MeshBasicMaterial({
    map: grimeTex, transparent: true, opacity: 0.6, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1,
  });
  function addBuilding(x, z, w, d, h, matIdx) {
    const mat = facadeMats[matIdx % facadeMats.length];
    const mats = [mat, mat, roofMat, roofMat, mat, mat];
    const geo = new THREE.BoxGeometry(w, h, d);
    {
      // cada cara repetía la textura entera: las ventanas medían lo que el
      // edificio. Ahora la tesela se repite a escala real (ventanas de
      // tamaño constante, en número entero para no cortarlas en las aristas)
      const { cols, rows } = mat.userData.grid || { cols: 4, rows: 5 };
      const ru = (len) => Math.max(1, Math.round(len / (cols * 3.2)));
      const rv = Math.max(1, Math.round(h / (rows * 3.1)));
      const uv = geo.attributes.uv;
      // orden de caras de BoxGeometry: +x, -x, +y, -y, +z, -z (4 vértices cada una)
      const faceU = [ru(d), ru(d), 1, 1, ru(w), ru(w)];
      for (let f = 0; f < 6; f++) {
        if (f === 2 || f === 3) continue; // azotea y suelo: material liso
        for (let k = 0; k < 4; k++) {
          const vi = f * 4 + k;
          uv.setXY(vi, uv.getX(vi) * faceU[f], uv.getY(vi) * rv);
        }
      }
    }
    const mesh = new THREE.Mesh(geo, mats);
    mesh.position.set(x, h / 2, z);
    mesh.castShadow = S; mesh.receiveShadow = S;
    scene.add(mesh);
    world.rayTargets.push(mesh);
    collider(x, z, w, d, h);

    // cornisa / pretil en la azotea
    box(trimMat, w + 0.5, 0.45, d + 0.5, x, h + 0.22, z);
    // unidad de aire acondicionado en azotea
    if (rng() > 0.35) {
      const ax = x + (rng() - 0.5) * w * 0.5, az = z + (rng() - 0.5) * d * 0.5;
      box(acMat, 1.6, 1, 1.2, ax, h + 0.95, az);
      box(metalDark, 1.2, 0.1, 0.9, ax, h + 1.5, az);
    }
    // depósito de agua en algunos
    if (rng() > 0.7) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1.6, 10), trimMat);
      tank.position.set(x + (rng() - 0.5) * w * 0.4, h + 1.25, z + (rng() - 0.5) * d * 0.4);
      tank.castShadow = S;
      scene.add(tank);
      world.rayTargets.push(tank);
    }
    // antena con luz roja parpadeante en los edificios altos
    if (h > 14 && rng() > 0.4) {
      const ax = x + (rng() - 0.5) * w * 0.3, az = z + (rng() - 0.5) * d * 0.3;
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 3.2, 6), metalDark);
      mast.position.set(ax, h + 2.0, az);
      scene.add(mast);
      const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2020, fog: false });
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), beaconMat);
      beacon.position.set(ax, h + 3.7, az);
      scene.add(beacon);
      world.beacons.push({ mesh: beacon, mat: beaconMat, phase: rng() * Math.PI * 2 });
    }
    // caseta de escalera (penthouse) en los más altos
    if (h > 12 && rng() > 0.55) {
      box(facadeMats[(matIdx + 1) % facadeMats.length], w * 0.3, 2.2, d * 0.3,
        x + (rng() - 0.5) * w * 0.3, h + 1.3, z + (rng() - 0.5) * d * 0.3);
    }
    // puerta mirando al centro del mapa
    const dirX = x === 0 ? 0 : -Math.sign(x);
    const dirZ = z === 0 ? 0 : -Math.sign(z);
    let doorX, doorZ, ry;
    if (Math.abs(dirX) >= Math.abs(dirZ)) {
      doorX = x + dirX * (w / 2 + 0.06); doorZ = z + (rng() - 0.5) * d * 0.4; ry = Math.PI / 2;
    } else {
      doorX = x + (rng() - 0.5) * w * 0.4; doorZ = z + dirZ * (d / 2 + 0.06); ry = 0;
    }
    box(doorMat, 1.4, 2.3, 0.12, doorX, 1.15, doorZ, ry);
    // toldo sobre la puerta (algunos edificios)
    if (rng() > 0.4) {
      const aw = box(awningMats[matIdx % awningMats.length], 2.4, 0.08, 1.4,
        doorX + (ry ? dirX * 0.7 : 0), 2.6, doorZ + (ry ? 0 : dirZ * 0.7), ry);
      aw.rotation.x = ry ? 0 : dirZ * -0.25;
      if (ry) aw.rotation.z = dirX * 0.25;
    }
    // marquesina de "tienda" en la planta baja
    if (rng() > 0.55) {
      const shopW = Math.min(w * 0.7, 6);
      if (ry === 0) {
        box(metalDark, shopW, 0.5, 0.1, doorX, 3.1, doorZ + dirZ * 0.1);
        box(new THREE.MeshStandardMaterial({ color: 0x1c2430, roughness: 0.3, metalness: 0.4 }), shopW * 0.9, 1.8, 0.08, doorX, 1.2, doorZ + dirZ * 0.02);
      } else {
        box(metalDark, 0.1, 0.5, shopW, doorX + dirX * 0.1, 3.1, doorZ);
        box(new THREE.MeshStandardMaterial({ color: 0x1c2430, roughness: 0.3, metalness: 0.4 }), 0.08, 1.8, shopW * 0.9, doorX + dirX * 0.02, 1.2, doorZ);
      }
    }
    // antena en edificios altos
    if (h > 12 && rng() > 0.5) {
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.06, 3.4, 5), metalDark);
      ant.position.set(x + (rng() - 0.5) * w * 0.3, h + 2.1, z + (rng() - 0.5) * d * 0.3);
      ant.castShadow = S;
      scene.add(ant);
      world.rayTargets.push(ant);
    }

    // ----- detallado industrial de las fachadas (nivel captura CoD) -----
    // Viste una pared que mira al centro del mapa; en las esquinas se llama a
    // dos veces (la del portal y la perpendicular). El cuerpo reutiliza los
    // nombres originales mediante alias para no reescribir la geometría.
    const dressFacade = (fX, fZ, fW, isX) => {
      // db: como box pero fuera de los raycasts (decorado fino)
      const db = (mat, sx, sy, sz, x, y, z, ry2 = 0) => box(mat, sx, sy, sz, x, y, z, ry2, true);
      const dirX = isX ? Math.sign(fX - x) : 0;
      const dirZ = isX ? 0 : Math.sign(fZ - z);
      const ry = isX ? 1 : 0;
      const doorX = fX, doorZ = fZ, w = fW, d = fW;
      // bajante vertical con codos y abrazaderas
      if (rng() > 0.3) {
        const t = (rng() < 0.5 ? -1 : 1) * (0.3 + rng() * 0.15);
        const px = ry === 0 ? doorX + t * w : doorX + dirX * 0.10;
        const pz = ry === 0 ? doorZ + dirZ * 0.10 : doorZ + t * d;
        const ph = h - 0.8;
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, ph, 8), metalDark);
        pipe.position.set(px, ph / 2 + 0.25, pz);
        pipe.castShadow = S;
        scene.add(pipe);
        db(metalDark, 0.16, 0.3, 0.16, px, 0.4, pz);       // codo a la bases
        db(metalDark, 0.13, 0.09, 0.13, px, ph * 0.5, pz); // abrazadera
        db(metalDark, 0.13, 0.09, 0.13, px, ph * 0.85, pz);
      }
      // clones de aire acondicionado de ventana con rejilla oscura
      const nAC = 1 + Math.floor(rng() * 2.4);
      for (let i = 0; i < nAC; i++) {
        const yy = 2.6 + rng() * Math.max(1, h - 5.5);
        const t = (rng() - 0.5) * 0.65;
        const ax2 = ry === 0 ? doorX + t * w : doorX + dirX * 0.30;
        const az2 = ry === 0 ? doorZ + dirZ * 0.30 : doorZ + t * d;
        db(acMat, ry === 0 ? 0.95 : 0.45, 0.62, ry === 0 ? 0.45 : 0.95, ax2, yy, az2);
        db(metalDark, ry === 0 ? 0.68 : 0.05, 0.4, ry === 0 ? 0.05 : 0.68,
          ax2 + (ry ? dirX * 0.24 : 0), yy, az2 + (ry ? 0 : dirZ * 0.24));
      }
      // mancha de suciedad y goteo en la base
      {
        const grime = new THREE.Mesh(
          new THREE.PlaneGeometry(ry === 0 ? w * 0.85 : d * 0.85, 2.4), grimeMat);
        grime.position.set(doorX + (ry ? dirX * 0.03 : 0), 1.2, doorZ + (ry ? 0 : dirZ * 0.03));
        grime.rotation.y = ry === 0
          ? (dirZ > 0 ? Math.PI : 0)
          : (dirX > 0 ? -Math.PI / 2 : Math.PI / 2);
        scene.add(grime);
      }
      // escalera de incendios en fachadas altas (solo calidades no bajas)
      if (quality.name !== "low" && h > 9 && rng() > 0.5) {
        const levels = [3.1, 5.3, 7.5].filter((yy) => yy + 1.2 < h);
        const tOff = (rng() - 0.5) * 0.25;
        for (const yy of levels) {
          if (ry === 0) {
            const cx = doorX + tOff * w, cz = doorZ + dirZ * 0.56;
            db(metalDark, 2.3, 0.07, 1.0, cx, yy, cz);
            db(metalDark, 2.3, 0.05, 0.05, cx, yy + 0.92, cz + dirZ * 0.47);
            db(metalDark, 2.3, 0.04, 0.04, cx, yy + 0.5, cz + dirZ * 0.47);
            db(metalDark, 0.05, 0.05, 0.95, cx - 1.12, yy + 0.92, cz);
            db(metalDark, 0.05, 0.05, 0.95, cx + 1.12, yy + 0.92, cz);
            db(metalDark, 0.045, 0.92, 0.045, cx - 1.1, yy + 0.46, cz + dirZ * 0.47);
            db(metalDark, 0.045, 0.92, 0.045, cx + 1.1, yy + 0.46, cz + dirZ * 0.47);
          } else {
            const cx = doorX + dirX * 0.56, cz = doorZ + tOff * d;
            db(metalDark, 1.0, 0.07, 2.3, cx, yy, cz);
            db(metalDark, 0.05, 0.05, 2.3, cx + dirX * 0.47, yy + 0.92, cz);
            db(metalDark, 0.04, 0.04, 2.3, cx + dirX * 0.47, yy + 0.5, cz);
            db(metalDark, 0.95, 0.05, 0.05, cx, yy + 0.92, cz - 1.12);
            db(metalDark, 0.95, 0.05, 0.05, cx, yy + 0.92, cz + 1.12);
            db(metalDark, 0.045, 0.92, 0.045, cx + dirX * 0.47, yy + 0.46, cz - 1.1);
            db(metalDark, 0.045, 0.92, 0.045, cx + dirX * 0.47, yy + 0.46, cz + 1.1);
          }
        }
        // tramos de escalera inclinados entre plataformas (alternan lado)
        for (let li = 0; li < levels.length - 1; li++) {
          const y0 = levels[li], y1 = levels[li + 1];
          const run = 2.0, rise = y1 - y0;
          const len = Math.hypot(run, rise);
          const ang = Math.atan2(rise, run);
          const sgn = li % 2 ? 1 : -1;
          if (ry === 0) {
            const st = db(metalDark, len, 0.05, 0.5,
              doorX + tOff * w + sgn * 0.1, (y0 + y1) / 2, doorZ + dirZ * 0.56);
            st.rotation.z = -sgn * ang;
          } else {
            const st = db(metalDark, 0.5, 0.05, len,
              doorX + dirX * 0.56, (y0 + y1) / 2, doorZ + tOff * d + sgn * 0.1);
            st.rotation.x = sgn * ang;
          }
        }
        // escalera de mano del suelo a la primera plataforma
        {
          const yy = levels[0];
          const lx = ry === 0 ? doorX + tOff * w + 1.35 : doorX + dirX * 0.35;
          const lz = ry === 0 ? doorZ + dirZ * 0.35 : doorZ + tOff * d + 1.35;
          if (ry === 0) {
            db(metalDark, 0.05, yy, 0.05, lx - 0.25, yy / 2, lz);
            db(metalDark, 0.05, yy, 0.05, lx + 0.25, yy / 2, lz);
            for (let r = 0.4; r < yy; r += 0.45) db(metalDark, 0.5, 0.04, 0.04, lx, r, lz);
          } else {
            db(metalDark, 0.05, yy, 0.05, lx, yy / 2, lz - 0.25);
            db(metalDark, 0.05, yy, 0.05, lx, yy / 2, lz + 0.25);
            for (let r = 0.4; r < yy; r += 0.45) db(metalDark, 0.04, 0.04, 0.5, lx, r, lz);
          }
        }
      }
    };
    // la fachada del portal y, en esquinas visibles desde dos calles, la perpendicular
    if (ry === 0) {
      dressFacade(doorX, doorZ, w, false);
      if (dirX) dressFacade(x + dirX * (w / 2 + 0.06), z + (rng() - 0.5) * d * 0.4, d, true);
    } else {
      dressFacade(doorX, doorZ, d, true);
      if (dirZ) dressFacade(x + (rng() - 0.5) * w * 0.4, z + dirZ * (d / 2 + 0.06), w, false);
    }
    return mesh;
  }

  // perímetro
  const R = 80;
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + rng() * 0.12;
    const rad = R + rng() * 26;
    addBuilding(Math.cos(a) * rad, Math.sin(a) * rad, 10 + rng() * 16, 10 + rng() * 16, 6 + rng() * 16, i);
  }
  // bloques interiores (dejando libres las calles en x=0 y z=0)
  const inner = [
    [-38, -34, 16, 12, 9], [30, -42, 14, 14, 12], [-46, 28, 12, 16, 8], [40, 30, 18, 12, 10],
    [-16, 48, 12, 12, 7], [18, 52, 10, 14, 9], [-58, -4, 10, 18, 11], [58, -8, 12, 16, 8],
    [0, -62, 20, 10, 7], [-6, 10, 7, 7, 4], [24, 14, 9, 9, 6], [-26, -12, 8, 10, 5],
  ];
  inner.forEach(([x, z, w, d, h], i) => addBuilding(x, z, w, d, h, i + 3));

  // ===== tendederas entre fachadas (sabor de barrio) =====
  // busca parejas de bloques con callejón estrecho y tiende una cuerda
  // con colgaduras que ondean; nada colisiona (todo va a 3 m o más)
  {
    const clothMats = [0xb8452e, 0x3f6ea8, 0xd8cfbc, 0x6a8a4a, 0xc2a24a, 0x7a4a68].map(
      (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.92, side: THREE.DoubleSide }));
    const ropeMat = new THREE.MeshStandardMaterial({ color: 0x5a5148, roughness: 0.95 });
    ropeMat.userData.surface = "soft"; // impactos (fx.surfaceOf)
    const clothGeo = new THREE.PlaneGeometry(0.52, 0.62);
    clothGeo.translate(0, -0.33, 0); // el borde superior queda en la cuerda
    const cloths = [];
    let lines = 0;
    for (let i = 0; i < inner.length && lines < 5; i++) {
      for (let j = i + 1; j < inner.length && lines < 5; j++) {
        const [ax, az, aw, ad, ah] = inner[i];
        const [bx, bz, bw, bd, bh] = inner[j];
        const gx = Math.max(0, Math.abs(ax - bx) - (aw + bw) / 2);
        const gz = Math.max(0, Math.abs(az - bz) - (ad + bd) / 2);
        const gap = Math.hypot(gx, gz);
        if (gap < 3 || gap > 12 || Math.min(ah, bh) < 4) continue;
        // anclajes: centro de la cara que mira al otro bloque
        let p0, p1;
        const yA = Math.min(ah, bh) * 0.72;
        if (gx >= gz) {
          const sx = ax < bx ? 1 : -1;
          const z0 = Math.max(az - ad / 2, bz - bd / 2);
          const z1 = Math.min(az + ad / 2, bz + bd / 2);
          p0 = new THREE.Vector3(ax + sx * aw / 2, yA, (z0 + z1) / 2);
          p1 = new THREE.Vector3(bx - sx * bw / 2, yA, (z0 + z1) / 2);
        } else {
          const sz = az < bz ? 1 : -1;
          const x0 = Math.max(ax - aw / 2, bx - bw / 2);
          const x1 = Math.min(ax + aw / 2, bx + bw / 2);
          p0 = new THREE.Vector3((x0 + x1) / 2, yA, az + sz * ad / 2);
          p1 = new THREE.Vector3((x0 + x1) / 2, yA, bz - sz * bd / 2);
        }
        const mid = p0.clone().lerp(p1, 0.5);
        mid.y -= 0.35; // la cuerda cuela en el centro
        const curve = new THREE.QuadraticBezierCurve3(p0, mid, p1);
        const rope = new THREE.Mesh(new THREE.TubeGeometry(curve, 14, 0.012, 4), ropeMat);
        scene.add(rope);
        // colgaduras repartidas por la cuerda
        const n = 3 + Math.floor(rng() * 3);
        for (let c = 0; c < n; c++) {
          const t = 0.18 + (c / (n - 1 || 1)) * 0.64 + (rng() - 0.5) * 0.06;
          const m = new THREE.Mesh(clothGeo, clothMats[Math.floor(rng() * clothMats.length)]);
          const p = curve.getPoint(Math.min(0.92, Math.max(0.08, t)));
          m.position.copy(p);
          m.rotation.y = Math.atan2(p1.x - p0.x, p1.z - p0.z) + Math.PI / 2;
          const s = 0.8 + rng() * 0.5;
          m.scale.set(s, s, 1);
          m.userData.dynamic = true; // ondea cada frame: fuera del agrupado estático
          scene.add(m);
          cloths.push({ m, ph: rng() * 6.28, sp: 1.2 + rng() * 0.9, r0: m.rotation.y });
        }
        lines++;
      }
    }
    world.updateCloths = (dt, t) => {
      for (const c of cloths) {
        // ondeo doble: balanceo principal y tembleque de la brisa
        c.m.rotation.y = c.r0 + Math.sin(t * c.sp + c.ph) * 0.28 + Math.sin(t * 3.1 + c.ph * 2) * 0.06;
        c.m.rotation.x = Math.sin(t * c.sp * 0.7 + c.ph) * 0.1;
      }
    };
  }

  // ===== horizonte lejano: siluetas de la gran ciudad al fondo =====
  {
    const skyMat = new THREE.MeshBasicMaterial({ color: 0x8395a9, fog: false });
    world.skylineMat = skyMat;
    // sin ventanas eran cajas lisas de color niebla; con plantas y ventanas
    // (y luces de noche) se leen como ciudad. Todo en el shader, en metros
    // reales de cada instancia: ventanas de 3,4 × 3,3 m, con antialiasing
    world.skylineU = { value: 0 }; // 0 día … 1 noche (lo mueve setTimeOfDay)
    skyMat.onBeforeCompile = (shader) => {
      shader.uniforms.uNight = world.skylineU;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vSkyL;\nvarying vec3 vSkyN;\nvarying float vSkyId;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec3 skS = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
            vSkyL = position * skS + vec3(0.0, skS.y * 0.5, 0.0);
            vSkyId = instanceMatrix[3].x * 0.137 + instanceMatrix[3].z * 0.291;
          #else
            vSkyL = position; vSkyId = 0.0;
          #endif
          vSkyN = normal;`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>
          uniform float uNight;
          varying vec3 vSkyL;
          varying vec3 vSkyN;
          varying float vSkyId;
          float skH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`)
        .replace("#include <color_fragment>", `#include <color_fragment>
          {
            float side = step(0.5, abs(vSkyN.x));
            float roof = step(0.5, abs(vSkyN.y));
            vec2 cell = vec2(mix(vSkyL.x, vSkyL.z, side) / 3.4, vSkyL.y / 3.3);
            vec2 cf = fract(cell), fw = fwidth(cell);
            float wx = smoothstep(0.22 - fw.x, 0.22 + fw.x, cf.x) * (1.0 - smoothstep(0.78 - fw.x, 0.78 + fw.x, cf.x));
            float wy = smoothstep(0.32 - fw.y, 0.32 + fw.y, cf.y) * (1.0 - smoothstep(0.82 - fw.y, 0.82 + fw.y, cf.y));
            // de lejos (o a baja resolución) el patrón se funde en un tono medio
            float far = smoothstep(0.22, 0.5, max(fw.x, fw.y));
            float win = wx * wy * (1.0 - roof);
            vec3 base = diffuseColor.rgb;
            diffuseColor.rgb *= 0.84 + 0.16 * skH(vec2(vSkyId, 1.7));     // tono por edificio
            diffuseColor.rgb *= mix(1.0, 0.88, side);                       // volumen: lateral más oscuro
            diffuseColor.rgb *= mix(1.0, 1.08, roof);
            diffuseColor.rgb = mix(diffuseColor.rgb, base * 0.7, mix(win, 0.25 * (1.0 - roof), far) * (1.0 - uNight * 0.6));
            // de noche, una de cada cuatro ventanas encendida (cálida, con variación)
            float lit = step(0.74, skH(floor(cell) + vSkyId)) * win * (1.0 - far * 0.6);
            vec3 warm = mix(vec3(1.0, 0.72, 0.38), vec3(0.85, 0.9, 1.0), step(0.93, skH(floor(cell) - vSkyId)));
            diffuseColor.rgb = mix(diffuseColor.rgb, warm * 0.8, lit * uNight);
          }`);
    };
    const skyGeo = new THREE.BoxGeometry(1, 1, 1);
    const skyline = new THREE.InstancedMesh(skyGeo, skyMat, 64);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion();
    const sc = new THREE.Vector3(), ps = new THREE.Vector3(), eu = new THREE.Euler();
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2 + rng() * 0.08;
      const rad = 190 + rng() * 90;
      const w = 18 + rng() * 42, h = 16 + rng() * 58, d = 18 + rng() * 42;
      eu.set(0, rng() * Math.PI, 0);
      q.setFromEuler(eu);
      ps.set(Math.cos(a) * rad, h / 2 - 2, Math.sin(a) * rad);
      sc.set(w, h, d);
      m4.compose(ps, q, sc);
      skyline.setMatrixAt(i, m4);
    }
    skyline.instanceMatrix.needsUpdate = true;
    skyline.frustumCulled = false;
    scene.add(skyline);
  }

  // ===== tienda entrable (interior accesible con luz cálida) =====
  // centro (-15,-24), 8 x 6, puerta al este mirando al centro del mapa
  {
    const wallMat = facadeMats[2];
    const H = 3.2, T = 0.3;
    const wall = (sx, sz, x, z) => {
      const m = box(wallMat, sx, H, sz, x, H / 2, z);
      m.userData.losBlock = true; // los muros finos también tapan la visión
      return m;
    };
    wall(8, T, -15, -27);           // sur
    wall(8, T, -15, -21);           // norte
    wall(T, 6, -19, -24);           // oeste
    // este con hueco de puerta (2.4 m de ancho en el centro)
    wall(T, 1.8, -11, -26.1);
    wall(T, 1.8, -11, -21.9);
    const lintel = box(wallMat, T, 0.9, 2.4, -11, 2.75, -24);
    lintel.userData.losBlock = true;
    const roof = box(roofMat, 8.6, 0.25, 6.6, -15, 3.32, -24);
    roof.userData.losBlock = true;
    // suelo interior de hormigón
    box(concreteMat, 7.4, 0.06, 5.4, -15, 0.03, -24, 0, true);
    // toldo sobre la puerta
    box(metalDark, 1.1, 0.06, 2.9, -10.5, 2.5, -24);
    // revestimiento interior de yeso (paredes y techo limpios por dentro)
    const plaster = new THREE.MeshStandardMaterial({ color: 0xd8cdb8, roughness: 0.92 });
    box(plaster, 7.4, H, 0.06, -15, H / 2, -26.82, 0, true);
    box(plaster, 7.4, H, 0.06, -15, H / 2, -21.18, 0, true);
    box(plaster, 0.06, H, 5.4, -18.82, H / 2, -24, 0, true);
    box(plaster, 0.06, H, 1.8, -11.18, H / 2, -26.1, 0, true);
    box(plaster, 0.06, H, 1.8, -11.18, H / 2, -21.9, 0, true);
    box(plaster, 0.06, 0.9, 2.4, -11.18, 2.75, -24, 0, true); // dintel de la puerta
    box(plaster, 7.4, 0.06, 5.4, -15, 3.14, -24, 0, true);
    // props del interior
    box(crateMat, 0.9, 0.9, 0.9, -17.5, 0.45, -25.6);
    collider(-17.5, -25.6, 0.9, 0.9, 0.9);
    box(crateMat, 0.9, 0.9, 0.9, -16.4, 0.45, -26, 0.4);
    collider(-16.4, -26, 0.9, 0.9, 0.9);
    box(plankMat, 0.45, 1.8, 2.6, -18.55, 0.9, -23);   // estantería de madera
    collider(-18.55, -23, 0.45, 2.6, 1.8);
    // mercancía en la estantería
    const goodsCols = [0x9c3d2e, 0x2e6b8a, 0x7a6b2e, 0x8a4a6b, 0x3d7a4f];
    for (let i = 0; i < 5; i++) {
      box(new THREE.MeshStandardMaterial({ color: goodsCols[i], roughness: 0.7 }),
        0.3, 0.34, 0.36, -18.5, 0.62 + (i % 2) * 0.85, -24 + (i - 2) * 0.5, 0, true);
    }
    box(doorMat, 2.2, 1.0, 0.6, -13.2, 0.5, -21.8);     // mostrador
    collider(-13.2, -21.8, 2.2, 0.6, 1.0);
    // fluorescente colgante (main.js le da un parpadeo irregular)
    const tubeMat = new THREE.MeshStandardMaterial({ color: 0xf4f0e0, emissive: 0xfff4d8, emissiveIntensity: 1.5 });
    box(tubeMat, 2.2, 0.07, 0.16, -15, 3.02, -24, 0, true);
    box(metalDark, 2.3, 0.05, 0.22, -15, 3.09, -24, 0, true); // soporte
    world.tubeMat = tubeMat;
    // expositor refrigerado contra la pared oeste (cristal con luz fría dentro)
    box(metalDark, 0.5, 1.9, 2.4, -18.6, 0.95, -25.6);
    collider(-18.6, -25.6, 0.5, 2.4, 1.9);
    box(new THREE.MeshStandardMaterial({
      color: 0x9fd4e8, emissive: 0x88c8e0, emissiveIntensity: 0.6, roughness: 0.2, metalness: 0.1,
    }), 0.05, 1.15, 2.2, -18.32, 1.1, -25.6, 0, true);
    // luz cálida interior (sin sombras: barata)
    const lampIn = new THREE.PointLight(0xffd9a0, 14, 10, 2);
    lampIn.position.set(-15, 2.7, -24);
    scene.add(lampIn);
    // colliders de las paredes (la puerta queda libre)
    collider(-15, -27, 8, T, H);
    collider(-15, -21, 8, T, H);
    collider(-19, -24, T, 6, H);
    collider(-11, -26.1, T, 1.8, H);
    collider(-11, -21.9, T, 1.8, H);
  }

  // ===== muros de cobertura =====
  const walls = [
    [10, -16, 10, 1.5, 0.8, 0], [-22, 14, 8, 1.5, 0.8, Math.PI / 2], [26, 8, 12, 1.5, 0.8, 0.4],
    [-8, -30, 9, 1.5, 0.8, Math.PI / 2], [0, 30, 10, 1.5, 0.8, 0], [-36, -10, 7, 1.5, 0.8, 0.9],
    [46, -26, 9, 1.5, 0.8, 0.2], [-48, 46, 8, 1.5, 0.8, 1.2],
  ];
  for (const [x, z, w, hgt, t, rot] of walls) {
    const m = box(concreteMat, w, hgt, t, x, hgt / 2, z, rot);
    // remate superior
    box(trimMat, w + 0.2, 0.12, t + 0.2, x, hgt + 0.06, z, rot, true);
    const ew = Math.abs(Math.cos(rot)) * w + Math.abs(Math.sin(rot)) * t;
    const ed = Math.abs(Math.sin(rot)) * w + Math.abs(Math.cos(rot)) * t;
    collider(x, z, ew, ed, hgt);
  }

  // ===== sacos de arena (cobertura) =====
  const sandbags = [[6, 18, 0.3], [-16, -22, 1.2], [32, -12, 0.8], [-30, 34, 2.2], [14, 42, 1.7]];
  for (const [x, z, rot] of sandbags) {
    box(sandbagMat, 2.6, 0.95, 0.7, x, 0.475, z, rot);
    box(sandbagMat, 1.8, 0.5, 0.6, x + Math.cos(rot) * 0.3, 1.2, z - Math.sin(rot) * 0.3, rot + 0.15);
    const ew = Math.abs(Math.cos(rot)) * 2.6 + Math.abs(Math.sin(rot)) * 0.7;
    const ed = Math.abs(Math.sin(rot)) * 2.6 + Math.abs(Math.cos(rot)) * 0.7;
    collider(x, z, ew, ed, 1.45);
  }

  // ===== cajas de madera =====
  const crateGeo = new THREE.BoxGeometry(1.6, 1.6, 1.6);
  const crateSpots = [
    [4, -6], [5.7, -6], [4.8, -7.7], [-14, 4], [-14, 5.8], [20, -24], [21.6, -24], [-30, 22],
    [34, 14], [-6, -44], [48, 2], [-44, -24], [12, 40], [-24, -46], [2, 18.6], [52, -40],
  ];
  for (const [x, z] of crateSpots) {
    const m = new THREE.Mesh(crateGeo, crateMat);
    m.position.set(x, 0.8, z);
    m.rotation.y = rng() * 0.6;
    m.castShadow = S; m.receiveShadow = S;
    scene.add(m);
    world.rayTargets.push(m);
    collider(x, z, 1.8, 1.8, 1.6);
    ao(x, z, 1.15);
  }

  // ===== barriles =====
  const barrelMat = new THREE.MeshStandardMaterial({ color: 0x8f3b25, roughness: 0.55, metalness: 0.4 });
  const barrelGeo = new THREE.CylinderGeometry(0.55, 0.55, 1.1, 12);
  for (const [x, z] of [[-2, -20], [-0.6, -20.4], [26, -14], [-34, 36], [40, 44], [-50, 12]]) {
    const m = new THREE.Mesh(barrelGeo, barrelMat);
    m.position.set(x, 0.55, z);
    m.castShadow = S;
    scene.add(m);
    world.rayTargets.push(m);
    collider(x, z, 1.1, 1.1, 1.1);
    ao(x, z, 0.8);
  }

  // ===== contenedores de basura =====
  const dumpMat = new THREE.MeshStandardMaterial({ color: 0x3d5545, roughness: 0.7, metalness: 0.3 });
  applyWeathering(dumpMat, "metal"); // desgaste en espacio de mundo
  for (const [x, z, rot] of [[-12, 22, 0.4], [28, 36, 2.4], [-40, -30, 1.1]]) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.3, 1.1), dumpMat);
    body.position.y = 0.75;
    body.castShadow = S; body.receiveShadow = S;
    g.add(body);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(2.24, 0.1, 1.14), metalDark);
    lid.position.set(0, 1.44, -0.1);
    lid.rotation.x = -0.18;
    lid.castShadow = S;
    g.add(lid);
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    scene.add(g);
    world.rayTargets.push(body);
    const ew = Math.abs(Math.cos(rot)) * 2.2 + Math.abs(Math.sin(rot)) * 1.1;
    const ed = Math.abs(Math.sin(rot)) * 2.2 + Math.abs(Math.cos(rot)) * 1.1;
    collider(x, z, ew, ed, 1.5);
    ao(x, z, 1.5);
  }

  // ===== conos de tráfico =====
  const coneMat = new THREE.MeshStandardMaterial({ color: 0xd8541e, roughness: 0.6 });
  const coneStripeMat = new THREE.MeshStandardMaterial({ color: 0xd8d4c8, roughness: 0.5 });
  const coneGeo = new THREE.ConeGeometry(0.20, 0.62, 10);
  const coneBaseGeo = new THREE.BoxGeometry(0.42, 0.05, 0.42);
  for (const [x, z] of [[3.5, -13], [4.2, -17.5], [-4.5, 20], [10, 31], [-16, -40], [0.5, 42]]) {
    const g = new THREE.Group();
    const base = new THREE.Mesh(coneBaseGeo, coneMat);
    base.position.y = 0.025;
    g.add(base);
    const c = new THREE.Mesh(coneGeo, coneMat);
    c.position.y = 0.36;
    c.castShadow = S;
    g.add(c);
    const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.155, 0.14, 10), coneStripeMat);
    stripe.position.y = 0.38;
    g.add(stripe);
    g.position.set(x, 0, z);
    g.rotation.y = rng() * Math.PI;
    scene.add(g);
  }

  // ===== bolsas de basura (junto a contenedores y cajas) =====
  const bagMat = new THREE.MeshStandardMaterial({ color: 0x22252a, roughness: 0.35, metalness: 0.05 });
  bagMat.userData.surface = "soft"; // impactos (fx.surfaceOf)
  const bagGeo = new THREE.SphereGeometry(0.34, 8, 6);
  for (const [x, z] of [[-13.5, 23], [-11, 23.4], [29.5, 35], [-41, -29], [7.5, 26], [-7, -25]]) {
    const b = new THREE.Mesh(bagGeo, bagMat);
    b.position.set(x + (rng() - 0.5) * 0.6, 0.24, z + (rng() - 0.5) * 0.6);
    b.scale.set(0.8 + rng() * 0.5, 0.62 + rng() * 0.25, 0.8 + rng() * 0.5);
    b.rotation.y = rng() * Math.PI;
    b.castShadow = S;
    scene.add(b);
  }

  // ===== hidrantes =====
  const hydMat = new THREE.MeshStandardMaterial({ color: 0xa8322a, roughness: 0.5, metalness: 0.25 });
  const hydCapMat = new THREE.MeshStandardMaterial({ color: 0x7c2620, roughness: 0.5, metalness: 0.3 });
  function hydrant(x, z) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.17, 0.62, 10), hydMat);
    body.position.y = 0.31;
    body.castShadow = S;
    g.add(body);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), hydMat);
    dome.position.y = 0.62;
    g.add(dome);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.09, 8), hydCapMat);
    cap.position.y = 0.74;
    g.add(cap);
    for (const s of [-1, 1]) {
      const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.1, 8), hydCapMat);
      noz.rotation.z = Math.PI / 2;
      noz.position.set(s * 0.17, 0.42, 0);
      g.add(noz);
    }
    g.position.set(x, 0, z);
    scene.add(g);
  }
  hydrant(9.2, -22);
  hydrant(-9.4, 34);

  // ===== manchas de aceite y reparos en el asfalto =====
  const stainTex = canvasTexture(256, (g, s) => {
    g.clearRect(0, 0, s, s);
    for (let i = 0; i < 5; i++) {
      const x = s * (0.25 + Math.random() * 0.5), y = s * (0.25 + Math.random() * 0.5);
      const r = s * (0.08 + Math.random() * 0.2);
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, "rgba(12,12,14,0.55)");
      grad.addColorStop(0.7, "rgba(16,16,18,0.28)");
      grad.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = grad;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // grietas finas
    g.strokeStyle = "rgba(20,20,22,0.5)";
    g.lineWidth = 1.2;
    for (let i = 0; i < 6; i++) {
      g.beginPath();
      let x = Math.random() * s, y = Math.random() * s;
      g.moveTo(x, y);
      for (let j = 0; j < 5; j++) { x += (Math.random() - 0.5) * 50; y += (Math.random() - 0.5) * 50; g.lineTo(x, y); }
      g.stroke();
    }
  });
  stainTex.wrapS = stainTex.wrapT = THREE.ClampToEdgeWrapping;
  const stainMat = new THREE.MeshBasicMaterial({
    map: stainTex, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -3,
  });
  const stainGeo = new THREE.PlaneGeometry(1, 1);
  for (let i = 0; i < 14; i++) {
    const m = new THREE.Mesh(stainGeo, stainMat);
    const vert = i % 2 === 0; // calle horizontal o vertical
    const along = (rng() - 0.5) * 160;
    const across = (rng() - 0.5) * 9;
    m.position.set(vert ? across : along, 0.015, vert ? along : across);
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = rng() * Math.PI * 2;
    const sc = 1.2 + rng() * 2.6;
    m.scale.set(sc, sc, 1);
    m.renderOrder = 1;
    scene.add(m);
  }

  // ===== vallas de madera =====
  for (const [x, z, rot, len] of [[-20, 30, 0.2, 6], [38, -34, 1.3, 5], [-52, 6, 1.6, 7], [16, -46, 0.1, 6]]) {
    const m = box(plankMat, len, 1.3, 0.1, x, 0.65, z, rot);
    collider(x, z, Math.abs(Math.cos(rot)) * len + 0.3, Math.abs(Math.sin(rot)) * len + 0.3, 1.3);
  }

  // ===== farolas =====
  const lampMat = new THREE.MeshStandardMaterial({ color: 0x2e3238, metalness: 0.7, roughness: 0.45 });
  const lampHeadMat = new THREE.MeshStandardMaterial({ color: 0xd8d2b8, emissive: 0x55482a, emissiveIntensity: 0.4, roughness: 0.4 });
  // cono de luz "volumétrica" falsa bajo cada farola (aditivo, solo de noche)
  const lampConeMat = new THREE.MeshBasicMaterial({
    color: 0xffc878, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    fog: false,
  });
  const lampConeGeo = new THREE.ConeGeometry(2.6, 5.4, 20, 1, true);
  function lamp(x, z, rotY) {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 5.6, 8), lampMat);
    pole.position.y = 2.8;
    pole.castShadow = S;
    g.add(pole);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6), lampMat);
    arm.rotation.z = Math.PI / 2 - 0.35;
    arm.position.set(0.7, 5.5, 0);
    g.add(arm);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.16, 0.3), lampHeadMat);
    head.position.set(1.35, 5.72, 0);
    head.castShadow = S;
    g.add(head);
    // el cono cuelga de la cabeza, ligeramente inclinado hacia la calzada
    const cone = new THREE.Mesh(lampConeGeo, lampConeMat);
    cone.position.set(1.35, 2.95, 0);
    g.add(cone);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.5, 8), concreteMat);
    base.position.y = 0.25;
    g.add(base);
    // el cono solo se dibuja de noche (ahorra relleno aditivo de más)
    let coneMesh = null;
    g.traverse((o) => { if (o.isMesh && o.geometry === lampConeGeo) coneMesh = o; });
    world.lampCones = (world.lampCones || []).concat(coneMesh ? [coneMesh] : []);
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    scene.add(g);
    world.rayTargets.push(pole);
    const col = { minX: x - 0.2, maxX: x + 0.2, minZ: z - 0.2, maxZ: z + 0.2, top: 5.6 };
    world.colliders.push(col);
    ao(x, z, 0.55);
    // farola derribable: un disparo la tumba hacia el lado del brazo
    const lampObj = { g, x, z, col, cone: coneMesh, fallen: false, t: 0, yaw: rotY };
    pole.userData.lamp = lampObj;
    (world.lamps = world.lamps || []).push(lampObj);
  }
  // caída de farolas derribadas: giro acelerado con un rebote sutil
  const ZAXIS = new THREE.Vector3(0, 0, 1);
  const _lyaw = new THREE.Quaternion(), _ltilt = new THREE.Quaternion();
  const YAXIS = new THREE.Vector3(0, 1, 0);
  world.updateLamps = (dt) => {
    for (const l of world.lamps || []) {
      if (!l.fallen) continue;
      // derribada y asentada (rebote extinto): deja de animarse para siempre
      if (l.t > 3) continue;
      l.t += dt;
      const k = Math.min(1, l.t * 1.35);
      let a = k * k * Math.PI / 2;                    // gravedad: acelera
      if (k >= 1) a += Math.sin(l.t * 9) * Math.exp(-(l.t - 0.74) * 3) * 0.05;
      _lyaw.setFromAxisAngle(YAXIS, l.yaw);
      _ltilt.setFromAxisAngle(ZAXIS, -a);
      l.g.quaternion.copy(_lyaw).multiply(_ltilt);
    }
  };
  for (let i = -2; i <= 2; i++) {
    if (i === 0) continue;
    lamp(i * 26, 8.2, -Math.PI / 2);
    lamp(i * 26 + 13, -8.2, Math.PI / 2);
    lamp(8.2, i * 26, Math.PI);
    lamp(-8.2, i * 26 + 13, 0);
  }

  // ===== obstáculos de calle: cobertura tipo campo de batalla =====
  // vallas de hormigón, nidos de sacos, vallas de malla y palets: el mismo
  // papel que en una urbanita de guerra — cobertura real para el combate
  {
    const concObs = new THREE.MeshStandardMaterial({ color: 0x9b968c, roughness: 0.9 });
    const concDark = new THREE.MeshStandardMaterial({ color: 0x6f6b63, roughness: 0.92 });
    const sandMat = new THREE.MeshStandardMaterial({ color: 0x8a7a52, roughness: 1 });
    applyWeathering(sandMat, "prop"); // desgaste en espacio de mundo
    sandMat.userData.surface = "dirt"; // impactos (fx.surfaceOf)
    const sandMat2 = new THREE.MeshStandardMaterial({ color: 0x77683f, roughness: 1 });
    const palletMat = new THREE.MeshStandardMaterial({ color: 0x77552e, roughness: 0.85 });
    applyWeathering(palletMat, "prop"); // desgaste en espacio de mundo
    palletMat.userData.surface = "wood"; // impactos (fx.surfaceOf)
    const rustMat = new THREE.MeshStandardMaterial({ color: 0x5e3a24, roughness: 0.8, metalness: 0.3 });
    applyWeathering(rustMat, "metal"); // desgaste en espacio de mundo
    // textura de malla soldada: rejilla diagonal con alfa
    const chainTex = canvasTexture(64, (g, s) => {
      g.clearRect(0, 0, s, s);
      g.strokeStyle = "rgba(190,200,205,0.9)";
      g.lineWidth = 2;
      for (let i = -s; i < s * 2; i += 8) {
        g.beginPath(); g.moveTo(i, 0); g.lineTo(i + s, s); g.stroke();
        g.beginPath(); g.moveTo(i + s, 0); g.lineTo(i, s); g.stroke();
      }
    });
    chainTex.wrapS = chainTex.wrapT = THREE.RepeatWrapping;
    chainTex.repeat.set(4, 2);
    const chainMat = new THREE.MeshStandardMaterial({
      map: chainTex, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide,
      metalness: 0.6, roughness: 0.5,
    });
    // valla de hormigón (jersey): base ancha, lomo estrecho, remate biselado
    const jersey = (x, z, rotY) => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.55, 0.34), concObs);
      body.position.y = 0.55; body.castShadow = S; body.receiveShadow = S;
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.28, 0.62), concObs);
      skirt.position.y = 0.14; skirt.castShadow = S; skirt.receiveShadow = S;
      const cap = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.18, 0.22), concDark);
      cap.position.y = 0.91; cap.castShadow = S;
      g.add(body, skirt, cap);
      // franjas de pintura despostillada
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.21, 0.12, 0.35),
        new THREE.MeshStandardMaterial({ color: 0xa83a22, roughness: 0.85 }));
      stripe.position.y = 0.72;
      g.add(stripe);
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      scene.add(g);
      const along = Math.abs(Math.cos(rotY)) > 0.5;
      collider(x, z, along ? 2.2 : 0.62, along ? 0.62 : 2.2, 1.0);
      ao(x, z, 1.3);
    };
    // nido de sacos: hileras alternas, 4 filas de altura
    const sandbagNest = (x, z, rotY) => {
      const g = new THREE.Group();
      const bagGeo = new THREE.BoxGeometry(0.62, 0.24, 0.36);
      for (let r = 0; r < 4; r++) {
        const n = r % 2 ? 3 : 4;
        for (let i = 0; i < n; i++) {
          const bag = new THREE.Mesh(bagGeo, r % 2 ? sandMat2 : sandMat);
          bag.position.set((i - (n - 1) / 2) * 0.58, 0.13 + r * 0.21, (rng() - 0.5) * 0.06);
          bag.rotation.y = (rng() - 0.5) * 0.25;
          bag.rotation.z = (rng() - 0.5) * 0.12;
          bag.castShadow = S; bag.receiveShadow = S;
          g.add(bag);
        }
      }
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      scene.add(g);
      const along = Math.abs(Math.cos(rotY)) > 0.5;
      collider(x, z, along ? 2.3 : 0.55, along ? 0.55 : 2.3, 1.05);
      ao(x, z, 1.4);
    };
    // tramo de valla de malla con postes y alambre de púas encima
    const chainFence = (x, z, rotY, len = 2.6) => {
      const g = new THREE.Group();
      const net = new THREE.Mesh(new THREE.PlaneGeometry(len, 1.9), chainMat);
      net.position.y = 1.05;
      g.add(net);
      for (const px of [-len / 2, 0, len / 2]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.05, 8), rustMat);
        post.position.set(px, 1.02, 0);
        post.castShadow = S;
        g.add(post);
      }
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, len, 6), rustMat);
      top.rotation.z = Math.PI / 2;
      top.position.y = 2.02;
      g.add(top);
      // espiral de púas: torus pequeño repetido a lo largo del tramo
      const coilGeo = new THREE.TorusGeometry(0.14, 0.012, 5, 10);
      for (let i = 0; i < 5; i++) {
        const coil = new THREE.Mesh(coilGeo, rustMat);
        coil.position.set(-len / 2 + 0.25 + i * (len - 0.5) / 4, 2.16, 0);
        coil.rotation.y = Math.PI / 2;
        g.add(coil);
      }
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      scene.add(g);
      const along = Math.abs(Math.cos(rotY)) > 0.5;
      collider(x, z, along ? len : 0.12, along ? 0.12 : len, 2.0);
    };
    // palets: 2-3 apilados con listones
    const pallets = (x, z, rotY) => {
      const g = new THREE.Group();
      const n = 2 + Math.floor(rng() * 2);
      for (let i = 0; i < n; i++) {
        const deck = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.05, 0.9), palletMat);
        deck.position.set((rng() - 0.5) * 0.08, 0.12 + i * 0.16, (rng() - 0.5) * 0.08);
        deck.rotation.y = (rng() - 0.5) * 0.3;
        deck.castShadow = S; deck.receiveShadow = S;
        g.add(deck);
        for (const bx of [-0.4, 0, 0.4]) {
          const blk = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 0.8), palletMat);
          blk.position.set(bx, 0.05 + i * 0.16, deck.position.z);
          blk.rotation.y = deck.rotation.y;
          g.add(blk);
        }
      }
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      scene.add(g);
      collider(x, z, 1.1, 0.9, 0.12 + n * 0.16);
      ao(x, z, 0.8);
    };
    // distribución: cortes de calle y accesos, lejos del spawn central
    jersey(6, -24, 0.12);
    jersey(-7.5, 20, -0.2);
    jersey(20, 7, Math.PI / 2 + 0.15);
    sandbagNest(-5, -14, 0.35);
    sandbagNest(16, -8, -0.5);
    sandbagNest(-20, 4, Math.PI / 2 - 0.1);
    chainFence(9, 18, 0.05);
    chainFence(-18, -22, Math.PI / 2);
    pallets(-12, 10, 0.4);
    pallets(24, -18, -0.3);
  }

  // ===== garaje-taller entrable (set-piece industrial como en capturas CoD) =====
  {
    const GX = -36, GZ = -19, GW = 10, GD = 8, GH = 3.4, T = 0.3;
    const conc = new THREE.MeshStandardMaterial({ color: 0x8a877e, roughness: 0.92 });
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x55534e, roughness: 0.82, metalness: 0.12 });
    applyWeathering(floorMat, "concrete"); // desgaste en espacio de mundo
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x6a4a26, roughness: 0.75 });
    applyWeathering(woodMat, "prop"); // desgaste en espacio de mundo
    woodMat.userData.surface = "wood"; // impactos (fx.surfaceOf)
    // suelo con mancha de aceite
    box(floorMat, GW, 0.14, GD, GX, 0.07, GZ);
    const oil = new THREE.Mesh(new THREE.PlaneGeometry(4.5, 3.2), grimeMat);
    oil.rotation.x = -Math.PI / 2;
    oil.rotation.z = 0.6;
    oil.position.set(GX + 1, 0.15, GZ);
    scene.add(oil);
    // paredes: norte, sur y oeste macizas; este con el portal de 2,8 m al centro
    box(conc, GW, GH, T, GX, GH / 2, GZ - GD / 2); collider(GX, GZ - GD / 2, GW, T, GH);
    box(conc, GW, GH, T, GX, GH / 2, GZ + GD / 2); collider(GX, GZ + GD / 2, GW, T, GH);
    box(conc, T, GH, GD, GX - GW / 2, GH / 2, GZ); collider(GX - GW / 2, GZ, T, GD, GH);
    const segW = (GD - 2.8) / 2;
    box(conc, T, GH, segW, GX + GW / 2, GH / 2, GZ - GD / 2 + segW / 2);
    collider(GX + GW / 2, GZ - GD / 2 + segW / 2, T, segW, GH);
    box(conc, T, GH, segW, GX + GW / 2, GH / 2, GZ + GD / 2 - segW / 2);
    collider(GX + GW / 2, GZ + GD / 2 - segW / 2, T, segW, GH);
    box(conc, T, GH - 2.4, 2.8, GX + GW / 2, GH - (GH - 2.4) / 2, GZ); // dintel
    // techo con alero
    box(conc, GW + 0.5, 0.22, GD + 0.5, GX, GH + 0.11, GZ);
    // enrollable a medio bajar en el muro oeste (chapa ondulada)
    box(metalDark, 0.07, 1.7, 3.4, GX - GW / 2 + 0.08, GH - 0.95, GZ);
    // banco de trabajo con herramientas
    box(woodMat, 3.2, 0.09, 0.7, GX - 2, 0.95, GZ - GD / 2 + 0.55);
    collider(GX - 2, GZ - GD / 2 + 0.55, 3.2, 0.7, 1.0);
    for (const lx of [-1.45, 1.45]) {
      box(metalDark, 0.08, 0.95, 0.6, GX - 2 + lx, 0.47, GZ - GD / 2 + 0.55);
    }
    box(metalDark, 0.5, 0.14, 0.3, GX - 2.9, 1.07, GZ - GD / 2 + 0.5);   // caja herramientas
    box(acMat, 0.3, 0.22, 0.24, GX - 1.2, 1.1, GZ - GD / 2 + 0.6);       // torno pequeño
    // estantería con cajas en el muro oeste
    for (const yy of [1.1, 1.8]) {
      box(metalDark, 0.5, 0.06, 3.0, GX - GW / 2 + 0.45, yy, GZ + 1.2);
    }
    collider(GX - GW / 2 + 0.45, GZ + 1.2, 0.5, 3.0, 1.9);
    box(woodMat, 0.4, 0.35, 0.4, GX - GW / 2 + 0.45, 1.32, GZ + 0.4);
    box(acMat, 0.36, 0.3, 0.36, GX - GW / 2 + 0.45, 1.28, GZ + 1.4);
    box(woodMat, 0.36, 0.4, 0.36, GX - GW / 2 + 0.45, 2.03, GZ + 2.1);
    // neumáticos apilados en la esquina noreste
    const tireGeo = new THREE.TorusGeometry(0.32, 0.13, 8, 16);
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.95 });
    tireMat.userData.surface = "soft"; // impactos (fx.surfaceOf)
    for (let i = 0; i < 3; i++) {
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.rotation.x = Math.PI / 2;
      tire.position.set(GX + GW / 2 - 0.8, 0.14 + i * 0.24, GZ - GD / 2 + 0.7);
      tire.castShadow = S;
      scene.add(tire);
    }
    // bidéles oxidados
    const drumMat = new THREE.MeshStandardMaterial({ color: 0x7a3a22, roughness: 0.7, metalness: 0.4 });
    for (const [dx, dz] of [[3.2, 2.6], [3.7, 1.9]]) {
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 12), drumMat);
      drum.position.set(GX + dx, 0.45, GZ + dz);
      drum.castShadow = S;
      scene.add(drum);
    }
    // tubería por el techo de largo a largo
    const cp = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, GW - 1, 8), metalDark);
    cp.rotation.z = Math.PI / 2;
    cp.position.set(GX, GH - 0.35, GZ + GD / 2 - 0.8);
    scene.add(cp);
    // fluorescentes parpadeantes (como los tubos viejos de la referencia)
    const tubeMat = new THREE.MeshStandardMaterial({
      color: 0xe8f2f4, emissive: 0xd8ecf2, emissiveIntensity: 2.2, roughness: 0.4,
    });
    box(tubeMat, 1.3, 0.07, 0.14, GX - 1.5, GH - 0.18, GZ - 1.2, 0, true);
    box(tubeMat, 1.3, 0.07, 0.14, GX + 1.8, GH - 0.18, GZ + 1.4, 0, true);
    const fl = new THREE.PointLight(0xcfe8f0, 10, 11, 2);
    fl.position.set(GX, GH - 0.5, GZ);
    scene.add(fl);
    world.flickers = [{ light: fl, mat: tubeMat, base: 10, t: Math.random() * 10 }];
    world.updateFlicker = (dt) => {
      for (const f of world.flickers) {
        f.t += dt;
        // zumbido del tubo: ruido sutil + cortes ocasionales
        const n = Math.sin(f.t * 47) * Math.sin(f.t * 13.7) * Math.sin(f.t * 3.1);
        let k = 0.82 + 0.18 * n;
        if (Math.sin(f.t * 0.9) > 0.985) k *= 0.25;
        f.light.intensity = f.base * k;
        f.mat.emissiveIntensity = 2.2 * k;
      }
    };
    // anclaje al suelo
    ao(GX, GZ, GW * 0.62, GD * 0.62);
  }

  // ===== búnker con puerta acorazada (set-piece de la referencia) =====
  // puerta de bóveda con volantes que se abre al acercarse; dentro, un
  // depósito de suministro (botín con enfriamiento) bajo una bombilla cálida
  {
    const BX = 40, BZ = -22, BW = 7, BD = 5, BH = 2.8, T = 0.35;
    const concB = new THREE.MeshStandardMaterial({ color: 0x7e7c74, roughness: 0.94 });
    const floorB = new THREE.MeshStandardMaterial({ color: 0x4e4c47, roughness: 0.8, metalness: 0.15 });
    // suelo elevado y los cuatro muros (el oeste con portal de 1,4 m)
    box(floorB, BW, 0.16, BD, BX, 0.08, BZ);
    box(concB, BW, BH, T, BX, BH / 2, BZ - BD / 2); collider(BX, BZ - BD / 2, BW, T, BH);
    box(concB, BW, BH, T, BX, BH / 2, BZ + BD / 2); collider(BX, BZ + BD / 2, BW, T, BH);
    box(concB, T, BH, BD, BX + BW / 2, BH / 2, BZ); collider(BX + BW / 2, BZ, T, BD, BH);
    const segD = (BD - 1.4) / 2;
    box(concB, T, BH, segD, BX - BW / 2, BH / 2, BZ - BD / 2 + segD / 2);
    collider(BX - BW / 2, BZ - BD / 2 + segD / 2, T, segD, BH);
    box(concB, T, BH, segD, BX - BW / 2, BH / 2, BZ + BD / 2 - segD / 2);
    collider(BX - BW / 2, BZ + BD / 2 - segD / 2, T, segD, BH);
    box(concB, T, BH - 2.05, 1.4, BX - BW / 2, BH - (BH - 2.05) / 2, BZ); // dintel
    // techo con alero, respiradero y antena
    box(concB, BW + 0.6, 0.28, BD + 0.6, BX, BH + 0.14, BZ);
    const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.7, 10), metalDark);
    vent.position.set(BX + 2, BH + 0.6, BZ - 1);
    vent.castShadow = S;
    scene.add(vent);
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.03, 2.6, 6), metalDark);
    ant.position.set(BX - 2.4, BH + 1.5, BZ + 1.4);
    scene.add(ant);
    // marco de acero del portal
    box(metalDark, 0.12, 2.05, 0.12, BX - BW / 2, 1.02, BZ - 0.72);
    box(metalDark, 0.12, 2.05, 0.12, BX - BW / 2, 1.02, BZ + 0.72);
    box(metalDark, 0.12, 0.12, 1.56, BX - BW / 2, 2.02, BZ);

    // --- puerta de bóveda: disco con pernos, volantes y bisagra lateral ---
    const vaultMat = new THREE.MeshStandardMaterial({ color: 0x4a5560, metalness: 0.85, roughness: 0.38 });
    applyWeathering(vaultMat, "metal"); // desgaste en espacio de mundo
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x8a2a22, metalness: 0.6, roughness: 0.45 });
    const hinge = new THREE.Group();
    hinge.position.set(BX - BW / 2 - 0.06, 0, BZ + 0.98); // bisagra en el borde sur
    const door = new THREE.Group();
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.98, 0.98, 0.16, 24), vaultMat);
    disc.rotation.z = Math.PI / 2; // el eje del cilindro apunta a ±X
    disc.position.set(0, 1.0, -0.98);
    disc.castShadow = S;
    door.add(disc);
    // aros concéntricos en la cara
    for (const r of [0.62, 0.8]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.03, 8, 28), vaultMat);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(-0.09, 1.0, -0.98);
      door.add(ring);
    }
    // pernos alrededor del borde
    const boltGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.06, 8);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const bolt = new THREE.Mesh(boltGeo, vaultMat);
      bolt.rotation.z = Math.PI / 2;
      bolt.position.set(-0.1, 1.0 + Math.sin(a) * 0.88, -0.98 + Math.cos(a) * 0.88);
      door.add(bolt);
    }
    // volantes: dos rodes con radios (uno grande al centro, uno pequeño arriba)
    const wheel = (yy, zz, r) => {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(r, 0.035, 8, 22), wheelMat);
      rim.rotation.y = Math.PI / 2;
      rim.position.set(-0.18, yy, zz);
      door.add(rim);
      for (let i = 0; i < 3; i++) {
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.04, r * 2, 0.05), wheelMat);
        spoke.position.set(-0.18, yy, zz);
        spoke.rotation.x = (i / 3) * Math.PI;
        door.add(spoke);
      }
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.12, 10), wheelMat);
      hub.rotation.z = Math.PI / 2;
      hub.position.set(-0.18, yy, zz);
      door.add(hub);
    };
    wheel(1.0, -0.98, 0.3);
    // bisagra: dos muslos de acero uniendo la puerta al marco
    for (const hy of [0.45, 1.55]) {
      const knuckle = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.3, 8), metalDark);
      knuckle.position.set(0, hy, 0);
      hinge.add(knuckle);
    }
    hinge.add(door);
    scene.add(hinge);

    // interior: bombilla cálida colgante, estantería y cajas de suministro
    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0xf4e8c8, emissive: 0xffd9a0, emissiveIntensity: 2.4, roughness: 0.4,
    });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), bulbMat);
    bulb.position.set(BX + 0.5, BH - 0.35, BZ);
    scene.add(bulb);
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.35, 5), metalDark);
    cord.position.set(BX + 0.5, BH - 0.17, BZ);
    scene.add(cord);
    const bl = new THREE.PointLight(0xffc890, 8, 9, 2);
    bl.position.copy(bulb.position);
    scene.add(bl);
    (world.flickers = world.flickers || []).push({ light: bl, mat: bulbMat, base: 8, t: Math.random() * 10 });
    // estantería con cajas al este
    const woodB = new THREE.MeshStandardMaterial({ color: 0x6a4a26, roughness: 0.8 });
    for (const yy of [1.0, 1.7]) {
      box(metalDark, 0.5, 0.06, 3.2, BX + BW / 2 - 0.55, yy, BZ);
    }
    collider(BX + BW / 2 - 0.55, BZ, 0.5, 3.2, 1.8);
    box(woodB, 0.4, 0.34, 0.4, BX + BW / 2 - 0.55, 1.2, BZ - 1.0);
    box(woodB, 0.36, 0.3, 0.36, BX + BW / 2 - 0.55, 1.18, BZ + 0.3);
    box(woodB, 0.4, 0.36, 0.4, BX + BW / 2 - 0.55, 1.9, BZ + 1.1);
    // cajas de munición en el suelo (el botín sale de aquí)
    const lootPos = new THREE.Vector3(BX + 0.5, 0, BZ + 1.2);
    box(woodB, 0.7, 0.45, 0.5, BX + 1.6, 0.38, BZ - 1.4);
    collider(BX + 1.6, BZ - 1.4, 0.7, 0.5, 0.6);
    // pintura de aviso en el marco (amarillo/negro)
    const hazMat = new THREE.MeshStandardMaterial({ color: 0xc8a018, roughness: 0.8 });
    box(hazMat, 0.06, 0.5, 0.3, BX - BW / 2 - 0.08, 0.3, BZ - 0.85, 0, true);
    box(hazMat, 0.06, 0.5, 0.3, BX - BW / 2 - 0.08, 0.3, BZ + 0.85, 0, true);
    // anclaje al suelo
    ao(BX, BZ, BW * 0.62, BD * 0.62);

    // lógica de puerta: se abre por proximidad, el suministro se recarga solo
    world.bunker = {
      pos: new THREE.Vector3(BX - BW / 2 - 1.6, 0, BZ), // punto de disparo del sensor
      hinge, cooldown: 0, angle: 0,
      lootPos, onLoot: null,
    };
    world.updateBunker = (dt, pp) => {
      const b = world.bunker;
      const d = Math.hypot(pp.x - b.pos.x, pp.z - b.pos.z);
      const want = d < 3.4;
      b.angle += ((want ? -1.95 : 0) - b.angle) * Math.min(1, dt * 2.6);
      b.hinge.rotation.y = b.angle;
      b.cooldown = Math.max(0, b.cooldown - dt);
      // el suministro aparece cuando la puerta ya está abierta del todo
      if (want && b.cooldown === 0 && b.angle < -1.7) {
        b.cooldown = 45;
        b.onLoot?.(b.lootPos);
      }
    };
  }

  // ===== helicóptero de refuerzo (sobrevuelo en las oleadas de jefe) =====
  world.heli = null;
  world.flyHeli = () => {
    if (world.heli) return false;
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x2c332a, roughness: 0.6, metalness: 0.3 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x101820, roughness: 0.15, metalness: 0.6 });
    glassMat.userData.surface = "glass"; // impactos (fx.surfaceOf)
    // fuselaje, morro y cabina
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.7, 4.6), bodyMat);
    g.add(body);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.85, 10, 8), bodyMat);
    nose.scale.set(1, 0.9, 1.3);
    nose.position.set(0, -0.15, -2.6);
    g.add(nose);
    const cock = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.8, 1.2), glassMat);
    cock.position.set(0, 0.35, -2.2);
    g.add(cock);
    // motoorreductores y tubo de cola
    const eng = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.6, 1.6), bodyMat);
    eng.position.set(0, 1.0, 0.4);
    g.add(eng);
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.4, 4.4, 8), bodyMat);
    boom.rotation.x = Math.PI / 2;
    boom.position.set(0, 0.35, 4.2);
    g.add(boom);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.3, 0.8), bodyMat);
    fin.position.set(0, 0.9, 6.2);
    g.add(fin);
    // patinos
    for (const sx of [-0.8, 0.8]) {
      const skid = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.4, 6), metalDark);
      skid.rotation.x = Math.PI / 2;
      skid.position.set(sx, -1.25, -0.3);
      g.add(skid);
      for (const sz of [-1, 0.6]) {
        const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.7, 5), metalDark);
        strut.position.set(sx, -0.9, sz);
        strut.rotation.z = sx > 0 ? -0.25 : 0.25;
        g.add(strut);
      }
    }
    // rotor principal: dos palas + disco difuso que sugiere velocidad
    const rotor = new THREE.Group();
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.5 });
    for (let i = 0; i < 2; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.05, 0.4), bladeMat);
      blade.rotation.y = i * Math.PI / 2;
      rotor.add(blade);
    }
    rotor.position.set(0, 1.45, 0);
    g.add(rotor);
    const blur = new THREE.Mesh(new THREE.CircleGeometry(3.7, 24),
      new THREE.MeshBasicMaterial({ color: 0x9aa4ac, transparent: true, opacity: 0.10, side: THREE.DoubleSide, depthWrite: false }));
    blur.rotation.x = -Math.PI / 2;
    blur.position.set(0, 1.46, 0);
    g.add(blur);
    // rotor de cola
    const tail = new THREE.Group();
    for (let i = 0; i < 2; i++) {
      const tb = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.1, 0.14), bladeMat);
      tb.rotation.x = i * Math.PI / 2;
      tail.add(tb);
    }
    tail.position.set(0.12, 0.9, 6.2);
    g.add(tail);
    // foco de búsqueda con cono visible (sólo se nota de noche)
    const hl = new THREE.SpotLight(0xe8f2ff, 0, 90, 0.16, 0.4, 1.2);
    hl.position.set(0, -1.0, -1.6);
    const ht = new THREE.Object3D();
    scene.add(hl, ht);
    hl.target = ht;
    const hcone = new THREE.Mesh(new THREE.ConeGeometry(4.5, 40, 14, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xdfeaff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
        depthWrite: false, side: THREE.DoubleSide,
      }));
    scene.add(hcone);
    scene.add(g);
    // ruta: cruza el mapa a ~45 m por un azimuth al azar
    const a = rng() * Math.PI * 2;
    const from = new THREE.Vector3(Math.cos(a) * 140, 44 + rng() * 12, Math.sin(a) * 140);
    const to = new THREE.Vector3(-Math.cos(a) * 140, 44 + rng() * 12, -Math.sin(a) * 140);
    g.position.copy(from);
    world.heli = { g, rotor, tail, hl, ht, hcone, from, to, t: 0, dur: 16, dropped: false };
    return true;
  };
  // caja de suministro con paracaídas: la suelta el helicóptero a media ruta
  world.dropSupply = (pos, onLand) => {
    if (world.supply) return;
    const g = new THREE.Group();
    const crate = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.5, 0.62),
      new THREE.MeshStandardMaterial({ color: 0x6a4a26, roughness: 0.85 }));
    crate.position.y = 0.25;
    crate.castShadow = S;
    g.add(crate);
    // franjas de aviso en la caja
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.63, 0.1, 0.63),
      new THREE.MeshStandardMaterial({ color: 0xc8a018, roughness: 0.8 }));
    stripe.position.y = 0.3;
    g.add(stripe);
    // paracaídas: dosel naranja y cuatro cuerdas
    const canopy = new THREE.Mesh(
      new THREE.SphereGeometry(1.5, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2.2),
      new THREE.MeshStandardMaterial({ color: 0xd8641e, roughness: 0.8, side: THREE.DoubleSide }));
    canopy.position.y = 3.1;
    g.add(canopy);
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xdddddd });
    for (let i = 0; i < 4; i++) {
      const a2 = (i / 4) * Math.PI * 2 + 0.4;
      const line = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 2.75, 4), lineMat);
      line.position.set(Math.cos(a2) * 0.55, 1.75, Math.sin(a2) * 0.55);
      line.rotation.z = Math.cos(a2) * 0.38;
      line.rotation.x = -Math.sin(a2) * 0.38;
      g.add(line);
    }
    scene.add(g);
    g.position.copy(pos);
    world.supply = { g, crate, canopy, vy: 0, t: 0, landed: false, onLand };
  };
  world.updateSupply = (dt) => {
    const s = world.supply;
    if (!s) return;
    s.t += dt;
    if (!s.landed) {
      s.vy = Math.max(-6.5, s.vy - 9 * dt);        // caída con velocidad terminal
      s.g.position.y += s.vy * dt;
      s.g.position.x += Math.sin(s.t * 1.1) * 0.5 * dt;  // balanceo
      s.g.rotation.y += dt * 0.4;
      if (s.g.position.y <= 0.02) {
        s.landed = true;
        s.g.position.y = 0;
        // el aterrizaje levanta polvo y la caja se queda un rato
        if (world.fxRef) {
          for (let i = 0; i < 3; i++) {
            world.fxRef.smoke(new THREE.Vector3(
              s.g.position.x + (rng() - 0.5) * 1.2, 0.15, s.g.position.z + (rng() - 0.5) * 1.2), 0.7);
          }
        }
        s.canopy.visible = false;                   // el paracaídas se desinfla
        for (const o of s.g.children) {
          if (o.geometry?.type === "CylinderGeometry" && o.material.color.getHex() === 0xdddddd) o.visible = false;
        }
        s.onLand?.(s.g.position.clone());
      }
    } else if (s.t > 26) {
      // se hunde y desaparece si nadie la recoge
      const k = Math.min(1, (s.t - 26) / 1.5);
      s.g.position.y = -k * 1.2;
      s.g.traverse((o) => { if (o.material) { o.material.transparent = true; o.material.opacity = 1 - k; } });
      if (k >= 1) {
        scene.remove(s.g);
        disposeTree(s.g); // la caja y el paracaídas liberan su GPU
        world.supply = null;
      }
    }
  };
  world.updateHeli = (dt, pp) => {
    const h = world.heli;
    if (!h) return;
    h.t += dt;
    const k = Math.min(1, h.t / h.dur);
    h.g.position.lerpVectors(h.from, h.to, k);
    h.g.position.y += Math.sin(h.t * 1.3) * 0.6;         // vaivén suave
    // morro hacia la ruta
    h.g.rotation.y = Math.atan2(h.to.x - h.from.x, h.to.z - h.from.z) + Math.PI;
    h.g.rotation.z = Math.sin(h.t * 0.9) * 0.05;
    h.rotor.rotation.y += dt * 38;
    h.tail.rotation.x += dt * 45;
    // a media ruta suelta la caja de suministro
    if (!h.dropped && k >= 0.45) {
      h.dropped = true;
      world.onHeliDrop?.(h.g.position.clone());
    }
    // el foco barre el suelo en diagonal; el cono sólo se ve de noche
    const sweep = Math.sin(h.t * 0.5) * 18;
    h.ht.position.set(h.g.position.x + sweep, 0, h.g.position.z + 6);
    const nk = world.todK || 0;
    h.hl.intensity = nk * 900;
    h.hcone.material.opacity = nk * 0.05;
    // el cono cuelga del fuselaje hasta el punto de impacto
    const mid = h.hcone.position;
    mid.set(
      (h.g.position.x + h.ht.position.x) / 2, h.g.position.y / 2,
      (h.g.position.z + h.ht.position.z) / 2
    );
    h.hcone.scale.set(1, h.g.position.y / 40, 1);
    h.hcone.lookAt(h.ht.position);
    h.hcone.rotateX(-Math.PI / 2); // el ápice queda arriba, en el fuselaje
    if (h.t >= h.dur) {
      scene.remove(h.g, h.hl, h.hl.target, h.hcone);
      // el helicóptero de refuerzo se construyó para esta pasada: fuera de
      // escena, fuera de la GPU (la luz y su objetivo no son mesh)
      // (patines y riostas usan metalDark, compartido con medio barrio y con
      // sus lotes fusionados: liberarlo forzaba a recompilarlo)
      disposeTree(h.g, new Set([metalDark]));
      if (h.hcone) disposeTree(h.hcone);
      world.heli = null;
    }
  };

  // ===== vapor de arquetas y conductos (atmósfera de ciudad) =====
  {
    const steamTex = (() => {
      const c = document.createElement("canvas");
      c.width = c.height = 64;
      const g = c.getContext("2d");
      const gr = g.createRadialGradient(32, 32, 2, 32, 32, 30);
      gr.addColorStop(0, "rgba(255,255,255,0.55)");
      gr.addColorStop(0.5, "rgba(255,255,255,0.18)");
      gr.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = gr;
      g.fillRect(0, 0, 64, 64);
      return new THREE.CanvasTexture(c);
    })();
    const coverMat = new THREE.MeshStandardMaterial({ color: 0x24262a, metalness: 0.7, roughness: 0.55 });
    const coverGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.07, 14);
    const ventGeo = new THREE.BoxGeometry(0.9, 0.5, 0.7);
    // cuatro focos: rejilla de conducto en acera y tapas de registro en calzada
    const spots = [
      { x: -9, z: 20, vent: true }, { x: 13, z: -15, vent: false },
      { x: -22, z: -9, vent: false }, { x: 17, z: 27, vent: true },
      { x: -14, z: -26, vent: false }, { x: 26, z: 6, vent: false },
    ];
    world.steam = [];
    for (const sp of spots) {
      if (sp.vent) {
        const vent = new THREE.Mesh(ventGeo, coverMat);
        vent.position.set(sp.x, 0.25, sp.z);
        vent.castShadow = S;
        scene.add(vent);
        // rejillas oscuras en la cara visible
        for (let i = 0; i < 3; i++) {
          const slat = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.05, 0.02),
            new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.9 }));
          slat.position.set(sp.x, 0.14 + i * 0.12, sp.z + 0.36);
          scene.add(slat);
        }
      } else {
        const cover = new THREE.Mesh(coverGeo, coverMat);
        cover.position.set(sp.x, 0.035, sp.z);
        cover.receiveShadow = S;
        scene.add(cover);
      }
      // columna de vapor: 10 partículas con ciclo de vida y balanceo
      const N = 10;
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(N * 3);
      const seed = [];
      for (let i = 0; i < N; i++) seed.push(Math.random());
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.PointsMaterial({
        map: steamTex, size: 1.5, transparent: true, opacity: 0.17,
        depthWrite: false, color: 0xc8d2d6, sizeAttenuation: true,
      });
      const pts = new THREE.Points(geo, mat);
      pts.frustumCulled = false;
      scene.add(pts);
      world.steam.push({ pos, geo, seed, pts, mat, x: sp.x, z: sp.z, t: Math.random() * 4 });
    }
    world.updateSteam = (dt) => {
      for (const s of world.steam) {
        s.t += dt;
        for (let i = 0; i < s.seed.length; i++) {
          const ph = (s.t * 0.16 + s.seed[i]) % 1;      // vida 0..1
          const y = 0.2 + ph * 3.4;
          s.pos[i * 3] = s.x + Math.sin(s.t * 0.7 + i * 2.1) * 0.3 * ph + ph * 0.5;
          s.pos[i * 3 + 1] = y;
          s.pos[i * 3 + 2] = s.z + Math.cos(s.t * 0.5 + i * 1.7) * 0.25 * ph;
        }
        s.geo.attributes.position.needsUpdate = true;
        // el vapor se nota más con frío (noche) y se desvanece arriba
        s.mat.opacity = 0.17 + THREE.MathUtils.clamp((world.todK || 0) - 1, 0, 1) * 0.10;
      }
    };

    // ===== coche de patrulla accidentado en la avenida =====
    // narrativa del lugar: choca contra el bordillo, capó doblado y el
    // rotador sigue intermitente (rojo/azul) sobre el tejado
    {
      const paint = new THREE.MeshStandardMaterial({ color: 0xd8dbde, roughness: 0.45, metalness: 0.35 });
      const paintDark = new THREE.MeshStandardMaterial({ color: 0x1a2230, roughness: 0.5, metalness: 0.4 });
      const glassM = new THREE.MeshStandardMaterial({ color: 0x10151c, roughness: 0.15, metalness: 0.6 });
      const rubber = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.9 });
      const g = new THREE.Group();
      const lower = new THREE.Mesh(new THREE.BoxGeometry(4.3, 0.5, 1.85), paintDark);
      lower.position.y = 0.55; lower.castShadow = S; lower.receiveShadow = S;
      const body = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.42, 1.8), paint);
      body.position.y = 0.97; body.castShadow = S;
      // franja azul de patrulla en los flancos
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(4.12, 0.16, 1.82), paintDark);
      stripe.position.y = 0.85;
      // cabina acristalada ( parabrisas reventado: cristal oscuro inclinado )
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.55, 1.6), glassM);
      cabin.position.set(-0.25, 1.42, 0); cabin.castShadow = S;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.08, 1.5), paint);
      roof.position.set(-0.3, 1.72, 0);
      // capó doblado hacia arriba por el golpe
      const hood = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.06, 1.7), paint);
      hood.position.set(1.5, 1.12, 0.05); hood.rotation.z = -0.38; hood.castShadow = S;
      // paragolpes torcido
      const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.3, 1.8), metalDark);
      bumper.position.set(2.18, 0.5, 0); bumper.rotation.z = 0.15; bumper.rotation.y = 0.06;
      // ruedas: la delantera derecha desinflada (achatada)
      for (const [wx, wz] of [[1.45, 0.88], [1.45, -0.88], [-1.45, 0.88], [-1.45, -0.88]]) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.24, 12), rubber);
        w.rotation.x = Math.PI / 2;
        w.position.set(wx, wx > 0 && wz > 0 ? 0.26 : 0.33, wz);
        if (wx > 0 && wz > 0) w.scale.y = 0.72;
        w.castShadow = S;
        g.add(w);
      }
      // rotador: base + domos rojo y azul emisivos
      const barBase = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 1.0), metalDark);
      barBase.position.set(-0.3, 1.8, 0);
      const redMat = new THREE.MeshStandardMaterial({
        color: 0x5a0d0d, emissive: 0xff2222, emissiveIntensity: 0.15, roughness: 0.3,
      });
      const blueMat = new THREE.MeshStandardMaterial({
        color: 0x0d1a5a, emissive: 0x3355ff, emissiveIntensity: 0.15, roughness: 0.3,
      });
      const domeR = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.4), redMat);
      domeR.position.set(-0.3, 1.92, 0.28);
      const domeB = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.4), blueMat);
      domeB.position.set(-0.3, 1.92, -0.28);
      const light = new THREE.PointLight(0xff2828, 0.2, 16, 1.8);
      light.position.set(-0.3, 2.3, 0);
      g.add(lower, body, stripe, cabin, roof, hood, bumper, barBase, domeR, domeB, light);
      const PX = -24, PZ = 1.5, pa = 0.55;
      g.position.set(PX, 0, PZ);
      g.rotation.y = pa;
      g.rotation.z = 0.02;                 // apoyado en el bordillo
      scene.add(g);
      // collider AABB del rectángulo rotado
      const ew = Math.abs(Math.cos(pa)) * 4.3 + Math.abs(Math.sin(pa)) * 1.85;
      const ed = Math.abs(Math.sin(pa)) * 4.3 + Math.abs(Math.cos(pa)) * 1.85;
      collider(PX, PZ, ew, ed, 1.6);
      ao(PX, PZ, 2.8);
      // humo del motor: columna propia reutilizando el sistema de vapor
      const N = 8;
      const sgeo = new THREE.BufferGeometry();
      const spos = new Float32Array(N * 3);
      const sseed = [];
      for (let i = 0; i < N; i++) sseed.push(Math.random());
      sgeo.setAttribute("position", new THREE.BufferAttribute(spos, 3));
      const smat = new THREE.PointsMaterial({
        map: steamTex, size: 1.2, transparent: true, opacity: 0.2,
        depthWrite: false, color: 0x8f979c, sizeAttenuation: true,
      });
      const spts = new THREE.Points(sgeo, smat);
      spts.frustumCulled = false;
      scene.add(spts);
      // el capó está en el extremo delantero del coche rotado
      world.steam.push({
        pos: spos, geo: sgeo, seed: sseed, pts: spts, mat: smat,
        x: PX + Math.cos(pa) * 1.5, z: PZ - Math.sin(pa) * 1.5, t: Math.random() * 4,
      });
      world.police = { redMat, blueMat, light, t: 0 };
      world.updatePolice = (dt) => {
        const p = world.police;
        p.t += dt;
        const phase = Math.floor(p.t * 2.2) % 2 === 0;  // rojo y azul se turnan
        const on = (p.t * 9) % 1 < 0.55;                // estrobo dentro del turno
        p.redMat.emissiveIntensity = phase && on ? 2.6 : 0.12;
        p.blueMat.emissiveIntensity = !phase && on ? 2.6 : 0.12;
        p.light.color.setHex(phase ? 0xff2828 : 0x3355ff);
        p.light.intensity = on ? 2.4 : 0.12;
      };
    }

    // ===== coches civiles aparcados a los bordes de la avenida =====
    // vida cotidiana del barrio: cuatro colores, uno con rueda desinflada
    {
      const glassM = new THREE.MeshStandardMaterial({ color: 0x121820, roughness: 0.15, metalness: 0.6 });
      const rubber = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 });
      const metals = metalDark;
      const paints = [0x7a8288, 0x5d4a3a, 0x3d5a66, 0x6e5a72].map(
        (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5, metalness: 0.4 }));
      const parked = (x, z, rotY, pi, flat) => {
        const paint = paints[pi % paints.length];
        const g = new THREE.Group();
        const body = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.5, 1.75), paint);
        body.position.y = 0.62; body.castShadow = S; body.receiveShadow = S;
        const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.5, 1.55), glassM);
        cabin.position.set(-0.15, 1.1, 0); cabin.castShadow = S;
        const roof = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.07, 1.4), paint);
        roof.position.set(-0.18, 1.38, 0);
        const bumpF = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.26, 1.7), metals);
        bumpF.position.set(2.0, 0.42, 0);
        const bumpR = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.26, 1.7), metals);
        bumpR.position.set(-2.0, 0.42, 0);
        g.add(body, cabin, roof, bumpF, bumpR);
        let wi = 0;
        for (const [wx, wz] of [[1.35, 0.83], [1.35, -0.83], [-1.35, 0.83], [-1.35, -0.83]]) {
          const w = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.22, 12), rubber);
          w.rotation.x = Math.PI / 2;
          const deflated = flat === wi;
          w.position.set(wx, deflated ? 0.24 : 0.3, wz);
          if (deflated) w.scale.y = 0.75;
          w.castShadow = S;
          g.add(w);
          wi++;
        }
        g.position.set(x, 0, z);
        g.rotation.y = rotY;
        scene.add(g);
        const along = Math.abs(Math.cos(rotY)) > 0.5;
        collider(x, z, along ? 4.0 : 1.75, along ? 1.75 : 4.0, 1.4);
        ao(x, z, 2.2);
        (world._cars = world._cars || []).push({
          pos: new THREE.Vector3(x, 0.8, z),
          blinkA: null, blinkB: null, t: 0,
        });
        // intermitentes: dos luces naranjas en los faros (se encienden con la alarma)
        const hzMat = new THREE.MeshBasicMaterial({ color: 0xff8820 });
        const car = world._cars[world._cars.length - 1];
        car.blinkA = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 5), hzMat.clone());
        car.blinkB = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 5), hzMat.clone());
        const fx2 = Math.cos(rotY) * 1.9, fz2 = -Math.sin(rotY) * 1.9;
        const sx = Math.sin(rotY) * 0.7, sz = Math.cos(rotY) * 0.7;
        car.blinkA.position.set(x + fx2 + sx, 0.62, z + fz2 + sz);
        car.blinkB.position.set(x + fx2 - sx, 0.62, z + fz2 - sz);
        car.blinkA.visible = false; // sin alarma no gastan rasterizado
        car.blinkB.visible = false;
        scene.add(car.blinkA, car.blinkB);
      };
      // aparcados bordeando la acera sur y la norte de la avenida principal
      parked(-33, 5.6, 0.02, 0, 2);
      parked(-27, 5.7, -0.01, 1);
      parked(8, 5.6, 0.03, 2);
      parked(26, -5.6, Math.PI - 0.02, 3, 0);
      parked(14, -5.7, Math.PI + 0.01, 0);
      parked(-8, -5.6, Math.PI - 0.03, 1, 1);
    }

    // ===== conos y cinta autour del coche patrulla + basura de callejón =====
    {
      const coneMat = new THREE.MeshStandardMaterial({ color: 0xd4571e, roughness: 0.7 });
      const bandMat = new THREE.MeshStandardMaterial({ color: 0xe8e4da, roughness: 0.6 });
      const baseMat = new THREE.MeshStandardMaterial({ color: 0x8a3510, roughness: 0.8 });
      const tapeMat = new THREE.MeshStandardMaterial({ color: 0xd8c23a, roughness: 0.75 });
      const coneTops = [];
      const cone = (x, z) => {
        const g = new THREE.Group();
        const base = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.03, 0.34), baseMat);
        base.position.y = 0.015;
        const body = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.62, 10), coneMat);
        body.position.y = 0.34; body.castShadow = S;
        const band = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.105, 0.12, 10), bandMat);
        band.position.y = 0.42;
        g.add(base, body, band);
        g.position.set(x, 0, z);
        g.rotation.y = rng() * 3;
        scene.add(g);
        coneTops.push(new THREE.Vector3(x, 0.5, z));
      };
      // perímetro suelto autour del patrullín accidentado
      cone(-20.5, 4.6); cone(-25.8, 4.9); cone(-28.3, 0.4);
      cone(-26.5, -3.4); cone(-21.0, -2.6);
      // cinta de advertencia entre conos consecutivos (cuerda recta tensa)
      for (let i = 0; i < coneTops.length - 1; i++) {
        const a = coneTops[i], b = coneTops[i + 1];
        const len = a.distanceTo(b);
        const tape = new THREE.Mesh(new THREE.BoxGeometry(len, 0.055, 0.008), tapeMat);
        tape.position.copy(a).lerp(b, 0.5);
        tape.position.y -= 0.06; // la cinta cuelga un poco
        tape.rotation.y = Math.atan2(b.x - a.x, b.z - a.z) + Math.PI / 2;
        tape.rotation.z = 0.12;
        scene.add(tape);
      }
      // basura de callejón: neumáticas apiladas, cajones y bidones
      const tireMat = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.95 });
      tireMat.userData.surface = "soft"; // impactos (fx.surfaceOf)
      const tires = (x, z, n) => {
        for (let i = 0; i < n; i++) {
          const t = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.19, 12), tireMat);
          t.position.set(x + (rng() - 0.5) * 0.08, 0.1 + i * 0.19, z + (rng() - 0.5) * 0.08);
          t.rotation.y = rng() * 3;
          t.castShadow = S;
          scene.add(t);
        }
      };
      const crateM = new THREE.MeshStandardMaterial({ color: 0x8a6f45, roughness: 0.9 });
      const crate = (x, z, s, ry) => {
        const c = new THREE.Mesh(new THREE.BoxGeometry(s, s * 0.8, s * 0.9), crateM);
        c.position.set(x, s * 0.4, z);
        c.rotation.y = ry;
        c.castShadow = S;
        scene.add(c);
      };
      const drumMat = new THREE.MeshStandardMaterial({ color: 0x3e5a74, roughness: 0.6, metalness: 0.3 });
      const drum = (x, z) => {
        const d = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.82, 12), drumMat);
        d.position.set(x, 0.41, z);
        d.castShadow = S;
        scene.add(d);
        collider(x, z, 0.5, 0.5, 0.8);
      };
      // callejón oeste (entre el bloque grande y el bajo, junto a la tendedera)
      tires(-28.6, -24.5, 4);
      crate(-27.4, -25.2, 0.55, 0.4);
      crate(-27.9, -23.8, 0.45, -0.7);
      drum(-29.0, -20.5);
      // callejón este, detrás del bloque K
      tires(24.6, 20.8, 3);
      crate(23.4, 21.4, 0.6, 1.1);
      drum(25.8, 21.8);
    }

    // ===== depósitos de agua en azoteas + grafitis de fachada =====
    {
      // depósito: cilindro oxidado sobre cuatro patas, con cono y saga
      const tankMat = new THREE.MeshStandardMaterial({ color: 0x7a5238, roughness: 0.75, metalness: 0.25 });
      const legMat = new THREE.MeshStandardMaterial({ color: 0x2c2c2e, roughness: 0.7, metalness: 0.4 });
      const tank = (x, z, h) => {
        const g = new THREE.Group();
        for (const [lx, lz] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.55, 0.08), legMat);
          leg.position.set(lx, 0.27, lz);
          g.add(leg);
        }
        const body = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 1.4, 14), tankMat);
        body.position.y = 1.25; body.castShadow = S;
        const cap = new THREE.Mesh(new THREE.ConeGeometry(0.9, 0.4, 14), tankMat);
        cap.position.y = 2.15; cap.castShadow = S;
        const saga = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.22, 8), legMat);
        saga.position.y = 2.42;
        // aros de refuerzo
        for (const yy of [0.75, 1.75]) {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.03, 6, 16), legMat);
          ring.rotation.x = Math.PI / 2;
          ring.position.y = yy;
          g.add(ring);
        }
        g.add(body, cap, saga);
        g.position.set(x, h, z);
        scene.add(g);
      };
      tank(-40, -36, 9);   // bloque grande del noroeste
      tank(-44, 26, 8);    // bloque del suroeste
      tank(42, 32, 10);    // bloque del noreste
      tank(-56, -2, 11);   // bloque del oeste

      // grafitis: latigazos de spray dibujados en canvas (cada uno distinto)
      const tagTex = (hue) => {
        const c = document.createElement("canvas");
        c.width = 256; c.height = 160;
        const g2 = c.getContext("2d");
        g2.lineCap = "round";
        // trazas gruesas con goterones, como bote agitado
        for (let i = 0; i < 4; i++) {
          g2.strokeStyle = `hsla(${(hue + i * 26) % 360}, 65%, ${50 + i * 5}%, .7)`;
          g2.lineWidth = 6 + Math.random() * 7;
          g2.beginPath();
          let px = 20 + Math.random() * 60, py = 30 + Math.random() * 100;
          g2.moveTo(px, py);
          for (let k = 0; k < 4; k++) {
            const cx = px + 30 + Math.random() * 50;
            const cy = py - 60 + Math.random() * 120;
            px = cx + 20 + Math.random() * 40;
            py = 30 + Math.random() * 100;
            g2.quadraticCurveTo(cx, cy, px, py);
          }
          g2.stroke();
        }
        // estrella suelta (guiño al barrio)
        g2.fillStyle = `hsla(${(hue + 180) % 360}, 80%, 60%, .85)`;
        g2.beginPath();
        const sx = 200 + Math.random() * 30, sy = 30 + Math.random() * 30;
        for (let k = 0; k < 10; k++) {
          const rr = k % 2 ? 7 : 16, aa = (k / 10) * Math.PI * 2 - Math.PI / 2;
          g2[k ? "lineTo" : "moveTo"](sx + Math.cos(aa) * rr, sy + Math.sin(aa) * rr);
        }
        g2.fill();
        const t = new THREE.CanvasTexture(c);
        t.colorSpace = THREE.SRGBColorSpace;
        return t;
      };
      const tag = (x, y, z, ry, hue, w = 1.5) => {
        const m = new THREE.Mesh(
          new THREE.PlaneGeometry(w, w * 0.62),
          new THREE.MeshStandardMaterial({
            map: tagTex(hue), transparent: true, roughness: 0.9, opacity: 0.8,
            polygonOffset: true, polygonOffsetFactor: -2,
          }));
        m.position.set(x, y, z);
        m.rotation.y = ry;
        scene.add(m);
      };
      tag(-34, 1.5, -27.92, 0, 340);            // bloque A, hacia la avenida
      tag(-30.08, 1.4, -12, -Math.PI / 2, 160); // bloque L, callejón oeste
      tag(24, 1.35, 9.42, Math.PI, 45);         // bloque K, hacia el sur
      tag(30.92, 1.5, 30, -Math.PI / 2, 200);   // bloque D, lado oeste
      tag(-52.92, 1.45, -4, Math.PI / 2, 280);  // bloque G, lado este
    }

    // ===== gatos callejeros: deambulan por la avenida y huyen a toda velocidad =====
    world.cats = [];
    const _catPuff = new THREE.Vector3(); // scratch: scares sin basura por frame
    {
      const furMats = [0x2e2a26, 0x8a6f52, 0x6e6e70].map((c) =>
        new THREE.MeshStandardMaterial({ color: c, roughness: 0.95 }));
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0xc8e060 });
      const makeCat = (x, z, fi) => {
        const g = new THREE.Group();
        const m = furMats[fi % furMats.length];
        const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.22, 3, 8), m);
        body.rotation.z = Math.PI / 2; body.position.y = 0.16; body.castShadow = S;
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), m);
        head.position.set(0.2, 0.24, 0);
        const earGeo = new THREE.ConeGeometry(0.03, 0.06, 5);
        const e1 = new THREE.Mesh(earGeo, m); e1.position.set(0.18, 0.32, 0.04);
        const e2 = new THREE.Mesh(earGeo, m); e2.position.set(0.18, 0.32, -0.04);
        const eyeGeo = new THREE.SphereGeometry(0.012, 6, 5);
        const y1 = new THREE.Mesh(eyeGeo, eyeMat); y1.position.set(0.26, 0.25, 0.03);
        const y2 = new THREE.Mesh(eyeGeo, eyeMat); y2.position.set(0.26, 0.25, -0.03);
        const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.02, 0.26, 6), m);
        tail.position.set(-0.24, 0.24, 0); tail.rotation.z = 0.7;
        const legGeo = new THREE.CylinderGeometry(0.018, 0.015, 0.13, 5);
        const legs = [];
        for (const [lx, lz] of [[0.12, 0.05], [0.12, -0.05], [-0.12, 0.05], [-0.12, -0.05]]) {
          const l = new THREE.Mesh(legGeo, m);
          l.position.set(lx, 0.065, lz);
          legs.push(l); g.add(l);
        }
        g.add(body, head, e1, e2, y1, y2, tail);
        g.position.set(x, 0, z);
        scene.add(g);
        world.cats.push({
          g, tail, legs,
          dir: Math.random() * Math.PI * 2,
          speed: 0, restT: 1 + Math.random() * 3,
          home: new THREE.Vector2(x, z),
        });
      };
      makeCat(-6, 0.5); makeCat(9, -1); makeCat(-14, 1.5);
      // el gato huye: update por frame (el jugador llega por parámetro)
      const inCollider = (x, z) => {
        for (const c of world.colliders) {
          if (x > c.minX - 0.15 && x < c.maxX + 0.15 && z > c.minZ - 0.15 && z < c.maxZ + 0.15) return true;
        }
        return false;
      };
      world.updateCats = (dt, pp, foes) => {
        for (const c of world.cats) {
          const g = c.g;
          const dx = g.position.x - pp.x, dz = g.position.z - pp.z;
          const d = Math.hypot(dx, dz);
          // un perro cerca: el gato sale disparando en dirección contraria
          let dogD = Infinity, dogX = 0, dogZ = 0;
          if (foes) {
            for (const f of foes) {
              if (!f.alive || !f.dog) continue;
              const dd = Math.hypot(g.position.x - f.pos.x, g.position.z - f.pos.z);
              if (dd < dogD) { dogD = dd; dogX = f.pos.x; dogZ = f.pos.z; }
            }
          }
          if (dogD < 16) {
            if (!c.fleeing) { c.fleeing = true; sfx.catMeow(0.6); }
            c.dir = Math.atan2(g.position.z - dogZ, g.position.x - dogX);
            c.speed = 4.0;
          } else if (d < 6) {
            if (!c.fleeing) { c.fleeing = true; sfx.catMeow(Math.min(1, d / 6)); }
            c.dir = Math.atan2(dz, dx);
            c.speed = 3.4;
          } else {
            if (d > 12) c.fleeing = false;
            // paseo: anda un rato, descansa otro
            c.restT -= dt;
            if (c.restT <= 0) {
              c.restT = 1.5 + Math.random() * 3.5;
              c.dir = Math.random() * Math.PI * 2;
              // volver al barrio de origen si se aleja demasiado
              const hx = g.position.x - c.home.x, hz = g.position.z - c.home.y;
              if (Math.hypot(hx, hz) > 16) c.dir = Math.atan2(-hz, -hx);
            }
            c.speed = c.restT > 2.5 ? 0 : 0.5;
          }
          if (c.speed > 0) {
            const nx = g.position.x + Math.cos(c.dir) * c.speed * dt;
            const nz = g.position.z + Math.sin(c.dir) * c.speed * dt;
            if (!inCollider(nx, nz)) { g.position.x = nx; g.position.z = nz; }
            else c.dir += Math.PI * (0.5 + Math.random()); // choca: gira
            // un gato a toda velocidad despega a las palomas de alrededor
            if (c.speed > 2 && world.scarePigeons) {
              _catPuff.set(g.position.x, 0, g.position.z);
              world.scarePigeons(_catPuff, 3);
            }
            // trote: las patas bailan y la cola ondula
            const t = performance.now() * 0.001 * (c.speed * 6);
            for (let i = 0; i < 4; i++) c.legs[i].rotation.z = Math.sin(t + i * 1.7) * 0.5;
            c.tail.rotation.x = Math.sin(t * 0.6) * 0.3;
          }
          g.rotation.y = -c.dir;
        }
      };
    }

    // ===== palomas: picotean en la avenida y despega al oír un disparo cerca =====
    world.pigeons = [];
    {
      const pm = new THREE.MeshStandardMaterial({ color: 0x7c8288, roughness: 0.9 });
      const wm = new THREE.MeshStandardMaterial({ color: 0x5f666e, roughness: 0.9, side: THREE.DoubleSide });
      const makePigeon = (x, z) => {
        const g = new THREE.Group();
        const body = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), pm);
        body.scale.set(1, 0.85, 1.3); body.position.y = 0.09;
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), pm);
        head.position.set(0, 0.17, 0.07);
        // alas planas (se abaten al volar)
        const wingGeo = new THREE.PlaneGeometry(0.16, 0.09);
        const w1 = new THREE.Mesh(wingGeo, wm); w1.position.set(-0.08, 0.11, 0);
        const w2 = new THREE.Mesh(wingGeo, wm); w2.position.set(0.08, 0.11, 0);
        w1.rotation.z = 0.25; w2.rotation.z = -0.25;
        g.add(body, head, w1, w2);
        g.position.set(x, 0, z);
        scene.add(g);
        world.pigeons.push({ g, w1, w2, state: "walk", dir: Math.random() * 6.28, t: 0, alt: 0, vy: 0, home: new THREE.Vector2(x, z) });
      };
      makePigeon(-2, -2); makePigeon(4, 2.5); makePigeon(16, -1.5);
      // el despegue: se activa con sustos cercanos (jugador o disparos)
      world.scarePigeons = (pos, radius) => {
        for (const p of world.pigeons) {
          if (p.state !== "walk") continue;
          const d = Math.hypot(p.g.position.x - pos.x, p.g.position.z - pos.z);
          if (d < radius) { p.state = "fly"; p.t = 2.6; p.vy = 2.2; sfx.flap(Math.min(1, 1 - d / radius)); }
        }
      };
      world.updatePigeons = (dt, pp) => {
        for (const p of world.pigeons) {
          if (p.state === "walk") {
            // picoteo: avance pausado y cabeza que picotea
            p.t -= dt;
            if (p.t <= 0) { p.t = 1 + Math.random() * 2.5; p.dir = Math.random() * 6.28; }
            const hx = p.g.position.x - p.home.x, hz = p.g.position.z - p.home.y;
            if (Math.hypot(hx, hz) > 8) p.dir = Math.atan2(-hz, -hx);
            p.g.position.x += Math.cos(p.dir) * 0.25 * dt;
            p.g.position.z += Math.sin(p.dir) * 0.25 * dt;
            p.g.rotation.y = -p.dir;
            p.g.position.y = Math.max(0, Math.sin(performance.now() * 0.008 + p.home.x) * 0.012);
            // el jugador demasiado cerca también las espanta
            if (Math.hypot(p.g.position.x - pp.x, p.g.position.z - pp.z) < 3.5) {
              p.state = "fly"; p.t = 2.6; p.vy = 2.2; sfx.flap(0.5);
            }
          } else if (p.state === "fly") {
            // vuelo: sube en arco alejándose y aterriza lejos
            p.t -= dt;
            p.vy -= 1.1 * dt;
            p.alt = Math.max(0, p.alt + p.vy * dt);
            const away = Math.atan2(p.g.position.x - pp.x, p.g.position.z - pp.z) + (Math.random() - 0.5) * 0.4;
            p.g.position.x += Math.sin(away) * 4.5 * dt;
            p.g.position.z += Math.cos(away) * 4.5 * dt;
            p.g.position.y = p.alt;
            p.g.rotation.y = -away;
            const flap = Math.sin(performance.now() * 0.045);
            p.w1.rotation.z = 0.25 + flap * 0.9;
            p.w2.rotation.z = -0.25 - flap * 0.9;
            if (p.t <= 0) { p.state = "land"; p.vy = -1.4; }
          } else if (p.state === "land") {
            p.alt += p.vy * dt;
            p.g.position.y = Math.max(0, p.alt);
            p.w1.rotation.z += (0.25 - p.w1.rotation.z) * Math.min(1, dt * 6);
            p.w2.rotation.z += (-0.25 - p.w2.rotation.z) * Math.min(1, dt * 6);
            if (p.alt <= 0) { p.state = "walk"; p.alt = 0; p.g.position.y = 0; p.home.set(p.g.position.x, p.g.position.z); }
          }
        }
      };
    }
    // ===== letreros de neón: los comercios del barrio se encienden de noche =====
    {
      world._neonMats = [];
      const signTex = (txt, hue) => {
        const c = document.createElement("canvas");
        c.width = 256; c.height = 96;
        const g2 = c.getContext("2d");
        g2.fillStyle = "#0a0a0c";
        g2.fillRect(0, 0, 256, 96);
        // marco del tubo
        g2.strokeStyle = `hsl(${hue}, 90%, 62%)`;
        g2.lineWidth = 5; g2.lineJoin = "round";
        g2.strokeRect(8, 8, 240, 80);
        // texto con halo (el tubo de neón ardido)
        g2.font = "bold 40px sans-serif";
        g2.textAlign = "center"; g2.textBaseline = "middle";
        g2.shadowColor = `hsl(${hue}, 95%, 60%)`;
        g2.shadowBlur = 16;
        g2.fillStyle = `hsl(${hue}, 100%, 82%)`;
        g2.fillText(txt, 128, 50);
        g2.fillText(txt, 128, 50); // doble pasada: el halo arde más
        const t = new THREE.CanvasTexture(c);
        t.colorSpace = THREE.SRGBColorSpace;
        return t;
      };
      const signs = [
        ["FARMACIA", 130, -34, 2.6, -27.9, 0],       // bloque A hacia la avenida
        ["POLLO BRASA", 25, 8, 2.6, 9.46, Math.PI],  // bloque K hacia el sur
        ["CIBER", 200, 30.96, 2.4, 26, -Math.PI / 2],
        ["PANADERÍA", 45, -52.96, 2.4, -10, Math.PI / 2],
        ["TABAC", 320, -18, 2.2, 27.9, Math.PI],
        ["BAR LA ESQ.", 280, 20, 2.4, -27.9, 0],
      ];
      for (const [txt, hue, x, y, z, ry] of signs) {
        // una sola textura para color y emisivo: el canvas idéntico dos veces
        // duplicaba 6 lienzos de 256×96 en VRAM
        const tex = signTex(txt, hue);
        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          emissive: 0xffffff, emissiveMap: tex,
          emissiveIntensity: 0, transparent: false,
          polygonOffset: true, polygonOffsetFactor: -2,
        });
        world._neonMats.push(mat);
        const m = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 0.82), mat);
        m.position.set(x, y, z);
        m.rotation.y = ry;
        scene.add(m);
      }
    }

    // ===== papeles que arrastra el viento por la avenida =====
    {
      world.litter = [];
      const pm = new THREE.MeshStandardMaterial({
        color: 0xd8d2c4, roughness: 0.95, side: THREE.DoubleSide,
      });
      const geo = new THREE.PlaneGeometry(0.22, 0.3);
      for (let i = 0; i < 8; i++) {
        const m = new THREE.Mesh(geo, pm);
        const it = {
          mesh: m,
          x: (rng() - 0.5) * 90, z: (rng() - 0.5) * 10,
          hop: rng() * 6.28, spin: 1.5 + rng() * 2, air: rng() < 0.35,
        };
        scene.add(m);
        world.litter.push(it);
      }
      // el viento empuja hacia +X; los papeles dan saltos y giro
      world.updateLitter = (dt, t) => {
        for (const it of world.litter) {
          it.x += (it.air ? 3.2 : 1.4) * dt;
          if (it.x > 50) { it.x = -50; it.z = (rng() - 0.5) * 10; }
          const lift = it.air ? 0.5 + Math.sin(t * 1.7 + it.hop) * 0.45
                              : Math.abs(Math.sin(t * 3.1 + it.hop)) * 0.12;
          it.mesh.position.set(it.x, 0.03 + lift, it.z + Math.sin(t * 0.9 + it.hop) * 0.6);
          it.mesh.rotation.set(t * it.spin, it.hop + t * 0.8, Math.sin(t * 2.2 + it.hop) * 0.8);
        }
      };
    }

    // ===== fuegos lejanos: la guerra arde más allá de los bloques =====
    // cada fuego: resplandor naranja + columna de humo que sube y deriva
    {
      const glowTex = (() => {
        const c = document.createElement("canvas");
        c.width = c.height = 64;
        const g2 = c.getContext("2d");
        const gr = g2.createRadialGradient(32, 32, 2, 32, 32, 30);
        gr.addColorStop(0, "rgba(255,190,90,1)");
        gr.addColorStop(0.5, "rgba(255,110,30,0.45)");
        gr.addColorStop(1, "rgba(255,80,10,0)");
        g2.fillStyle = gr; g2.fillRect(0, 0, 64, 64);
        return new THREE.CanvasTexture(c);
      })();
      const smokeTex = (() => {
        const c = document.createElement("canvas");
        c.width = c.height = 64;
        const g2 = c.getContext("2d");
        const gr = g2.createRadialGradient(32, 32, 4, 32, 32, 30);
        gr.addColorStop(0, "rgba(40,38,36,0.75)");
        gr.addColorStop(1, "rgba(40,38,36,0)");
        g2.fillStyle = gr; g2.fillRect(0, 0, 64, 64);
        return new THREE.CanvasTexture(c);
      })();
      world.fires = [];
      for (const [fxp, fzp] of [[-58, 16], [57, -14], [-20, 55]]) {
        const spot = new THREE.Group();
        spot.position.set(fxp, 0, fzp);
        const glow = new THREE.Sprite(new THREE.SpriteMaterial({
          map: glowTex, color: 0xffa050, transparent: true,
          blending: THREE.AdditiveBlending, depthWrite: false,
        }));
        glow.scale.setScalar(3.2);
        glow.position.y = 1.2;
        spot.add(glow);
        const puffs = [];
        for (let i = 0; i < 9; i++) {
          const sp = new THREE.Sprite(new THREE.SpriteMaterial({
            map: smokeTex, transparent: true, opacity: 0.5, depthWrite: false,
          }));
          sp.position.y = 2 + i * 2.2;
          sp.scale.setScalar(2.4 + i * 0.5);
          spot.add(sp);
          puffs.push(sp);
        }
        scene.add(spot);
        world.fires.push({ spot, glow, puffs, t: Math.random() * 10, rumbleT: 5 + Math.random() * 9 });
      }
      // sobrevuelo lejano: una silueta cruza el cielo cada pocos minutos
      // (ojo: world.heli/updateHeli son el helicóptero de refuerzo del jefe)
      const heliTex = (() => {
        const c = document.createElement("canvas");
        c.width = 128; c.height = 48;
        const g2 = c.getContext("2d");
        g2.fillStyle = "#14181c";
        g2.beginPath(); g2.ellipse(58, 28, 26, 9, 0, 0, 6.29); g2.fill(); // fuselaje
        g2.fillRect(78, 24, 34, 4); // cola
        g2.fillRect(92, 16, 4, 12); // deriva
        g2.fillRect(20, 14, 84, 3); // disco del rotor
        const t = new THREE.CanvasTexture(c);
        return t;
      })();
      world.skyHeli = { active: false, t: 40 + Math.random() * 60, x: 0, dir: 1, mesh: null };
      world.updateSkyHeli = (dt) => {
        const h = world.skyHeli;
        if (!h.active) {
          h.t -= dt;
          if (h.t <= 0) {
            h.active = true;
            h.dir = Math.random() < 0.5 ? 1 : -1;
            h.x = -90 * h.dir;
            if (!h.mesh) {
              h.mesh = new THREE.Sprite(new THREE.SpriteMaterial({
                map: heliTex, transparent: true, opacity: 0.85, depthWrite: false,
              }));
              h.mesh.scale.set(14, 5.2, 1);
              scene.add(h.mesh);
            }
            h.mesh.visible = true;
            sfx.heli(9);
          }
          return;
        }
        h.x += h.dir * 14 * dt;
        h.mesh.position.set(h.x, 38 + Math.sin(h.x * 0.05) * 1.5, -20 * h.dir);
        if (Math.abs(h.x) > 95) {
          h.active = false;
          h.mesh.visible = false;
          h.t = 90 + Math.random() * 90;
        }
      };

      world.updateFires = (dt) => {
        for (const f of world.fires) {
          f.t += dt;
          // el resplandor respira como una llama grande
          f.glow.material.opacity = 0.75 + Math.sin(f.t * 7.3) * 0.12 + Math.sin(f.t * 13.1) * 0.08;
          // la columna sube en bucle y deriva con el viento (+X leve)
          for (let i = 0; i < f.puffs.length; i++) {
            const sp = f.puffs[i];
            const k = ((f.t * 0.55 + i * 0.62) % 5.4) / 5.4; // 0..1 por vuelta
            sp.position.y = 2 + k * 20;
            sp.position.x = Math.sin(f.t * 0.4 + i) * 0.8 + k * 6;
            sp.material.opacity = 0.5 * (1 - k) * Math.min(1, k * 6);
          }
          // estruendo lejano ocasional
          f.rumbleT -= dt;
          if (f.rumbleT <= 0) {
            f.rumbleT = 9 + Math.random() * 14;
            if (Math.random() < 0.6) sfx.boom(55);
          }
        }
      };
    }

    // ===== portadas de sacos de arena: cobertura desordenada en la avenida =====
    {
      const bagMats = [0x9a8a5f, 0x8f7f56, 0xa3946a].map((c) =>
        new THREE.MeshStandardMaterial({ color: c, roughness: 0.98 }));
      const bagGeo = new THREE.CapsuleGeometry(0.14, 0.24, 3, 7);
      const wall = (x, z, ry, len) => {
        const g = new THREE.Group();
        // hileras apiladas y desfasadas, como sacos echos a mano
        for (let row = 0; row < 3; row++) {
          const n = Math.max(2, Math.round(len / 0.42) - (row % 2));
          for (let i = 0; i < n; i++) {
            const bag = new THREE.Mesh(bagGeo, bagMats[(row + i) % 3]);
            bag.rotation.z = Math.PI / 2;
            bag.rotation.y = (rng() - 0.5) * 0.35;
            bag.position.set((i - (n - 1) / 2) * 0.42 + (row % 2 ? 0.2 : 0), 0.12 + row * 0.21, (rng() - 0.5) * 0.06);
            bag.castShadow = S;
            g.add(bag);
          }
        }
        g.position.set(x, 0, z);
        g.rotation.y = ry;
        scene.add(g);
        // colisión aproximada a la huella del muro
        const horiz = Math.abs(Math.cos(ry)) > 0.5;
        collider(x, z, horiz ? len + 0.3 : 0.6, horiz ? 0.6 : len + 0.3, 0.7);
      };
      wall(-2, 2.5, 0.12, 2.6);
      wall(13, -3, -0.2, 2.2);
      wall(28, 1.5, 0.35, 2.8);
      wall(-11, -2.5, -0.1, 2.0);
      wall(-41, 1, 1.35, 2.4);
      wall(7, -6.5, 0.05, 2.2);
    }

    // ===== puestos de mercado: mesa con toldo rayado y cajas de fruta =====
    {
      const stripeTex = (c1, c2) => {
        const c = document.createElement("canvas");
        c.width = 64; c.height = 64;
        const g2 = c.getContext("2d");
        for (let i = 0; i < 8; i++) {
          g2.fillStyle = i % 2 ? c1 : c2;
          g2.fillRect(i * 8, 0, 8, 64);
        }
        const t = new THREE.CanvasTexture(c);
        t.colorSpace = THREE.SRGBColorSpace;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        return t;
      };
      const woodM = new THREE.MeshStandardMaterial({ color: 0x7a5f3d, roughness: 0.9 });
      const stall = (x, z, ry, c1, c2) => {
        const g = new THREE.Group();
        // mesa y patas
        const top = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.06, 0.9), woodM);
        top.position.y = 0.78; top.castShadow = S;
        g.add(top);
        for (const [lx, lz] of [[-0.8, -0.38], [0.8, -0.38], [-0.8, 0.38], [0.8, 0.38]]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.78, 0.06), woodM);
          leg.position.set(lx, 0.39, lz);
          g.add(leg);
        }
        // toldo rayado inclinado sobre dos vástagos
        const awn = new THREE.Mesh(
          new THREE.PlaneGeometry(2.1, 1.3),
          new THREE.MeshStandardMaterial({
            map: stripeTex(c1, c2), roughness: 0.85, side: THREE.DoubleSide,
          }));
        awn.position.set(0, 1.75, 0.15);
        awn.rotation.x = -Math.PI / 2 + 0.45;
        awn.castShadow = S;
        g.add(awn);
        for (const s of [-1, 1]) {
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.75, 6), woodM);
          pole.position.set(s * 0.95, 0.87, -0.4);
          g.add(pole);
        }
        // cajas de fruta: tonos vivos sobre la mesa
        const fruitCols = [0xd84820, 0xe0a020, 0x70a030];
        for (let i = 0; i < 3; i++) {
          const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.3), woodM);
          box.position.set(-0.6 + i * 0.6, 0.89, 0.1);
          g.add(box);
          const fm = new THREE.MeshStandardMaterial({ color: fruitCols[i], roughness: 0.8 });
          for (let k = 0; k < 4; k++) {
            const f = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 5), fm);
            f.position.set(-0.6 + i * 0.6 + (rng() - 0.5) * 0.26, 0.99, 0.1 + (rng() - 0.5) * 0.16);
            g.add(f);
          }
        }
        g.position.set(x, 0, z);
        g.rotation.y = ry;
        scene.add(g);
        collider(x, z, 2.0, 1.1, 0.9);
      };
      stall(-18, 7.5, Math.PI, "#c03030", "#e8e0d0");
      stall(20, 7.5, Math.PI - 0.08, "#2070a0", "#e8e0d0");
      stall(35, -7.5, 0.05, "#c08020", "#e8e0d0");
    }
  }

  // ===== ciclo de hora del día (día → atardecer → noche) =====
  // resplandor aditivo bajo cada farola, visible solo de noche
  const glowTex = (() => {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255,205,120,0.85)");
    grad.addColorStop(0.4, "rgba(255,170,80,0.30)");
    grad.addColorStop(1, "rgba(255,150,60,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  })();
  const glowMat = new THREE.SpriteMaterial({
    map: glowTex, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  world.lampGlows = [];
  for (const [x, z] of [[-52, 8.2], [-26, 8.2], [26, 8.2], [52, 8.2], [-39, -8.2], [-13, -8.2], [13, -8.2], [39, -8.2],
                        [8.2, -52], [8.2, -26], [8.2, 26], [8.2, 52], [-8.2, -39], [-8.2, -13], [-8.2, 13], [-8.2, 39]]) {
    const s = new THREE.Sprite(glowMat);
    s.position.set(x, 5.4, z);
    s.scale.setScalar(3.4);
    scene.add(s);
    world.lampGlows.push(s);
  }
  // una farola averiada: su resplandor titila con material propio (main.js lo anima)
  world.lampGlows[5].material = glowMat.clone();
  world.badGlow = world.lampGlows[5];
  let fogBaseNear = quality.fogNear, fogBaseFar = quality.fogFar;
  // cambio de calidad en caliente: sombra del sol (tamaño de mapa incluido) y
  // alcance de la niebla; el resto (partículas, tope de enemigos) al reiniciar
  world.applyQuality = (q) => {
    sun.castShadow = q.shadows;
    if (sun.shadow.mapSize.x !== q.shadowSize) {
      sun.shadow.mapSize.set(q.shadowSize, q.shadowSize);
      sun.shadow.map?.dispose();
      sun.shadow.map = null; // el renderer lo recrea con el tamaño nuevo
    }
    fogBaseNear = q.fogNear; fogBaseFar = q.fogFar;
    applyFog();
  };
  const sunDay = new THREE.Color(0xffe2b8), sunDusk = new THREE.Color(0xff9a50), sunNight = new THREE.Color(0x9fb6ff);
  const hemiDaySky = new THREE.Color(0xcfe0f2), hemiDuskSky = new THREE.Color(0x8a6a7a), hemiNightSky = new THREE.Color(0x2c3d60);
  const hemiDayGnd = new THREE.Color(0x9a8a66), hemiDuskGnd = new THREE.Color(0x5a4438), hemiNightGnd = new THREE.Color(0x161b26);
  const fogDay = new THREE.Color(0xc8d4dc), fogDusk = new THREE.Color(0xc98a5e), fogNight = new THREE.Color(0x0a0e18);
  const pudDusk = new THREE.Color(0x241a16), pudNight = new THREE.Color(0x07090d);
  const _skDusk = new THREE.Color(0x5a4a55), _skNight = new THREE.Color(0x0a0e1a);
  const tmpC = new THREE.Color();
  // k: 0 día, 1 atardecer, 2 noche (se interpola desde main)
  world.setTimeOfDay = (k) => {
    const dusk = THREE.MathUtils.clamp(k, 0, 1);
    const night = THREE.MathUtils.clamp(k - 1, 0, 1);
    sun.color.copy(sunDay).lerp(sunDusk, dusk).lerp(sunNight, night);
    sun.intensity = THREE.MathUtils.lerp(THREE.MathUtils.lerp(3.1, 1.6, dusk), 0.8, night);
    world._sunTodI = sun.intensity; // base sin tormenta (la arena la atenúa)
    sun.intensity *= 1 - (world.weather?.sand || 0) * 0.5;
    hemi.color.copy(hemiDaySky).lerp(hemiDuskSky, dusk).lerp(hemiNightSky, night);
    hemi.groundColor.copy(hemiDayGnd).lerp(hemiDuskGnd, dusk).lerp(hemiNightGnd, night);
    // de noche queda una luz de luna azulada: los volúmenes se leen (antes las
    // fachadas a contraluz y el arma eran negro puro) sin perder la noche
    // relleno de cielo contenido: las sombras del sol tienen que pesar (con
    // 0.95 el barrio se veía plano, sin un lado de sombra claro)
    hemi.intensity = THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.72, 0.5, dusk), 0.56, night);
    world._hemiBase = hemi.intensity; // base para el destello de los relámpagos
    fill.intensity = THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.38, 0.22, dusk), 0.14, night);
    // el entorno PBR es el cielo de DÍA: de noche no puede reflejarse igual
    // (metales y charcos devolvían cielo azul a medianoche y aplanaban todo)
    const envK = THREE.MathUtils.lerp(THREE.MathUtils.lerp(1, 0.6, dusk), 0.34, night);
    scene.environmentIntensity = 0.5 * envK;
    if (world.puddleMat) world.puddleMat.envMapIntensity = 1.2 * envK;
    tmpC.copy(fogDay).lerp(fogDusk, dusk).lerp(fogNight, night);
    world._fogBase = (world._fogBase || new THREE.Color()).copy(tmpC);
    scene.fog.color.copy(tmpC);
    world.todK = k;
    applyFog();
    lampHeadMat.emissiveIntensity = 0.4 + night * 2.6;
    // los letreros de neón del barrio arden solo de noche
    for (const nm of world._neonMats || []) nm.emissiveIntensity = night * 1.6;
    world._neonNight = night; // para el parpadeo eléctrico del bucle
    glowMat.opacity = night * 0.6;
    lampConeMat.opacity = night * 0.055; // cono de luz de farola
    for (const c of world.lampCones) c.visible = night > 0.01;
    for (const s of world.lampGlows) s.visible = night > 0.01;
    // las ventanas de los edificios se encienden al caer la tarde
    for (const m of world.facadeMats) m.emissiveIntensity = Math.max(0, k - 0.4) * 0.9;
    // los charcos reflejan el color del cielo de cada hora
    if (world.puddleMat) {
      world.puddleMat.color.set(0x161b20).lerp(pudDusk, dusk).lerp(pudNight, night);
    }
    // neones: se encienden al caer la tarde (el parpadeo lo pone main)
    for (const n of world.neons) {
      n.base = THREE.MathUtils.clamp((k - 0.8) / 0.4, 0, 1);
      n.mesh.visible = n.base > 0.02;
    }
    // los anuncios de azotea también se iluminan
    for (const m of world.adMats) m.emissiveIntensity = Math.max(0, k - 0.4) * 0.5;
    // el horizonte lejano se tiñe con la hora (scratch: la transición corre
    // cada frame y no debe sembrar dos Colors por llamada)
    tmpC.set(0x8395a9).lerp(_skDusk, Math.min(1, k)).lerp(_skNight, night);
    world.skylineMat.color.copy(tmpC);
    world.skylineU.value = night;
  };

  // ===== cables tendidos entre farolas (profundidad urbana) =====
  const wireMat = new THREE.MeshBasicMaterial({ color: 0x16181c });
  function wire(ax, az, bx, bz, ox, oz) {
    // catenaria aproximada: 9 puntos con sag sinusoidal
    const pts = [];
    const y = 5.2, sag = 0.85, n = 8;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push(new THREE.Vector3(
        ax + (bx - ax) * t + ox,
        y - Math.sin(t * Math.PI) * sag,
        az + (bz - az) * t + oz));
    }
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.018, 4),
      wireMat);
    scene.add(tube);
  }
  // hilos paralelos a lo largo de las dos calles (x=±8.2 y z=±8.2)
  const wireRowsZ = [
    [8.2, [-52, -26, 26, 52], 0.2, 0],
    [-8.2, [-39, -13, 13, 39], -0.2, 0],
  ];
  for (const [x, zs, ox] of wireRowsZ) {
    for (let i = 0; i < zs.length - 1; i++) {
      wire(x, zs[i], x, zs[i + 1], ox, 0);
      wire(x, zs[i], x, zs[i + 1], ox * -1, 0);
    }
  }
  const wireRowsX = [
    [8.2, [-52, -26, 26, 52], 0, 0.2],
    [-8.2, [-39, -13, 13, 39], 0, -0.2],
  ];
  for (const [z, xs, , oz] of wireRowsX) {
    for (let i = 0; i < xs.length - 1; i++) {
      wire(xs[i], z, xs[i + 1], z, 0, oz);
      wire(xs[i], z, xs[i + 1], z, 0, -oz);
    }
  }

  // ===== pájaros diurnos: una bandada de "V" que circula la ciudad =====
  {
    const birdMat = new THREE.MeshBasicMaterial({ color: 0x1a1d22, side: THREE.DoubleSide, fog: false });
    const wingGeo = new THREE.PlaneGeometry(0.9, 0.2);
    wingGeo.translate(0.45, 0, 0); // bisagra en el cuerpo
    const BIRDS = 9;
    const flock = [];
    for (let i = 0; i < BIRDS; i++) {
      const g = new THREE.Group();
      const wl = new THREE.Mesh(wingGeo, birdMat);
      const wr = new THREE.Mesh(wingGeo, birdMat);
      wr.rotation.y = Math.PI;
      g.add(wl); g.add(wr);
      g.visible = false;
      g.userData.dynamic = true; // vuela en órbita: fuera del agrupado estático
      scene.add(g);
      flock.push({
        g, wl, wr,
        r: 55 + rng() * 60, h: 24 + rng() * 24,
        a: rng() * Math.PI * 2, sp: 0.04 + rng() * 0.05, ph: rng() * 7,
      });
    }
    world.updateBirds = (dt, t, k) => {
      const vis = k < 0.5; // solo de día
      for (const b of flock) {
        if (!vis) { b.g.visible = false; continue; }
        b.g.visible = true;
        b.a += b.sp * dt;
        b.g.position.set(
          Math.cos(b.a) * b.r,
          b.h + Math.sin(t * 0.6 + b.ph) * 1.6,
          Math.sin(b.a) * b.r
        );
        b.g.rotation.y = -b.a - Math.PI / 2; // tangente a la órbita
        const flap = Math.sin(t * 8 + b.ph) * 0.5;
        b.wl.rotation.z = flap;
        b.wr.rotation.z = -flap;
      }
    };
  }

  // ===== carteles y propaganda en fachadas =====
  function makePosterTexture(kind) {
    return canvasTexture(256, (g, s) => {
      g.fillStyle = "#d8d2c0";
      g.fillRect(0, 0, s, s);
      if (kind === 0) {
        // cartel "objeto prohibido" (estilo requisición)
        g.fillStyle = "#a83226";
        g.fillRect(s * 0.1, s * 0.12, s * 0.8, s * 0.5);
        g.fillStyle = "#e8e2d0";
        g.beginPath();
        g.arc(s * 0.5, s * 0.37, s * 0.16, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = "#20242a";
        for (let i = 0; i < 3; i++) g.fillRect(s * 0.2, s * 0.7 + i * s * 0.07, s * 0.6, s * 0.03);
      } else if (kind === 1) {
        // aviso militar rayado
        g.fillStyle = "#3d4a35";
        g.fillRect(0, 0, s, s * 0.22);
        g.fillStyle = "#c8b96a";
        g.fillRect(0, s * 0.22, s, s * 0.06);
        g.fillStyle = "#2a2e26";
        for (let i = 0; i < 4; i++) g.fillRect(s * 0.15, s * (0.38 + i * 0.12), s * 0.7, s * 0.05);
      } else {
        // grafiti: tag abstracto
        g.clearRect(0, 0, s, s);
        g.strokeStyle = ["#b8452c", "#3d6a8a", "#c8b96a"][Math.floor(Math.random() * 3)];
        g.lineWidth = s * 0.07;
        g.lineCap = "round";
        g.beginPath();
        let x = s * 0.15, y = s * 0.6;
        g.moveTo(x, y);
        for (let i = 0; i < 5; i++) {
          x += s * 0.15;
          y = s * (0.3 + Math.random() * 0.4);
          g.quadraticCurveTo(x - s * 0.07, y - s * 0.25, x, y);
        }
        g.stroke();
      }
      // sucursal general
      noiseOn(g, s, 0.12, 40, 90, 0.1);
    });
  }
  const posterMats = [0, 1, 2].map((k) => {
    const t = makePosterTexture(k);
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return new THREE.MeshStandardMaterial({
      map: t, roughness: 0.85, transparent: k === 2,
      polygonOffset: true, polygonOffsetFactor: -2,
    });
  });
  const posterGeo = new THREE.PlaneGeometry(1.1, 1.1);
  // [x, y, z, rotY] pegados a fachadas que miran a las calles
  const posterSpots = [
    [-2.44, 1.6, 8, Math.PI / 2], [-2.44, 1.5, 12, Math.PI / 2],
    [-21.94, 1.5, -12, Math.PI / 2], [19.44, 1.6, 13, -Math.PI / 2],
    [19.44, 1.4, 16, -Math.PI / 2], [0.5, 1.5, -56.94, 0],
    [-15.5, 1.6, 41.94, Math.PI], [28, 1.5, -34.94, 0],
  ];
  posterSpots.forEach(([x, y, z, ry], i) => {
    const m = new THREE.Mesh(posterGeo, posterMats[i % 3]);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.rotation.z = (rng() - 0.5) * 0.06;
    scene.add(m);
  });

  // ===== neones de fachada: se encienden al caer la tarde y parpadean =====
  world.neons = [];
  {
    function neonTexture(word, color) {
      return canvasTexture(256, (g, s) => {
        g.clearRect(0, 0, s, s);
        g.font = "bold 58px 'Arial Black', sans-serif";
        g.textAlign = "center"; g.textBaseline = "middle";
        g.shadowColor = color; g.shadowBlur = 30;
        g.strokeStyle = color; g.lineWidth = 2.5;
        g.strokeText(word, s / 2, s / 2);
        g.strokeText(word, s / 2, s / 2);
        g.fillStyle = "#ffffff";
        g.shadowBlur = 10;
        g.fillText(word, s / 2, s / 2);
      });
    }
    const neonSpots = [
      { word: "MERCADO", color: "#ff5a3c", x: -10.62, y: 2.95, z: -24, ry: Math.PI / 2 },
      { word: "CAFÉ", color: "#4cd8e8", x: -26, y: 3.6, z: -6.92, ry: 0 },
      { word: "OPEN", color: "#ffd23c", x: 19.42, y: 3.2, z: 13.5, ry: -Math.PI / 2 },
    ];
    for (const n of neonSpots) {
      const mat = new THREE.MeshBasicMaterial({
        map: neonTexture(n.word, n.color), transparent: true, opacity: 0,
        side: THREE.DoubleSide, depthWrite: false, fog: true,
      });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 0.85), mat);
      m.position.set(n.x, n.y, n.z);
      m.rotation.y = n.ry;
      m.visible = false;
      scene.add(m);
      world.neons.push({ mat, mesh: m, phase: rng() * 7 });
    }
  }

  // ===== letreros publicitarios en azoteas =====
  {
    function adTexture(word, bg, fg) {
      return canvasTexture(256, (g, s) => {
        g.fillStyle = bg; g.fillRect(0, 0, s, s);
        g.fillStyle = fg;
        g.font = "bold 56px 'Arial Black', sans-serif";
        g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText(word, s / 2, s / 2 - s * 0.04);
        g.fillStyle = "rgba(0,0,0,0.3)";
        g.fillRect(0, s * 0.8, s, s * 0.2);
      });
    }
    const ads = [
      { word: "ARENA", bg: "#2e4258", fg: "#f0d070", x: -38, z: -34, h: 9, ry: Math.PI / 4 },
      { word: "ZONA 7", bg: "#54303f", fg: "#f0ead8", x: 40, z: 30, h: 10, ry: -Math.PI / 4 },
    ];
    world.adMats = [];
    for (const a of ads) {
      const tex = adTexture(a.word, a.bg, a.fg);
      const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 });
      // de noche el anuncio se ilumina como un rótulo luminoso
      mat.emissive = new THREE.Color(0xffffff);
      mat.emissiveMap = tex;
      mat.emissiveIntensity = 0;
      world.adMats.push(mat);
      const board = new THREE.Mesh(new THREE.BoxGeometry(7, 3.5, 0.2), mat);
      board.position.set(a.x, a.h + 3.5, a.z);
      board.rotation.y = a.ry;
      board.castShadow = S;
      scene.add(board);
      world.rayTargets.push(board);
      // dos postes hasta la azotea
      const ca = Math.cos(a.ry), sa = Math.sin(a.ry);
      for (const off of [-2.3, 2.3]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 2.4, 6), metalDark);
        pole.position.set(a.x + ca * off, a.h + 1.2, a.z - sa * off);
        pole.castShadow = S;
        scene.add(pole);
      }
    }
  }

  // ===== palmeras =====
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x8a6f4d, roughness: 0.95 });
  trunkMat.userData.surface = "wood"; // impactos (fx.surfaceOf)
  const frondMat = new THREE.MeshStandardMaterial({ color: 0x4f7a3a, roughness: 0.85, side: THREE.DoubleSide });
  frondMat.userData.instanceable = true; // su shader admite instancing (batch.js)
  const frondGeo = new THREE.PlaneGeometry(0.55, 2.6, 1, 4);
  // curvar la fronda
  {
    const pos = frondGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      pos.setZ(i, -Math.pow(Math.max(0, y + 1.3) / 2.6, 2) * 1.1);
    }
    frondGeo.computeVertexNormals();
    // el viento also sacude las copas: fase por tronco (traslación del nodo)
    if (frondMat && world.grassU) {
      const fu = world.grassU;
      frondMat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = fu;
        shader.vertexShader = "uniform float uTime;\n" + shader.vertexShader;
        shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", `
          #include <begin_vertex>
          {
            // fase por palmera: posición de mundo del nodo (o de la instancia,
            // cuando batch.js junta todas las frondas en un InstancedMesh)
            #ifdef USE_INSTANCING
              vec4 fOrg = modelMatrix * instanceMatrix[3];
            #else
              vec4 fOrg = modelMatrix[3];
            #endif
            float fph = fOrg.x * 0.8 + fOrg.z * 0.5;
            float fw = sin(uTime * 1.4 + fph) * 0.6 + sin(uTime * 2.7 + fph * 1.3) * 0.4;
            transformed.x += fw * 0.05 * max(0.0, transformed.y);
            transformed.z += fw * 0.035 * max(0.0, transformed.y);
          }
        `);
      };
    }
  }
  function palm(x, z, scale = 1) {
    const g = new THREE.Group();
    const h = (4.5 + rng() * 2) * scale;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12 * scale, 0.22 * scale, h, 7), trunkMat);
    trunk.position.y = h / 2;
    trunk.rotation.z = (rng() - 0.5) * 0.14;
    trunk.castShadow = S;
    g.add(trunk);
    // anillos del tronco
    for (let i = 1; i < 5; i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.16 * scale * (1 - i * 0.06), 0.025 * scale, 4, 8), trunkMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = (h / 5) * i;
      g.add(ring);
    }
    const crown = new THREE.Group();
    crown.position.y = h;
    for (let i = 0; i < 8; i++) {
      const f = new THREE.Mesh(frondGeo, frondMat);
      f.rotation.y = (i / 8) * Math.PI * 2 + rng() * 0.4;
      f.rotation.x = -0.9 - rng() * 0.5;
      f.position.y = -0.1;
      f.castShadow = S;
      crown.add(f);
    }
    // cocos
    for (let i = 0; i < 3; i++) {
      const coco = new THREE.Mesh(new THREE.SphereGeometry(0.11 * scale, 6, 5), trunkMat);
      coco.position.set((rng() - 0.5) * 0.4, -0.15, (rng() - 0.5) * 0.4);
      crown.add(coco);
    }
    g.add(crown);
    g.position.set(x, 0, z);
    g.rotation.y = rng() * Math.PI * 2;
    scene.add(g);
    world.losOnly.push(g);
    collider(x, z, 0.5, 0.5, h);
    ao(x, z, 0.6 * scale);
  }
  const palmSpots = [
    [-12, 10], [12, -10], [-10, -12], [10, 12], [-26, 8], [26, -8], [8, 26], [-8, -26],
    [20, 20], [-20, -20], [44, 16], [-44, -16], [16, -30], [-30, 16], [52, -30], [-52, 30],
  ];
  for (const [x, z] of palmSpots) palm(x, z, 0.85 + rng() * 0.5);

  // ===== coches aparcados =====
  const carCols = [0x7a2f2a, 0x2f4a6b, 0x6b6252, 0x3a4a3a, 0x5a5a60];
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x18222e, metalness: 0.9, roughness: 0.15 });
  glassMat.userData.surface = "glass"; // impactos (fx.surfaceOf)
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.9 });
  tireMat.userData.surface = "soft"; // impactos (fx.surfaceOf)
  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 12);
  function car(x, z, rot, colIdx) {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: carCols[colIdx % carCols.length], metalness: 0.75, roughness: 0.35 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(4.3, 0.55, 1.85), bodyMat);
    body.position.y = 0.62;
    body.castShadow = S; body.receiveShadow = S;
    g.add(body);
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.55, 1.65), glassMat);
    cabin.position.set(-0.25, 1.15, 0);
    cabin.castShadow = S;
    g.add(cabin);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.08, 1.55), bodyMat);
    roof.position.set(-0.25, 1.45, 0);
    g.add(roof);
    // parachoques
    const bumpMat = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.6 });
    const b1 = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.3, 1.9), bumpMat);
    b1.position.set(2.2, 0.5, 0);
    g.add(b1);
    const b2 = b1.clone(); b2.position.x = -2.2;
    g.add(b2);
    // faros
    const lightMat = new THREE.MeshStandardMaterial({ color: 0xd8d2b0, emissive: 0x332f18, emissiveIntensity: 0.5 });
    for (const s of [-0.6, 0.6]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 0.3), lightMat);
      hl.position.set(2.17, 0.72, s);
      g.add(hl);
    }
    // ruedas
    for (const [wx, wz] of [[1.4, 0.95], [1.4, -0.95], [-1.4, 0.95], [-1.4, -0.95]]) {
      const w = new THREE.Mesh(wheelGeo, tireMat);
      w.rotation.x = Math.PI / 2;
      w.position.set(wx, 0.34, wz);
      w.castShadow = S;
      g.add(w);
    }
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    scene.add(g);
    world.rayTargets.push(body, cabin);
    const ew = Math.abs(Math.cos(rot)) * 4.4 + Math.abs(Math.sin(rot)) * 1.95;
    const ed = Math.abs(Math.sin(rot)) * 4.4 + Math.abs(Math.cos(rot)) * 1.95;
    collider(x, z, ew, ed, 1.5);
    ao(x, z, 2.6, 1.35);
  }
  car(-20, 5.6, 0.05, 0);
  car(30, -5.6, Math.PI + 0.08, 1);
  car(5.6, 34, Math.PI / 2 - 0.05, 2);
  car(-5.6, -38, -Math.PI / 2 + 0.1, 3);
  car(46, 5.6, 0.02, 4);

  // ===== puestos de mercado (mesa, toldo a rayas y fruta) =====
  const fruitMat = new THREE.MeshStandardMaterial({ color: 0xc4501e, roughness: 0.6 });
  const fruitMat2 = new THREE.MeshStandardMaterial({ color: 0x7a9a3a, roughness: 0.6 });
  function stall(x, z, ry) {
    const g = new THREE.Group();
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.08, 0.95), crateMat);
    top.position.y = 0.85;
    top.castShadow = S;
    g.add(top);
    for (const [lx, lz] of [[-0.85, -0.4], [0.85, -0.4], [-0.85, 0.4], [0.85, 0.4]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.85, 0.07), metalDark);
      leg.position.set(lx, 0.42, lz);
      g.add(leg);
    }
    // toldo inclinado sobre dos postes
    const aw = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.05, 1.3), awningMats[Math.floor(rng() * awningMats.length)]);
    aw.position.set(0, 1.95, 0.12);
    aw.rotation.x = 0.16;
    aw.castShadow = S;
    g.add(aw);
    for (const s of [-1, 1]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.95, 6), metalDark);
      pole.position.set(s * 0.95, 0.97, 0.55);
      g.add(pole);
    }
    // fruta en dos cajones
    for (let i = 0; i < 6; i++) {
      const f = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), i % 2 ? fruitMat : fruitMat2);
      f.position.set(-0.6 + (i % 3) * 0.42 + rng() * 0.08, 0.94, -0.18 + Math.floor(i / 3) * 0.36);
      g.add(f);
    }
    g.position.set(x, 0, z);
    g.rotation.y = ry;
    scene.add(g);
    world.rayTargets.push(top);
    collider(x, z, 2.1, 1.3, 1.0);
    ao(x, z, 1.4);
  }
  stall(13, -13, 0.4);
  stall(-13, 30, -0.7);
  stall(30, 9, 1.3);

  // ===== vegetación: matos de hierba seca y arbustos (instanciado) =====
  {
    const grassTex = canvasTexture(128, (g, s) => {
      g.clearRect(0, 0, s, s);
      for (let i = 0; i < 9; i++) {
        const x = s * (0.12 + Math.random() * 0.76);
        const hgt = s * (0.45 + Math.random() * 0.5);
        const lean = (Math.random() - 0.5) * s * 0.3;
        // paja apagada (antes amarillo limón) con la base en sombra: la raíz de
        // una mata nunca recibe la luz de lleno
        const v = Math.floor(118 + Math.random() * 50);
        const gr = g.createLinearGradient(0, s, 0, s - hgt);
        gr.addColorStop(0, `rgba(${Math.floor(v * 0.42)},${Math.floor(v * 0.4)},${Math.floor(v * 0.26)},1)`);
        gr.addColorStop(0.55, `rgba(${v},${Math.floor(v * 0.88)},${Math.floor(v * 0.56)},1)`);
        gr.addColorStop(1, `rgba(${Math.floor(v * 1.12)},${Math.floor(v * 1.0)},${Math.floor(v * 0.68)},1)`);
        g.strokeStyle = gr;
        g.lineWidth = 9 + Math.random() * 5;
        g.lineCap = "round";
        g.beginPath();
        g.moveTo(x, s);
        g.quadraticCurveTo(x + lean * 0.5, s - hgt * 0.6, x + lean, s - hgt);
        g.stroke();
      }
    });
    grassTex.wrapS = grassTex.wrapT = THREE.ClampToEdgeWrapping;
    const grassMat = new THREE.MeshStandardMaterial({
      map: grassTex, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 1,
    });
    // viento: las puntas se doblan con dos senos desfasados por instancia.
    // Uniform compartido que el bucle de main.js actualiza (lo usan hierba y copas).
    grassMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = world.grassU;
      shader.vertexShader = "uniform float uTime;\n" + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", `
        #include <begin_vertex>
        #ifdef USE_INSTANCING
          float gpx = instanceMatrix[3].x * 0.63 + instanceMatrix[3].z * 1.11;
          float gsw = sin(uTime * 1.9 + gpx) * 0.6 + sin(uTime * 3.3 + gpx * 1.7) * 0.4;
          transformed.x += gsw * 0.10 * transformed.y;
          transformed.z += gsw * 0.06 * transformed.y;
        #endif
      `);
    };
    // dos planos por mata, como dos instancias giradas 90°
    const bladeGeo = new THREE.PlaneGeometry(0.85, 0.75);
    bladeGeo.translate(0, 0.375, 0);
    const GRASS = 2400;
    const grass = new THREE.InstancedMesh(bladeGeo, grassMat, GRASS);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eu = new THREE.Euler(), sc = new THREE.Vector3();
    let gi = 0;
    let guard = 0;
    while (gi < GRASS && guard < 30000) {
      guard++;
      const x = (rng() - 0.5) * 160, z = (rng() - 0.5) * 160;
      if (Math.abs(x) < 10 || Math.abs(z) < 10) continue;              // calles libres
      if (x > -20 && x < -10 && z > -28 && z < -20) continue;          // tienda
      if (x > -42 && x < -30 && z > -24 && z < -14) continue;          // garaje
      if (x > 35 && x < 45 && z > -26 && z < -18) continue;            // búnker
      const s = 0.7 + rng() * 0.9;
      for (let k = 0; k < 2 && gi < GRASS; k++) {
        eu.set(0, rng() * Math.PI + k * Math.PI / 2, 0);
        q.setFromEuler(eu);
        sc.set(s, s * (0.8 + rng() * 0.5), s);
        m4.compose(new THREE.Vector3(x, 0, z), q, sc);
        grass.setMatrixAt(gi++, m4);
      }
    }
    grass.count = gi;
    grass.instanceMatrix.needsUpdate = true;
    grass.frustumCulled = false;
    scene.add(grass);

    // arbustos: icosaedros achatados de color oliva oscuro
    const shrubMat = new THREE.MeshStandardMaterial({ color: 0x4a5d33, roughness: 0.95 });
    const shrubGeo = new THREE.IcosahedronGeometry(0.5, 0);
    const SHR = 140;
    const shrubs = new THREE.InstancedMesh(shrubGeo, shrubMat, SHR);
    let si = 0;
    guard = 0;
    while (si < SHR && guard < 2000) {
      guard++;
      const x = (rng() - 0.5) * 185, z = (rng() - 0.5) * 185;
      if (Math.abs(x) < 10 || Math.abs(z) < 10) continue;
      if (x > -20 && x < -10 && z > -28 && z < -20) continue;
      if (x > -42 && x < -30 && z > -24 && z < -14) continue; // garaje
      eu.set(rng() * 0.4, rng() * Math.PI, rng() * 0.4);
      q.setFromEuler(eu);
      const s = 0.5 + rng() * 0.9;
      sc.set(s, s * 0.7, s);
      m4.compose(new THREE.Vector3(x, s * 0.28, z), q, sc);
      shrubs.setMatrixAt(si++, m4);
    }
    shrubs.count = si;
    shrubs.instanceMatrix.needsUpdate = true;
    shrubs.castShadow = S;
    shrubs.frustumCulled = false;
    scene.add(shrubs);
  }

  // ===== barriles explosivos (reactivos a disparos y granadas) =====
  world.barrels = [];
  {
    const barrelTex = canvasTexture(128, (g, s) => {
      g.fillStyle = "#8a2418";
      g.fillRect(0, 0, s, s);
      // bandas oxidadas y franja de aviso
      g.fillStyle = "#5e1a10";
      g.fillRect(0, s * 0.12, s, s * 0.06);
      g.fillRect(0, s * 0.82, s, s * 0.06);
      g.fillStyle = "#d8b020";
      g.fillRect(0, s * 0.44, s, s * 0.12);
      g.fillStyle = "#1a1a1a";
      for (let i = 0; i < 4; i++) g.fillRect(i * s / 4 + s * 0.05, s * 0.46, s * 0.08, s * 0.08);
      // arañazos
      for (let i = 0; i < 26; i++) {
        g.fillStyle = `rgba(30,16,10,${0.2 + Math.random() * 0.3})`;
        g.fillRect(Math.random() * s, Math.random() * s, 2 + Math.random() * 5, 1 + Math.random() * 3);
      }
    });
    const barrelMat = new THREE.MeshStandardMaterial({ map: barrelTex, roughness: 0.65, metalness: 0.35 });
    const barrelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.95, 14);
    const spots = [
      [10.9, -20], [10.9, -21.2], [-10.9, 15], [-10.9, 16.3],
      [10.9, 30], [-10.9, -34], [20, 10.9], [21.3, 10.9],
      [-24, -10.9], [35, -10.9], [-38, 10.9], [10.9, 44], [-30, 24],
    ];
    for (const [x, z] of spots) {
      const mesh = new THREE.Mesh(barrelGeo, barrelMat);
      mesh.position.set(x, 0.475, z);
      mesh.rotation.y = rng() * Math.PI;
      mesh.castShadow = S; mesh.receiveShadow = S;
      scene.add(mesh);
      world.rayTargets.push(mesh);
      const col = { minX: x - 0.34, maxX: x + 0.34, minZ: z - 0.34, maxZ: z + 0.34, top: 0.95 };
      world.colliders.push(col);
      const b = { mesh, collider: col, hp: 34, dead: false, pos: new THREE.Vector3(x, 0.5, z) };
      b.ao = ao(x, z, 0.5); // la mancha desaparece con el barril
      mesh.userData.barrel = b;
      world.barrels.push(b);
    }
  }

  // ===== escombros y piedras (instanciado) =====
  const rockGeo = new THREE.DodecahedronGeometry(0.22, 0);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x8d8272, roughness: 1 });
  applyWeathering(rockMat, "concrete"); // desgaste en espacio de mundo
  const rockCount = Math.floor(60 * quality.particles);
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eul = new THREE.Euler(), v3 = new THREE.Vector3(), sc = new THREE.Vector3();
  for (let i = 0; i < rockCount; i++) {
    const x = (rng() - 0.5) * 190, z = (rng() - 0.5) * 190;
    if (x > -42 && x < -30 && z > -24 && z < -14) { i--; continue; } // garaje
    if (x > 35 && x < 45 && z > -26 && z < -18) { i--; continue; }   // búnker
    eul.set(rng() * 3, rng() * 3, rng() * 3);
    q.setFromEuler(eul);
    const s = 0.4 + rng() * 1.4;
    sc.set(s, s * 0.7, s);
    v3.set(x, 0.08 * s, z);
    m4.compose(v3, q, sc);
    rocks.setMatrixAt(i, m4);
  }
  rocks.castShadow = S;
  rocks.receiveShadow = S;
  scene.add(rocks);
  world.rayTargets.push(rocks);

  // ===== spawns =====
  world.spawnPoints = [
    new THREE.Vector3(0, 0, 0), new THREE.Vector3(-10, 0, 12), new THREE.Vector3(12, 0, -10),
  ];
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    world.spawnPoints.push(new THREE.Vector3(Math.cos(a) * (52 + rng() * 18), 0, Math.sin(a) * (52 + rng() * 18)));
  }
  world.limit = 105;
  return world;
}

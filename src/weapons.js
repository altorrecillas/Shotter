// Armas: viewmodels (GLB de Blender con respaldo procedural), hitscan, ADS,
// recoil, recarga + gestor de dos armas
import * as THREE from "three";
import { sfx } from "./audio.js";
import { cloneModel } from "./models.js";
import { settings } from "./settings.js";
import { surfaceOf } from "./fx.js";

let _surfSndT = 0; // un sonido de superficie cada 40 ms como mucho (escopeta, LMG)

// scratch del viewmodel: sin Vector3 ni closures nuevas por frame
const _wp = new THREE.Vector3();
const _magRest = new THREE.Vector3(0.0, -0.16, -0.1);
const smooth01 = (x) => { x = THREE.MathUtils.clamp(x, 0, 1); return x * x * (3 - 2 * x); };

export const WEAPON_DEFS = {
  rifle: {
    id: "rifle",
    name: "AR-15 «VÍBORA»",
    magSize: 30,
    reserveMax: 150,
    damage: 34,
    headMult: 2.2,
    fireDelay: 0.092,      // automática
    reloadTime: 1.85,
    spreadHip: 0.024,
    spreadAds: 0.0035,
    spreadMove: 0.02,
    range: 260,
    recoilPitch: 0.011,
    recoilYaw: 0.004,
    kickback: 0.055,
    pellets: 1,
    startReserve: 100,
  },
  shotgun: {
    id: "shotgun",
    name: "M-870 «DEMÓNIO»",
    magSize: 6,
    reserveMax: 48,
    damage: 14,
    headMult: 1.6,
    fireDelay: 0.55,
    reloadTime: 2.3,
    spreadHip: 0.055,
    spreadAds: 0.024,
    spreadMove: 0.03,
    range: 85,
    recoilPitch: 0.038,
    recoilYaw: 0.012,
    kickback: 0.13,
    pellets: 8,
    startReserve: 30,
  },
  smg: {
    id: "smg",
    name: "SMG «VESPA»",
    magSize: 26,
    reserveMax: 130,
    damage: 22,
    headMult: 2.0,
    fireDelay: 0.068,
    reloadTime: 1.55,
    spreadHip: 0.03,
    spreadAds: 0.006,
    spreadMove: 0.024,
    range: 120,
    recoilPitch: 0.008,
    recoilYaw: 0.0035,
    kickback: 0.045,
    pellets: 1,
    startReserve: 90,
  },
  sniper: {
    id: "sniper",
    name: "SR-9 «CUÉVANO»",
    magSize: 5,
    reserveMax: 40,
    damage: 95,
    headMult: 3.0,
    fireDelay: 1.05,       // cerrojo: cadencia muy lenta
    reloadTime: 2.6,
    spreadHip: 0.05,
    spreadAds: 0.0006,
    spreadMove: 0.03,
    range: 400,
    recoilPitch: 0.05,
    recoilYaw: 0.01,
    kickback: 0.16,
    pellets: 1,
    startReserve: 20,
    adsZoom: 50,          // la mira telescópica acerca mucho el encuadre
  },
  lmg: {
    id: "lmg",
    name: "M-249 «TORO»",
    magSize: 75,
    reserveMax: 225,
    damage: 27,
    headMult: 2.0,
    fireDelay: 0.075,     // sostén largo: cadencia alta pero retroceso en cadena
    reloadTime: 3.1,      // caja de munición: recarga lenta
    spreadHip: 0.038,
    spreadAds: 0.008,
    spreadMove: 0.03,
    range: 180,
    recoilPitch: 0.013,
    recoilYaw: 0.005,
    kickback: 0.07,
    pellets: 1,
    startReserve: 150,
  },
};

// guante táctico compartido: palma, nudillos, dos falanges por dedo y pulgar.
// Sustituye a la caja simple antigua; las tres armas lo reutilizan.
function buildGloveHand(gloveMat, sleeveMat, withSleeve = true) {
  const h = new THREE.Group();
  const knuckle = new THREE.MeshStandardMaterial({ color: 0x2e3129, roughness: 0.8 });
  // palma (ligeramente biselada con dos cajas superpuestas)
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.075, 0.082), gloveMat);
  h.add(palm);
  const heel = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 0.06), gloveMat);
  heel.position.set(0, -0.028, 0.02);
  h.add(heel);
  // protector de nudillos
  const pad = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.018, 0.055), knuckle);
  pad.position.set(0, 0.03, -0.028);
  h.add(pad);
  // dedos: falange superior + falange currada hacia abajo (agarre el arma)
  for (let i = 0; i < 4; i++) {
    const x = -0.019 + i * 0.0128;
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.016, 0.045), gloveMat);
    top.position.set(x, 0.018, -0.06);
    top.rotation.x = 0.35;
    h.add(top);
    const curl = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.036, 0.016), gloveMat);
    curl.position.set(x, -0.008, -0.075);
    curl.rotation.x = -0.5;
    h.add(curl);
  }
  // pulgar doblado hacia la palma
  const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.016, 0.045), gloveMat);
  thumb.position.set(-0.032, 0.008, -0.028);
  thumb.rotation.set(0.3, 0.6, 0);
  h.add(thumb);
  if (withSleeve && sleeveMat) {
    const sl = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.15), sleeveMat);
    sl.position.set(0.012, 0.012, 0.105);
    h.add(sl);
    // puño del uniforme asomando entre manga y guante
    const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.03), knuckle);
    cuff.position.set(0.005, 0.005, 0.045);
    h.add(cuff);
  }
  return h;
}

function buildViewModel(glb = null) {
  const g = new THREE.Group();
  const gunmetal = new THREE.MeshStandardMaterial({ color: 0x3d434c, metalness: 0.55, roughness: 0.4 });
  const tan = new THREE.MeshStandardMaterial({ color: 0x84704e, metalness: 0.15, roughness: 0.65 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a2e34, metalness: 0.45, roughness: 0.5 });
  const glove = new THREE.MeshStandardMaterial({ color: 0x3a3d33, roughness: 0.85 });
  const sleeve = new THREE.MeshStandardMaterial({ color: 0x5d6b52, roughness: 0.9 });

  if (glb) {
    // arma modelada en Blender (cañón hacia -Z, +Y arriba, escala en metros)
    g.add(glb);
  } else {
  // receptor
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.09, 0.42), gunmetal);
  body.position.set(0, 0, -0.05);
  g.add(body);
  // riel picatinny superior
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.012, 0.5), dark);
  rail.position.set(0, 0.052, -0.14);
  g.add(rail);
  for (let i = 0; i < 9; i++) {
    const notch = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.008, 0.014), gunmetal);
    notch.position.set(0, 0.06, -0.36 + i * 0.055);
    g.add(notch);
  }
  // cañón / handguard con ranuras
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.055, 0.3), tan);
  guard.position.set(0, 0.008, -0.4);
  g.add(guard);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.02, 0.05), dark);
      slot.position.set(s * 0.026, 0.008, -0.32 - i * 0.055);
      g.add(slot);
    }
  }
  // cañón + compensador
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.24, 8), dark);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.008, -0.6);
  g.add(barrel);
  const brake = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.07, 8), gunmetal);
  brake.rotation.x = Math.PI / 2;
  brake.position.set(0, 0.008, -0.72);
  g.add(brake);
  // mango de carga + eyector
  const ch = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.02, 0.06), dark);
  ch.position.set(0, 0.055, 0.02);
  g.add(ch);
  const port = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.025, 0.07), new THREE.MeshStandardMaterial({ color: 0x0c0d10, roughness: 0.3, metalness: 0.8 }));
  port.position.set(0.029, 0.015, -0.06);
  g.add(port);
  // culata plegable
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.075, 0.18), tan);
  stock.position.set(0, -0.012, 0.22);
  g.add(stock);
  const stockPad = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.09, 0.03), dark);
  stockPad.position.set(0, -0.015, 0.315);
  g.add(stockPad);
  // pistol grip
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.1, 0.045), dark);
  grip.position.set(0, -0.08, 0.07);
  grip.rotation.x = 0.35;
  g.add(grip);
  // empuñadura vertical delantera
  const fgrip = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.07, 8), dark);
  fgrip.position.set(0, -0.045, -0.42);
  g.add(fgrip);
  // cargador curvo (dos cajas)
  const mag1 = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.12, 0.07), gunmetal);
  mag1.name = "mag1";
  mag1.position.set(0, -0.1, -0.06);
  mag1.rotation.x = 0.18;
  g.add(mag1);
  const mag2 = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.08, 0.07), gunmetal);
  mag2.name = "mag2";
  mag2.position.set(0, -0.17, -0.035);
  mag2.rotation.x = 0.5;
  g.add(mag2);
  // mira de punto rojo
  const sightBase = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.08), dark);
  sightBase.position.set(0, 0.062, -0.1);
  g.add(sightBase);
  const sightRing = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.005, 6, 12), dark);
  sightRing.position.set(0, 0.088, -0.1);
  g.add(sightRing);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0035, 6, 6), new THREE.MeshBasicMaterial({ color: 0xff2222 }));
  dot.position.set(0, 0.088, -0.13);
  g.add(dot);
  const front = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.03, 0.008), dark);
  front.position.set(0, 0.065, -0.52);
  g.add(front);
  } // fin del arma procedural (respaldo)

  // ===== manos con guante =====
  function hand(px, py, pz, rotX, withSleeve) {
    const h = buildGloveHand(glove, sleeve, withSleeve);
    h.position.set(px, py, pz);
    h.rotation.x = rotX;
    g.add(h);
    return h;
  }
  let handL = null, handR = null;
  if (glb) {
    handR = hand(0.005, -0.09, 0.08, 0.35, true);     // mano derecha en la pistol grip
    handL = hand(-0.005, -0.045, -0.33, -0.1, true);  // mano izquierda en la empuñadura vertical
  } else {
  handR = hand(0.005, -0.085, 0.075, 0.35, true);    // mano derecha en el gatillo
  handL = hand(-0.005, -0.05, -0.42, -0.1, true);    // mano izquierda en el vertical
  }
  if (handL) handL.userData.rest = handL.position.clone();

  // fogonazo
  const flashTex = makeFlashTexture();
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({
    map: flashTex, color: 0xffcf70, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
  }));
  flash.scale.setScalar(0.3);
  flash.position.set(0, 0.008, -0.76);
  g.add(flash);
  const flashLight = new THREE.PointLight(0xffa040, 0, 9, 2);
  flashLight.position.set(0, 0.05, -0.7);
  g.add(flashLight);

  g.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.frustumCulled = false; } });
  return { group: g, flash, flashLight, mag1: null, dot: null, handL, handR };
}

function makeFlashTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d");
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,230,1)");
  grad.addColorStop(0.25, "rgba(255,200,90,0.9)");
  grad.addColorStop(0.6, "rgba(255,120,30,0.35)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  // puntas
  ctx.strokeStyle = "rgba(255,220,140,0.8)";
  ctx.lineWidth = 3;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    ctx.beginPath();
    ctx.moveTo(32, 32);
    ctx.lineTo(32 + Math.cos(a) * 30, 32 + Math.sin(a) * 30);
    ctx.stroke();
  }
  return new THREE.CanvasTexture(c);
}

function buildShotgunViewModel(glb = null) {
  const g = new THREE.Group();
  const gunmetal = new THREE.MeshStandardMaterial({ color: 0x353a42, metalness: 0.6, roughness: 0.38 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x6e4a28, metalness: 0.1, roughness: 0.55 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x22262c, metalness: 0.5, roughness: 0.45 });
  const glove = new THREE.MeshStandardMaterial({ color: 0x3a3d33, roughness: 0.85 });
  const sleeve = new THREE.MeshStandardMaterial({ color: 0x5d6b52, roughness: 0.9 });

  if (glb) {
    // escopeta modelada en Blender
    g.add(glb);
  } else {
  // receptor
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.085, 0.3), gunmetal);
  receiver.position.set(0, 0, 0.02);
  g.add(receiver);
  // cañón
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.52, 10), gunmetal);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.022, -0.36);
  g.add(barrel);
  // tubo magacín bajo el cañón
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.42, 8), dark);
  tube.rotation.x = Math.PI / 2;
  tube.position.set(0, -0.012, -0.31);
  g.add(tube);
  // bomba (forend de madera)
  const pump = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.05, 0.16), wood);
  pump.position.set(0, -0.005, -0.3);
  g.add(pump);
  for (let i = 0; i < 5; i++) {
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.053, 0.012), dark);
    ridge.position.set(0, -0.005, -0.36 + i * 0.03);
    g.add(ridge);
  }
  // culata de madera
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.09, 0.24), wood);
  stock.position.set(0, -0.03, 0.28);
  stock.rotation.x = 0.08;
  g.add(stock);
  const pad = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.11, 0.025), dark);
  pad.position.set(0, -0.045, 0.405);
  g.add(pad);
  // puntero + frente
  const bead = new THREE.Mesh(new THREE.SphereGeometry(0.006, 6, 6), new THREE.MeshStandardMaterial({ color: 0xe8e0c0, metalness: 0.8, roughness: 0.3 }));
  bead.position.set(0, 0.045, -0.6);
  g.add(bead);
  } // fin de la escopeta procedural (respaldo)

  // manos
  function hand(px, py, pz, rotX, withSleeve) {
    const h = buildGloveHand(glove, sleeve, withSleeve);
    h.position.set(px, py, pz);
    h.rotation.x = rotX;
    if (glb) h.scale.setScalar(0.82); // manos más discretas con el GLB
    g.add(h);
    return h;
  }
  let handL = null, handR = null;
  if (glb) {
    handR = hand(0.005, -0.065, 0.07, 0.4, true);    // mano derecha en el gatillo
    handL = hand(-0.005, -0.052, -0.37, -0.15, true); // mano sujetando la bomba
  } else {
  handR = hand(0.005, -0.075, 0.12, 0.4, true);
  handL = hand(-0.005, -0.045, -0.3, -0.15, true);
  }
  if (handL) handL.userData.rest = handL.position.clone();

  // fogonazo
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeFlashTexture(), color: 0xffc060, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
  }));
  flash.scale.setScalar(0.45);
  flash.position.set(0, 0.022, -0.66);
  g.add(flash);
  const flashLight = new THREE.PointLight(0xffa040, 0, 12, 2);
  flashLight.position.set(0, 0.06, -0.6);
  g.add(flashLight);

  g.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.frustumCulled = false; } });
  return { group: g, flash, flashLight, handL, handR };
}

// SMG «VESPA»: viewmodel compacto (GLB de Blender o respaldo procedural)
function buildSmgViewModel(glb = null) {
  const g = new THREE.Group();
  const gunmetal = new THREE.MeshStandardMaterial({ color: 0x3d434c, metalness: 0.55, roughness: 0.4 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a2e34, metalness: 0.45, roughness: 0.5 });
  const black = new THREE.MeshStandardMaterial({ color: 0x1c1f24, metalness: 0.3, roughness: 0.6 });
  const glove = new THREE.MeshStandardMaterial({ color: 0x3a3d33, roughness: 0.85 });
  const sleeve = new THREE.MeshStandardMaterial({ color: 0x5d6b52, roughness: 0.9 });

  if (glb) {
    g.add(glb);
  } else {
    const lower = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.07, 0.24), gunmetal);
    lower.position.set(0, 0, 0);
    g.add(lower);
    const upper = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.044, 0.26), gunmetal);
    upper.position.set(0, 0.048, -0.01);
    g.add(upper);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.16, 8), dark);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.030, -0.20);
    g.add(barrel);
    const brake = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.07, 8), dark);
    brake.rotation.x = Math.PI / 2;
    brake.position.set(0, 0.030, -0.30);
    g.add(brake);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.10, 0.044), black);
    grip.position.set(0, -0.075, 0.06);
    grip.rotation.x = 0.28;
    g.add(grip);
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.13, 0.048), dark);
    mag.name = "mag1";
    mag.position.set(0, -0.095, -0.055);
    mag.rotation.x = -0.1;
    g.add(mag);
    const fgrip = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.06, 0.032), black);
    fgrip.position.set(0, -0.02, -0.13);
    g.add(fgrip);
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.07, 0.02), black);
    pad.position.set(0, 0.03, 0.235);
    g.add(pad);
  }

  // manos
  function hand(px, py, pz, rotX, withSleeve) {
    const h = buildGloveHand(glove, sleeve, withSleeve);
    h.position.set(px, py, pz);
    h.rotation.x = rotX;
    if (glb) h.scale.setScalar(0.82);
    g.add(h);
    return h;
  }
  let handL = null, handR = null;
  if (glb) {
    handR = hand(0.005, -0.085, 0.05, 0.35, true);    // mano derecha en la pistol grip
    handL = hand(-0.005, -0.035, -0.13, -0.1, true);  // mano izquierda en el vertical
  } else {
    handR = hand(0.005, -0.085, 0.06, 0.35, true);
    handL = hand(-0.005, -0.03, -0.14, -0.1, true);
  }
  if (handL) handL.userData.rest = handL.position.clone();

  // fogonazo
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeFlashTexture(), color: 0xffcf70, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
  }));
  flash.scale.setScalar(0.26);
  flash.position.set(0, 0.030, -0.36);
  g.add(flash);
  const flashLight = new THREE.PointLight(0xffa040, 0, 8, 2);
  flashLight.position.set(0, 0.05, -0.32);
  g.add(flashLight);

  g.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.frustumCulled = false; } });
  return { group: g, flash, flashLight, handL, handR };
}

// textura del retículo de punto rojo "nivel dios": núcleo blanco-caliente,
// halo rojo y anillo fino estilo EOTech, todo dibujado en un canvas
let _reticleTex = null;
function getReticleTex() {
  if (_reticleTex) return _reticleTex;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  // halo rojo suave que cubre la lente
  let grad = g.createRadialGradient(64, 64, 0, 64, 64, 62);
  grad.addColorStop(0, "rgba(255,64,40,0.85)");
  grad.addColorStop(0.28, "rgba(255,42,26,0.32)");
  grad.addColorStop(1, "rgba(255,30,20,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  // núcleo brillante (casi blanco en el centro, como un LED real)
  grad = g.createRadialGradient(64, 64, 0, 64, 64, 15);
  grad.addColorStop(0, "rgba(255,238,228,1)");
  grad.addColorStop(0.45, "rgba(255,96,64,0.95)");
  grad.addColorStop(1, "rgba(255,60,40,0)");
  g.fillStyle = grad;
  g.beginPath(); g.arc(64, 64, 15, 0, Math.PI * 2); g.fill();
  // anillo fino (estilo EOTech 2 MOA)
  g.strokeStyle = "rgba(255,72,46,0.5)";
  g.lineWidth = 2.5;
  g.beginPath(); g.arc(64, 64, 40, 0, Math.PI * 2); g.stroke();
  _reticleTex = new THREE.CanvasTexture(c);
  return _reticleTex;
}

export class Weapon {
  constructor(camera, scene, fx, getTargets, def = WEAPON_DEFS.rifle) {
    this.camera = camera;
    this.scene = scene;
    this.fx = fx;
    this.getTargets = getTargets;   // () => Array<Mesh> con userData
    this.def = def;
    // modelo GLB (Blender) si está disponible; si no, respaldo procedural
    const glb = cloneModel(def.id);
    this.vm = def.id === "shotgun" ? buildShotgunViewModel(glb)
            : def.id === "smg" ? buildSmgViewModel(glb)
            : buildViewModel(glb);
    camera.add(this.vm.group);
    // mallas del cargador (rifle): se ocultan y caen al suelo al recargar.
    // el GLB las llama mag1/mag2/magbase; la escopeta (tubo fijo) no tiene.
    this.magMeshes = [];
    this.vm.group.traverse((o) => {
      if (o.isMesh && (o.name === "mag1" || o.name === "mag2" || o.name === "magbase")) this.magMeshes.push(o);
    });

    // mirilla de punto rojo: la esfera del GLB se sustituye por un sprite
    // aditivo (núcleo brillante + halo + anillo) hijo del mismo nodo, para que
    // herede la transformación sin cálculos y se oculten las paredes delante
    this.reticle = null;
    const attachReticle = (node) => {
      node.visible = false;
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: getReticleTex(), transparent: true, blending: THREE.AdditiveBlending,
        depthWrite: false, toneMapped: false,
      }));
      sp.scale.setScalar(def.id === "smg" ? 0.027 : 0.034);
      sp.position.copy(node.position);
      sp.renderOrder = 10;
      node.parent.add(sp);
      this.reticle = sp;
    };
    this.vm.group.traverse((o) => {
      if (o.name === "rd_dot" && o.isMesh) attachReticle(o);
    });
    // respaldo procedural: la esfera devuelta como vm.dot no tiene nombre
    if (!this.reticle && this.vm.dot) attachReticle(this.vm.dot);

    // skins: materiales clonados por arma (el GLB comparte plantillas) para
    // poder teñir este viewmodel sin afectar a las demás armas ni a los bots
    this._skinMats = [];
    const cloneCache = new Map();
    this.vm.group.traverse((o) => {
      if (!o.isMesh) return;
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      const out = ms.map((m) => {
        if (!m) return m;
        if (!cloneCache.has(m)) {
          const c = m.clone();
          if (c.color) c.userData.baseColor = c.color.clone();
          cloneCache.set(m, c);
          this._skinMats.push(c);
        }
        return cloneCache.get(m);
      });
      o.material = Array.isArray(o.material) ? out : out[0];
    });

    // posiciones del viewmodel (la escopeta se sujeta más cerca del centro)
    if (def.id === "shotgun") {
      if (glb) {
        // GLB: la perla de mira queda en (0, 0.076, -0.70) sobre el cañón
        // alto; el receptor (bajado en el modelo) queda bajo la línea de visión
        this.hipPos = new THREE.Vector3(0.15, -0.18, -0.26);
        this.adsPos = new THREE.Vector3(0, -0.092, -0.15);
      } else {
        this.hipPos = new THREE.Vector3(0.15, -0.16, -0.32);
        this.adsPos = new THREE.Vector3(0, -0.052, -0.26);
      }
    } else if (def.id === "smg") {
      // con el GLB la mira de punto rojo queda a y=+0.112 del origen
      this.hipPos = new THREE.Vector3(0.15, -0.15, -0.26);
      this.adsPos = glb ? new THREE.Vector3(0, -0.112, -0.30)
                        : new THREE.Vector3(0, -0.075, -0.20);
    } else if (def.id === "lmg") {
      // la M-249 es larga y pesada: algo más lejos y baja; su rd_dot queda
      // a y=+0.162 del origen
      this.hipPos = new THREE.Vector3(0.17, -0.19, -0.42);
      this.adsPos = glb ? new THREE.Vector3(0, -0.156, -0.30)
                        : new THREE.Vector3(0, -0.092, -0.26);
    } else {
      // con el GLB la mira de punto rojo queda a y=+0.148 del origen
      this.hipPos = new THREE.Vector3(0.16, -0.17, -0.34);
      this.adsPos = glb ? new THREE.Vector3(0, -0.142, -0.24)
                        : new THREE.Vector3(0, -0.088, -0.24);
    }
    this.vm.group.position.copy(this.hipPos);
    // inclinación base del viewmodel (pose "cantada" como en los FPS);
    // se endereza casi por completo al apuntar
    this.baseRot = glb
      ? (def.id === "shotgun" ? new THREE.Vector3(0, 0.10, -0.05)
          : def.id === "smg" ? new THREE.Vector3(0, 0.06, -0.035)
          : new THREE.Vector3(0, 0.06, -0.035))
      : new THREE.Vector3(0, 0, 0);

    this.raycaster = new THREE.Raycaster();
    this.raycaster.far = def.range;

    this.reset();
  }

  setVisible(on) {
    this.vm.group.visible = on;
    // la mano de apoyo vuelve a su sitio al mostrar el arma
    if (on && this.vm.handL && this.vm.handL.userData.rest) {
      this.vm.handL.position.copy(this.vm.handL.userData.rest);
    }
  }

  // pinta el viewmodel con la skin desbloqueada (tint=null vuelve al estándar)
  applySkin(tint, k = 0) {
    const tc = tint == null ? null : new THREE.Color(tint);
    for (const m of this._skinMats) {
      if (!m.color || !m.userData.baseColor) continue;
      // cristales, miras y fogonazos no se tiñen
      const n = (m.name || "") + (m.map ? "" : "");
      if (/lens|glass|rdglass/i.test(n)) continue;
      if (tc) m.color.copy(m.userData.baseColor).lerp(tc, k);
      else m.color.copy(m.userData.baseColor);
    }
  }

  reset() {
    this.ammo = this.def.magSize;
    this.reserve = this.def.startReserve;
    this.cooldown = 0;
    this.reloading = false;
    this.reloadT = 0;
    this.ads = false;
    this.adsT = 0;              // 0..1 interpolación
    this.kick = 0;              // retroceso del viewmodel
    this.flashT = 0;
    this.bobT = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    // la racha de retroceso de la M-249 y los gestos no se llevan a la
    // siguiente partida
    this._spray = 0; this._sprayT = 0;
    this.throwT = 0; this.inspectT = 0;
    if (this.magMeshes) for (const m of this.magMeshes) m.visible = true;
    if (this.vm.handL && this.vm.handL.userData.rest) this.vm.handL.position.copy(this.vm.handL.userData.rest);
  }

  get reloading() { return this._reloading; }
  set reloading(v) { this._reloading = v; }

  startReload() {
    if (this._reloading || this.ammo >= this.def.magSize || this.reserve <= 0) return;
    this._reloading = true;
    this.reloadT = this.def.reloadTime;
    this.inspectT = 0;
    if (this.def.id === "lmg") sfx.mgReloadStart();
    else sfx.reloadStart();
    // el cargador vacío cae al suelo (rifle con cargador desmontable)
    if (this.magMeshes.length) {
      for (const m of this.magMeshes) m.visible = false;
      this._magOut = false;
      const wp = new THREE.Vector3();
      this.magMeshes[0].getWorldPosition(wp);
      this.vmToWorld?.(wp); // el arma se dibuja con su propia cámara (main.js)
      const dir = new THREE.Vector3();
      this.vm.group.getWorldDirection(dir); // -Z: hacia el cañón
      // impulso hacia delante para que caiga visible frente al jugador
      const vel = dir.multiplyScalar(1.5);
      vel.y = 0.35;
      vel.x += (Math.random() - 0.5) * 0.4;
      this.fx.magDrop(wp, vel);
      sfx.magDrop();
    }
  }

  update(dt, input, player, camera, onFireResult) {
    // --- recarga ---
    if (this._reloading) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        const need = this.def.magSize - this.ammo;
        const take = Math.min(need, this.reserve);
        this.ammo += take;
        this.reserve -= take;
        this._reloading = false;
        if (this.def.id === "lmg") sfx.mgReloadDone();
        else sfx.reloadDone();
      }
    } else if (input.reload) {
      input.reload = false;
      this.startReload();
    }

    // --- inspección del arma (I): se levanta y gira hasta mostrar el lado izquierdo ---
    if (input.inspect) {
      input.inspect = false;
      if (!this._reloading && !this.ads && this.cooldown <= 0 && this.inspectT <= 0) this.inspectT = 2.4;
    }
    this.inspectT = Math.max(0, (this.inspectT || 0) - dt);

    // --- ADS ---
    this.ads = input.ads && !this._reloading;
    this.adsT += ((this.ads ? 1 : 0) - this.adsT) * Math.min(1, dt * 14);
    const baseFov = settings.fov || 75;
    const hipFov = baseFov + (player.sprint ? 6 : 0);
    const zoom = Math.max(this.def.adsZoom ?? 23, baseFov - 55);
    const targetFov = THREE.MathUtils.lerp(hipFov, Math.max(12, baseFov - zoom), this.adsT);
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 10);
      camera.updateProjectionMatrix();
    }

    // --- disparo ---
    this.cooldown -= dt;
    if (input.fire && !this._reloading && this.cooldown <= 0) {
      if (this.ammo > 0) {
        this._fire(player, onFireResult);
        this.cooldown = this.def.fireDelay * (this.rateMul ?? 1);
      } else {
        sfx.empty();
        this.cooldown = 0.3;
        this.startReload();
      }
    }

    // --- viewmodel ---
    const hspeed = Math.hypot(player.vel.x, player.vel.z);
    this.bobT += dt * (1 + hspeed * 0.9);
    const bobAmp = (1 - this.adsT * 0.85) * Math.min(1, hspeed / 5) * (player.onGround ? 1 : 0.3);
    const bx = Math.cos(this.bobT) * 0.008 * bobAmp;
    const by = Math.sin(this.bobT * 2) * 0.006 * bobAmp;

    // respiración en reposo
    this.breatheT = (this.breatheT || 0) + dt;
    const idle = Math.max(0, 1 - hspeed / 1.2) * (1 - this.adsT * 0.7);
    const breathY = Math.sin(this.breatheT * 1.7) * 0.0022 * idle;
    const breathX = Math.cos(this.breatheT * 0.9) * 0.0012 * idle;

    // balanceo por giro de cámara: el arma va con un ligero retraso
    if (this._prevYaw === undefined) { this._prevYaw = player.yaw; this._prevPitch = player.pitch; }
    let dyaw = player.yaw - this._prevYaw;
    let dpitch = player.pitch - this._prevPitch;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    this._prevYaw = player.yaw;
    this._prevPitch = player.pitch;
    const swayK = 0.9 * (1 - this.adsT * 0.75);
    this.lookSwayY = THREE.MathUtils.clamp((this.lookSwayY || 0) - dyaw * 0.35 * swayK, -0.06, 0.06);
    this.lookSwayX = THREE.MathUtils.clamp((this.lookSwayX || 0) - dpitch * 0.3 * swayK, -0.05, 0.05);
    this.lookSwayY *= Math.max(0, 1 - dt * 7);
    this.lookSwayX *= Math.max(0, 1 - dt * 7);

    // pose de esprint: el rifle baja y se inclina
    this.sprintT = (this.sprintT || 0) + ((player.sprint && hspeed > 3 ? 1 : 0) - (this.sprintT || 0)) * Math.min(1, dt * 8);
    const sp = this.sprintT * (1 - this.adsT);
    const swayX = Math.cos(this.bobT * 0.9) * 0.02 * sp;
    const swayZ = Math.sin(this.bobT * 1.3) * 0.012 * sp;

    // inclinación lateral al desplazarse de lado: el arma cabrea como en los
    // FPS reales (suavizada, y más contenida apuntando)
    const rightX = Math.cos(player.yaw), rightZ = -Math.sin(player.yaw);
    const lat = (player.vel.x * rightX + player.vel.z * rightZ) / 6;
    this.strafeT = (this.strafeT || 0) + (THREE.MathUtils.clamp(lat, -1, 1) - (this.strafeT || 0)) * Math.min(1, dt * 7);
    const cant = this.strafeT * (1 - this.adsT * 0.6);

    this.kick = Math.max(0, this.kick - dt * 0.55);
    // la racha de la ametralladora se enfría sola
    if (this._sprayT > 0) {
      this._sprayT -= dt;
      if (this._sprayT <= 0) this._spray = 0;
    }
    const k = this.kick;
    const px = THREE.MathUtils.lerp(this.hipPos.x, this.adsPos.x, this.adsT) + bx + breathX - sp * 0.045 + swayX + cant * 0.02;
    const py = THREE.MathUtils.lerp(this.hipPos.y, this.adsPos.y, this.adsT) + by - k * 0.01 + breathY - sp * 0.05;
    const pz = THREE.MathUtils.lerp(this.hipPos.z, this.adsPos.z, this.adsT) + k * this.def.kickback + swayZ;
    _wp.set(px, py, pz); // scratch: sin Vector3 nuevo por frame
    this.vm.group.position.lerp(_wp, Math.min(1, dt * 22));
    const bc = 1 - this.adsT * 0.92; // la cant se endereza al apuntar
    this.vm.group.rotation.x = this.baseRot.x * bc + this.lookSwayX + k * 0.16 + sp * 0.22;
    this.vm.group.rotation.y = this.baseRot.y * bc + this.lookSwayY - sp * 0.5 + swayX * 2;
    this.vm.group.rotation.z = this.baseRot.z * bc + Math.cos(this.bobT) * 0.006 * bobAmp + sp * 0.28 - cant * 0.12;

    // pose de inspección: el arma se alza y gira mostrando el lado izquierdo
    if (this.inspectT > 0) {
      const p = 1 - this.inspectT / 2.4;
      const env = Math.sin(Math.min(1, p) * Math.PI); //sube y baja suave
      this.vm.group.rotation.y += env * 1.15;
      this.vm.group.rotation.z += env * 0.55 + Math.sin(p * Math.PI * 3) * 0.06 * env;
      this.vm.group.rotation.x += -env * 0.35 + Math.sin(p * Math.PI * 2) * 0.1 * env;
      this.vm.group.position.x -= env * 0.06;
      this.vm.group.position.y += env * 0.05;
    }

    // gesto de lanzar granada: el arma baja a un lado y vuelve al centro
    this.throwT = Math.max(0, (this.throwT || 0) - dt);
    if (this.throwT > 0) {
      const p = 1 - this.throwT / 0.5;
      const env = Math.sin(p * Math.PI);
      this.vm.group.position.y -= env * 0.1;
      this.vm.group.position.x += env * 0.07;
      this.vm.group.rotation.z += env * 0.45;
      this.vm.group.rotation.x += env * 0.25;
    }

    // animación de recarga
    if (this._reloading) {
      const t = 1 - this.reloadT / this.def.reloadTime;
      const dip = Math.sin(Math.min(1, t) * Math.PI);
      this.vm.group.position.y -= dip * 0.09;
      this.vm.group.rotation.x += dip * 0.5;
      this.vm.group.rotation.z += dip * 0.25;
      // la mano de apoyo trabaja durante la recarga
      const h = this.vm.handL;
      if (h && h.userData.rest) {
        const rest = h.userData.rest;
        const sm = smooth01;
        if (this.def.id === "shotgun") {
          // bomba: se retrae y avanza una vez (ciclo de recarga a percutor)
          let dz = 0;
          if (t > 0.22 && t <= 0.42) dz = sm((t - 0.22) / 0.2) * 0.13;
          else if (t > 0.42 && t <= 0.62) dz = 0.13 - sm((t - 0.42) / 0.2) * 0.21;
          else if (t > 0.62 && t < 0.85) dz = -0.08 * (1 - sm((t - 0.62) / 0.23));
          h.position.z = rest.z + dz;
        } else {
          // rifle: la mano baja a la recámara, suelta la vieja y empotra la nueva
          const mag = _magRest;
          let k;
          if (t < 0.3) k = sm(t / 0.3);
          else if (t < 0.72) k = 1;
          else k = 1 - sm((t - 0.72) / 0.26);
          h.position.lerpVectors(rest, mag, k);
          // palmada al empotrar la carga (reaparece en t=0.55)
          if (t >= 0.55 && t < 0.7) h.position.y -= Math.sin(((t - 0.55) / 0.15) * Math.PI) * 0.035;
        }
      }
      // la mano izquierda baja a por la carga y la inserta (~60%)
      if (this.magMeshes.length && t > 0.55 && !this._magOut) {
        this._magOut = true;
        for (const m of this.magMeshes) m.visible = true;
        sfx.magDrop(); // golpe de inserción
      }
    }

    // fogonazo
    if (this.flashT > 0) {
      this.flashT -= dt;
      const o = Math.max(0, this.flashT / 0.045);
      this.vm.flash.material.opacity = o;
      this.vm.flash.material.rotation = Math.random() * Math.PI;
      // la M-249 truena más: fogonazo mayor y luz más intensa
      const fs = this.def.id === "lmg" ? 0.36 : this.def.id === "shotgun" ? 0.30 : 0.24;
      this.vm.flash.scale.setScalar(fs + Math.random() * (fs * 0.6));
      this.vm.flashLight.intensity = o * (this.def.id === "lmg" ? 18 : 14);
    } else {
      this.vm.flash.material.opacity = 0;
      this.vm.flashLight.intensity = 0;
    }
  }

  _fire(player, onFireResult) {
    this.ammo--;
    this.shotsFired++;
    this.kick = 1;
    this.flashT = 0.045;
    this.inspectT = 0; // disparar cancela la inspección
    if (this.def.id === "shotgun") sfx.shotgun();
    else if (this.def.id === "lmg") sfx.mgshot();
    else if (this.def.id === "sniper") {
      sfx.sniper();
      // el balín rompe el aire un instante después del disparo
      setTimeout(() => sfx.crack(), 130);
    }
    else sfx.shot();

    const spread = THREE.MathUtils.lerp(this.def.spreadHip, this.def.spreadAds, this.adsT)
      + Math.min(this.def.spreadMove, Math.hypot(player.vel.x, player.vel.z) * 0.003)
      + (player.crouch ? -0.006 : 0)
      + (player.onGround ? 0 : 0.02);

    const origin = player.getEyePos();
    const baseDir = player.getForward();
    const right = new THREE.Vector3().crossVectors(baseDir, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, baseDir).normalize();
    const muzzle = new THREE.Vector3();
    this.vm.flash.getWorldPosition(muzzle);
    // el arma se dibuja con su propia cámara/FOV: la boca se reproyecta para
    // que trazadora y humo salgan del cañón que se VE (main.js, vmToWorld)
    this.vmToWorld?.(muzzle);

    // acumula daño por enemigo (varios perdigones pueden dar al mismo)
    const dmgByEnemy = new Map();


    const pellets = this.def.pellets || 1;
    for (let p = 0; p < pellets; p++) {
      const dir = baseDir.clone();
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * Math.max(0, spread);
      dir.addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();

      this.raycaster.set(origin, dir);
      this.raycaster.far = this.def.range;
      const hits = this.raycaster.intersectObjects(this.getTargets(), false);

      let endPoint = origin.clone().addScaledVector(dir, this.def.range);
      if (hits.length > 0) {
        const h = hits[0];
        endPoint = h.point.clone();
        const normal = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : dir.clone().negate();
        const ud = h.object.userData || {};
        if (ud.enemy) {
          const isHead = ud.part === "head";
          const dist = h.distance;
          const falloff = this.def.id === "shotgun"
            ? Math.max(0.15, 1 - dist / this.def.range)
            : (dist > 60 ? Math.max(0.55, 1 - (dist - 60) / 200) : 1);
          const dmg = this.def.damage * (isHead ? this.def.headMult : 1) * falloff;
          const cur = dmgByEnemy.get(ud.enemy) || { damage: 0, headshot: false, point: endPoint };
          cur.damage += dmg;
          cur.headshot = cur.headshot || isHead;
          dmgByEnemy.set(ud.enemy, cur);
        } else if (ud.barrel && !ud.barrel.dead && this.onBarrelHit) {
          this.onBarrelHit(ud.barrel, this.def.damage, endPoint.clone());
        } else if (ud.lamp && !ud.lamp.fallen && this.onLampHit) {
          this.onLampHit(ud.lamp); // la farola se descarga a chispas y cae
        }
        const surf = ud.enemy ? "flesh" : surfaceOf(h);
        this.fx.impact(endPoint, normal, surf);
        if (!ud.enemy) {
          const now = performance.now();
          if (now - _surfSndT > 40) { _surfSndT = now; sfx.surfaceHit(surf, h.distance); }
        }
      }
      // trazadora (no todas las perdigallas para no saturar)
      if (pellets === 1 || p % 2 === 0) this.fx.tracer(muzzle, endPoint, this.def.id === "shotgun" ? 0xffc070 : 0xffd980);
    }

    // el humo nace un palmo por delante: el arma va en su pase, encima del mundo
    this.fx.smoke(muzzle.clone().addScaledVector(baseDir, 0.25), this.def.id === "shotgun" ? 0.5 : 0.3);
    // casquillo
    const eject = origin.clone().addScaledVector(baseDir, 0.4).addScaledVector(right, 0.12);
    eject.y -= 0.12;
    this.fx.shell(eject, right);

    // recoil de cámara, con carácter por arma: la M-249 escala con la racha,
    // el francotirador da un subidón seco y la escopeta sacude más en horizontal
    const control = this.adsT > 0.5 ? 0.6 : 1;
    let pMul = 1, yMul = 1;
    if (this.def.id === "lmg") {
      this._sprayT = 0.6; // la racha se enfría en 0,6 s sin disparar
      this._spray = Math.min(4, (this._spray || 0) + 1);
      pMul = 1 + this._spray * 0.09; // cada bala empuja un pelín más
    } else if (this.def.id === "sniper") {
      pMul = 1.45; // subidón seco, el cerrojo lo asienta
    } else if (this.def.id === "shotgun") {
      yMul = 0.6;
    }
    player.addRecoil(this.def.recoilPitch * control * (0.8 + Math.random() * 0.4) * pMul,
      (Math.random() - 0.5) * 2 * this.def.recoilYaw * control * yMul);

    let first = null;
    for (const [enemy, info] of dmgByEnemy) {
      onFireResult({ enemy, damage: info.damage, headshot: info.headshot, point: info.point });
      if (!first) first = info;
    }
    if (dmgByEnemy.size > 0) this.shotsHit = (this.shotsHit || 0) + 1; // cuenta como acierto
    return first;
  }

  // posición del HUD: spread actual para la cruz de puntería
  currentSpread() {
    return THREE.MathUtils.lerp(this.def.spreadHip, this.def.spreadAds, this.adsT);
  }
}
// Gestor de armas: rifle + escopeta + SMG, con animación de cambio
export class WeaponManager {
  constructor(camera, scene, fx, getTargets) {
    this.camera = camera;
    this.rifle = new Weapon(camera, scene, fx, getTargets, WEAPON_DEFS.rifle);
    this.shotgun = new Weapon(camera, scene, fx, getTargets, WEAPON_DEFS.shotgun);
    this.smg = new Weapon(camera, scene, fx, getTargets, WEAPON_DEFS.smg);
    this.sniper = new Weapon(camera, scene, fx, getTargets, WEAPON_DEFS.sniper);
    this.lmg = new Weapon(camera, scene, fx, getTargets, WEAPON_DEFS.lmg);
    this.list = [this.rifle, this.shotgun, this.smg, this.sniper, this.lmg];
    this.activeIdx = 0;
    this.switchT = 0;
    this.pendingIdx = 0;
    this.shotgun.setVisible(false);
    this.smg.setVisible(false);
    this.sniper.setVisible(false);
    this.lmg.setVisible(false);
  }

  get active() { return this.list[this.activeIdx]; }
  get reloading() { return this.active.reloading; }
  currentSpread() { return this.active.currentSpread(); }

  // aplica una skin { tint, k } (o null para estándar) a las tres armas
  setSkin(skin) {
    for (const w of this.list) w.applySkin(skin ? skin.tint : null, skin ? skin.k : 0);
  }

  // multiplicador de cadencia (potenciador "rapid"); 1 = normal
  setRate(mul) {
    for (const w of this.list) w.rateMul = mul;
  }

  reset() {
    this.activeIdx = 0;
    this.switchT = 0;
    for (let i = 0; i < this.list.length; i++) {
      this.list[i].reset();
      this.list[i].setVisible(i === 0);
    }
  }

  switchTo(idx) {
    if (idx === this.activeIdx || this.switchT > 0 || idx < 0 || idx >= this.list.length) return false;
    // la recarga que queda pendiente se cancela (estilo CoD): al volver el
    // arma ametralladora arranca con el cargador que tenía, no a medias
    const old = this.active;
    if (old._reloading) {
      old._reloading = false;
      old.reloadT = 0;
      for (const m of old.magMeshes || []) m.visible = true;
      old._magOut = false;
      if (old.vm.handL?.userData.rest) old.vm.handL.position.copy(old.vm.handL.userData.rest);
    }
    old.inspectT = 0;
    this.switchT = 0.55;
    this.pendingIdx = idx;
    this.active.setVisible(false);
    sfx.click();
    return true;
  }

  cycle() { return this.switchTo((this.activeIdx + 1) % this.list.length); }

  update(dt, input, player, camera, onFireResult) {
    // animación de cambio: bajar arma, intercambiar, subir
    if (this.switchT > 0) {
      this.switchT -= dt;
      const phase = 1 - Math.max(0, this.switchT) / 0.55; // 0..1
      if (phase >= 0.5 && this.pendingIdx !== this.activeIdx) {
        this.activeIdx = this.pendingIdx;
        this.active.setVisible(true);
        sfx.reloadDone();
      }
      const dip = Math.sin(phase * Math.PI);
      this.active.vm.group.position.y -= dip * 0.2;
      this.active.vm.group.rotation.x += dip * 0.65;
      // ni gatillo ni recarga durante el cambio de arma
      input.fire = false;
      input.reload = false;
    }
    this.active.update(dt, input, player, camera, onFireResult);
  }
}

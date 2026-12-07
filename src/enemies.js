// Enemigos: bots humanoides con IA simple, animación y barras de vida.
// El cuerpo usa soldier.glb (tools_soldier.py): malla con esqueleto cuyos
// huesos se llaman como los antiguos pivotes (armL/elbowL/legL/kneeL…), y
// respaldo procedural si el GLB no está disponible.
import * as THREE from "three";
import { sfx } from "./audio.js";
import { hasModel, templateOf } from "./models.js";
import { isSoldierShared, makeSoldier } from "./soldier.js";
import { mulberry32 } from "./world.js";
import { resolveDifficulty } from "./settings.js";
import { surfaceOf } from "./fx.js";

const rng = mulberry32(20240);
const UP = new THREE.Vector3(0, 1, 0);
// vectors de trabajo del update: compartidos, sin basura por frame por bot
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(),
  _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3();
const _qYaw = new THREE.Quaternion(), _qFall = new THREE.Quaternion();
const _MUZZLE_FALLBACK = new THREE.Vector3(0.12, 1.18, -0.85);

// cono de linterna compartido (haz aditivo, mismo estilo que los de farola)
let _flashGeo = null, _flashMat = null;
function _flashConeGeo() {
  if (!_flashGeo) {
    // ápice arriba (+Y), base abajo: al girar -90° en X el ápice mira a -Z
    _flashGeo = new THREE.ConeGeometry(1.35, 10, 14, 1, true);
  }
  return _flashGeo;
}
function _flashConeMat() {
  if (!_flashMat) {
    _flashMat = new THREE.MeshBasicMaterial({
      color: 0xd8e8ff, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false,
      side: THREE.DoubleSide, fog: true,
    });
  }
  return _flashMat;
}

const BODY_COLORS = [0x5d6b80, 0x77604c, 0x566a51, 0x755366, 0x5f5a54];
// paletas de camuflaje por oleada (los soldados "rifle" evolucionan visualmente)
const CAMO = [
  [0x566a51, 0x5d6b4a, 0x4a5d43],            // oleadas 1-3: oliva de campo
  [0x8a7a52, 0x96865c, 0x77683f],            // 4-7: arena desértica
  [0x4a5058, 0x3d434c, 0x565e66],            // 8+: gris urbano
];
const SKIN = 0xc9a184;

// clases de enemigo
const TYPES = {
  rifle:    { speed: 1.0,  hp: 1.0,  acc: 1.0,  range: 48, prefMin: 10, prefMax: 20, dmg: 1.0, burstMin: 2, burstMax: 4, color: null },
  rusher:   { speed: 1.8,  hp: 0.65, acc: 0.8,  range: 24, prefMin: 3,  prefMax: 9,  dmg: 0.75, burstMin: 4, burstMax: 7, color: 0x8a4030 },
  marksman: { speed: 0.55, hp: 1.3,  acc: 1.6,  range: 80, prefMin: 26, prefMax: 42, dmg: 2.0, burstMin: 1, burstMax: 1, color: 0x46523e },
  breacher: { speed: 1.2,  hp: 0.85, acc: 0.95, range: 17, prefMin: 4,  prefMax: 10, dmg: 0.9, burstMin: 1, burstMax: 2, color: 0x6a4a35, pellets: 5 },
  dog:      { speed: 1.85, hp: 0.42, acc: 1.0,  range: 0,  prefMin: 0,  prefMax: 0,  dmg: 1.0, burstMin: 0, burstMax: 0, color: null },
  boss:     { speed: 0.62, hp: 8.0,  acc: 1.25, range: 42, prefMin: 5,  prefMax: 12, dmg: 1.4, burstMin: 5, burstMax: 9, color: 0x6b2323 },
};

// pelaje de los perros (desde la oleada 6 entran manadas)
const DOG_FUR = [0x2e2620, 0x4a3a28, 0x57524b, 0x201d1a, 0x6b5a42];

// geometrías compartidas entre todos los enemigos
const GEO = {
  torso: new THREE.BoxGeometry(0.52, 0.62, 0.3),
  vest: new THREE.BoxGeometry(0.56, 0.4, 0.36),
  head: new THREE.BoxGeometry(0.26, 0.28, 0.26),
  helmet: new THREE.BoxGeometry(0.3, 0.14, 0.3),
  visor: new THREE.BoxGeometry(0.24, 0.08, 0.03),
  arm: new THREE.BoxGeometry(0.14, 0.58, 0.14),
  leg: new THREE.BoxGeometry(0.17, 0.8, 0.17),
  pad: new THREE.BoxGeometry(0.18, 0.1, 0.2),
  pack: new THREE.BoxGeometry(0.36, 0.42, 0.18),
  gunBody: new THREE.BoxGeometry(0.07, 0.09, 0.6),
  gunMag: new THREE.BoxGeometry(0.05, 0.14, 0.06),
  blob: new THREE.PlaneGeometry(1.0, 1.0),
};

function blobShadowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  grad.addColorStop(0, "rgba(0,0,0,0.42)");
  grad.addColorStop(0.7, "rgba(0,0,0,0.18)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
let _blobTex = null;

// textura del marcador del jefe: triángulo de aviso dibujado a mano (sin
// depender de fuentes del sistema, que en algunos navegadores no tienen el glifo)
function bossMarkerTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  g.lineJoin = "round";
  g.shadowColor = "#000";
  g.shadowBlur = 5;
  // triángulo rojo
  g.beginPath();
  g.moveTo(32, 6); g.lineTo(60, 54); g.lineTo(4, 54); g.closePath();
  g.fillStyle = "#e83018";
  g.fill();
  g.lineWidth = 4;
  g.strokeStyle = "#7a1408";
  g.stroke();
  // exclamación
  g.shadowBlur = 0;
  g.fillStyle = "#ffe9c4";
  g.fillRect(28.5, 20, 7, 20);
  g.fillRect(28.5, 44, 7, 7);
  return new THREE.CanvasTexture(c);
}
let _bossTex = null;

function buildEnemyMesh(color) {
  const g = new THREE.Group();
  const cloth = new THREE.MeshStandardMaterial({ color, roughness: 0.85 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x22262c, roughness: 0.8 });
  const skin = new THREE.MeshStandardMaterial({ color: SKIN, roughness: 0.7 });
  const vest = new THREE.MeshStandardMaterial({ color: 0x414a54, roughness: 0.6, metalness: 0.15 });
  const gear = new THREE.MeshStandardMaterial({ color: 0x4a4438, roughness: 0.9 });

  const parts = {};

  const torso = new THREE.Mesh(GEO.torso, cloth);
  torso.position.y = 1.13;
  g.add(torso); parts.torso = torso;

  const vestM = new THREE.Mesh(GEO.vest, vest);
  vestM.position.y = 1.2;
  g.add(vestM); parts.vest = vestM;

  // bandolera
  const strap = new THREE.Mesh(GEO.vest, gear);
  strap.scale.set(0.2, 1.05, 1.02);
  strap.position.set(-0.1, 1.2, 0);
  strap.rotation.z = 0.5;
  g.add(strap);

  // mochila táctica
  const pack = new THREE.Mesh(GEO.pack, gear);
  pack.position.set(0, 1.25, 0.24);
  g.add(pack); parts.pack = pack;

  const head = new THREE.Mesh(GEO.head, skin);
  head.position.y = 1.62;
  g.add(head); parts.head = head;

  // visera oscura
  const visor = new THREE.Mesh(GEO.visor, new THREE.MeshStandardMaterial({ color: 0x14181e, metalness: 0.6, roughness: 0.25 }));
  visor.position.set(0, 1.63, -0.135);
  g.add(visor); parts.visor = visor;

  const helmet = new THREE.Mesh(GEO.helmet, dark);
  helmet.position.y = 1.76;
  g.add(helmet); parts.helmet = helmet;

  // brazo con pivote en el hombro
  function limb(geo, mat, px, py) {
    const pivot = new THREE.Group();
    pivot.position.set(px, py, 0);
    const m = new THREE.Mesh(geo, mat);
    m.position.y = -geo.parameters.height / 2;
    pivot.add(m);
    g.add(pivot);
    return pivot;
  }
  parts.armL = limb(GEO.arm, cloth, -0.35, 1.4);
  parts.armR = limb(GEO.arm, cloth, 0.35, 1.4);
  parts.legL = limb(GEO.leg, dark, -0.14, 0.82);
  parts.legR = limb(GEO.leg, dark, 0.14, 0.82);

  // hombreras
  for (const s of [-1, 1]) {
    const pad = new THREE.Mesh(GEO.pad, vest);
    pad.position.set(s * 0.34, 1.46, 0);
    g.add(pad);
  }

  // rifle del enemigo
  const gun = new THREE.Group();
  const gb = new THREE.Mesh(GEO.gunBody, dark);
  gun.add(gb);
  const gm = new THREE.Mesh(GEO.gunMag, dark);
  gm.position.set(0, -0.1, 0);
  gun.add(gm);
  const grip = new THREE.Mesh(GEO.gunMag, dark);
  grip.scale.setScalar(0.6);
  grip.position.set(0, -0.08, 0.18);
  gun.add(grip);
  gun.position.set(0.18, 1.18, -0.3);
  g.add(gun);
  parts.gun = gun;

  // fogonazo enemigo
  addEnemyDecor(g, parts);

  g.traverse((o) => { if (o.isMesh) { o.castShadow = o !== parts.blob; } });

  const hitParts = [
    [parts.head, "head"], [parts.helmet, "head"],
    [parts.torso, "body"], [parts.vest, "body"],
    [parts.armL, "limb"], [parts.armR, "limb"],
    [parts.legL, "limb"], [parts.legR, "limb"],
  ];
  return { group: g, parts, hitParts };
}

// sombra de contacto + fogonazo (común a GLB y procedural)
function addEnemyDecor(g, parts) {
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({
    map: flashTexShared(), color: 0xffb050, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  flash.scale.setScalar(0.5);
  flash.position.set(0.18, 1.18, -0.65);
  g.add(flash);
  parts.flash = flash;

  _blobTex = _blobTex || blobShadowTexture();
  const blob = new THREE.Mesh(GEO.blob, new THREE.MeshBasicMaterial({
    map: _blobTex, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2,
  }));
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.03;
  g.add(blob);
  parts.blob = blob;
}

// perro de guerra: modelo procedural con galope de cuatro patas.
// Se mapea al esqueleto de animación humanoide: legL/legR = patas delanteras,
// kneeL/kneeR = traseras (la animación ya las pone en contrafase = trote)
function buildDogMesh(fur) {
  const g = new THREE.Group();
  const furMat = new THREE.MeshStandardMaterial({ color: fur, roughness: 0.95 });
  const darkMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(fur).multiplyScalar(0.55), roughness: 0.95,
  });
  const parts = {};
  // torso largo con pecho algo más ancho
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.84), furMat);
  torso.position.set(0, 0.5, 0.02);
  g.add(torso);
  parts.torso = torso;
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.38, 0.3), furMat);
  chest.position.set(0, 0.5, -0.32);
  g.add(chest);
  // cabeza: cráneo, morro, nariz y orejas (grupo con pivote en el cuello)
  const head = new THREE.Group();
  head.position.set(0, 0.68, -0.5);
  const skull = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 0.28), furMat);
  head.add(skull);
  const muzzle = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.12, 0.18), darkMat);
  muzzle.position.set(0, -0.05, -0.22);
  head.add(muzzle);
  const noseM = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 0.03),
    new THREE.MeshStandardMaterial({ color: 0x0c0c0c, roughness: 0.4 }));
  noseM.position.set(0, -0.03, -0.32);
  head.add(noseM);
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.03), darkMat);
    ear.position.set(s * 0.07, 0.16, 0.02);
    ear.rotation.z = s * 0.25;
    head.add(ear);
  }
  g.add(head);
  parts.head = head;
  // cola
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.3), furMat);
  tail.position.set(0, 0.6, 0.5);
  tail.rotation.x = 0.8;
  g.add(tail);
  parts.tail = tail;
  // cuatro patas con pivote a la altura del hombro/cadera
  const leg = (x, z) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.42, z);
    const upper = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.36, 0.11), furMat);
    upper.position.y = -0.17;
    pivot.add(upper);
    const lower = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.2, 0.08), darkMat);
    lower.position.set(0, -0.4, 0.015);
    pivot.add(lower);
    g.add(pivot);
    return pivot;
  };
  parts.legL = leg(-0.13, -0.3);
  parts.legR = leg(0.13, -0.3);
  parts.kneeL = leg(-0.13, 0.3);
  parts.kneeR = leg(0.13, 0.3);

  addEnemyDecor(g, parts);
  g.traverse((o) => { if (o.isMesh) o.castShadow = o !== parts.blob; });
  const hitParts = [
    [parts.head, "head"], [parts.torso, "body"],
    [parts.legL, "limb"], [parts.legR, "limb"],
    [parts.kneeL, "limb"], [parts.kneeR, "limb"],
  ];
  return { group: g, parts, hitParts };
}

// soldado con esqueleto (soldier.glb): equipo por clase. Cada kit tiñe el
// uniforme (camuflaje en luminancia, camo = cuánto se ve) y el equipo
// (portaplacas, casco, guantes, botas) y elige cabeza y arma (el operador
// importado ignora camo y traduce cabeza y arma con los alias de su GLB:
// "mask" = visión nocturna abatida, "goggles" = sin ella, M4 para todos). Operadores
// oscuros, como los de la referencia; los fusileros pasan de negro (1-3) a
// verde ranger (4-7) y gris urbano (8+), con algún negro siempre en la mezcla
const KITS = {
  rifle: [
    [[0x2f3236, 0x1f2124, 0.25], [0x34373b, 0x24262a, 0.3], [0x2b2d30, 0x2a2c2f, 0.2]],
    [[0x464c3d, 0x2c2f27, 0.55], [0x3f453a, 0x26282b, 0.5], [0x2f3236, 0x1f2124, 0.25]],
    [[0x4a4d52, 0x1d1f22, 0.45], [0x3c3f44, 0x222428, 0.4], [0x2f3236, 0x1f2124, 0.25]],
  ],
  rusher: { cloth: 0x36383c, gear: 0x1c1d20, camo: 0.2, head: "goggles", gun: "smg" },
  marksman: { cloth: 0x575843, gear: 0x3c3b2f, camo: 0.9, head: "goggles", gun: "dmr" },
  breacher: { cloth: 0x5a5144, gear: 0x3a342c, camo: 0.5, head: "mask", gun: "shotgun" },
  boss: { cloth: 0x55302b, gear: 0x1f1f22, camo: 0.35, head: "mask", gun: "carbine" },
};
// de noche el uniforme brilla tenue hacia un gris luna (el negro puro no se leería)
const _NIGHT = new THREE.Color(0x6a7584);
const _GOLD = new THREE.Color(0xc8a24a);
function buildEnemyMeshGLB(type, wave, elite) {
  let kit = KITS[type];
  if (!kit || Array.isArray(kit)) {
    const pal = KITS.rifle[Math.min(2, Math.floor((Math.max(1, wave) - 1) / 3))];
    const [cloth, gear, camo] = pal[Math.floor(rng() * pal.length)];
    kit = { cloth, gear, camo, head: rng() < 0.5 ? "mask" : "goggles", gun: "carbine" };
  }
  const s = makeSoldier(templateOf("soldier"), kit);
  if (elite) {
    // veterano: uniforme dorado (sin perder el camuflaje ni el equipo oscuro)
    s.material.userData.tint.uCloth.value.lerp(_GOLD, 0.55);
    s.material.userData.tint.uGear.value.lerp(_GOLD, 0.25);
  }
  const g = s.group;
  const B = s.bone;
  const parts = {
    torso: B("torso"), head: B("head"), hips: B("hips"),
    armL: B("armL"), armR: B("armR"), elbowL: B("elbowL"), elbowR: B("elbowR"),
    legL: B("legL"), legR: B("legR"), kneeL: B("kneeL"), kneeR: B("kneeR"),
    gun: B("gun"),
    // el reposo ya es la postura de tiro: la animación suma desplazamientos
    readyRest: true, skinned: true, muzzle: s.muzzle,
  };
  addEnemyDecor(g, parts);
  // fogonazo (que es también el origen del disparo) y brillo de la óptica
  // cuelgan del hueso del arma: siguen el retroceso, la recarga y el balanceo.
  // El grupo recién clonado está en el origen: su espacio es el del modelo
  g.updateMatrixWorld(true);
  const gunRest = parts.gun.getWorldPosition(new THREE.Vector3());
  parts.gun.add(parts.flash);
  parts.flash.position.copy(s.muzzle).sub(gunRest).add(new THREE.Vector3(0, 0, -0.04));
  parts.glint = s.optic.clone().sub(gunRest);
  parts.glintParent = parts.gun;
  // cajas de impacto colgadas de los huesos (cabeza, torso, cadera, miembros)
  const hitParts = s.hits.map((h) => [h, h.userData.part]);
  return { group: g, parts, hitParts };
}

let _flashTex = null;
function flashTexShared() {
  if (_flashTex) return _flashTex;
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const ctx = c.getContext("2d");
  const grad = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, "rgba(255,255,220,1)");
  grad.addColorStop(0.5, "rgba(255,170,60,0.6)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);
  _flashTex = new THREE.CanvasTexture(c);
  return _flashTex;
}

function makeHealthBar() {
  const bg = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x111418, transparent: true, opacity: 0.75, depthWrite: false }));
  bg.scale.set(0.62, 0.09, 1);
  bg.position.y = 2.05;
  const fg = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x53e065, transparent: true, opacity: 0.95, depthWrite: false }));
  fg.center.set(0, 0.5);
  fg.scale.set(0.58, 0.055, 1);
  fg.position.set(-0.29, 2.05, 0.001);
  return { bg, fg };
}

class Enemy {
  constructor(manager, pos, wave, type = "rifle", elite = false) {
    this.manager = manager;
    this.type = type;
    const T = TYPES[type] || TYPES.rifle;
    this.T = T;
    const color = T.color ?? (type === "rifle"
      ? CAMO[Math.min(2, Math.floor((wave - 1) / 3))][Math.floor(rng() * 3)]
      : BODY_COLORS[Math.floor(rng() * BODY_COLORS.length)]);
    const built = type === "dog"
      ? buildDogMesh(DOG_FUR[Math.floor(rng() * DOG_FUR.length)])
      : hasModel("soldier") ? buildEnemyMeshGLB(type, wave, elite) : buildEnemyMesh(color);
    this.dog = type === "dog";
    this.group = built.group;
    this.parts = built.parts;
    // materiales propios del cuerpo (destello de impacto, furia, brillo
    // nocturno): todos los de las mallas visibles salvo lentes y sombra
    const mats = new Set();
    this.group.traverse((o) => {
      if (!o.isMesh || !o.visible || o === this.parts.blob || !o.material?.emissive) return;
      if (/lens|glass/i.test(o.material.name || "")) return;
      mats.add(o.material);
    });
    this.parts.mats = [...mats];

    // ajuste por dificultad (se lee al nacer cada bot)
    const D = resolveDifficulty();
    this.diff = D;

    this.hp = (90 + wave * 8) * T.hp;
    this.maxHp = this.hp;
    this.alive = true;
    this.dying = 0;

    // élite: veterano con uniforme dorado — mucha más vida, más puntería
    // y botín garantizado; puntúa el doble
    this.elite = !!elite;
    if (this.elite) {
      this.hp *= 2.4;
      this.maxHp = this.hp;
    }

    // JEFE "COLOSUS": gigantesco, barra propia en el HUD, pisotón de onda
    // de choque y furia al perder el 70 % de vida
    this.boss = type === "boss";
    if (this.boss) {
      this.group.scale.setScalar(1.55);
      this.hp = (90 + wave * 10) * T.hp;
      this.maxHp = this.hp;
      this.stompT = 5;
      this.enraged = false;
      // marcador ☠ sobre la cabeza: se ve a través de los muros (depthTest off)
      _bossTex = _bossTex || bossMarkerTexture();
      this.marker = new THREE.Sprite(new THREE.SpriteMaterial({
        map: _bossTex, depthTest: false, depthWrite: false, transparent: true,
      }));
      this.marker.scale.setScalar(0.7);
      this.marker.position.set(0, 1.85, 0); // en espacio del grupo (ya escalado)
      this.marker.renderOrder = 999;
      this.group.add(this.marker);
    }

    this.pos = this.group.position.copy(pos);
    this.target = new THREE.Vector3();
    this.speed = (2.6 + rng() * 1.2) * Math.min(1.5, 1 + wave * 0.03) * T.speed * D.speed
      * (manager.waveOpts?.speed ?? 1);
    // variación individual: no hay dos soldados iguales (estatura, ancho y
    // ritmo propios; el jefe mantiene su escala fija de gigante)
    if (!this.boss && !this.dog) {
      const hk = 0.94 + rng() * 0.12;
      this.group.scale.set(hk * (0.96 + rng() * 0.08), hk, hk * (0.96 + rng() * 0.08));
      this.speed *= 0.92 + rng() * 0.16;
    }
    this.strafeDir = rng() > 0.5 ? 1 : -1;
    this.strafeTimer = 0;
    this.fireTimer = 1 + rng() * 2;
    // cargador propio: al vaciarlo, el soldado recarga (ventana para el jugador)
    this.ammo = 10 + Math.floor(rng() * 9);
    this.reloadT = 0;
    this.burst = 0;
    this.accuracy = Math.min(0.78, (0.24 + wave * 0.035)) * T.acc * D.acc;
    if (this.elite) this.accuracy = Math.min(0.86, this.accuracy + 0.08);
    // clamp final: por encima de 1 el cono del disparo se invertía
    this.accuracy = Math.min(0.9, this.accuracy);
    this.fireRange = T.range;
    this.preferredDist = T.prefMin + rng() * (T.prefMax - T.prefMin);
    this.walkPhase = rng() * 10;
    this.losTimer = rng() * 0.3;
    this.hasLOS = false;
    // IA táctica: algunos flanquean, otros repliegan a cobertura al recibir daño
    this.flankSide = !this.boss && !this.dog && rng() < 0.32 ? (rng() < 0.5 ? -1 : 1) : 0;
    this.coverT = 0;
    this.coverPoint = null;
    this.wantCover = false;
    this.nadeT = 5 + rng() * 9;
    // perro: temporizadores de mordisco y embestida
    this.biteT = 1.2;
    this.lungeT = 0;
    // culatazazo: temporizador y animación del golpe del agresivo
    this.meleeT = 1.0;
    this._swing = 0;
    if (this.dog) {
      sfx.dog(); // avisa de que entra un perro
      // la manada a veces aúlla al entrar (si el perro sigue en pie)
      if (Math.random() < 0.35) setTimeout(() => { if (this.alive) sfx.dogHowl(); }, 700);
    }
    this.hitFlash = 0;
    this.showBarT = 0;
    this.flinchT = 0;
    this.staggerT = 0;
    this.armKick = 0;
    this.headPitch = 0;

    // rifle distinto por clase (el nodo 'gun' del GLB): el tirador lleva
    // un cañón largo, el agresivo un arma corta
    if (this.parts.gun && !this.parts.skinned) {
      const gs = type === "marksman" ? 1.35 : type === "rusher" ? 0.8
        : type === "breacher" ? 0.9 : 1;
      this.parts.gun.scale.setScalar(gs);
    }

    // registrar hitboxes: el raycast de disparos NO es recursivo, así que
    // se etiquetan y se listan las mallas reales (antes los pivotes de brazos
    // y piernas eran grupos sin geometría y no recibían disparos)
    this.hitMeshes = [];
    for (const [node, part] of built.hitParts) {
      node.traverse((o) => {
        if (!o.isMesh) return;
        o.userData.enemy = this;
        o.userData.part = part;
        this.hitMeshes.push(o);
      });
    }

    // tinte dorado del uniforme del élite (los materiales ya son clones por enemigo)
    if (this.elite && !this.parts.skinned) {
      const gold = new THREE.Color(0xc8a24a);
      for (const m of this.hitMeshes) {
        if (m.userData.part === "head") continue; // la piel no se tiñe
        if (m.material && m.material.color) m.material.color.lerp(gold, 0.75);
      }
    }

    // linterna nocturna: cono aditivo fijo al pecho (sólo se ve de noche).
    // Geometría y material compartidos: el haz se ve aunque el foco real
    // lo lleven sólo los tres enemigos más cercanos (los gestiona el manager)
    this.flashCone = new THREE.Mesh(_flashConeGeo(), _flashConeMat());
    // ápice en la boca del arma (o en la mano) y base a 10 m por delante:
    // girado +90° en X el ápice (+Y del cono) queda hacia +Z, en el arma
    const mz = this.parts.muzzle;
    this.flashCone.position.set(mz ? mz.x : 0.22, mz ? mz.y - 0.02 : 1.15, (mz ? mz.z : -0.1) - 5);
    this.flashCone.rotation.x = Math.PI / 2;
    this.flashCone.visible = false;
    this.flashCone.renderOrder = 5;
    this.group.add(this.flashCone);

    const bar = makeHealthBar();
    this.bar = bar;
    bar.bg.visible = false;
    bar.fg.visible = false;
    this.group.add(bar.bg);
    this.group.add(bar.fg);

    this.manager.scene.add(this.group);
    // si ya es de noche, el uniforme nace con su brillo nocturno
    this.manager._applyNight(this);
  }

  takeDamage(dmg, point) {
    if (!this.alive) return false;
    this.hp -= dmg;
    this.hitFlash = 0.12;
    this.flinchT = 0.18; // sacudida breve al impacto
    this.showBarT = 3;
    if (Math.random() < 0.3) sfx.grunt(); // gruñido de esfuerzo al ser tocado
    // parte de la escuadra se repliega a cobertura tras recibir fuego
    if (!this.boss && !this.dog && rng() < 0.22) this.wantCover = true;
    if (this.hp <= 0) {
      this.alive = false;
      // sale de la lista de objetivos de inmediato: las balas ya no dan
      // en el cadáver (espera a la poda para liberarse de verdad)
      this.manager._targetsDirty = true;
      this.dying = 0;
      // si caía con el flash de impacto encendido, nadie lo apagaría: el
      // cadáver se quedaría rojo hasta hundirse
      this.hitFlash = 0;
      this._emissive(null);
      if (this.dog) sfx.dogDeath(); // el perro se queja al caer
      else if (!this.boss) sfx.deathCry(); // el soldado cae con un grito ahogado
      // caída mortal: dirección y eje aleatorios (cuerpo hacia el frente o
      // hacia atrás), conservando el girasol hacia el jugador
      this.deathYaw = this.group.rotation.y;
      this.fallAxis = new THREE.Vector3(rng() - 0.5, 0, rng() - 0.5).normalize();
      this.fallSign = rng() > 0.5 ? 1 : -1;
      // pose flácida: cada extremidad se relaja hacia un ángulo aleatorio
      this.slump = {};
      if (this.parts.skinned) {
        // soldado con esqueleto: el arma cuelga del torso y las manos la
        // abrazan; cae agarrado a ella y solo se relajan las piernas
        for (const k of ["legL", "legR", "kneeL", "kneeR"]) {
          const p = this.parts[k], knee = k.startsWith("knee");
          this.slump[k] = { x0: p.rotation.x, z0: p.rotation.z,
            x: p.rotation.x + (knee ? -0.15 - rng() * 0.75 : (rng() - 0.5) * 0.8),
            z: p.rotation.z + (knee ? 0 : (rng() - 0.5) * 0.5) };
        }
      } else {
        for (const k of ["armL", "armR", "elbowL", "elbowR", "legL", "legR", "kneeL", "kneeR"]) {
          const p = this.parts[k];
          if (p) this.slump[k] = { x0: p.rotation.x, z0: p.rotation.z, x: p.rotation.x + (rng() - 0.5) * 1.1, z: p.rotation.z + (rng() - 0.5) * 1.7 };
        }
      }
      this.dustDone = false;
      this.bar.bg.visible = false;
      this.bar.fg.visible = false;
      if (this.flashCone) this.flashCone.visible = false; // la linterna cae con el cuerpo
      this.parts.blob.visible = false; // la sombra no debe tumbarse con el cuerpo
      // el COLOSUS al caer: onda de choque final y nube de polvo rojo
      if (this.boss && this.manager.fx) {
        this.manager.fx.shock(this.group.position.clone(), 9);
        this.manager.fx._puff(this.group.position.clone().add(new THREE.Vector3(0, 1.6, 0)), 2.6, 1.3, 0x8a2a1a, 0.6);
        this.manager.fx._emitSparks(this.group.position.clone().add(new THREE.Vector3(0, 1.2, 0)), new THREE.Vector3(0, 1, 0), 24, 0xff6030);
      }
      // los élités estallan en polvo dorado al caer
      if (this.elite && this.manager.fx) {
        this.manager.fx._puff(this.group.position.clone().add(new THREE.Vector3(0, 1.1, 0)), 1.4, 0.7, 0xd8a828, 0.5);
        this.manager.fx._emitSparks(this.group.position.clone().add(new THREE.Vector3(0, 1.0, 0)), new THREE.Vector3(0, 1, 0), 14, 0xffd040);
      }
      // la sangre queda marcada en el suelo
      if (this.manager.fx) this.manager.fx.bloodStain(this.pos);
      return true;
    }
    return false;
  }

  update(dt, player, camera, world) {
    if (!this.alive) {
      // muerte: el cuerpo se tumba en una dirección aleatoria
      this.dying += dt;
      const t = Math.min(1, this.dying * 2.2);
      const e = 1 - Math.pow(1 - t, 3);
      // scratch: los cadáveres no generan basura por frame
      _qYaw.setFromAxisAngle(UP, this.deathYaw || 0);
      _qFall.setFromAxisAngle(this.fallAxis, this.fallSign * e * Math.PI / 2);
      this.group.quaternion.copy(_qYaw).multiply(_qFall);
      this.group.position.y = -e * 0.1;
      // extremidades se relajan siguiendo la caída (pseudo-rágalido)
      if (this.slump) {
        for (const k in this.slump) {
          const s = this.slump[k], p = this.parts[k];
          p.rotation.x = s.x0 + (s.x - s.x0) * e;
          p.rotation.z = s.z0 + (s.z - s.z0) * e;
        }
      }
      // al golpear el suelo: polvo y golpe sordo
      if (!this.dustDone && e > 0.9) {
        this.dustDone = true;
        const p = this.pos;
        this.manager.fx.smoke(new THREE.Vector3(p.x + (rng() - 0.5) * 0.5, 0.12, p.z + (rng() - 0.5) * 0.5), 0.55);
        this.manager.fx.smoke(new THREE.Vector3(p.x + (rng() - 0.5) * 0.7, 0.1, p.z + (rng() - 0.5) * 0.7), 0.4);
        sfx.bodyFall(p.distanceTo(camera.position));
      }
      if (this.dying > 4.2) {
        // hundirse y desaparecer (los cadáveres yacen un buen rato)
        const k = Math.min(1, (this.dying - 4.2) / 1.6);
        this.group.position.y = -0.1 - k * 1.6;
        // el cono de la linterna y la sombra comparten material/geometría con
        // los vivos: desvanecerlos aquí los apagaba a todos (las cajas de
        // impacto, invisibles, también comparten material)
        this.group.traverse((o) => {
          if (!(o.isMesh || o.isSprite) || !o.visible) return;
          if (o === this.flashCone || o === this.parts.blob || !o.material) return;
          // el fogonazo y el brillo de la óptica no se «encienden» al desvanecer
          if (o === this.parts.flash || o === this.glint) return;
          o.material.transparent = true; o.material.opacity = 1 - k;
        });
        if (k >= 1) return false; // eliminar
      }
      return true;
    }

    const toPlayer = _v1.subVectors(player.pos, this.pos);
    const dist = toPlayer.length();

    // --- línea de visión (throttle) ---
    this.losTimer -= dt;
    if (this.losTimer <= 0) {
      this.losTimer = 0.22 + rng() * 0.1;
      this.hasLOS = this._checkLOS(player, world);
      // grito de contacto: la primera vez que te ve, algunos avisan a la escuadra
      if (this.hasLOS && !this.spotted && !this.dog && !this.boss) {
        this.spotted = true;
        if (rng() < 0.35) sfx.spotShout();
      }
    }

    // --- movimiento ---
    // si pide cobertura, busca un obstáculo cercano que tape al jugador
    if (this.wantCover) {
      this.wantCover = false;
      this.coverPoint = this._findCover(player.pos);
      if (this.coverPoint) this.coverT = 2.2 + rng() * 1.2;
    }
    this.strafeTimer -= dt;
    if (this.strafeTimer <= 0) {
      this.strafeTimer = 1.2 + rng() * 1.8;
      this.strafeDir *= rng() > 0.35 ? -1 : 1;
    }

    const dir = _v2.copy(toPlayer).setY(0).normalize();
    // flanqueo: parte de la escuadra rodea en vez de cargar en línea recta
    if (this.flankSide && (!this.hasLOS || dist > this.preferredDist + 6)) {
      const a = this.flankSide * 0.55;
      const ca = Math.cos(a), sa = Math.sin(a);
      const nx = dir.x * ca - dir.z * sa;
      dir.z = dir.x * sa + dir.z * ca;
      dir.x = nx;
    }
    const side = _v3.set(-dir.z, 0, dir.x).multiplyScalar(this.strafeDir);
    const move = _v4.set(0, 0, 0);

    if (this.dog) {
      // galope directo: ignora strafe y cobertura, zigzag leve para no ir en línea
      const wob = Math.sin(this.walkPhase * 0.4 + this.strafeDir) * 0.22;
      move.copy(dir).addScaledVector(side, wob);
      if (move.lengthSq() > 0) move.normalize();
      // mordisco al llegar: daño y embestida animada
      this.biteT -= dt;
      if (dist < 2.0 && this.biteT <= 0) {
        this.biteT = 1.15;
        this.lungeT = 0.32;
        const dmg = (7 + rng() * 5 + this.manager.wave * 0.6) * this.diff.dmg;
        this.manager.onPlayerHit(Math.round(dmg), this.pos.clone());
        sfx.dogBite();
      }
    } else if (this.coverT > 0 && this.coverPoint) {
      // repliegue: corre al punto de cobertura y espera allí
      this.coverT -= dt;
      const cv = _v5.set(this.coverPoint.x - this.pos.x, 0, this.coverPoint.z - this.pos.z);
      if (cv.length() < 0.7) this.coverT = 0;
      else move.addScaledVector(cv.normalize(), 1);
    } else if (!this.hasLOS || dist > this.preferredDist + 6) {
      move.addScaledVector(dir, 1);                       // acercarse
    } else if (dist < this.preferredDist - 5) {
      move.addScaledVector(dir, -0.7);                    // alejarse
    }
    if (this.coverT <= 0) move.addScaledVector(side, 0.55); // strafeo constante
    if (move.lengthSq() > 0) move.normalize();

    // aturdimiento: un headshot fuerte frena al soldado un instante
    if (this.staggerT > 0) this.staggerT -= dt;
    const sp = this.dog ? this.speed : this.speed * (this.hasLOS && dist < 20 ? 0.55 : 1)
      * (this.staggerT > 0 ? 0.3 : 1);
    this.pos.x += move.x * sp * dt;
    this.pos.z += move.z * sp * dt;

    // separación simple entre enemigos
    for (const other of this.manager.enemies) {
      if (other === this || !other.alive) continue;
      const dx = this.pos.x - other.pos.x, dz = this.pos.z - other.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < 1.44 && d2 > 0.0001) {
        const d = Math.sqrt(d2);
        this.pos.x += (dx / d) * (1.2 - d) * 0.5;
        this.pos.z += (dz / d) * (1.2 - d) * 0.5;
      }
    }

    // colisión con el mundo
    resolveEnemy(this.pos, world.colliders, 0.45);

    // límites
    this.pos.x = THREE.MathUtils.clamp(this.pos.x, -world.limit, world.limit);
    this.pos.z = THREE.MathUtils.clamp(this.pos.z, -world.limit, world.limit);

    // --- orientación ---
    // el modelo mira a -Z: es -Z (no +Z) lo que debe apuntar al jugador
    const targetYaw = Math.atan2(-toPlayer.x, -toPlayer.z);
    let dy = targetYaw - this.group.rotation.y;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    const yawStep = dy * Math.min(1, dt * 6);
    this.group.rotation.y += yawStep;
    // la cabeza va con retardo del giro del cuerpo (asoma al girar)
    this.headLag = (this.headLag || 0) +
      (THREE.MathUtils.clamp(-yawStep * 14, -0.55, 0.55) - (this.headLag || 0)) * Math.min(1, dt * 7);

    // --- animación de marcha (articulada: rodillas y codos) ---
    const moving = move.lengthSq() > 0.01;
    this.walkPhase += dt * sp * (moving ? 2.4 : 0.4);
    // pisada audible: cada medio ciclo de marcha suena una bota (se oye a 16 m)
    const stepIdx = Math.floor(this.walkPhase / Math.PI);
    if (stepIdx !== this._stepIdx) {
      this._stepIdx = stepIdx;
      if (moving && dist < 16) {
        const vol = (1 - dist / 16) * (this.dog ? 0.8 : 1);
        // el perro suena con uñas (rasguño), el soldado con botas (pisada)
        if (this.dog) sfx.dogStep(vol); else sfx.enemyStep(vol);
      }
    }
    const mv = moving ? 1 : 0.22;
    const ph = this.walkPhase;
    const sw = Math.sin(ph);
    // piernas: el muslo oscila y la rodilla flexa en la fase de recojo
    this.parts.legL.rotation.x = sw * 0.5 * mv;
    this.parts.legR.rotation.x = -sw * 0.5 * mv;
    const kneeFlexL = Math.max(0, Math.sin(ph - 1.35));
    const kneeFlexR = Math.max(0, Math.sin(ph + Math.PI - 1.35));
    if (this.parts.kneeL) {
      this.parts.kneeL.rotation.x = -(0.08 + kneeFlexL * 0.9) * mv;
      this.parts.kneeR.rotation.x = -(0.08 + kneeFlexR * 0.9) * mv;
    }
    // el marcador del jefe palpita (más rápido y grande en furia)
    if (this.marker) {
      const mp = this.enraged ? 6 : 3;
      this.marker.scale.setScalar(0.62 + Math.sin(performance.now() * 0.001 * mp) * 0.1
        + (this.enraged ? 0.15 : 0));
      this.marker.material.opacity = this.enraged ? 1 : 0.85;
    }
    // contracción del torso, balanceo y rebote al caminar
    this.parts.torso.rotation.z = Math.sin(ph * 0.5) * 0.05 * mv + THREE.MathUtils.clamp(dy * 0.18, -0.09, 0.09);
    this.parts.torso.rotation.y = sw * 0.07 * mv;
    this.group.position.y = Math.abs(Math.sin(ph)) * 0.03 * mv;
    // los brazos sujetan el fusil delante del pecho; el derecho dispara
    // (el retroceso sube el cañón) y la respiración mueve el apoyo izquierdo
    this.armKick = Math.max(0, (this.armKick || 0) - dt * 9);
    const breathe = Math.sin(performance.now() * 0.0016) * 0.02;
    if (!this.dog && this.parts.readyRest) {
      // soldado con esqueleto: el reposo YA es la postura de tiro (culata al
      // hombro); aquí solo se suman el retroceso, la respiración y el golpe
      // El hueso del arma pivota en la empuñadura, que sujeta la mano
      // derecha: el arma gira ahí y el brazo izquierdo la acompaña
      const P = this.parts, k = this.armKick, sg = this._swing;
      P.armL.rotation.set(-sw * 0.03 * mv + breathe + k * 0.03 - sg * 0.3, 0, 0);
      P.armR.rotation.set(k * 0.02, 0, 0);
      P.elbowL.rotation.set(breathe * 0.5, 0, 0);
      P.elbowR.rotation.set(0, 0, 0);
      // el cañón sube con cada disparo; el culatazo lo baja y lo adelanta
      P.gun.rotation.set(k * 0.05 - sg * 0.55, sg * 0.2, 0);
      P.torso.rotation.y += sg * 0.5;
      this.reloadK = (this.reloadK || 0) + ((this.reloadT > 0 ? 1 : 0) - (this.reloadK || 0)) * Math.min(1, dt * 8);
      if (this.reloadK > 0.01) {
        // recarga: el arma baja y la mano izquierda va al cargador
        const rk = this.reloadK;
        const jig = Math.sin(performance.now() * 0.02) * 0.08 * rk;
        P.gun.rotation.x -= rk * 0.32;
        P.armL.rotation.x -= rk * 0.42;
        P.elbowL.rotation.x += rk * 0.5 + jig;
      }
    } else if (!this.dog) {
      // pose de "listo": codos pegados al cuerpo, manos juntas sobre el guardamanos
      this.parts.armL.rotation.x = 0.95 - sw * 0.06 * mv + breathe + this.armKick * 0.10;
      this.parts.armR.rotation.x = 0.85 + this.armKick * 0.35 - this._swing * 1.15;
      this.parts.armL.rotation.z = 0.5;
      this.parts.armR.rotation.z = -0.3 - this._swing * 0.25;
      if (this.parts.elbowL) {
        this.parts.elbowL.rotation.x = 0.55 + breathe;
        this.parts.elbowR.rotation.x = 0.85 + this.armKick * 0.25 - this._swing * 0.55;
      }
      // el golpe gira el torso (el hombro entra en la culatazada)
      this.parts.torso.rotation.y += this._swing * 0.35;
      // recarga: el fusil baja y la mano izquierda busca el cargador (aviso
      // visual de que este soldado no dispara unos segundos)
      this.reloadK = (this.reloadK || 0) + ((this.reloadT > 0 ? 1 : 0) - (this.reloadK || 0)) * Math.min(1, dt * 8);
      if (this.reloadK > 0.01) {
        const rk = this.reloadK;
        const jig = Math.sin(performance.now() * 0.02) * 0.1 * rk;
        this.parts.armL.rotation.x += rk * 0.55 + jig;
        this.parts.armR.rotation.x += rk * 0.45;
        this.parts.elbowL && (this.parts.elbowL.rotation.x += rk * 0.5);
      }
    } else if (this.lungeT > 0) {
      // embestida: el perro se estira hacia delante al morder (el ángulo se
      // aplica más abajo, donde el resto de animaciones no lo pisan)
      this.lungeT -= dt;
      this._lunge = Math.sin(Math.max(0, this.lungeT / 0.32) * Math.PI);
      this.parts.tail.rotation.x = 0.8 + this._lunge * 0.5;
    }
    // sacudida al recibir daño (los perros suman la embestida del mordisco)
    if (this.flinchT > 0) this.flinchT -= dt;
    const fl = this.flinchT > 0 ? this.flinchT / 0.18 : 0;
    const lunge = this._lunge || 0;
    this._lunge = 0;
    this.parts.torso.rotation.x = -fl * 0.35 - lunge * 0.55
      - (this.reloadK || 0) * (this.parts.readyRest ? 0.08 : 0.16);
    // la cabeza sigue al jugador arriba/abajo
    if (this.parts.head) {
      const hdx = Math.hypot(toPlayer.x, toPlayer.z);
      const hp = Math.atan2((player.pos.y + 0.6) - 1.6, hdx);
      // +X levanta la cara (el modelo mira a -Z): sube la vista si el jugador está más alto
      this.headPitch = (this.headPitch || 0) + (THREE.MathUtils.clamp(hp, -0.5, 0.5) - (this.headPitch || 0)) * Math.min(1, dt * 5);
      this.parts.head.rotation.x = this.headPitch - fl * 0.3 - (this.dog ? lunge * 0.5 : 0)
        - (this.reloadK || 0) * 0.4;
      // mirada viva: retardo del giro + ojeo aleatorio cuando está quieto
      this.idleScanT = (this.idleScanT || 0) - dt;
      if (this.idleScanT <= 0) {
        this.idleScanT = 2 + rng() * 3;
        this.idleScanTo = moving ? 0 : (rng() - 0.5) * 1.1;
      }
      this.idleScan = (this.idleScan || 0) + (this.idleScanTo - (this.idleScan || 0)) * Math.min(1, dt * 1.5);
      this.parts.head.rotation.y = (this.dog ? 0 : this.headLag) + this.idleScan;
      // cabeceo lateral al paso (el cráneo amortigua la marcha)
      this.parts.head.rotation.z = Math.sin(ph * 0.5) * 0.035 * mv;
    }

    // --- disparo ---
    this.fireTimer -= dt;
    // culatazazo: el agresivo te golpea la cara a quemarropa (sin disparar)
    if (!this.dog && !this.boss && dist < 2.2) {
      this.meleeT -= dt;
      if (this.meleeT <= 0) {
        this.meleeT = 1.5 + rng() * 0.6;
        this._swing = 1;
        const dmg = (6 + rng() * 4 + this.manager.wave * 0.5) * this.diff.dmg;
        this.manager.onPlayerHit(Math.round(dmg), this.pos.clone());
        sfx.knifeHit();
      }
    }
    this._swing = Math.max(0, (this._swing || 0) - dt * 2.6);
    // granada del agresivo: si te tiene clavado a media distancia, la lanza
    if (this.type === "rusher" && this.hasLOS && dist > 6 && dist < 22) {
      this.nadeT -= dt;
      if (this.nadeT <= 0) {
        this.nadeT = 9 + rng() * 8;
        this.manager.throwNade(this, player);
      }
    }
    if (this.boss) {
      // furia: por debajo del 30 % de vida carga más rápido y arde en rojo
      if (!this.enraged && this.hp < this.maxHp * 0.3) {
        this.enraged = true;
        this.speed *= 1.5;
        this.T = { ...this.T, burstMin: this.T.burstMin + 2 };
        this._emissive(null); // furia: el cuerpo arde en rojo
        sfx.bossroar();
        this.manager.onEnrage?.();
      }
      // pisotón: onda de choque cuando el jugador se acerca demasiado
      this.stompT -= dt;
      if (dist < 5.5 && this.stompT <= 0) {
        this.stompT = this.enraged ? 4 : 6.5;
        this._stomp(player);
      }
    }
    // con banco de niebla espeso, la escuadra apenas se compromete a distancia
    const fogK = 1 - (this.manager.world?.weather?.fog || 0) * 0.55;
    // grito de acometida: el escopetero avisa cuando entra a quemarropa
    if (this.type === "breacher" && this.alive) {
      this.pushT = (this.pushT ?? 4 + rng() * 6) - dt;
      if (this.pushT <= 0) {
        this.pushT = 9 + rng() * 7;
        if (dist < 15 && this.hasLOS) sfx.pushShout();
      }
    }
    if (this.hasLOS && !this.dog && dist < this.fireRange * fogK && this.fireTimer <= 0) {
      // recargando: no dispara, el arma baja mientras cambia el cargador
      if (this.reloadT > 0) {
        this.reloadT -= dt;
        if (this.reloadT <= 0) this.ammo = 10 + Math.floor(rng() * 9);
      } else if (this.burst > 0) {
        this._shootAt(player, camera, dist);
        this.burst--;
        this.ammo--;
        this.fireTimer = 0.12 + rng() * 0.08;
        if (this.burst <= 0) {
          this.fireTimer = (1.4 + rng() * 2.2 - Math.min(1, this.manager.wave * 0.08)) * this.diff.fireDelay;
          // cargador vacío: recarga audible a distancia (avisos metálicos)
          if (this.ammo <= 0) {
            this.reloadT = 1.7 + rng() * 0.9;
            this.fireTimer += this.reloadT;
            sfx.enemyReload(dist);
          }
        }
      } else {
        this.burst = this.T.burstMin + Math.floor(rng() * (this.T.burstMax - this.T.burstMin + 1));
        this.fireTimer = 0.05;
        // el francotirador deja ver el brillo de la óptica antes del disparo:
        // medio segundo de aviso para girarte o esconderte
        if (this.type === "marksman") {
          this.fireTimer = 0.55;
          this.glintT = 0.55;
        }
      }
    }

    // brillo de óptica del francotirador: punto blanco parpadeante junto al cañón
    if (this.glintT > 0) {
      this.glintT -= dt;
      if (!this.glint) {
        this.glint = new THREE.Sprite(new THREE.SpriteMaterial({
          color: 0xfff2c0, transparent: true, depthWrite: false,
        }));
        this.glint.scale.setScalar(0.14);
        (this.parts.glintParent || this.group).add(this.glint);
      }
      const on = this.glintT > 0 && (performance.now() % 160) < 110;
      this.glint.visible = on;
      if (on) {
        if (this.parts.glint) this.glint.position.copy(this.parts.glint);
        else this.glint.position.set(0.18, 1.22, -0.75);
      }
      if (this.glintT <= 0) this.glint.visible = false;
    }

    // flash de impacto: al apagarse devuelve el torso al rojo de la furia
    // (si la hay) en vez de negro
    if (this.hitFlash > 0) {
      this.hitFlash -= dt;
      this._emissive(this.hitFlash > 0 ? 0x661111 : null);
    }

    // fogonazo
    if (this.parts.flash.material.opacity > 0) {
      this.parts.flash.material.opacity = Math.max(0, this.parts.flash.material.opacity - dt * 14);
    }

    // barra de vida (el jefe usa la barra grande del HUD, no la suya)
    this.showBarT -= dt;
    const show = this.showBarT > 0 && this.hp < this.maxHp && !this.boss;
    this.bar.bg.visible = show;
    this.bar.fg.visible = show;
    if (show) {
      const k = Math.max(0, this.hp / this.maxHp);
      this.bar.fg.scale.x = 0.58 * k;
      this.bar.fg.material.color.setHex(k > 0.5 ? 0x53e065 : k > 0.25 ? 0xe0c050 : 0xe05050);
    }

    this.group.position.copy(this.pos);
    return true;
  }

  // busca un obstáculo cercano cuyo lado opuesto al jugador sirva de cobertura
  _findCover(playerPos) {
    let best = null, bestScore = 1e9;
    for (const col of this.manager.world.colliders) {
      const cx = (col.minX + col.maxX) / 2, cz = (col.minZ + col.maxZ) / 2;
      const w = col.maxX - col.minX, d = col.maxZ - col.minZ;
      if (w < 0.55 || d < 0.55) continue;           // ignora postes finos; las portadas de sacos (0.6) sí valen
      const dx = cx - playerPos.x, dz = cz - playerPos.z;
      const dp = Math.hypot(dx, dz);
      if (dp > 30 || dp < 2) continue;
      const len = Math.max(0.001, Math.hypot(dx, dz));
      const rad = Math.max(w, d) / 2 + 0.7;
      const px = cx + (dx / len) * rad, pz = cz + (dz / len) * rad;
      const de = Math.hypot(px - this.pos.x, pz - this.pos.z);
      if (de > 11) continue;                      // demasiado lejos para llegar
      // mejor: cerca de mí y lo más lejos posible del jugador
      const score = de - dp * 0.45;
      if (score < bestScore) { bestScore = score; best = { x: px, z: pz }; }
    }
    return best;
  }

  // pisotón del jefe: levanta el pie y golpea el suelo — onda de choque que
  // daña y empuja al jugador si está cerca
  _stomp(player) {
    const fx = this.manager.fx;
    fx.shock(this.pos.clone(), 7);
    sfx.boom(0);
    const d = this.pos.distanceTo(player.pos);
    if (d < 7) {
      const dmg = (24 + this.diff.dmg * 16) * (1 - Math.max(0, d - 2) / 6);
      this.manager.onPlayerHit(Math.max(8, dmg), this.pos.clone());
    }
  }

  _checkLOS(player, world) {
    const eye = new THREE.Vector3(this.pos.x, this.pos.y + 1.55, this.pos.z);
    const target = new THREE.Vector3(player.pos.x, player.pos.y + 1.2, player.pos.z);
    const dir = target.clone().sub(eye);
    const dist = dir.length();
    dir.normalize();
    const rc = new THREE.Raycaster(eye, dir, 0.5, dist - 0.5);
    const hits = rc.intersectObjects(this.manager.losBlockers, false);
    return hits.length === 0;
  }

  // emisivo de todo el cuerpo: destello de impacto (hex), furia del jefe o,
  // si no, el recorte nocturno con el color del uniforme. La intensidad se
  // fija aquí: con el brillo nocturno a 0 (de día) el destello no se veía
  _emissive(flashHex) {
    const nk = this.manager._nightK || 0;
    for (const m of this.parts.mats || []) {
      if (flashHex != null) { m.emissive.setHex(flashHex); m.emissiveIntensity = 1; continue; }
      if (this.enraged) { m.emissive.setHex(0x551010); m.emissiveIntensity = 1; continue; }
      const t = m.userData.tint;
      m.emissive.copy(t ? t.uCloth.value : m.color).lerp(_NIGHT, t ? 0.6 : 0);
      m.emissiveIntensity = nk * 0.55;
    }
  }

  _shootAt(player, camera, dist) {
    const muzzle = this.parts.skinned
      ? this.parts.flash.getWorldPosition(new THREE.Vector3())
      : (this.parts.muzzle || _MUZZLE_FALLBACK).clone().applyMatrix4(this.group.matrixWorld);
    this.parts.flash.material.opacity = 1;
    this.armKick = 1; // sube el cañón con el disparo

    const eye = player.getEyePos();
    // el escopetero abre abanico de perdigones; el resto, un solo tiro
    const pellets = this.T.pellets || 1;
    let hitPlayer = false;
    for (let p = 0; p < pellets; p++) {
      const spread = (1 - this.accuracy) * 0.09 + dist * 0.0009 + (pellets > 1 ? 0.05 : 0);
      const dir = eye.clone().sub(muzzle).normalize();
      dir.x += (rng() - 0.5) * spread;
      dir.y += (rng() - 0.5) * spread * 0.7;
      dir.z += (rng() - 0.5) * spread;
      dir.normalize();
      // la escopeta enemiga tiene alcance corto: los perdigones caen lejos
      const maxD = pellets > 1 ? 26 : 120;

      // ¿alcanza? rayar contra el mundo para el punto de impacto
      const rc = new THREE.Raycaster(muzzle, dir, 0.1, maxD);
      const hits = rc.intersectObjects(this.manager.shootBlockers, false);
      let endPoint = muzzle.clone().addScaledVector(dir, maxD);

      // esfera aproximada del jugador
      const toP = eye.clone().sub(muzzle);
      const t = THREE.MathUtils.clamp(toP.dot(dir), 0, maxD);
      const closest = muzzle.clone().addScaledVector(dir, t);
      if (closest.distanceTo(eye) < 0.55 && (!hits.length || t < hits[0].distance)) {
        hitPlayer = true;
        endPoint = eye.clone();
      } else if (hits.length) {
        endPoint = hits[0].point;
      }

      this.manager.fx.tracer(muzzle, endPoint, 0xffb060);
      // panorama según la posición relativa del tirador
      const toE = endPoint.clone().sub(eye);
      const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
      const pan = toE.normalize().dot(camRight);
      if (p === 0) {
        if (pellets > 1) sfx.enemyBoom(dist); // el escopetero truena grave
        else sfx.enemyShot(dist, pan);
      }

      if (hitPlayer) {
        const dmg = (7 + rng() * 7 + this.manager.wave * 0.5) * this.T.dmg * this.diff.dmg;
        this.manager.onPlayerHit(dmg, this.pos.clone());
      } else {
        // la bala silba al pasar rozando la cabeza (muy cerca del jugador)
        const missD = closest.distanceTo(eye);
        if (missD < 3.2) sfx.whiz(pan);
        // si el tiro da en un barril, también lo daña (las bandas se cruzan a balazos)
        const ud0 = hits.length ? hits[0].object.userData : null;
        if (ud0 && ud0.barrel && !ud0.barrel.dead && this.manager.onBarrelHit) {
          this.manager.onBarrelHit(ud0.barrel, pellets > 1 ? 4 : 12);
        }
        const n = hits.length && hits[0].face ? hits[0].face.normal.clone().transformDirection(hits[0].object.matrixWorld) : dir.clone().negate();
        this.manager.fx.impact(endPoint, n, hits.length ? surfaceOf(hits[0]) : "concrete");
      }
    }
    this.manager.fx.smoke(muzzle, 0.22);
    // fogonazo compartido: la luz parpadea en el cañón del tirador
    this.manager.flashLight.position.copy(muzzle);
    this.manager.flashT = 0.09;
  }

  dispose() {
    this.manager.scene.remove(this.group);
    // lo que sobrevive a este cadáver: geometría del GEO, el cono de
    // linterna (geometría y material son singletons) y la geometría interna
    // de los sprites de three.js (única y global)
    const sharedGeo = new Set(Object.values(GEO));
    sharedGeo.add(_flashConeGeo());
    const sharedMat = new Set();
    if (this.flashCone) sharedMat.add(this.flashCone.material);
    this.group.traverse((o) => {
      if (!(o.isMesh || o.isSprite)) return;
      // los GLB comparten geometría entre clones y los sprites la geometría
      // global: solo se disposea lo propio de este enemigo
      if (o.isMesh && o.geometry && !sharedGeo.has(o.geometry) && !o.geometry.userData.glbShared) {
        o.geometry.dispose?.();
      }
      if (o.material !== undefined) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        // el material de las cajas de impacto es uno para todos los soldados
        for (const m of mats) if (!sharedMat.has(m) && !isSoldierShared(m)) m.dispose?.();
      }
    });
  }
}

// colisión simple enemigo-vs-cajas (sin standing)
function resolveEnemy(pos, colliders, radius) {
  for (const c of colliders) {
    if (c.top < 0.5) continue; // muros bajos: los rodean igual
    const nearX = Math.max(c.minX, Math.min(pos.x, c.maxX));
    const nearZ = Math.max(c.minZ, Math.min(pos.z, c.maxZ));
    const dx = pos.x - nearX, dz = pos.z - nearZ;
    const d2 = dx * dx + dz * dz;
    if (d2 >= radius * radius) continue;
    const d = Math.sqrt(d2) || 0.0001;
    const push = radius - d;
    pos.x += (dx / d) * push;
    pos.z += (dz / d) * push;
  }
}

export class EnemyManager {
  constructor(scene, world, fx) {
    this.scene = scene;
    this.world = world;
    this.fx = fx;
    this.enemies = [];
    this.wave = 0;
    this.orbs = [];            // granadas enemigas en vuelo
    this._nadeGeo = new THREE.SphereGeometry(0.09, 10, 8);
    this._nadeMat = new THREE.MeshStandardMaterial({
      color: 0x2a2f26, metalness: 0.4, roughness: 0.5,
      emissive: 0x440808, emissiveIntensity: 1.2,
    });
    this.onPlayerHit = () => {};
    this.onKill = () => {};

    // luz compartida de fogonazo: todos los disparos enemigos alumbran un instante
    this.flashLight = new THREE.PointLight(0xffa050, 0, 12, 2);
    this.flashT = 0;
    scene.add(this.flashLight);

    // bloqueadores para LOS y disparos enemigos: sólidos grandes y muros
    // marcados (tienda entrable: paredes finas que también tapan la visión)
    this.losBlockers = world.rayTargets.filter((m) => {
      if (m.userData.losBlock) return true;
      const p = m.geometry?.parameters;
      return p && p.width >= 6 && p.height >= 3; // edificios y muros largos
    });
    this.shootBlockers = world.rayTargets;
    // recorte nocturno: 0 = día. De noche los materiales del uniforme reciben
    // un emisivo tenue con su propio color para que no desaparezcan en negro
    this._nightK = 0;

    // foco real de linterna: tres focos fijos que el manager asigna a los
    // enemigos vivos más cercanos. Contante siempre (nunca se crean ni se
    // destruyen luces) para no re-compilar shaders a mitad de partida
    this._flights = [];
    for (let i = 0; i < 3; i++) {
      const s = new THREE.SpotLight(0xd8e8ff, 0, 38, 0.34, 0.5, 1.4);
      s.castShadow = false;
      this.scene.add(s);
      this.scene.add(s.target);
      this._flights.push(s);
    }
  }

  setNight(k) {
    this._nightK = THREE.MathUtils.clamp(k, 0, 1);
    _flashConeMat().opacity = this._nightK * 0.14;
    for (const e of this.enemies) this._applyNight(e);
  }

  _applyNight(e) {
    if (e.flashCone) e.flashCone.visible = this._nightK > 0.3 && e.alive;
    e._nights = e.parts.mats; // el brillo sigue el tinte del uniforme
    if (!(e.hitFlash > 0)) e._emissive(null);
  }

  get alive() { return this.enemies.filter((e) => e.alive).length; }

  // invoca al JEFE (oleadas cada 5): aparece entre polvo con rugido
  spawnBoss(playerPos, wave = 1) {
    const pts = this.world.spawnPoints.slice(3).filter((p) => p.distanceTo(playerPos) > 30);
    const ptsAll = pts.length ? pts : this.world.spawnPoints.slice(3);
    const p = ptsAll[Math.floor(rng() * ptsAll.length)];
    const pos = new THREE.Vector3(
      THREE.MathUtils.clamp(p.x + (rng() - 0.5) * 6, -95, 95), 0,
      THREE.MathUtils.clamp(p.z + (rng() - 0.5) * 6, -95, 95)
    );
    const boss = new Enemy(this, pos, wave, "boss");
    this.enemies.push(boss);
    this._targetsDirty = true;
    for (let k = 0; k < 5; k++) {
      this.fx.smoke(new THREE.Vector3(
        pos.x + (rng() - 0.5) * 1.6, 0.3 + k * 0.7, pos.z + (rng() - 0.5) * 1.6), 0.9);
    }
    return boss;
  }

  spawnWave(n, playerPos) {
    this.wave++;
    const w = this.wave;
    const pts = this.world.spawnPoints.slice(3).filter((p) => p.distanceTo(playerPos) > 30);
    const ptsAll = pts.length ? pts : this.world.spawnPoints.slice(3);
    for (let i = 0; i < n; i++) {
      const p = ptsAll[Math.floor(rng() * ptsAll.length)];
      const pos = new THREE.Vector3(
        THREE.MathUtils.clamp(p.x + (rng() - 0.5) * 10, -95, 95), 0,
        THREE.MathUtils.clamp(p.z + (rng() - 0.5) * 10, -95, 95)
      );
      // composición de la oleada (los modificadores pueden fijarla)
      const WO = this.waveOpts;
      let type = "rifle";
      const r = rng();
      if (WO && WO.only) type = WO.only;
      // desde la 5 se cuela el escopetero (breacher); los perros siguen desde la 6
      else if (w >= 8) type = r < 0.32 ? "rifle" : r < 0.50 ? "rusher" : r < 0.64 ? "marksman" : r < 0.80 ? "breacher" : "dog";
      else if (w >= 6) type = r < 0.38 ? "rifle" : r < 0.58 ? "rusher" : r < 0.74 ? "marksman" : r < 0.86 ? "breacher" : "dog";
      else if (w >= 5) type = r < 0.45 ? "rifle" : r < 0.70 ? "rusher" : r < 0.88 ? "marksman" : "breacher";
      else if (w >= 4) type = r < 0.45 ? "rifle" : r < 0.75 ? "rusher" : "marksman";
      else if (w >= 2) type = r < 0.68 ? "rifle" : "rusher";
      // desde la oleada 8 puede aparecer un élite dorado (hasta 1 de cada oleada)
      const elite = (w >= 8 || (WO && WO.elite)) &&
        rng() < (WO && WO.elite ? WO.elite : Math.min(0.22, 0.10 + w * 0.01));
      this.enemies.push(new Enemy(this, pos, w, type, elite));
      this._targetsDirty = true;
      // manada: desde la oleada 8 los perros llegan en pares
      if (type === "dog" && w >= 8 && rng() < 0.5) {
        const pos2 = pos.clone().add(new THREE.Vector3((rng() - 0.5) * 4, 0, (rng() - 0.5) * 4));
        this.enemies.push(new Enemy(this, pos2, w, "dog"));
        this._targetsDirty = true;
      }
      // polvo de aparición: no surgen de la nada, llegan por la calle
      for (let k = 0; k < 3; k++) {
        this.fx.smoke(new THREE.Vector3(
          pos.x + (rng() - 0.5) * 0.9, 0.25 + k * 0.55, pos.z + (rng() - 0.5) * 0.9), 0.7);
      }
    }
  }

  // granada enemiga: arco balístico con estela de humo y estallido en área
  throwNade(from, player) {
    const mesh = new THREE.Mesh(this._nadeGeo, this._nadeMat);
    mesh.position.set(from.pos.x, from.pos.y + 1.55, from.pos.z);
    this.scene.add(mesh);
    // predice dónde estará el jugador dentro de T segundos
    const T = 1.15, G = 14;
    const pv = player.vel || { x: 0, y: 0, z: 0 };
    const tx = player.pos.x + pv.x * T * 0.6;
    const tz = player.pos.z + pv.z * T * 0.6;
    const vel = new THREE.Vector3(
      (tx - mesh.position.x) / T,
      (player.pos.y + 0.3 - mesh.position.y) / T + 0.5 * G * T,
      (tz - mesh.position.z) / T
    );
    this.orbs.push({ mesh, vel, fuse: T, src: from });
    // anillo rojo en el punto previsto de impacto: avisa sin necesidad de mirar
    const ring = new THREE.Mesh(
      this._hitRingGeo || (this._hitRingGeo = new THREE.RingGeometry(0.55, 0.78, 32)),
      new THREE.MeshBasicMaterial({
        color: 0xff2810, transparent: true, opacity: 0.6,
        side: THREE.DoubleSide, depthWrite: false,
      }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(tx, 0.06, tz);
    this.scene.add(ring);
    this.orbs[this.orbs.length - 1].ring = ring;
    sfx.click(); // el anillo sale
    this.onNadeWarn?.();
  }

  _nadeExplode(o, player) {
    const p = o.mesh.position;
    this.fx.explosion(p.clone());
    sfx.boom(p.distanceTo(player.pos));
    const R = 6;
    // daño en área: al jugador y (fuego amigo, es la guerra) a otros bots
    const dp = p.distanceTo(player.pos);
    if (dp < R) this.onPlayerHit(Math.max(6, 46 * (1 - dp / R)), p.clone());
    for (const e of this.enemies) {
      if (!e.alive || e === o.src) continue;
      const d = e.pos.distanceTo(p);
      if (d < R) {
        // por la ruta del manager: la baja por fuego amigo cuenta igual
        // (puntos, killfeed, botín) que una baja normal
        if (this.onBotDamage) this.onBotDamage(e, Math.round(40 * (1 - d / R)), e.pos.clone());
        else e.takeDamage(Math.round(40 * (1 - d / R)), e.pos.clone());
      }
    }
  }

  update(dt, player, camera) {
    // decae la luz del fogonazo compartido
    if (this.flashT > 0) {
      this.flashT -= dt;
      this.flashLight.intensity = Math.max(0, this.flashT / 0.09) * 7;
    } else this.flashLight.intensity = 0;
    // granadas en vuelo
    for (let i = this.orbs.length - 1; i >= 0; i--) {
      const o = this.orbs[i];
      o.fuse -= dt;
      o.vel.y -= 14 * dt;
      o.mesh.position.addScaledVector(o.vel, dt);
      o.mesh.rotation.x += 9 * dt;
      o.mesh.rotation.z += 7 * dt;
      if (Math.random() < 0.45) this.fx.smoke(o.mesh.position.clone(), 0.22);
      if (o.mesh.position.y < 0.1) {
        o.mesh.position.y = 0.1;
        o.vel.y *= -0.35;
        o.vel.x *= 0.7; o.vel.z *= 0.7;
      }
      // el anillo rojo sigue a la granada por el suelo y palpita
      if (o.ring) {
        o.ring.position.set(o.mesh.position.x, 0.06, o.mesh.position.z);
        const pu = 1 + Math.sin(performance.now() * 0.02) * 0.25;
        o.ring.scale.setScalar(pu);
        o.ring.material.opacity = 0.45 + Math.sin(performance.now() * 0.02) * 0.25;
      }
      if (o.fuse <= 0) {
        this._nadeExplode(o, player);
        this.scene.remove(o.mesh);
        if (o.ring) { this.scene.remove(o.ring); o.ring.material.dispose(); }
        this.orbs.splice(i, 1);
      }
    }
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const ok = this.enemies[i].update(dt, player, camera, this.world);
      if (!ok) {
        this.enemies[i].dispose();
        this.enemies.splice(i, 1);
        this._targetsDirty = true;
      }
    }
    // asignación de las linternas: los 3 vivos más cercanos alumbran de verdad
    const nk = this._nightK;
    if (nk > 0.3) {
      const near = [];
      for (const e of this.enemies) {
        if (!e.alive) continue;
        const d = e.pos.distanceTo(player.pos);
        if (d < 34) near.push({ e, d });
      }
      near.sort((a, b) => a.d - b.d);
      for (let i = 0; i < this._flights.length; i++) {
        const s = this._flights[i];
        const it = near[i];
        if (it) {
          const ry = it.e.group.rotation.y;
          s.position.set(it.e.pos.x, it.e.parts.muzzle ? 1.45 : 1.25, it.e.pos.z);
          s.target.position.set(
            it.e.pos.x - Math.sin(ry) * 12, 0.2, it.e.pos.z - Math.cos(ry) * 12
          );
          s.intensity = nk * 260;
        } else s.intensity = 0;
      }
    } else {
      for (const s of this._flights) s.intensity = 0;
    }
  }

  getTargets() {
    // lista cacheada: se reconstruye solo cuando cambia la escuadra (antes
    // la escopeta la copiaba entera por cada perdigón)
    if (!this._targetsDirty && this._targetsCache) return this._targetsCache;
    this._targetsDirty = false;
    const arr = this._targetsCache || (this._targetsCache = []);
    arr.length = 0;
    for (const e of this.enemies) if (e.alive) arr.push(...e.hitMeshes);
    arr.push(...this.world.rayTargets);
    return arr;
  }

  clear() {
    this.waveOpts = null;
    this.flashLight.intensity = 0; // sin luz colgada al volver al menú
    for (const e of this.enemies) e.dispose();
    this.enemies.length = 0;
    this._targetsDirty = true;
    for (const o of this.orbs) {
      this.scene.remove(o.mesh);
      if (o.ring) { this.scene.remove(o.ring); o.ring.material.dispose(); }
    }
    this.orbs.length = 0;
  }
}
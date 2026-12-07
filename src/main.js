// SHOTTER — punto de entrada y bucle de juego
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { Pass } from "three/addons/postprocessing/Pass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { SMAAPass } from "three/addons/postprocessing/SMAAPass.js";
import { FXAAShader } from "three/addons/shaders/FXAAShader.js";
import { createSky, buildSkyEnvironment, SUN_DIR } from "./sky.js";

import { settings, loadSettings, saveSettings, resolveQuality, resolveDifficulty, isMobile, VERSION } from "./settings.js";
import { loadCareer, saveCareer, rankInfo, xpForKill, xpForWave, SKINS, RANKS } from "./progression.js";
import { createWorld, SHADOW_HALF } from "./world.js";
import { batchStatic } from "./batch.js";
import { applyGunSurfaceTree, SURF } from "./gunsurface.js";
import { Player } from "./player.js";
import { WeaponManager } from "./weapons.js";
import { Melee } from "./melee.js";
import { preloadModels } from "./models.js";
import { EnemyManager } from "./enemies.js";
import { FXManager, DustField, disposeTree, surfaceOf } from "./fx.js";
import { Grenades } from "./grenades.js";
import { Pickups } from "./pickups.js";
import { HUD, isTouchDevice } from "./hud.js";
import { TouchControls } from "./touch.js";
import { resumeAudio, setVolume, sfx, startAmbient, stopAmbient, setAmbientTone, setRain, setSandAudio, thunder, setCombatIntensity, musicLevel } from "./audio.js";

// ---------------- estado global ----------------
const S = {
  mode: "loading",          // loading | menu | playing | paused | gameover | edit
  score: 0, kills: 0, streak: 0, streakTimer: 0,
  wave: 0, waveState: "idle", waveTimer: 0, toSpawn: 0, spawnTimer: 0,
  tod: 0, todTarget: 0, slowT: 0,
  fps: 60, fpsAccum: 0, fpsFrames: 0,
  // campos de partida: definidos desde el inicio (el marcador táctil puede
  // abrirse antes de jugar ni leer undefined)
  hs: 0, eliteKills: 0, bossKills: 0, strikeKills: 0, strikeReady: false,
  modifier: null, deathHandled: false,
  playT: 0,                 // segundos de juego acumulados (con el dt limitado)
};

// temporizadores atados a la partida: al empezar otra o volver al menú se
// cancelan todos (nada de toasts o helicópteros fantasma de una partida muerta)
let runId = 0;
const runTimers = new Set();
function afterGame(ms, fn) {
  const id = runId;
  const t = setTimeout(() => {
    runTimers.delete(t);
    if (id === runId) fn();
  }, ms);
  runTimers.add(t);
  return t;
}
function clearRunTimers() {
  runId++;
  for (const t of runTimers) clearTimeout(t);
  runTimers.clear();
  world.onHeliDrop = null;
}

loadSettings();

// API para pruebas automatizadas: solo en local o con ?dev=1, para que en
// producción no quede una puerta de trucos (god mode, spawn, puntuación)
const DEV_TOOLS = location.search.includes("dev")
  || ["localhost", "127.0.0.1", "[::1]", ""].includes(location.hostname);

// ---------------- renderer / escena ----------------
const canvas = document.getElementById("game");
let quality = resolveQuality();
const renderer = new THREE.WebGLRenderer({
  canvas, antialias: quality.antialias, powerPreference: "high-performance", stencil: false,
});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.pixelRatio) * (settings.scale / 100));
renderer.shadowMap.enabled = quality.shadows;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// AgX: respuesta fotográfica (luces que se desaturan como en una cámara, sin
// el empuje naranja de ACES). La exposición base sale de aquí; la noche la baja.
renderer.toneMapping = THREE.AgXToneMapping;
const EXPOSURE = 1.15;
renderer.toneMappingExposure = EXPOSURE;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
// entorno PBR derivado del propio cielo: reflejos coherentes con la atmósfera
scene.environment = buildSkyEnvironment(renderer, 1.0);
scene.environmentIntensity = 0.5;
const sky = createSky(scene, renderer, { clouds: 1.0 });
const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.05, 1500);
scene.add(camera);

// ---------------- viewmodel en pase propio ----------------
// El arma y el cuchillo viven en la capa VM_LAYER y se dibujan DESPUÉS del
// mundo, sobre una profundidad limpia: el cañón ya no atraviesa paredes ni
// sacos al pegarse a ellos. Su cámara (hija de la principal) tiene FOV propio:
// las poses se ajustaron a 75°, así que con el FOV del jugador a 100° el arma
// conserva su tamaño en vez de encogerse y deformarse; el zoom de apuntado y
// el empujón del esprint sí la acompañan (misma proporción que el mundo).
const VM_LAYER = 1;
const VM_BASE_FOV = 75;
const vmCamera = new THREE.PerspectiveCamera(VM_BASE_FOV, camera.aspect, 0.01, 20);
vmCamera.layers.set(VM_LAYER);
camera.add(vmCamera);
function toViewmodelLayer(root) {
  root.traverse((o) => {
    // el fogonazo alumbra el mundo Y el arma: su luz vive en ambas capas
    if (o.isLight) o.layers.enable(VM_LAYER);
    else o.layers.set(VM_LAYER);
  });
}
// toda luz de la escena alumbra también el arma (sol, cielo, farolas,
// explosiones...). Las luces nuevas se recogen en el barrido periódico.
function syncLightLayers() {
  scene.traverse((o) => { if (o.isLight && !o.userData.worldOnly) o.layers.enable(VM_LAYER); });
}
// relleno de primera persona: solo alumbra el arma (capa VM_LAYER), desde
// arriba-izquierda de la vista. Suave de día (saca los cantos biselados) y más
// fuerte de noche: sin él el arma era una silueta negra al ponerse el sol
const vmFill = new THREE.DirectionalLight(0xb8c8ff, 0);
vmFill.layers.set(VM_LAYER);
vmFill.position.set(-0.6, 1.0, 0.5);
vmFill.target.position.set(0.2, -0.3, -1);
camera.add(vmFill, vmFill.target);
// Encuadre de sombras del sol: centrado 30 m POR DELANTE del jugador (lo de
// detrás no se ve) y fijado a la rejilla de texeles en espacio de luz; si el
// centro se desliza medio texel cada frame, los bordes de todas las sombras
// «hierven» al caminar. La base del espacio de luz sale de lookAt con up = Y.
const SHADOW_AHEAD = 30;
const _shZ = SUN_DIR.clone();
const _shX = new THREE.Vector3(0, 1, 0).cross(_shZ).normalize();
const _shY = _shZ.clone().cross(_shX);
const _shC = new THREE.Vector3(), _shF = new THREE.Vector3();
function placeSunShadow() {
  camera.getWorldDirection(_shF);
  _shF.y = 0;
  if (_shF.lengthSq() < 1e-6) _shF.set(0, 0, -1);
  _shC.copy(player.pos).addScaledVector(_shF.normalize(), SHADOW_AHEAD);
  const texel = (SHADOW_HALF * 2) / world.sun.shadow.mapSize.x;
  const a = Math.round(_shC.dot(_shX) / texel) * texel;
  const b = Math.round(_shC.dot(_shY) / texel) * texel;
  const c = _shC.dot(_shZ);
  _shC.copy(_shX).multiplyScalar(a).addScaledVector(_shY, b).addScaledVector(_shZ, c);
  world.sun.target.position.copy(_shC);
  world.sun.position.copy(_shC).addScaledVector(SUN_DIR, 120);
}
// pareja apagada de vmFill, solo en el pase del mundo: los dos pases ven el
// MISMO número de luces. Si no, three da el estado de luces por cambiado dos
// veces por frame y revalida el programa de cada material en cada pase.
const vmFillPair = new THREE.DirectionalLight(0xffffff, 0);
vmFillPair.userData.worldOnly = true;
camera.add(vmFillPair);
// punto calculado a través del arma (boca, cargador) → punto de mundo que cae
// en el mismo píxel visto con la cámara del mundo. Con FOV ≠ 75 las dos
// proyecciones difieren y la trazadora salía separada del cañón.
const _vmP = new THREE.Vector3();
function vmToWorld(v) {
  camera.updateMatrixWorld();
  _vmP.copy(v).applyMatrix4(camera.matrixWorldInverse); // espacio de vista
  const k = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / Math.tan(THREE.MathUtils.degToRad(vmCamera.fov) / 2);
  _vmP.x *= k; _vmP.y *= k;
  return v.copy(_vmP).applyMatrix4(camera.matrixWorld);
}
function syncViewmodelCamera() {
  const night = THREE.MathUtils.clamp((S.tod ?? 0) - 0.9, 0, 1);
  // de día también: una luz de estudio fija respecto a la vista para que los
  // cantos biselados del arma brillen aunque el sol quede a la espalda
  vmFill.intensity = 0.5 + night * 1.4;
  const fov = VM_BASE_FOV * camera.fov / (settings.fov || 75);
  if (vmCamera.fov !== fov || vmCamera.aspect !== camera.aspect) {
    vmCamera.fov = fov;
    vmCamera.aspect = camera.aspect;
    vmCamera.updateProjectionMatrix();
  }
}
class ViewModelPass extends Pass {
  constructor() { super(); this.needsSwap = false; }
  render(renderer, writeBuffer, readBuffer) {
    const autoClear = renderer.autoClear;
    const autoShadow = renderer.shadowMap.autoUpdate;
    renderer.autoClear = false;
    // el mapa de sombras ya lo pintó el pase del mundo: no se repite
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    renderer.clearDepth();
    renderer.render(scene, vmCamera);
    renderer.autoClear = autoClear;
    renderer.shadowMap.autoUpdate = autoShadow;
  }
}

// pase de gradado de color: viñeta + grano + saturación (estilo cinematográfico)
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uHurt: { value: 0 },
    uSunPos: { value: new THREE.Vector2(0.5, 0.5) }, // dónde está el sol en pantalla
    uSunVis: { value: 0 },                            // 0 oculto, 1 en cuadro
    // etalonaje (ver GRADE_LOOK): saturación, contraste en S, tinte de sombras
    // y de luces, levantado de negros y viñeta
    // look «militar realista»: color contenido, sombras algo frías, luces
    // neutras-cálidas, contraste fílmico y viñeta de objetivo
    uSat: { value: 0.8 },
    uContrast: { value: 0.52 },
    uShadowTint: { value: new THREE.Vector3(0.93, 0.99, 1.06) },
    uHighTint: { value: new THREE.Vector3(1.03, 1.0, 0.96) },
    uLift: { value: 0.012 },
    uVig: { value: 0.95 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec2 uResolution;
    uniform float uHurt;
    uniform vec2 uSunPos;
    uniform float uSunVis;
    uniform float uSat, uContrast, uLift, uVig;
    uniform vec3 uShadowTint, uHighTint;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      // aberración cromática sutil hacia los bordes (toque de cámara real)
      vec2 p0 = vUv - 0.5;
      float rr = dot(p0, p0);
      if (rr > 0.01) {
        vec2 off = p0 * rr * 0.006; // ~2 px en esquinas a 1280: con 0.012 dejaba halos rojo/azul
        c.r = texture2D(tDiffuse, vUv + off).r;
        c.b = texture2D(tDiffuse, vUv - off).b;
      }
      // destello de sol: halo radial + fantasmas en el eje al centro
      if (uSunVis > 0.01) {
        vec2 sp = vUv - uSunPos;
        sp.x *= uResolution.x / uResolution.y;
        float d = length(sp);
        float halo = exp(-d * 7.0) * 0.5 + exp(-d * 30.0) * 0.9;
        vec3 glare = vec3(1.0, 0.86, 0.62) * halo;
        // tres fantasmas hacia el centro de la pantalla
        vec2 gc = vec2(0.5) - sp * vec2(uResolution.y / uResolution.x, 1.0);
        for (int i = 0; i < 3; i++) {
          float fi = float(i + 1);
          vec2 gp = mix(uSunPos, vec2(0.5), fi * 0.55) - vUv;
          float gd = length(vec2(gp.x * uResolution.x / uResolution.y, gp.y));
          float sz = 0.02 + fi * 0.015;
          glare += vec3(0.9, 0.65, 0.4) * smoothstep(sz, 0.0, gd) * 0.10;
        }
        c.rgb += glare * uSunVis;
      }
      // viñeta suave
      vec2 p = vUv - 0.5;
      float vig = 1.0 - dot(p, p) * uVig;
      c.rgb *= vig;
      // viñeta roja pulsante con vida baja (latido a ~1 Hz)
      if (uHurt > 0.001) {
        float pulse = 0.6 + 0.4 * sin(uTime * 6.0);
        float edge = smoothstep(0.10, 0.55, length(p));
        c.rgb = mix(c.rgb, vec3(0.62, 0.03, 0.05), edge * uHurt * pulse * 0.9);
      }
      // grano de película sutil
      float g = hash(vUv * uResolution + mod(uTime, 100.0));
      c.rgb += (g - 0.5) * 0.028;
      // saturación y balance de color (sombras frías, luces cálidas)
      float l = dot(c.rgb, vec3(0.299, 0.587, 0.114));
      c.rgb = mix(vec3(l), c.rgb, uSat);
      c.rgb *= mix(uShadowTint, uHighTint, smoothstep(0.15, 0.8, l));
      // curva de contraste suave (S): negros más densos, luces con cuerpo
      c.rgb = clamp(c.rgb, 0.0, 1.0);
      c.rgb = mix(c.rgb, c.rgb * c.rgb * (3.0 - 2.0 * c.rgb), uContrast);
      // negros levantados un pelo (película): las sombras guardan detalle
      c.rgb = uLift + c.rgb * (1.0 - uLift);
      gl_FragColor = c;
    }`,
};

// oclusión ambiental del MUNDO (el arma va en su pase, después): oscurece
// esquinas, bases de muros y huecos, lo que más «asienta» un mundo de cajas.
// Al G-buffer solo entran sólidos opacos: cielo, sprites, partículas, conos
// de luz y calcos transparentes pintarían halos oscuros.
class WorldAOPass extends GTAOPass {
  constructor(scale, ...args) { super(...args); this.resScale = scale; }
  overrideVisibility() {
    const cache = this._visibilityCache;
    this.scene.traverse((o) => {
      cache.set(o, o.visible);
      if (o.isPoints || o.isLine || o.isSprite) { o.visible = false; return; }
      if (o.isMesh) {
        const m = Array.isArray(o.material) ? o.material[0] : o.material;
        if (m && (m.transparent || !m.depthWrite)) o.visible = false;
      }
    });
  }
  setSize(w, h) {
    super.setSize(Math.max(1, Math.round(w * this.resScale)), Math.max(1, Math.round(h * this.resScale)));
  }
}

let composer = null, bloomPass = null, smaaPass = null, gradePass = null, fxaaPass = null, aoPass = null;
//gov: escala de resolución adaptativa (baja si el FPS cae, se recupera si sobra)
let dynScale = 1;
const _sunV = new THREE.Vector3(); // scratch para el glare del sol
function buildComposer() {
  composer?.dispose?.();
  const samples = quality.antialias ? 4 : 0;
  const rt = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
    type: THREE.HalfFloatType, samples,
  });
  composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  aoPass?.dispose();
  aoPass = null;
  if (quality.ao) {
    aoPass = new WorldAOPass(quality.ao, scene, camera, window.innerWidth, window.innerHeight);
    // radio en metros: contacto de muros, bordillos y cajas sin velar fachadas enteras
    aoPass.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.3, thickness: 1.2, scale: 1.0, samples: 16 });
    aoPass.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
    aoPass.blendIntensity = 0.95;
    composer.addPass(aoPass);
  }
  composer.addPass(new ViewModelPass());
  if (quality.bloom) {
    bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.28, 0.7, 0.88);
    composer.addPass(bloomPass);
  } else bloomPass = null;
  composer.addPass(new OutputPass());
  if (quality.name !== "low" && quality.name !== "medium") {
    smaaPass = new SMAAPass(window.innerWidth, window.innerHeight);
    composer.addPass(smaaPass);
  } else smaaPass = null;
  gradePass = new ShaderPass(GradeShader);
  gradePass.uniforms.uResolution.value.set(window.innerWidth, window.innerHeight);
  composer.addPass(gradePass);
  // FXAA final en calidades sin MSAA/SMAA: quita los dientes de sierra
  // sin el coste de SMAA (bajo y medio, que es donde más se nota en móvil)
  if (quality.name === "low" || quality.name === "medium") {
    fxaaPass = new ShaderPass(FXAAShader);
    const pr = renderer.getPixelRatio();
    fxaaPass.material.uniforms.resolution.value.set(
      1 / (window.innerWidth * pr), 1 / (window.innerHeight * pr));
    composer.addPass(fxaaPass);
  } else fxaaPass = null;
  composer.setSize(window.innerWidth, window.innerHeight);
  composer.setPixelRatio(renderer.getPixelRatio());
}
buildComposer();

// ---------------- juego ----------------
// Precarga de los modelos GLB (Blender) antes de construir las armas.
// Máximo 8 s de espera (con la pantalla de carga puesta): si algo falla, se
// usa la geometría procedural. Con 3 s, una conexión o un equipo lentos
// dejaban al jugador con las armas de respaldo, mucho más pobres, sin aviso.
await Promise.race([
  preloadModels().catch(() => { /* si falla, cada arma cae a procedural */ }),
  new Promise((r) => setTimeout(r, 8000)),
]);

// en calidad baja (móvil) el arma del jugador pierde el micro-relieve
SURF.detail = quality.name !== "low";
const world = createWorld(scene, quality);
// los charcos reflejan el cielo con su propia intensidad (setTimeOfDay)
if (world.puddleMat) world.puddleMat.envMap = scene.environment;
// geometría quieta del barrio fusionada por material: de ~3.000 llamadas de
// dibujo por frame a unos cientos. Va justo después de construir el mundo y
// antes de que FX/armas/enemigos metan nada en la escena. ?nobatch lo
// desactiva (solo en dev) para comparar.
const batchInfo = DEV_TOOLS && location.search.includes("nobatch")
  ? null
  : batchStatic(scene, world, { dev: DEV_TOOLS });
const fx = new FXManager(scene, quality);
world.fxRef = fx; // el búnker/helicóptero necesitan partículas para el polvo
const player = new Player(camera, world);
player.onStep = (pos, sprint) => {
  // polvo bajo los pies al esprintar (toque de peso)
  if (sprint) fx._puff(pos.clone().add(new THREE.Vector3(0, 0.08, 0)), 0.3, 0.5, 0x9a8f7a, 0.22);
};
const enemies = new EnemyManager(scene, world, fx);
// fuego amigo de granada enemiga: la baja cuenta por la ruta de puntuación
enemies.onBotDamage = (e, dmg, point) => applyHit(e, dmg, false, point);
const weapons = new WeaponManager(camera, scene, fx, () => enemies.getTargets());
// los disparos también dañan barrels
for (const w of weapons.list) w.onBarrelHit = (b, dmg) => damageBarrel(b, dmg);
// disparar (o reventar un barril cerca) derriba farolas: chispas, ruido
// metálico, la luz se apaga y el collider desaparece
function toppleLamp(lamp) {
  if (!lamp || lamp.fallen) return;
  lamp.fallen = true;
  lamp.t = 0;
  const p = new THREE.Vector3(lamp.x, 2.2, lamp.z);
  fx._emitSparks(p, new THREE.Vector3(0, 1, 0), 18, 0xffd070);
  fx.smoke(p.clone(), 0.6);
  sfx.knifeHit();
  sfx.impact(p.distanceTo(player.pos));
  if (lamp.col) {
    lamp.col.minX = lamp.col.maxX = lamp.col.minZ = lamp.col.maxZ = 0;
    lamp.col.top = 0;
  }
  if (lamp.cone) lamp.cone.visible = false; // la luz se apaga al caer
}
for (const w of weapons.list) {
  w.onLampHit = toppleLamp;
}
const melee = new Melee(camera, fx);
// arma y cuchillo al pase de viewmodel (ver ViewModelPass)
for (const w of weapons.list) {
  toViewmodelLayer(w.vm.group);
  w.vmToWorld = vmToWorld;
  applyGunSurfaceTree(w.vm.group); // micro-relieve y desgaste (gunsurface.js)
}
toViewmodelLayer(melee.knife);
applyGunSurfaceTree(melee.knife);
// skin guardada al arrancar (solo si sigue desbloqueada por rango). Va DESPUÉS
// de applyGunSurfaceTree: el tinte parte del color base ya neutralizado
{
  const rk = rankInfo(loadCareer().xp).index;
  const sk = SKINS.find((s) => s.id === settings.skin);
  if (sk && sk.rank <= rk) weapons.setSkin(sk);
}
const pickups = new Pickups(scene);
const hud = new HUD();
const dust = new DustField(scene, Math.floor(170 * quality.particles), 32);

const grenades = new Grenades(scene, fx, world.colliders, {
  onDamage: (pos, radius) => {
    for (const e of enemies.enemies) {
      if (!e.alive) continue;
      // distancia 3D: no debe reventar enemigos a través de tejados
      const d = e.pos.distanceTo(pos);
      if (d > radius) continue;
      const dmg = 150 * (1 - d / radius) + 25;
      applyHit(e, dmg, false, pos);
    }
  },
  onExplode: (pos) => {
    const d = player.pos.distanceTo(pos);
    sfx.boom(d);
    player.shake = Math.min(1.4, player.shake + Math.max(0, 1 - d / 20) * 0.9);
    fx.scorch(pos); // quemadura + brasa residual en el suelo
    world.alarmAt?.(pos);
    // las granadas también vuelan barrels (y en cadena)
    for (const b of world.barrels) {
      if (!b.dead && b.pos.distanceTo(pos) < 6.5) explodeBarrel(b);
    }
  },
});

const input = {
  moveX: 0, moveY: 0,
  touchMoveX: 0, touchMoveY: 0,
  lookDX: 0, lookDY: 0,
  fire: false, ads: false, jump: false, crouch: false,
  sprint: false, sprintToggle: false, joySprint: false,
  reload: false, wpnSwitch: false, grenade: false, melee: false, inspect: false,
};

const touch = new TouchControls(document.body, input, camera);

let godMode = false; // depurable: las pruebas lo activan para no morir a mitad
enemies.onPlayerHit = (dmg, fromPos) => {
  if (godMode) return;
  player.damage(dmg);
  hud.damageFlash();
  if (fromPos) hud.damageDir(fromPos, player.pos.x, player.pos.z, player.yaw);
};
// los bots también revientan barrels con sus ráfagas
enemies.onBarrelHit = (b, dmg) => damageBarrel(b, dmg);
// el búnker surte: al abrir del todo la puerta acorazada cae suministro
if (world.bunker) {
  world.bunker.onLoot = (pos) => {
    if (S.mode !== "playing") return;
    pickups.drop(pos.clone().add(new THREE.Vector3(-0.6, 0, 0)), "ammo");
    pickups.drop(pos.clone().add(new THREE.Vector3(0.6, 0, 0.4)), "health");
    hud.toast("📦 SUMINISTRO DEL BÚNKER");
  };
}
// avisos de contexto: coloso enfurecido y granada enemiga entrante
enemies.onEnrage = () => { if (S.mode === "playing") hud.toast("⚠ EL COLOSUS ENFURECE"); };
{
  let lastNadeWarn = 0;
  enemies.onNadeWarn = () => {
    const now = performance.now();
    if (S.mode === "playing" && now - lastNadeWarn > 3500) {
      lastNadeWarn = now;
      hud.toast("⚠ GRANADA ENEMIGA");
    }
  };
}

// ---------------- teclado y ratón ----------------
const keys = new Set();
let mouseLocked = false;

window.addEventListener("keydown", (e) => {
  if (e.repeat) return;
  keys.add(e.code);
  if (S.mode === "playing") {
    if (e.code === "KeyR") input.reload = true;
    if (e.code === "KeyG") {
      // mecha en la mano: mantener G cocina la granada, soltarla la lanza
      if (!cooking && grenades.canThrow() && player.alive) {
        cooking = true; cookT = 0; sfx.reloadStart();
      } else {
        input.grenade = true; // sin existencias: aviso de vacío
      }
    }
    if (e.code === "KeyV" || e.code === "KeyF") input.melee = true;
    if (e.code === "KeyI") input.inspect = true;
    if (e.code === "KeyQ" || e.code === "KeyX") weapons.cycle();
    if (e.code === "Digit1") weapons.switchTo(0);
    if (e.code === "Digit2") weapons.switchTo(1);
    if (e.code === "Digit3") weapons.switchTo(2);
    if (e.code === "Digit4") weapons.switchTo(3);
    if (e.code === "Digit5") weapons.switchTo(4);
    if (e.code === "Space") { input.jump = true; e.preventDefault(); }
    if (e.code === "Tab") { showScoreboard(true); e.preventDefault(); }
    if (e.code === "Escape") pauseGame();
  } else if (S.mode === "paused" && e.code === "Escape") {
    // si Escape llega con los ajustes abiertos desde la pausa, se queda en
    // pausa: reanudar dejaría el panel flotando sobre la partida
    const setEl = document.getElementById("settings");
    if (S._settingsFrom === "pause" && setEl && !setEl.classList.contains("hidden")) {
      hideAllOverlays();
      setEl.classList.remove("hidden");
      syncSettingsUI();
    } else {
      resumeGame();
    }
  }
});
window.addEventListener("keyup", (e) => {
  keys.delete(e.code);
  if (e.code === "Tab") showScoreboard(false);
  // soltar G lanza la granada con la mecha que quede
  if (e.code === "KeyG" && cooking) {
    cooking = false;
    if (S.mode === "playing" && grenades.canThrow() && player.alive) {
      grenades.throwGrenade(player.getEyePos(), player.getForward(), FUSE_NADE - cookT);
      weapons.active.throwT = 0.5;
      hud.setGrenades(grenades.count);
    }
  }
});

// marcador rápido: mantener TAB enseña los resultados sin pausar la partida
function showScoreboard(on) {
  const el = document.getElementById("scoreboard");
  if (!el) return;
  el.classList.toggle("hidden", !on);
  if (!on) return;
  let fired = 0, hit = 0;
  for (const w of weapons.list) { fired += w.shotsFired || 0; hit += w.shotsHit || 0; }
  const acc = fired ? Math.round((hit / fired) * 100) : 0;
  const rank = rankInfo(career.xp).name;
  document.getElementById("sb-grid").innerHTML =
    `<span>Oleada</span><b>${S.wave}</b>` +
    `<span>Puntos</span><b>${S.score.toLocaleString("es")}</b>` +
    `<span>Bajas</span><b>${S.kills}</b>` +
    `<span>Headshots</span><b>${S.hs}</b>` +
    `<span>Precisión</span><b>${acc}%</b>` +
    `<span>Rango</span><b>${rank}</b>`;
}

// si la ventana pierde el foco se pueden perder keyups (Alt+Tab, notificaciones):
// sin esto el jugador se queda caminando solo con la tecla "pegada"
function clearHeldInputs() {
  keys.clear();
  input.fire = false;
  input.ads = false;
  input.moveX = 0; input.moveY = 0;
  input.touchMoveX = 0; input.touchMoveY = 0;
  input.joySprint = false;
  input.lookDX = 0; input.lookDY = 0;
  // los pulsos de un solo uso no deben dispararse al volver (Alt+Tab)
  input.grenade = false; input.melee = false; input.reload = false;
  input.inspect = false; input.wpnSwitch = false; input.jump = false;
  // la mecha en la mano se apaga: si el keyup se perdió, la granada no vuela sola
  cooking = false; cookT = 0;
  touch.resetAll();
}
window.addEventListener("blur", clearHeldInputs);
document.addEventListener("visibilitychange", () => { if (document.hidden) clearHeldInputs(); });
// si el contexto de audio se suspende a mitad de partida (interrupción iOS,
// pestaña en segundo plano), cualquier toque lo vuelve a despertar
window.addEventListener("pointerdown", resumeAudio, { passive: true });

canvas.addEventListener("mousedown", (e) => {
  if (S.mode !== "playing" || !mouseLocked) return;
  if (e.button === 0) input.fire = true;
  if (e.button === 2) input.ads = true;
});
window.addEventListener("mouseup", (e) => {
  if (e.button === 0) input.fire = false;
  if (e.button === 2) input.ads = false;
});
window.addEventListener("contextmenu", (e) => e.preventDefault());

window.addEventListener("mousemove", (e) => {
  if (S.mode !== "playing" || !mouseLocked) return;
  input.lookDX += e.movementX;
  input.lookDY += e.movementY;
});

document.addEventListener("pointerlockchange", () => {
  mouseLocked = document.pointerLockElement === canvas;
  if (!mouseLocked && S.mode === "playing" && !isTouchDevice()) pauseGame();
});
// si Chrome rechaza el lock (cooldown tras salir), mejor pausar que dejar
// una partida con la cámara muerta
document.addEventListener("pointerlockerror", () => {
  if (S.mode === "playing" && !isTouchDevice()) pauseGame();
});

function requestLock() {
  if (!isTouchDevice()) canvas.requestPointerLock?.();
}

// ---------------- asistencia de apuntado (rotacional, suave) ----------------
const _fwd = new THREE.Vector3(), _toE = new THREE.Vector3(), _aim = new THREE.Vector3();
function applyAimAssist(dt) {
  if (!settings.aimassist || !(input.ads || input.fire)) return;
  if (!isTouchDevice()) return;
  camera.getWorldDirection(_fwd);
  let best = null, bestAngle = 0.085; // ~5°
  const eye = player.getEyePos(_toE);
  for (const e of enemies.enemies) {
    if (!e.alive) continue;
    const d = _toE.distanceTo(e.pos);
    if (d > 70) continue;
    const ang = _fwd.angleTo(_aim.set(e.pos.x - eye.x, e.pos.y + 1.3 - eye.y, e.pos.z - eye.z).normalize());
    if (ang < bestAngle) { bestAngle = ang; best = e; }
  }
  if (!best) return;
  const targetDir = _aim.set(best.pos.x - eye.x, best.pos.y + 1.35 - eye.y, best.pos.z - eye.z).normalize();
  const tYaw = Math.atan2(-targetDir.x, -targetDir.z);
  const tPitch = Math.asin(THREE.MathUtils.clamp(targetDir.y, -1, 1));
  let dy = tYaw - player.yaw;
  while (dy > Math.PI) dy -= Math.PI * 2;
  while (dy < -Math.PI) dy += Math.PI * 2;
  const k = Math.min(1, dt * 4.2) * (1 - bestAngle / 0.085) * 0.8;
  player.yaw += dy * k;
  player.pitch += (tPitch - player.pitch) * k;
}

// ---------------- rajada de ataque aéreo (premio cada 30 bajas) ----------------
// mecha en la mano: mantener G cuenta; soltar lanza con la mecha restante
let cooking = false, cookT = 0;
const FUSE_NADE = 1.6;
let strike = null;
function launchAirStrike() {
  if (strike) return;
  S.strikeReady = false;
  hud.showBanner("✈ ATAQUE AÉREO ENTRANTE");
  sfx.jet(3.2);
  // jet procedural: fuselaje, morro, alas en delta y estabilizadores
  const g = new THREE.Group();
  const jm = new THREE.MeshStandardMaterial({ color: 0x3a4148, roughness: 0.5, metalness: 0.5 });
  const fus = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.22, 4.6, 10), jm);
  fus.rotation.x = Math.PI / 2;
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.9, 10), jm);
  nose.rotation.x = -Math.PI / 2;
  nose.position.z = -2.7;
  const wing = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.07, 1.3), jm);
  wing.position.z = 0.3;
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.0, 0.8), jm);
  tail.position.set(0, 0.6, 1.9);
  const hstab = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.06, 0.7), jm);
  hstab.position.set(0, 0.1, 1.9);
  g.add(fus, nose, wing, tail, hstab);
  // ruta: cruza el mapa a 42 m por un azimuth al azar
  const a = Math.random() * Math.PI * 2;
  const from = new THREE.Vector3(Math.cos(a) * 150, 42, Math.sin(a) * 150);
  const to = new THREE.Vector3(-Math.cos(a) * 150, 42, -Math.sin(a) * 150);
  g.position.copy(from);
  scene.add(g);
  strike = { g, from, to, t: 0, dur: 3.2, booms: 0, boomT: 0.9, trailT: 0 };
}
function strikeExplode(pos) {
  fx.shock(pos, 8);
  fx.smoke(new THREE.Vector3(pos.x, 0.4, pos.z), 1.4);
  fx.smoke(new THREE.Vector3(pos.x + 1, 0.2, pos.z - 0.5), 1.0);
  sfx.boom(6);
  world.alarmAt?.(pos);
  // daño de área a los enemigos por la ruta real (cuenta como bajas con
  // puntuación, killfeed y botín, no como muerte silenciosa)
  for (const e of enemies.enemies) {
    if (!e.alive) continue;
    const d = e.pos.distanceTo(pos);
    if (d < 6) applyHit(e, Math.round(150 * (1 - d / 7)), false, pos.clone());
  }
  // la tierra truena cerca del jugador
  const dp = player.pos.distanceTo(pos);
  player.shake = Math.min(1.4, player.shake + Math.max(0, 1 - dp / 26) * 0.9);
}
function updateStrike(dt) {
  if (!strike) return;
  const s = strike;
  s.t += dt;
  const k = Math.min(1, s.t / s.dur);
  s.g.position.lerpVectors(s.from, s.to, k);
  s.g.lookAt(s.to); // el morro va hacia donde vuela
  // estela de condensación
  s.trailT -= dt;
  if (s.trailT <= 0) {
    s.trailT = 0.05;
    fx.smoke(s.g.position.clone(), 0.5);
  }
  // pasada de bombardeo: seis explosiones sobre posiciones enemigas
  if (s.booms < 6) {
    s.boomT -= dt;
    if (s.boomT <= 0) {
      s.boomT = 0.5;
      const alive = enemies.enemies.filter((e) => e.alive);
      if (alive.length) {
        strikeExplode(alive[Math.floor(Math.random() * alive.length)].pos.clone());
      } else {
        strikeExplode(new THREE.Vector3(
          player.pos.x + (Math.random() - 0.5) * 10, 0,
          player.pos.z + (Math.random() - 0.5) * 10));
      }
      s.booms++;
    }
  }
  if (s.t >= s.dur + 0.5) {
    scene.remove(s.g);
    disposeTree(s.g); // el jet no deja GPU colgada tras cada rajada
    strike = null;
  }
}

// ---------------- oleadas ----------------
// oleadas especiales: desde la 3 y sin jefe, alguna trae un modifier sorpresa
const WAVE_MODS = [
  { id: "night",   name: "NOCHE CERRADA" },
  { id: "storm",   name: "TORMENTA" },
  { id: "sand",    name: "TORMENTA DE ARENA" },
  { id: "fog",     name: "BANCO DE NIEBLA" },
  { id: "snipers", name: "ESCUADRÓN DE TIRADORES" },
  { id: "horde",   name: "PRESA RÁPIDA" },
];

function startWave() {
  S.wave++;
  const cap = quality.enemiesCap;
  const D = resolveDifficulty();
  S.toSpawn = Math.min(cap, Math.round((3 + S.wave * 2) * D.waveSize));
  // cada 5 oleadas llega el JEFE: menos escoltas, entra con rugido y banner
  S.bossWave = S.wave % 5 === 0;
  if (S.bossWave) S.toSpawn = Math.max(4, Math.round(S.toSpawn * 0.55));
  // oleada especial: desde la 3, sin jefe, un 30 % trae modifier sorpresa
  S.modifier = !S.bossWave && S.wave >= 3 && Math.random() < 0.3
    ? WAVE_MODS[Math.floor(Math.random() * WAVE_MODS.length)]
    : null;
  S.spawnTimer = 0.5;
  S.waveState = "spawning";
  // el día avanza con las oleadas: día → atardecer (4-6) → noche (7+)
  S.todTarget = S.wave <= 3 ? 0 : S.wave <= 6 ? 1 : 2;
  // chaparrones ocasionales desde la oleada 3 (el suelo se moja y suena)
  let rainOn = S.wave >= 3 && Math.random() < 0.3;
  let sandOn = false;
  let fogOn = false;
  // el modificador altera la oleada
  switch (S.modifier?.id) {
    case "night": S.todTarget = 2; break;
    case "storm": rainOn = true; break;
    case "sand": rainOn = false; sandOn = true; break;
    case "fog": fogOn = true; break;
    case "snipers": enemies.waveOpts = { only: "marksman", elite: 0.3 }; break;
    case "horde":
      S.toSpawn = Math.min(quality.enemiesCap, Math.round(S.toSpawn * 1.6));
      S.waveTotal = S.toSpawn;
      enemies.waveOpts = { speed: 1.18 };
      break;
  }
  world.setRain(rainOn);
  world.setSand(sandOn);
  world.setFogBank(fogOn);
  setRain(rainOn);
  setSandAudio(sandOn);
  hud.showWave(S.wave);
  sfx.wave();
  if (S.modifier) {
    hud.showBanner("OLEADA " + S.wave + " — " + S.modifier.name);
    sfx.rankup();
  }
  if (S.bossWave) {
    enemies.spawnBoss(player.pos, S.wave);
    hud.showBanner("⚠ OLEADA DE JEFE ⚠");
    sfx.bossroar();
    afterGame(1600, () => hud.toast("📻 «EL COLOSUS ENTRÓ — TODOS AL SUELO»", 3200));
    // refuerzo aéreo: un helicóptero cruza el mapa avisando con el rotor
    // y suelta una caja con suministros a media ruta
    afterGame(4000, () => {
      if (S.mode !== "playing" || !world.flyHeli()) return;
      sfx.heli(16);
      world.onHeliDrop = (pos) => world.dropSupply(pos, (p) => {
        pickups.drop(p.clone().add(new THREE.Vector3(-0.9, 0, 0.2)), "ammo");
        pickups.drop(p.clone().add(new THREE.Vector3(0.9, 0, 0.2)), "health");
        pickups.drop(p.clone().add(new THREE.Vector3(0, 0, -0.9)),
          Math.random() < 0.5 ? "rapid" : "dmg2");
        hud.toast("📦 SUMINISTRO AÉREO");
      });
    });
  }
  // spawn progresivo: marcar cuánta oleada va
  S.waveTotal = S.toSpawn;
}

function spawnNext() {
  const n = 1 + Math.floor(Math.random() * Math.min(3, 1 + S.wave / 3));
  const count = Math.min(n, S.toSpawn);
  enemies.spawnWave(count, player.pos);
  S.toSpawn -= count;
  if (S.toSpawn <= 0) S.waveState = "fighting";
}

const elWaveNext = document.getElementById("wave-next");
const elNadeCook = document.getElementById("nade-cook");
const elNadeCookFill = document.getElementById("nade-cook-fill");
function updateWaves(dt) {
  if (S.waveState === "idle") {
    S.waveTimer -= dt;
    if (elWaveNext) {
      elWaveNext.classList.remove("hidden");
      const n = Math.max(1, Math.ceil(S.waveTimer));
      const txt = `SIGUIENTE OLEADA EN ${n}…`;
      if (elWaveNext.textContent !== txt) elWaveNext.textContent = txt;
    }
    if (S.waveTimer <= 0) startWave();
  } else {
    elWaveNext?.classList.add("hidden");
  }
  if (S.waveState === "spawning") {
    S.spawnTimer -= dt;
    if (S.spawnTimer <= 0) {
      spawnNext();
      S.spawnTimer = 1.1;
    }
    if (S.waveState === "fighting" && enemies.alive === 0) waveCleared();
  } else if (S.waveState === "fighting") {
    if (enemies.alive === 0) waveCleared();
  }
}

function waveCleared() {
  S.waveState = "idle";
  S.waveTimer = 5;
  S.slowT = 0.9; // cámara lenta de celebración al despejar la oleada
  S.score += 200 + S.wave * 100;
  enemies.waveOpts = null; // el modificador terminó con la oleada
  addXp(xpForWave(S.wave)); // la carrera también premia despejar oleadas
  player.health = Math.min(player.maxHealth, player.health + 35);
  // suministro entre oleadas: munición y botiquín cerca del jugador
  const a = Math.random() * Math.PI * 2;
  pickups.drop(new THREE.Vector3(player.pos.x + Math.cos(a) * 3, 0, player.pos.z + Math.sin(a) * 3), "ammo");
  pickups.drop(new THREE.Vector3(player.pos.x + Math.cos(a + 2.1) * 3, 0, player.pos.z + Math.sin(a + 2.1) * 3), "health");
  // +1 granada por oleada
  if (grenades.count < grenades.maxCount) {
    grenades.count++;
    hud.setGrenades(grenades.count);
  }
  // radio: frases sueltas de la escuadra al despejar (a veces)
  const cheers = [
    "📻 «ZONA LIMPIA… BUENO EH»",
    "📻 «CARGANDO. RESPIRA UN RATICO»",
    "📻 «ALGUIEN AVISÓ AL PANADERO, ¿NO?»",
    "📻 «SOBRAN SEIS. ASÍ SE HACE»",
  ];
  if (Math.random() < 0.55) {
    afterGame(2000, () => hud.toast(cheers[Math.floor(Math.random() * cheers.length)], 3000));
  }
  const el = document.getElementById("wave-text");
  el.textContent = "ZONA DESPEJADA +" + (200 + S.wave * 100);
  document.getElementById("wave-banner").classList.remove("hidden");
  afterGame(2600, () => document.getElementById("wave-banner").classList.add("hidden"));
}

// ---------------- puntuación y daño ----------------
// barrels explosivos: un disparo concentrado los revienta y la detonación
// daña enemigos, deja quemadura y arrastra a los barrels cercanos (cadena)
function damageBarrel(b, dmg) {
  if (b.dead) return;
  b.hp -= dmg;
  if (b.hp <= 0) explodeBarrel(b);
}

function explodeBarrel(b) {
  if (b.dead) return;
  b.dead = true;
  const d = player.pos.distanceTo(b.pos);
  sfx.boom(d);
  player.shake = Math.min(1.4, player.shake + Math.max(0, 1 - d / 18) * 0.8);
  fx.explosion(b.pos);
  fx.scorch(b.pos);
  world.alarmAt?.(b.pos);
  // el cuerpo del barrel sale volando (visual): lo ocultamos y quitamos colisión
  b.mesh.visible = false;
  if (b.ao) b.ao.visible = false;
  const ci = world.colliders.indexOf(b.collider);
  if (ci >= 0) world.colliders.splice(ci, 1);
  // daño a enemigos en radio
  const R = 6;
  for (const e of enemies.enemies) {
    if (!e.alive) continue;
    const dist = e.pos.distanceTo(b.pos);
    if (dist < R) {
      const dmg = 160 * (1 - dist / R) + 40;
      applyHit(e, dmg, false, e.pos.clone().add(new THREE.Vector3(0, 1, 0)));
    }
  }
  // y al jugador si está demasiado cerca (como una granada)
  if (!godMode && player.alive && d < R) {
    const dmg = 90 * (1 - d / R) + 20;
    player.damage(dmg);
    hud.damageFlash();
    hud.damageDir(b.pos, player.pos.x, player.pos.z, player.yaw);
  }
  // cadena: otros barrels cerca revientan también
  for (const o of world.barrels) {
    if (!o.dead && o !== b && o.pos.distanceTo(b.pos) < 7) explodeBarrel(o);
  }
  // la onda tumba las farolas de alrededor
  for (const l of world.lamps || []) {
    if (!l.fallen && Math.hypot(l.x - b.pos.x, l.z - b.pos.z) < 6) toppleLamp(l);
  }
}

// ---------------- carrera persistente (XP + rangos) ----------------
const career = loadCareer();
let runXp = 0; // XP ganada en la partida actual

function refreshXpHud() {
  const r = rankInfo(career.xp);
  hud.setXp(r.next ? `${r.name} · ${r.toNext} XP` : `${r.name} · MÁX`, r.pct);
}

function addXp(n) {
  const before = rankInfo(career.xp).index;
  career.xp += n;
  runXp += n;
  const after = rankInfo(career.xp);
  refreshXpHud();
  if (after.index > before) {
    // subir de rango: banner, stinger y guardado inmediato
    hud.showBanner("⭐ SUBES DE RANGO: " + after.name);
    sfx.rankup();
    saveCareer(career);
  }
}

// ---------------- potenciadores temporales ----------------
const buffs = { dmg2: 0, rapid: 0 };

function applyHit(enemy, damage, headshot, point) {
  // el cristal rojo duplica el daño mientras dure
  const killed = enemy.takeDamage(damage * (buffs.dmg2 > 0 ? 2 : 1), point);
  // impacto visual en el enemigo (chispas rojas + mancha), como en los FPS
  const nrm = point.clone().sub(camera.position).normalize().negate();
  fx.impact(point, nrm, "flesh");
  // un headshot aturde: el soldado se frena un instante y se sacude más
  if (!killed && headshot && !enemy.boss) {
    enemy.staggerT = 0.45;
    enemy.flinchT = 0.3;
  }
  if (killed) {
    S.kills++;
    S.streak++;
    S.streakTimer = 4;
    // contador de baja para la rajada de ataque aéreo (cada 30 bajas)
    if (!S.strikeReady) {
      S.strikeKills = (S.strikeKills || 0) + 1;
      if (S.strikeKills >= 30) {
        S.strikeReady = true;
        S.strikeKills = 0;
        hud.toast("✈ ATAQUE AÉREO LISTO — PRÓXIMO GRUPO");
      }
    }
    let pts = 100 + (headshot ? 50 : 0);
    if (S.streak >= 3) pts += S.streak * 25;
    if (enemy.elite) pts *= 2; // el élite dorado paga el doble
    pts = Math.round(pts * resolveDifficulty().score);
    S.score += pts;
    if (headshot) S.hs++;
    if (enemy.elite) S.eliteKills++;
    if (enemy.boss) {
      // el COLOSUS cae: cámara lenta solemne, XP gordo y botín garantizado
      S.bossKills++;
      S.slowT = 1.3;
      addXp(1200 + S.wave * 60);
      pickups.drop(enemy.pos.clone(), "ammo");
      pickups.drop(enemy.pos.clone().add(new THREE.Vector3(1.5, 0, 0)), "health");
      pickups.drop(enemy.pos.clone().add(new THREE.Vector3(-1.5, 0, 0)), "dmg2");
    } else {
      addXp(xpForKill({ headshot, elite: enemy.elite, streak: S.streak }));
    }
    sfx.kill();
    hud.hitmarker(true);
    hud.points(pts);
    hud.kill(headshot, S.streak, enemy.elite, enemy.boss);
    // anuncios multi-baja encadenados: dos bajas en 2.5 s siguen, como CoD
    S.multiN = (S.multiTimer > 0 ? S.multiN : 0) + 1;
    S.multiTimer = 2.5;
    const MULTI = ["", "", "DOBLE BAJA", "TRIPLE BAJA", "CUÁDRUPLE BAJA", "MASACRE"];
    const mk = Math.min(S.multiN, MULTI.length - 1);
    if (mk >= 2) hud.multiKill(MULTI[mk] + (S.multiN > 5 ? " ×" + S.multiN : ""));
    // botín (el élite suelta algo seguro; a veces un cristal de potenciador)
    const r = Math.random();
    if (enemy.elite) {
      if (r < 0.35) pickups.drop(enemy.pos, Math.random() < 0.5 ? "dmg2" : "rapid");
      else pickups.drop(enemy.pos, r < 0.7 ? "ammo" : "health");
    } else if (r < 0.32) pickups.drop(enemy.pos, "ammo");
    else if (r < 0.52) pickups.drop(enemy.pos, "health");
  } else {
    headshot ? sfx.headshot() : sfx.hit();
    hud.hitmarker(false);
  }
}

function onFireResult(hit) {
  // cada disparo espanta a las palomas de los alrededores
  world.scarePigeons?.(player.pos, 12);
  const wasAlive = hit.enemy.alive;
  applyHit(hit.enemy, hit.damage, hit.headshot, hit.point);
  // remate cuerpo a cuerpo: cámara lenta breve de celebración
  if (wasAlive && !hit.enemy.alive && hit.melee) S.slowT = 0.55;
}

function onPlayerDeath() {
  sfx.gameover();
  stopAmbient();
  // cámara de muerte: órbita lenta alrededor del caer (estilo cine)
  S.deathCam = { t: 0, cx: player.pos.x, cz: player.pos.z };
  // atado a la partida: si algo reinicia el run, el gameover fantasma no cae
  afterGame(2300, () => {
    S.deathCam = null;
    S.mode = "gameover";
    weapons.active.setVisible(false); // sin arma tras la caída
    touch.setEnabled(false);
    hud.show(false);
    document.exitPointerLock?.();
    const stats = document.getElementById("gameover-stats");
    // precisión de las armas de fuego de la partida
    let fired = 0, hit = 0;
    for (const w of weapons.list) { fired += w.shotsFired || 0; hit += w.shotsHit || 0; }
    const acc = fired > 0 ? Math.round((hit / fired) * 100) : 0;
    // récord persistente
    let best = 0;
    try { best = +(localStorage.getItem("shotter_best_v1") || 0); } catch { /* ignorar */ }
    const isNewBest = S.score > best;
    if (isNewBest) { best = S.score; try { localStorage.setItem("shotter_best_v1", String(best)); } catch { /* ignorar */ } }
    // la carrera guarda la partida y sus logros de por vida
    career.kills += S.kills;
    career.headshots += S.hs || 0;
    career.elites += S.eliteKills || 0;
    career.bosses = (career.bosses || 0) + (S.bossKills || 0);
    career.games++;
    career.bestWave = Math.max(career.bestWave, Math.max(0, S.wave - 1));
    career.bestScore = Math.max(career.bestScore, S.score);
    saveCareer(career);
    const rk = rankInfo(career.xp);
    stats.innerHTML =
      `Puntuación<br><b>${S.score}</b>` +
      (isNewBest ? " <b style='color:#ffd34d'>¡RÉCORD!</b>" : ` <span style='opacity:0.7'>(récord: ${best})</span>`) +
      `<br><br>Oleadas superadas: <b>${Math.max(0, S.wave - 1)}</b><br>` +
      `Bajas: <b>${S.kills}</b><br>Precisión: <b>${acc}%</b>` +
      `<br><br><span style='color:#7fd4ff'>+${runXp} XP</span> · Rango <b>${rk.name}</b>` +
      (rk.next ? ` <span style='opacity:0.7'>(${rk.toNext} XP para ${rk.next})</span>` : " <span style='opacity:0.7'>(máximo)</span>") +
      `<br><span style='opacity:0.75;font-size:0.9em'>Vida: ${career.games} partidas · ${career.kills} bajas · ${career.headshots} headshots · ${(career.bosses || 0)} jefes · mejor oleada ${career.bestWave}</span>`;
    document.getElementById("gameover").classList.remove("hidden");
  });
}

// ---------------- controles de estado ----------------
function startGame() {
  resumeAudio();
  clearRunTimers(); // nada de toasts/helicópteros/gameovers de la partida anterior
  // entrada limpia: ningún interruptor heredado de la partida anterior
  input.fire = false; input.ads = false; input.crouch = false;
  input.sprintToggle = false; input.joySprint = false;
  input.jump = false; input.reload = false;
  input.wpnSwitch = false; input.grenade = false; input.melee = false; input.inspect = false;
  input.moveX = 0; input.moveY = 0;
  input.touchMoveX = 0; input.touchMoveY = 0;
  input.lookDX = 0; input.lookDY = 0;
  S.mode = "playing";
  S.deathHandled = false;
  S.score = 0; S.kills = 0; S.streak = 0; S.streakTimer = 0; S._radioCd = 0; S.wave = 0;
  S.hs = 0; S.eliteKills = 0; S.bossKills = 0; runXp = 0;
  buffs.dmg2 = 0; buffs.rapid = 0; weapons.setRate(1);
  S.musicSm = 0; S.musicLast = -1;
  enemies.setNight(0);
  refreshXpHud();
  hud.hideBoss();
  S.tod = 0; S.todTarget = 0; S.slowT = 0; S.deathCam = null;
  setTodSky(0); // el menú estaba en hora dorada: el juego arranca de día
  S.strikeKills = 0; S.strikeReady = false;
  S.multiN = 0; S.multiTimer = 0;
  cooking = false; cookT = 0;
  if (strike) { scene.remove(strike.g); disposeTree(strike.g); strike = null; }
  world.setRain(false); setRain(false);
  world.setSand(false); setSandAudio(false);
  world.setFogBank(false);
  world.onThunder = thunder;
  for (const w of weapons.list) { w.shotsFired = 0; w.shotsHit = 0; }
  // barrels restablecidos entre partidas
  for (const b of world.barrels) {
    if (b.dead) {
      b.dead = false; b.hp = 34; b.mesh.visible = true;
      if (b.ao) b.ao.visible = true;
      world.colliders.push(b.collider);
    }
  }
  // farolas derribadas: se levantan otra vez (collider, caída y cono)
  for (const l of world.lamps || []) {
    if (!l.fallen) continue;
    l.fallen = false; l.t = 0;
    l.g.rotation.set(0, l.yaw, 0); // endereza conservando el giro original
    if (l.col) {
      l.col.minX = l.x - 0.2; l.col.maxX = l.x + 0.2;
      l.col.minZ = l.z - 0.2; l.col.maxZ = l.z + 0.2;
      l.col.top = 5.6;
    }
    if (l.cone) l.cone.visible = false; // de día los conos duermen
  }
  S.waveState = "idle"; S.waveTimer = 2.5; S.toSpawn = 0;
  enemies.clear();
  fx.clear();
  pickups.clear();
  grenades.reset();
  weapons.reset();
  melee.reset();
  hud.setWeaponName(weapons.active.def.name);
  hud.setGrenades(grenades.count);
  player.reset(world.spawnPoints[0]);
  camera.fov = settings.fov; camera.updateProjectionMatrix();
  hideAllOverlays();
  hud.show(true);
  startAmbient();
  requestLock();
  if (isTouchDevice() || isMobile) touch.setEnabled(true);
}

function pauseGame() {
  // con el jugador caído no se pausa: el gameover ya viene de camino y la
  // pausa abriría la puerta a salir al menú antes del timeout
  if (S.mode !== "playing" || !player.alive) return;
  S.mode = "paused";
  S._boardOn = false; showScoreboard(false); // el marcador no pisa la pausa
  clearHeldInputs(); // nada debe seguir pulsado al pausar
  touch.setEnabled(false);
  document.exitPointerLock?.();
  document.getElementById("pause").classList.remove("hidden");
}

function resumeGame() {
  if (S.mode !== "paused") return;
  S.mode = "playing";
  document.getElementById("pause").classList.add("hidden");
  touch.setEnabled(true);
  requestLock();
}

// aplica el cielo de inmediato, sin interpolar (menú y arranques)
function setTodSky(v) {
  world.setTimeOfDay(v);
  sky.material.uniforms.uDusk.value = THREE.MathUtils.clamp(v, 0, 1);
  sky.material.uniforms.uNight.value = THREE.MathUtils.clamp(v - 1, 0, 1);
  renderer.toneMappingExposure = EXPOSURE * (1.0 - THREE.MathUtils.clamp(v - 1, 0, 1) * 0.2);
}

function quitToMenu() {
  S.mode = "menu";
  clearRunTimers(); // sin toasts ni helicópteros fantasma sobre el menú
  // el menú vuelve a la hora dorada del fly-by
  S.tod = 0.7; setTodSky(0.7);
  // refrescar el récord del menú (la partida puede haber batido el anterior)
  try {
    const best = +(localStorage.getItem("shotter_best_v1") || 0);
    $("menu-best").textContent = best > 0 ? `récord: ${best}` : "";
  } catch { /* ignorar */ }
  touch.setEnabled(false);
  hud.show(false);
  stopAmbient();
  cooking = false; cookT = 0; // la mecha no sobrevive al menú
  enemies.clear();
  pickups.clear();
  grenades.reset();
  document.exitPointerLock?.();
  hideAllOverlays();
  document.getElementById("menu").classList.remove("hidden");
}

function hideAllOverlays() {
  S._boardOn = false; // al cerrar todo, el marcador táctil queda reseteado
  for (const id of ["menu", "settings", "help", "pause", "gameover", "loading", "scoreboard"]) {
    document.getElementById(id).classList.add("hidden");
  }
}

// ---------------- menús ----------------
const $ = (id) => document.getElementById(id);

$("btn-play").addEventListener("click", () => { sfx.click(); startGame(); });
$("btn-retry").addEventListener("click", () => { sfx.click(); startGame(); });
$("btn-menu").addEventListener("click", () => { sfx.click(); quitToMenu(); });
$("btn-resume").addEventListener("click", () => { sfx.click(); resumeGame(); });
$("btn-quit").addEventListener("click", () => { sfx.click(); quitToMenu(); });
$("btn-pause-mobile").addEventListener("click", () => pauseGame());
// el marcador táctil: pulsar muestra, volver a pulsar esconde
$("btn-board-mobile").addEventListener("click", () => {
  S._boardOn = !S._boardOn;
  showScoreboard(S._boardOn);
});

$("btn-settings").addEventListener("click", () => { sfx.click(); hideAllOverlays(); $("settings").classList.remove("hidden"); syncSettingsUI(); });
$("btn-pause-settings").addEventListener("click", () => { sfx.click(); hideAllOverlays(); $("settings").classList.remove("hidden"); syncSettingsUI(); S._settingsFrom = "pause"; });
$("btn-settings-back").addEventListener("click", () => {
  sfx.click();
  hideAllOverlays();
  if (S._settingsFrom === "pause") { S._settingsFrom = null; $("pause").classList.remove("hidden"); }
  else $("menu").classList.remove("hidden");
});
$("btn-help").addEventListener("click", () => { sfx.click(); hideAllOverlays(); $("help").classList.remove("hidden"); });
$("btn-help-back").addEventListener("click", () => { sfx.click(); hideAllOverlays(); $("menu").classList.remove("hidden"); });

// ---------------- ajustes UI ----------------
$("app-version").textContent = "v" + VERSION;

function syncSettingsUI() {
  $("set-difficulty").value = settings.difficulty;
  // skins: las opciones por encima del rango actual quedan candadas
  {
    const rk = rankInfo(career.xp).index;
    const sel = $("set-skin");
    sel.value = settings.skin;
    for (const opt of sel.options) {
      const sk = SKINS.find((s) => s.id === opt.value);
      const locked = sk ? sk.rank > rk : false;
      opt.disabled = locked;
      opt.textContent = sk
        ? (locked ? `${sk.name} — 🔒 ${RANKS[sk.rank].name}` : sk.name)
        : opt.value;
    }
  }
  $("set-quality").value = settings.quality;
  $("set-scale").value = settings.scale; $("val-scale").textContent = settings.scale + "%";
  $("set-sens").value = settings.sens; $("val-sens").textContent = settings.sens + "%";
  $("set-tsens").value = settings.tsens; $("val-tsens").textContent = settings.tsens + "%";
  $("set-fov").value = settings.fov; $("val-fov").textContent = settings.fov + "°";
  $("set-inverty").checked = settings.inverty;
  $("set-aimassist").checked = settings.aimassist;
  $("set-lefthanded").checked = settings.lefthanded;
  $("set-fixedjoy").checked = settings.fixedjoy;
  $("set-vol").value = settings.vol; $("val-vol").textContent = settings.vol + "%";
  $("set-hud").checked = settings.hud;
  $("set-shake").value = settings.shake ?? 100; $("val-shake").textContent = (settings.shake ?? 100) + "%";
}

$("set-difficulty").addEventListener("change", (e) => {
  settings.difficulty = e.target.value;
  saveSettings();
  // los bots ya nacidos conservan su ajuste hasta morir; la regeneración y
  // las oleadas siguientes ya usan el nuevo nivel al instante
});
$("set-skin").addEventListener("change", (e) => {
  const sk = SKINS.find((s) => s.id === e.target.value);
  if (!sk) return;
  // candado: no se puede equipar una skin por encima del rango
  if (sk.rank > rankInfo(career.xp).index) { e.target.value = settings.skin; return; }
  settings.skin = sk.id;
  saveSettings();
  weapons.setSkin(sk);
  sfx.click();
});
$("set-quality").addEventListener("change", (e) => { settings.quality = e.target.value; saveSettings(); applyQuality(); });
$("set-scale").addEventListener("input", (e) => { settings.scale = +e.target.value; $("val-scale").textContent = settings.scale + "%"; saveSettings(); applyRendererSize(); });
$("set-sens").addEventListener("input", (e) => { settings.sens = +e.target.value; $("val-sens").textContent = settings.sens + "%"; saveSettings(); });
$("set-tsens").addEventListener("input", (e) => { settings.tsens = +e.target.value; $("val-tsens").textContent = settings.tsens + "%"; saveSettings(); });
$("set-fov").addEventListener("input", (e) => {
  settings.fov = +e.target.value; $("val-fov").textContent = settings.fov + "°";
  saveSettings();
  camera.fov = settings.fov; camera.updateProjectionMatrix(); // aplica al instante
});
$("set-inverty").addEventListener("change", (e) => { settings.inverty = e.target.checked; saveSettings(); });
$("set-aimassist").addEventListener("change", (e) => { settings.aimassist = e.target.checked; saveSettings(); });
$("set-lefthanded").addEventListener("change", (e) => { settings.lefthanded = e.target.checked; saveSettings(); touch.refreshLayout(); });
$("set-fixedjoy").addEventListener("change", (e) => { settings.fixedjoy = e.target.checked; saveSettings(); touch.refreshLayout(); });
$("set-vol").addEventListener("input", (e) => { settings.vol = +e.target.value; $("val-vol").textContent = settings.vol + "%"; setVolume(settings.vol); saveSettings(); });
$("set-hud").addEventListener("change", (e) => { settings.hud = e.target.checked; saveSettings(); hud.show(S.mode === "playing"); });
$("set-shake").addEventListener("input", (e) => { settings.shake = +e.target.value; $("val-shake").textContent = settings.shake + "%"; saveSettings(); });

function applyRendererSize() {
  const pr = Math.min(window.devicePixelRatio || 1, quality.pixelRatio) * (settings.scale / 100) * dynScale;
  renderer.setPixelRatio(pr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (composer) { composer.setPixelRatio(pr); composer.setSize(window.innerWidth, window.innerHeight); }
  if (fxaaPass) {
    fxaaPass.material.uniforms.resolution.value.set(
      1 / (window.innerWidth * pr), 1 / (window.innerHeight * pr));
  }
}

function applyQuality() {
  quality = resolveQuality();
  renderer.shadowMap.enabled = quality.shadows;
  world.applyQuality(quality);
  scene.traverse((o) => { if (o.isMesh) { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach((m) => m && (m.needsUpdate = true)); } });
  buildComposer();
  applyRendererSize();
}

// ---------------- editor táctil ----------------
$("btn-edit-controls").addEventListener("click", () => {
  sfx.click();
  hideAllOverlays();
  $("touch-editor").classList.remove("hidden");
  touch.enterEdit();
  S.mode = "edit";
});
$("touch-editor-save").addEventListener("click", () => {
  sfx.click();
  touch.save();
  touch.exitEdit();
  $("touch-editor").classList.add("hidden");
  S.mode = "menu";
  $("menu").classList.remove("hidden");
});

// ---------------- resize ----------------
window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (composer) composer.setSize(window.innerWidth, window.innerHeight);
  if (smaaPass) smaaPass.setSize(window.innerWidth * renderer.getPixelRatio(), window.innerHeight * renderer.getPixelRatio());
  // el grano/glare filtran con la resolución: sincronizar o estiran tras girar
  gradePass.uniforms.uResolution.value.set(window.innerWidth, window.innerHeight);
  if (fxaaPass) {
    const pr = renderer.getPixelRatio();
    fxaaPass.material.uniforms.resolution.value.set(
      1 / (window.innerWidth * pr), 1 / (window.innerHeight * pr));
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden && S.mode === "playing") pauseGame();
});

// ---------------- bucle principal ----------------
const clock = new THREE.Clock();

function frame() {
  requestAnimationFrame(frame);
  const rawDt = clock.getDelta();
  const dt = Math.min(0.05, rawDt);

  // FPS (con tiempo real, sin clamp)
  S.fpsAccum += rawDt; S.fpsFrames++;
  if (S.fpsAccum >= 0.5) { S.fps = Math.round(S.fpsFrames / S.fpsAccum); S.fpsAccum = 0; S.fpsFrames = 0; }

  // gobierno de resolución: en hardware flojo (móviles) baja la escala interna
  // antes que perder fluidez; se recupera sola cuando vuelve el margen
  // el enfriamiento se descuenta en segundos reales, no por frame
  S.govCool = Math.max(0, (S.govCool ?? 4) - dt);
  if (S.mode === "playing" && S.govCool <= 0) {
    if (S.fps > 0 && S.fps < 26 && dynScale > 0.6) {
      dynScale = Math.max(0.6, dynScale - 0.15);
      S.govCool = 5; applyRendererSize();
    } else if (S.fps > 52 && dynScale < 1) {
      dynScale = Math.min(1, dynScale + 0.1);
      S.govCool = 8; applyRendererSize();
    }
  }

  if (S.mode === "playing") {
    S.playT += dt; // reloj de juego (las pruebas esperan en tiempo de juego, no de pared)
    // --- entrada combinada teclado + táctil (fuentes separadas, sin acumulación) ---
    const kb = {
      moveX: (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0),
      moveY: (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0),
      sprint: keys.has("ShiftLeft") || keys.has("ShiftRight"),
      crouch: keys.has("KeyC") || keys.has("ControlLeft"),
    };
    input.moveX = THREE.MathUtils.clamp(kb.moveX + (input.touchMoveX || 0), -1, 1);
    input.moveY = THREE.MathUtils.clamp(kb.moveY + (input.touchMoveY || 0), -1, 1);
    input.sprint = kb.sprint || input.sprintToggle || input.joySprint;
    input.crouch = kb.crouch || input.crouch;
    touch.sync(); // los conmutadores táctiles se encienden según el estado real

    // --- cámara lenta de celebración (se recupera en 0.9 s) ---
    let gdt = dt;
    if (S.slowT > 0) {
      S.slowT -= dt;
      gdt = dt * (0.35 + 0.65 * (1 - Math.min(1, Math.max(0, S.slowT) / 0.9)));
    }

    // --- hora del día: deriva suave hacia el objetivo de la oleada ---
    if (S.tod !== S.todTarget) {
      const d = S.todTarget - S.tod;
      S.tod += THREE.MathUtils.clamp(d, -dt / 6, dt / 6);
      world.setTimeOfDay(S.tod);
      sky.material.uniforms.uDusk.value = THREE.MathUtils.clamp(S.tod, 0, 1);
      sky.material.uniforms.uNight.value = THREE.MathUtils.clamp(S.tod - 1, 0, 1);
      renderer.toneMappingExposure = EXPOSURE * (1.0 - THREE.MathUtils.clamp(S.tod - 1, 0, 1) * 0.2);
      setAmbientTone(S.tod);
      // el recorte nocturno de los enemigos sigue la hora del día
      const nightK = THREE.MathUtils.clamp(S.tod - 1, 0, 1);
      if (Math.abs(nightK - enemies._nightK) > 0.04) enemies.setNight(nightK);
    }

    // --- mirada ---
    if ((input.lookDX || input.lookDY) && !S.deathCam) {
      player.look(input.lookDX, input.lookDY, settings.sens / 100, settings.inverty);
      input.lookDX = 0; input.lookDY = 0;
    }
    applyAimAssist(dt);

    // --- sistemas (gdt: tiempo de juego, con cámara lenta) ---
    player.update(gdt, input);

    // radio: aviso cuando la vida baja (máximo uno cada 30 s)
    S._radioCd = (S._radioCd || 0) - gdt;
    if (player.alive && player.health <= 30 && S._radioCd <= 0) {
      S._radioCd = 30;
      hud.toast("📻 «ME ESTÁN DESTROZANDO — CÚBRETE»", 2600);
    }

    // --- cámara de muerte: órbita cinematográfica en cámara lenta ---
    if (S.deathCam) {
      S.deathCam.t += dt;
      gdt = Math.min(gdt, dt * 0.4);
      const a = S.deathCam.t * 0.5;
      const r = 4.4 - Math.min(1.4, S.deathCam.t * 0.6);
      camera.position.set(
        S.deathCam.cx + Math.sin(a) * r,
        2.6 - Math.min(1.0, S.deathCam.t * 0.4),
        S.deathCam.cz + Math.cos(a) * r
      );
      camera.lookAt(S.deathCam.cx, 1.0, S.deathCam.cz);
    }

    // cambio de arma
    if (input.wpnSwitch) {
      input.wpnSwitch = false;
      weapons.cycle();
    }
    // el dedo no aprieta el gatillo: caído (cámara de muerte) o con el
    // cuchillo fuera no se dispara
    if (!player.alive || melee.busy) { input.fire = false; input.ads = false; }
    const wasActive = weapons.activeIdx;
    weapons.update(gdt, input, player, camera, onFireResult);
    if (wasActive !== weapons.activeIdx) hud.setWeaponName(weapons.active.def.name);
    // el jugador apunta de verdad: la velocidad de ADS del player solo existe
    // si algo se lo pone (antes era código muerto)
    player.ads = input.ads && weapons.active.adsT > 0.5;

    // granadas
    if (input.grenade) {
      input.grenade = false;
      if (grenades.canThrow() && player.alive) {
        const dir = player.getForward();
        grenades.throwGrenade(player.getEyePos(), dir);
        weapons.active.throwT = 0.5; // gesto de lanzamiento
        hud.setGrenades(grenades.count);
      } else {
        sfx.empty();
      }
    }
    grenades.update(gdt);

    // la granada cocinada en la mano: pasa sola si te quedas muy quieto
    if (cooking) {
      cookT += gdt;
      if (elNadeCook) {
        elNadeCook.classList.remove("hidden");
        elNadeCookFill.style.width =
          Math.min(100, (cookT / (FUSE_NADE - 0.35)) * 100) + "%";
      }
      touch.setCook(cookT / (FUSE_NADE - 0.35));
      if (cookT >= FUSE_NADE - 0.35) {
        cooking = false;
        if (grenades.canThrow() && player.alive) {
          grenades.throwGrenade(player.getEyePos(), player.getForward(), FUSE_NADE - cookT);
          weapons.active.throwT = 0.5;
          hud.setGrenades(grenades.count);
        }
      }
    } else {
      elNadeCook?.classList.add("hidden");
      touch.setCook(0);
    }

    // cuerpo a cuerpo
    if (input.melee) {
      input.melee = false;
      if (player.alive && melee.tryStart()) weapons.active.setVisible(false);
    }
    melee.update(gdt, () => enemies.enemies, (res) => {
      onFireResult({ enemy: res.enemy, damage: res.headshot ? 500 : 400, headshot: res.headshot, point: res.point, melee: true });
    }, () => weapons.active.setVisible(true), null, enemies.losBlockers);

    enemies.update(gdt, player, camera);
    pickups.update(gdt, player.pos, (kind) => {
      if (kind === "ammo") {
        const w = weapons.active;
        w.reserve = Math.min(w.def.reserveMax, w.reserve + Math.ceil(w.def.magSize * 0.6));
      } else if (kind === "dmg2") {
        buffs.dmg2 = 15;
        hud.toast("🔥 DAÑO ×2 — 15 s");
      } else if (kind === "rapid") {
        buffs.rapid = 10;
        weapons.setRate(0.55);
        hud.toast("⚡ CADENCIA RÁPIDA — 10 s");
      } else {
        player.health = Math.min(player.maxHealth, player.health + 30);
      }
    });
    // cuenta atrás de potenciadores (y la cadencia vuelve a la normal al acabar)
    if (buffs.rapid > 0) {
      buffs.rapid -= gdt;
      if (buffs.rapid <= 0) { buffs.rapid = 0; weapons.setRate(1); }
    }
    if (buffs.dmg2 > 0) buffs.dmg2 = Math.max(0, buffs.dmg2 - gdt);
    hud.setBuffs(buffs.dmg2, buffs.rapid);

    // --- música adaptativa: la tensión sube con bots vivos, el jefe y la vida baja
    {
      const aliveN = enemies.enemies.reduce((n, e) => n + (e.alive ? 1 : 0), 0);
      const bossOn = enemies.enemies.some((e) => e.boss && e.alive);
      const tgt = THREE.MathUtils.clamp(
        Math.min(0.55, aliveN * 0.09) + (bossOn ? 0.3 : 0)
        + (player.health < 35 ? (1 - player.health / 35) * 0.35 : 0), 0, 1);
      S.musicSm = (S.musicSm || 0) + (tgt - (S.musicSm || 0)) * Math.min(1, dt * 0.7);
      if (Math.abs(S.musicSm - (S.musicLast ?? -1)) > 0.06) {
        S.musicLast = S.musicSm;
        setCombatIntensity(S.musicSm);
      }
    }
    fx.update(gdt);
    updateWaves(gdt);

    // racha
    if (S.streakTimer > 0) { S.streakTimer -= dt; if (S.streakTimer <= 0) S.streak = 0; }
    if (S.multiTimer > 0) S.multiTimer -= dt;

    // muerte (cualquier fuente de daño)
    if (!player.alive && !S.deathHandled) { S.deathHandled = true; onPlayerDeath(); }

    // el viento mueve la hierba (vertex shader con this uniform)
    if (world.grassU) world.grassU.value = performance.now() * 0.001;
    world.updateRain(gdt, player.pos);
    world.updateBirds(gdt, performance.now() * 0.001, S.tod);
    world.updateSteam(gdt);
    world.updateFlicker(gdt);
    world.updateBunker(gdt, player.pos);
    world.updateHeli(gdt, player.pos);
    world.updateSupply(gdt);
    world.updateLamps(gdt);
    world.updatePolice(gdt);
    world.updateSand(gdt, player.pos);
    world.updateFogBank(gdt);
    world.updateCarAlarms(gdt);
    world.updateNeon(gdt);
    world.updateFires?.(gdt);
    world.updateSkyHeli?.(gdt);
    world.updateLitter?.(gdt, performance.now() * 0.001);
    world.updateCats?.(gdt, player.pos, enemies.enemies);
    world.updatePigeons?.(gdt, player.pos);
    world.updateCloths(gdt, clock.elapsedTime);
    // rajada de ataque aéreo: salta sola cuando hay un grupo denso
    if (S.strikeReady && !strike && enemies.alive >= 5) launchAirStrike();
    updateStrike(gdt);
    player.surface = world.isRoad(player.pos.x, player.pos.z) ? "road" : "dirt";

    // balizas rojas de las antenas: parpadeo lento (más visible de noche)
    {
      const ct = performance.now() * 0.001;
      for (const b of world.beacons) {
        b.mat.color.setRGB(0.4 + 0.6 * Math.max(0, Math.sin(ct * 1.6 + b.phase)), 0.05, 0.05);
      }
      // fluorescente de la tienda: parpadeo irregular (a veces casi se apaga)
      if (world.tubeMat) {
        const cut = Math.sin(ct * 2.3 + 1.7) > 0.996 || Math.sin(ct * 13.7) > 0.9985;
        world.tubeMat.emissiveIntensity = cut ? 0.3 : 1.5 + Math.sin(ct * 40) * 0.07;
      }
      // neones de fachada: zumbido y cortes ocasionales
      for (const n of world.neons) {
        if (!n.mesh.visible) continue;
        const cut = Math.sin(ct * 3.1 + n.phase) > 0.995;
        n.mat.opacity = n.base * (cut ? 0.25 : 0.9 + Math.sin(ct * 47 + n.phase) * 0.06);
      }
      // farola averiada: titileo irregular de noche
      if (world.badGlow && world.badGlow.visible) {
        const nightAmt = Math.max(0, Math.min(1, S.tod - 1));
        const flick = Math.sin(ct * 29.7) > -0.2 && Math.sin(ct * 3.3 + 2) < 0.92 ? 1 : 0.12;
        world.badGlow.material.opacity = nightAmt * 0.6 * flick;
      }
    }

    // glare del sol: posición en pantalla + visibilidad (se apaga de noche)
    if (gradePass) {
      const gu = gradePass.uniforms;
      const nightAmt = THREE.MathUtils.clamp(S.tod - 1, 0, 1);
      _sunV.copy(camera.position).addScaledVector(SUN_DIR, 400);
      _sunV.project(camera);
      const vis = _sunV.z < 1 ? 1 - nightAmt : 0;
      gu.uSunPos.value.set(_sunV.x * 0.5 + 0.5, _sunV.y * 0.5 + 0.5);
      gu.uSunVis.value += (vis - gu.uSunVis.value) * Math.min(1, dt * 10);
      // la curva en S aplasta los tonos bajos: de día da cuerpo, de noche
      // se comía la calle entera. Se relaja con la noche (y la viñeta, un poco)
      gu.uContrast.value = 0.52 - nightAmt * 0.3;
      gu.uVig.value = 0.95 - nightAmt * 0.2;
    }

    // el sol sigue al jugador (sombras de calidad)
    placeSunShadow();
    dust.update(dt, player.pos);

    // polvo levantado al esprintar
    if (player.onGround && Math.hypot(player.vel.x, player.vel.z) > 5.5) {
      S.dustT = (S.dustT || 0) - dt;
      if (S.dustT <= 0) {
        S.dustT = 0.3;
        fx.smoke(new THREE.Vector3(player.pos.x, 0.12, player.pos.z), 0.26);
      }
    }

    // HUD
    hud.update(dt, {
      health: player.health, maxHealth: player.maxHealth,
      ammo: weapons.active.ammo, reserve: weapons.active.reserve, reloading: weapons.reloading,
      score: S.score, kills: S.kills,
      spread: weapons.currentSpread(), ads: weapons.active.adsT > 0.5,
      px: player.pos.x, pz: player.pos.z, yaw: player.yaw,
      enemies: hud.radarList(enemies.enemies), // buffer reutilizado, sin basura por frame
    });
    // barra del jefe: sigue al COLOSUS vivo (o se esconde al morir)
    const bossAlive = enemies.enemies.find((e) => e.boss && e.alive);
    if (bossAlive) hud.setBoss(bossAlive.hp / bossAlive.maxHp, bossAlive.enraged);
    else hud.hideBoss();
    // ocultación de mira telescópica del francotirador
    hud.setScope(weapons.active.def.id === "sniper" && weapons.active.adsT > 0.75 && !weapons.reloading);
  }

  // render siempre (el menú muestra la escena de fondo)
  sky.update(dt);
  if (gradePass) {
    gradePass.uniforms.uTime.value += dt;
    // vida baja: la viñeta roja sigue al jugador con un retardo suave
    const hurtTarget = S.mode === "playing" && player.alive && player.health <= 35
      ? (1 - player.health / 35) * 0.9 : 0;
    const u = gradePass.uniforms.uHurt;
    u.value += (hurtTarget - u.value) * Math.min(1, dt * 4);
  }
  // luces creadas en caliente (helicóptero...) también alumbran el arma
  S.lightSyncT = (S.lightSyncT ?? 0) - rawDt;
  if (S.lightSyncT <= 0) { S.lightSyncT = 0.25; syncLightLayers(); }
  syncViewmodelCamera();
  if (composer) composer.render();
  else renderer.render(scene, camera);
}

// ---------------- arranque ----------------
async function boot() {
  // récord guardado en el pie del menú
  try {
    const best = +(localStorage.getItem("shotter_best_v1") || 0);
    if (best > 0) $("menu-best").textContent = `récord: ${best}`;
  } catch { /* ignorar */ }
  // cámara de menú: vista aérea lenta del mapa
  camera.position.set(0, 26, 44);
  camera.lookAt(0, 2, 0);
  S.tod = 0.7; setTodSky(0.7); // hora dorada para el fly-by del menú
  // precompila los shaders del mundo y del arma con la pantalla de carga aún
  // puesta (en paralelo si el driver tiene KHR_parallel_shader_compile). Si
  // no, el primer fotograma los compilaba todos de golpe y el menú arrancaba
  // con un tirón de segundos. Tope de 8 s por si un driver no responde.
  try {
    await Promise.race([renderer.compileAsync(scene, camera), new Promise((r) => setTimeout(r, 8000))]);
  } catch { /* sin precompilar: el primer fotograma compila, como antes */ }
  S.mode = "menu";
  $("loading").classList.add("hidden");
  frame();

  // menú: fly-by cinematográfico a nivel de calle por la avenida principal,
  // con un vaivén suave de altura y la mirada hacia el horizonte
  const menuTick = () => {
    if (S.mode === "menu") {
      weapons.active.setVisible(false); // sin arma en el menú (reset() la devuelve al jugar)
      const t = performance.now() * 0.000045;
      const x = Math.sin(t) * 46;
      const ahead = Math.sin(t + 0.22) * 46;
      camera.position.set(x, 5.5 + Math.sin(t * 2.3) * 1.6, 2.5 + Math.sin(t * 0.6) * 2);
      camera.lookAt(ahead, 4.2 + Math.sin(t * 1.4), 0);
    }
    requestAnimationFrame(menuTick);
  };
  menuTick();
}

boot();

// API para pruebas automatizadas: DEV_TOOLS se decide al principio del módulo
if (DEV_TOOLS) window.__SHOTTER__ = {
  get state() { return { mode: S.mode, fps: S.fps, score: S.score, kills: S.kills, wave: S.wave, alive: enemies.alive, enemiesTotal: enemies.enemies.length, health: player.health }; },
  get playTime() { return S.playT; },
  start: startGame,
  pause: pauseGame,
  resume: resumeGame,
  quit: quitToMenu,
  settings,
  input,
  quality: () => quality.name,
  player, enemies, weapons, grenades, pickups, world, melee,
  renderer, scene, camera, batchInfo, surfaceOf,
  // draw calls y triángulos de un frame completo (todos los pases del composer)
  frameStats: () => new Promise((res) => {
    renderer.info.autoReset = false;
    requestAnimationFrame(() => {
      renderer.info.reset();
      requestAnimationFrame(() => {
        const r = renderer.info.render;
        const out = { calls: r.calls, triangles: r.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, programs: renderer.info.programs.length };
        renderer.info.autoReset = true;
        res(out);
      });
    });
  }),
  get weapon() { return weapons.active; },
  _S: S,
  _grade: () => gradePass,
  setGod: (v) => { godMode = !!v; },
  setTod: (v) => {
    S.tod = S.todTarget = v;
    world.setTimeOfDay(v);
    sky.material.uniforms.uDusk.value = THREE.MathUtils.clamp(v, 0, 1);
    sky.material.uniforms.uNight.value = THREE.MathUtils.clamp(v - 1, 0, 1);
    renderer.toneMappingExposure = EXPOSURE * (1.0 - THREE.MathUtils.clamp(v - 1, 0, 1) * 0.2);
    setAmbientTone(v);
    enemies.setNight(THREE.MathUtils.clamp(v - 1, 0, 1));
  },
  spawnWave: (n) => { enemies.spawnWave(n, player.pos); },
  spawnBoss: (w) => enemies.spawnBoss(player.pos, w || Math.max(1, S.wave)),
  toppleLamp: (i) => toppleLamp(world.lamps[i]),
  killEnemy: (e) => onFireResult({ enemy: e, damage: 9999, headshot: true, point: e.pos.clone() }),
  getCareer: () => ({ ...career, runXp, rank: rankInfo(career.xp).name }),
  getMusic: () => musicLevel(),
  buffs,
  errors: [],
};
window.addEventListener("error", (e) => {
  // cola acotada: un bucle de errores no crece la memoria sin fondo
  if (!window.__SHOTTER__) return;
  if (window.__SHOTTER__.errors.length < 200) window.__SHOTTER__.errors.push(String(e.message));
});
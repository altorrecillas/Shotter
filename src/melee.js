// Cuerpo a cuerpo (estilo CoD): cuchillo con animación de tajada.
// Se activa con V/F o el botón táctil "CUCHILLO"; oculta el arma, hace la
// tajada y aplica daño en el punto medio de la animación.
import * as THREE from "three";
import { sfx } from "./audio.js";

const SWING_TIME = 0.5;   // duración total
const HIT_AT = 0.42;      // fracción en la que se aplica el daño
const RANGE = 2.6;
const COOLDOWN = 0.85;

function buildKnife() {
  const g = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0xb8bec6, metalness: 0.9, roughness: 0.25 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x24272c, metalness: 0.3, roughness: 0.6 });
  const glove = new THREE.MeshStandardMaterial({ color: 0x3a3d33, roughness: 0.85 });

  // hoja (afilada: dos cajas superpuestas)
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.03, 0.2), steel);
  blade.position.set(0, 0.01, -0.16);
  g.add(blade);
  const edge = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.014, 0.19), new THREE.MeshStandardMaterial({ color: 0xe8ecf0, metalness: 0.95, roughness: 0.15 }));
  edge.position.set(0, -0.008, -0.155);
  g.add(edge);
  // punta
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.05, 4), steel);
  tip.rotation.x = -Math.PI / 2;
  tip.position.set(0, 0.008, -0.285);
  g.add(tip);
  // guardamano
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.012, 0.018), dark);
  guard.position.set(0, 0, -0.055);
  g.add(guard);
  // mango
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.026, 0.1), dark);
  grip.position.set(0, -0.002, 0);
  g.add(grip);
  // puño con guante
  const fist = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.065, 0.09), glove);
  fist.position.set(0.005, -0.01, 0.045);
  g.add(fist);
  const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.15), new THREE.MeshStandardMaterial({ color: 0x5d6b52, roughness: 0.9 }));
  sleeve.position.set(0.012, -0.012, 0.16);
  g.add(sleeve);

  g.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.frustumCulled = false; } });
  return g;
}

export class Melee {
  constructor(camera, fx) {
    this.camera = camera;
    this.fx = fx;
    this.knife = buildKnife();
    this.knife.visible = false;
    camera.add(this.knife);
    this.rest = new THREE.Vector3(0.15, -0.16, -0.28);
    this.knife.position.copy(this.rest);
    this.t = -1;           // -1 = inactivo
    this.cd = 0;
    this._hitDone = false;
  }

  get busy() { return this.t >= 0; }

  tryStart() {
    if (this.busy || this.cd > 0) return false;
    this.t = 0;
    this.cd = COOLDOWN;
    this._hitDone = false;
    this.knife.visible = true;
    sfx.swing();
    return true;
  }

  // aplica el daño en el punto medio; devuelve {enemy, headshot, point} o null
  _doHit(getEnemies, blockers) {
    const cam = this.camera;
    const eye = new THREE.Vector3();
    cam.getWorldPosition(eye);
    const fwd = new THREE.Vector3();
    cam.getWorldDirection(fwd);
    const rc = new THREE.Raycaster(eye, fwd, 0.1, RANGE);
    // candidatos: enemigos vivos cerca y delante
    const cands = [];
    for (const e of getEnemies()) {
      if (!e.alive) continue;
      const to = new THREE.Vector3().subVectors(e.pos, eye);
      if (to.length() > RANGE + 1) continue;
      if (to.normalize().dot(fwd) < 0.55) continue;
      cands.push(e);
    }
    if (!cands.length) return null;
    const meshes = [];
    for (const e of cands) for (const m of e.hitMeshes) meshes.push(m);
    const hits = rc.intersectObjects(meshes, false);
    if (!hits.length) return null;
    const h = hits[0];
    // un muro entre medias manda: el cuchillo no atraviesa fachadas
    if (blockers && blockers.length) {
      const wall = rc.intersectObjects(blockers, false);
      if (wall.length && wall[0].distance < h.distance - 0.05) return null;
    }
    const enemy = h.object.userData.enemy;
    if (!enemy || !enemy.alive) return null;
    return { enemy, headshot: h.object.userData.part === "head", point: h.point.clone() };
  }

  update(dt, getEnemies, onHit, onShowGun, onHideGun, blockers) {
    this.cd = Math.max(0, this.cd - dt);
    if (this.t < 0) return;
    this.t += dt / SWING_TIME;
    const t = this.t;
    if (t >= 1) {
      this.t = -1;
      this.knife.visible = false;
      onShowGun();
      return;
    }
    // trayectoria de la tajada: arriba-derecha → arco a la izquierda → vuelta
    let px, py, pz, rx, ry, rz;
    if (t < 0.3) {
      // preparación: sube a la derecha
      const k = t / 0.3;
      px = 0.15 + k * 0.12; py = -0.16 + k * 0.1; pz = -0.28 + k * 0.06;
      rx = -k * 0.5; ry = k * 0.35; rz = -k * 1.0;
    } else if (t < HIT_AT + 0.15) {
      // tajada: cruza hacia la izquierda
      const k = (t - 0.3) / (HIT_AT + 0.15 - 0.3);
      const e = k * k * (3 - 2 * k); // smoothstep
      px = 0.27 - e * 0.5; py = -0.06 - e * 0.16; pz = -0.22 - e * 0.1;
      rx = -0.5 + e * 0.35; ry = 0.35 - e * 1.1; rz = -1.0 + e * 2.3;
    } else {
      // vuelta al reposo
      const k = (t - HIT_AT - 0.15) / (1 - HIT_AT - 0.15);
      const e = k * k * (3 - 2 * k);
      px = -0.23 + e * 0.38; py = -0.22 + e * 0.06; pz = -0.32 + e * 0.04;
      rx = -0.15 + e * 0.15; ry = -0.75 + e * 0.75; rz = 1.3 - e * 1.3;
    }
    this.knife.position.set(px, py, pz);
    this.knife.rotation.set(rx, ry, rz);

    if (!this._hitDone && t >= HIT_AT) {
      this._hitDone = true;
      const res = this._doHit(getEnemies, blockers);
      if (res) {
        sfx.knifeHit();
        const eye = new THREE.Vector3();
        this.camera.getWorldPosition(eye);
        const n = eye.sub(res.point).normalize(); // hacia el atacante
        this.fx.impact(res.point, n, "flesh");
        onHit(res);
      }
    }
  }

  reset() {
    this.t = -1;
    this.cd = 0;
    this.knife.visible = false;
  }
}
// Granadas de fragmentación: física, rebotes y explosión con área de daño
import * as THREE from "three";
import { sfx } from "./audio.js";
import { cloneModel } from "./models.js";

const GRAVITY = 18;
const FUSE = 1.6;
const RADIUS = 7.5;

let geo = null, matBody = null, matLever = null, leverGeo = null;
function grenadeGeo() {
  if (!geo) {
    geo = new THREE.SphereGeometry(0.09, 10, 8);
    matBody = new THREE.MeshStandardMaterial({ color: 0x3d4a35, metalness: 0.4, roughness: 0.6 });
    matLever = new THREE.MeshStandardMaterial({ color: 0x777c82, metalness: 0.8, roughness: 0.3 });
    leverGeo = new THREE.BoxGeometry(0.02, 0.05, 0.1);
  }
  return { geo, matBody, matLever, leverGeo };
}

// malla de la granada: GLB de Blender si está disponible, si no la procedural
function makeGrenadeMesh() {
  const glb = cloneModel("grenade", 1.5);
  if (glb) {
    const g = new THREE.Group();
    g.add(glb);
    return g;
  }
  const { geo, matBody, matLever, leverGeo } = grenadeGeo();
  const g = new THREE.Group();
  const body = new THREE.Mesh(geo, matBody);
  g.add(body);
  const lever = new THREE.Mesh(leverGeo, matLever);
  lever.position.y = 0.09;
  g.add(lever);
  return g;
}

export class Grenades {
  constructor(scene, fx, colliders, { onDamage, onExplode } = {}) {
    this.scene = scene;
    this.fx = fx;
    this.colliders = colliders;
    this.onDamage = onDamage || (() => {});
    this.onExplode = onExplode || (() => {});
    this.items = [];
    this.count = 2;
    this.maxCount = 3;
    this.light = new THREE.PointLight(0xffa050, 0, 30, 1.8);
    scene.add(this.light);
    this.lightT = 0;
  }

  reset() {
    for (const it of this.items) this.scene.remove(it.mesh);
    this.items.length = 0;
    this.count = 2;
    // la luz de la última explosión no pisa la partida siguiente
    this.lightT = 0;
    this.light.intensity = 0;
  }

  canThrow() { return this.count > 0; }

  throwGrenade(origin, dir, fuse = FUSE) {
    if (this.count <= 0) return false;
    this.count--;
    const g = makeGrenadeMesh();
    g.position.copy(origin).addScaledVector(dir, 0.5);
    this.scene.add(g);
    this.items.push({
      mesh: g,
      vel: dir.clone().multiplyScalar(16).add(new THREE.Vector3(0, 4.5, 0)),
      fuse: Math.max(0.35, fuse),
      spin: new THREE.Vector3(Math.random() * 10, Math.random() * 10, Math.random() * 10),
    });
    sfx.click();
    return true;
  }

  update(dt) {
    // física de granadas
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.fuse -= dt;
      it.vel.y -= GRAVITY * dt;
      const p = it.mesh.position;
      p.addScaledVector(it.vel, dt);
      it.mesh.rotation.x += it.spin.x * dt;
      it.mesh.rotation.z += it.spin.z * dt;

      // suelo
      if (p.y < 0.09) {
        p.y = 0.09;
        it.vel.y *= -0.45;
        it.vel.x *= 0.7;
        it.vel.z *= 0.7;
        if (Math.abs(it.vel.y) < 0.8) it.vel.y = 0;
      }
      // rebote simple contra cajas
      for (const c of this.colliders) {
        if (p.y > c.top + 0.1) continue;
        const nx = Math.max(c.minX, Math.min(p.x, c.maxX));
        const nz = Math.max(c.minZ, Math.min(p.z, c.maxZ));
        const dx = p.x - nx, dz = p.z - nz;
        const d2 = dx * dx + dz * dz;
        if (d2 < 0.0081) {
          const d = Math.sqrt(d2) || 0.001;
          p.x += (dx / d) * (0.09 - d);
          p.z += (dz / d) * (0.09 - d);
          it.vel.x *= -0.5;
          it.vel.z *= -0.5;
        }
      }

      if (it.fuse <= 0) {
        this._explode(it.mesh.position.clone());
        this.scene.remove(it.mesh);
        this.items.splice(i, 1);
      }
    }

    // luz de la explosión
    if (this.lightT > 0) {
      this.lightT -= dt;
      this.light.intensity = Math.max(0, this.lightT / 0.35) * 60;
    } else this.light.intensity = 0;
  }

  _explode(pos) {
    // luz
    this.light.position.copy(pos).add(new THREE.Vector3(0, 0.5, 0));
    this.lightT = 0.35;

    // efectos: bola de fuego + onda + humo + chispas
    this.fx.explosion(pos);

    // daño a enemigos y sacudida (vía callbacks)
    this.onDamage(pos, RADIUS);
    this.onExplode(pos);
  }
}
// Efectos visuales: chispas, decals, trazadoras, humo, casquillos
import * as THREE from "three";
import { sfx } from "./audio.js";

// libera la GPU de un grupo temporal que se va a descartar: geometrías y
// materiales propios (los compartidos no se tocan — el llamador los pasa
// en `keep` si procede)
const _smokeTmp = new THREE.Vector3();

export function disposeTree(root, keep = null) {
  root.traverse((o) => {
    if (keep && keep.has(o.geometry)) return;
    o.geometry?.dispose?.();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      if (keep && keep.has(m)) continue;
      m.dispose?.();
    }
  });
}

function softCircleTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.4, "rgba(255,255,255,0.55)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  return t;
}

function bulletHoleTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  g.clearRect(0, 0, 64, 64);
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, "rgba(10,8,6,0.95)");
  grad.addColorStop(0.35, "rgba(30,25,20,0.8)");
  grad.addColorStop(0.7, "rgba(90,80,65,0.35)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.beginPath(); g.arc(32, 32, 30, 0, Math.PI * 2); g.fill();
  return new THREE.CanvasTexture(c);
}

export class DustField {
  // polvo/las partículas ambientales flotando alrededor del jugador
  constructor(scene, count = 160, radius = 30) {
    this.count = count;
    this.radius = radius;
    this.center = new THREE.Vector3();
    this.pos = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) this._respawn(i, true);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.mat = new THREE.PointsMaterial({
      color: 0xd8cfae, size: 0.06, transparent: true, opacity: 0.5,
      depthWrite: false, sizeAttenuation: true,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  _respawn(i, anywhere = false) {
    const r = this.radius;
    const a = Math.random() * Math.PI * 2;
    const d = anywhere ? Math.random() * r : r * (0.7 + Math.random() * 0.3);
    this.pos[i * 3] = this.center.x + Math.cos(a) * d;
    this.pos[i * 3 + 1] = 0.2 + Math.random() * 7;
    this.pos[i * 3 + 2] = this.center.z + Math.sin(a) * d;
    this.vel[i * 3] = (Math.random() - 0.5) * 0.3;
    this.vel[i * 3 + 1] = 0.05 + Math.random() * 0.12;
    this.vel[i * 3 + 2] = (Math.random() - 0.5) * 0.3;
  }

  update(dt, playerPos) {
    this.center.lerp(playerPos, Math.min(1, dt * 2));
    const r2 = this.radius * this.radius;
    for (let i = 0; i < this.count; i++) {
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      const dx = this.pos[i * 3] - this.center.x;
      const dz = this.pos[i * 3 + 2] - this.center.z;
      if (dx * dx + dz * dz > r2 || this.pos[i * 3 + 1] > 8) this._respawn(i);
    }
    this.geo.attributes.position.needsUpdate = true;
  }

  dispose(scene) {
    scene.remove(this.points);
    this.geo.dispose();
    this.mat.dispose();
  }
}

const _impTmp = new THREE.Vector3(); // scratch de impact(): sin Vector3 por bala

// superficie de un impacto: etiqueta explícita del objeto o de su material
// (world.js marca madera/tierra/goma/cristal) o, si no, metal por metalness.
// En edificios multi-material manda el material de la cara golpeada.
export function surfaceOf(hit) {
  const o = hit.object;
  if (o.userData.surface) return o.userData.surface;
  const m = Array.isArray(o.material) ? o.material[hit.face?.materialIndex ?? 0] : o.material;
  if (!m) return "concrete";
  if (m.userData.surface) return m.userData.surface;
  if ((m.metalness ?? 0) >= 0.25) return "metal";
  return "concrete";
}

export class FXManager {
  constructor(scene, quality) {
    this.scene = scene;
    this.quality = quality;
    this.softTex = softCircleTexture();
    this.holeTex = bulletHoleTexture();

    // --- chispas (Points) ---
    this.maxSparks = Math.floor(300 * quality.particles);
    this.sparkPos = new Float32Array(this.maxSparks * 3);
    this.sparkVel = new Float32Array(this.maxSparks * 3);
    this.sparkLife = new Float32Array(this.maxSparks);
    // color por chispa: dos colores emitidos el mismo frame no se pisan
    this.sparkCol = new Float32Array(this.maxSparks * 3);
    this.sparkGeo = new THREE.BufferGeometry();
    this.sparkGeo.setAttribute("position", new THREE.BufferAttribute(this.sparkPos, 3));
    this.sparkGeo.setAttribute("color", new THREE.BufferAttribute(this.sparkCol, 3));
    const sparkMat = new THREE.PointsMaterial({
      color: 0xffffff, vertexColors: true, size: 0.09, map: this.softTex, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.sparks = new THREE.Points(this.sparkGeo, sparkMat);
    this.sparks.frustumCulled = false;
    scene.add(this.sparks);
    this.sparkCursor = 0;

    // --- humo / puffs (sprites) ---
    this.puffs = [];
    this.puffPool = [];

    // --- trazadoras ---
    this.tracers = [];
    const tracerGeo = new THREE.CylinderGeometry(0.02, 0.02, 1, 4, 1, true);
    tracerGeo.translate(0, 0.5, 0);
    tracerGeo.rotateX(Math.PI / 2); // a lo largo de +Z
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(tracerGeo, new THREE.MeshBasicMaterial({
        color: 0xffd980, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      m.visible = false;
      m.frustumCulled = false;
      scene.add(m);
      this.tracers.push({ mesh: m, life: 0 });
    }
    this.tracerCursor = 0;

    // --- decals ---
    this.decals = [];
    this.decalPool = [];
    this.decalGeo = new THREE.PlaneGeometry(0.22, 0.22);

    // --- casquillos ---
    this.shells = [];
    this.shellGeo = new THREE.CylinderGeometry(0.012, 0.015, 0.055, 6);
    this.shellMat = new THREE.MeshStandardMaterial({ color: 0xb8923e, metalness: 0.85, roughness: 0.35 });
    // cargas de repuesto que caen al suelo al recargar
    this.mags = [];
    this.magGeo = new THREE.BoxGeometry(0.038, 0.115, 0.068);
    this.magMat = new THREE.MeshStandardMaterial({ color: 0x353a42, metalness: 0.5, roughness: 0.42 });
    // trozos de barril que salen despedidos al reventar
    this.debris = [];
    this.debrisGeo = new THREE.TetrahedronGeometry(0.1);
    this.debrisMat = new THREE.MeshStandardMaterial({ color: 0x6b2a1a, roughness: 0.7, metalness: 0.3 });
    // quemaduras y brasas de explosiones
    this.scorches = [];
    this.smolders = [];
    this.scorchTex = (() => {
      const c = document.createElement("canvas");
      c.width = c.height = 128;
      const g = c.getContext("2d");
      const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
      grad.addColorStop(0, "rgba(8,7,6,0.85)");
      grad.addColorStop(0.55, "rgba(14,12,10,0.5)");
      grad.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
      for (let i = 0; i < 40; i++) {
        const a = Math.random() * Math.PI * 2, r = 10 + Math.random() * 48;
        g.fillStyle = `rgba(6,5,4,${0.2 + Math.random() * 0.4})`;
        g.fillRect(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 2 + Math.random() * 3, 2 + Math.random() * 3);
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();
    this.scorchMat = new THREE.MeshBasicMaterial({
      map: this.scorchTex, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4,
    });
    this.scorchGeo = new THREE.PlaneGeometry(1, 1);

    // mancha de sangre: queda en el suelo donde cae cada enemigo
    this.bloodTex = (() => {
      const c = document.createElement("canvas");
      c.width = c.height = 128;
      const g = c.getContext("2d");
      const grad = g.createRadialGradient(64, 64, 4, 64, 64, 60);
      grad.addColorStop(0, "rgba(96,8,8,0.85)");
      grad.addColorStop(0.55, "rgba(70,6,6,0.55)");
      grad.addColorStop(1, "rgba(50,4,4,0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
      for (let i = 0; i < 26; i++) {  // salpicaduras
        const a = Math.random() * Math.PI * 2, r = 26 + Math.random() * 34;
        g.fillStyle = `rgba(84,7,7,${0.3 + Math.random() * 0.4})`;
        g.beginPath();
        g.arc(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 1.5 + Math.random() * 3.5, 0, Math.PI * 2);
        g.fill();
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();
    this.bloodMat = new THREE.MeshBasicMaterial({
      map: this.bloodTex, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4,
    });
    this.stains = [];
  }

  // impacto de bala según la superficie: las chispas (aditivas, brillan)
  // solo tienen sentido en metal; madera, tierra o goma sueltan una nube de
  // restos de su color. kind: flesh | metal | glass | wood | dirt | soft |
  // concrete (por defecto; "world" se trata como hormigón)
  impact(point, normal, kind = "concrete") {
    const q = this.quality.particles;
    const out = _impTmp.copy(point).addScaledVector(normal, 0.06); // la nube nace fuera de la pared
    switch (kind) {
      case "flesh":
        this._emitSparks(point, normal, Math.floor(10 * q), 0xff5030);
        this._puff(point, 0.3, 0.4, 0x992211, 0.5);
        return;
      case "metal":
        this._emitSparks(point, normal, Math.floor(22 * q), 0xffe0a0);
        this._puff(out, 0.22, 0.35, 0x5c5a56, 0.35);
        this._addDecal(point, normal);
        return;
      case "glass":
        this._emitSparks(point, normal, Math.floor(10 * q), 0xd8ecff);
        this._puff(out, 0.25, 0.3, 0xc8d8e4, 0.3);
        this._addDecal(point, normal);
        return;
      case "wood":
        this._puff(out, 0.28, 0.45, 0x6e4e2c, 0.6);
        this._puff(_impTmp.copy(point).addScaledVector(normal, 0.18), 0.18, 0.35, 0x9a7a52, 0.5);
        this._addDecal(point, normal);
        return;
      case "dirt":
        // tierra y sacos: penacho que sube, sin chispas
        this._puff(out, 0.5, 0.7, 0x8a7656, 0.55);
        this._puff(_impTmp.copy(point).addScaledVector(normal, 0.25).setY(point.y + 0.25), 0.32, 0.6, 0x9e8c68, 0.4);
        if (normal.y < 0.7) this._addDecal(point, normal);
        return;
      case "soft":
        // goma, bolsas: golpe sordo, apenas polvo oscuro
        this._puff(out, 0.2, 0.3, 0x2a2a2a, 0.35);
        return;
      default:
        // hormigón/estuco: unas pocas chispas mates y polvo gris claro
        this._emitSparks(point, normal, Math.floor(6 * q), 0xd8a060);
        this._puff(out, 0.38, 0.55, 0xb0a890, 0.5);
        this._addDecal(point, normal);
    }
  }

  _emitSparks(point, normal, count, color) {
    const cr = ((color >> 16) & 255) / 255, cg = ((color >> 8) & 255) / 255, cb = (color & 255) / 255;
    for (let i = 0; i < count; i++) {
      const idx = this.sparkCursor;
      this.sparkCursor = (this.sparkCursor + 1) % this.maxSparks;
      this.sparkPos[idx * 3] = point.x;
      this.sparkPos[idx * 3 + 1] = point.y;
      this.sparkPos[idx * 3 + 2] = point.z;
      this.sparkCol[idx * 3] = cr;
      this.sparkCol[idx * 3 + 1] = cg;
      this.sparkCol[idx * 3 + 2] = cb;
      const sp = 2 + Math.random() * 5;
      this.sparkVel[idx * 3] = (normal.x + (Math.random() - 0.5) * 1.4) * sp;
      this.sparkVel[idx * 3 + 1] = (normal.y + (Math.random() - 0.5) * 1.4 + 0.4) * sp;
      this.sparkVel[idx * 3 + 2] = (normal.z + (Math.random() - 0.5) * 1.4) * sp;
      this.sparkLife[idx] = 0.35 + Math.random() * 0.3;
    }
    this.sparkGeo.attributes.position.needsUpdate = true;
    this.sparkGeo.attributes.color.needsUpdate = true;
  }

  _addDecal(point, normal) {
    let d = this.decalPool.pop();
    if (!d) {
      d = new THREE.Mesh(this.decalGeo, new THREE.MeshBasicMaterial({
        map: this.holeTex, transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -4,
      }));
    }
    d.position.copy(point).addScaledVector(normal, 0.015);
    d.lookAt(point.x + normal.x, point.y + normal.y, point.z + normal.z);
    d.rotateZ(Math.random() * Math.PI);
    d.visible = true;
    this.scene.add(d);
    this.decals.push({ mesh: d, life: 12 });
    if (this.decals.length > 60) {
      const old = this.decals.shift();
      old.mesh.visible = false;
      this.scene.remove(old.mesh);
      this.decalPool.push(old.mesh);
    }
  }

  _puff(point, size, life, color, opacity) {
    // tope duro: con fuego sostenido los sprites vivos no se disparan
    while (this.puffs.length >= 40) {
      const old = this.puffs.shift();
      old.sprite.visible = false;
      this.scene.remove(old.sprite);
      this.puffPool.push(old.sprite);
    }
    let s = this.puffPool.pop();
    if (!s) {
      s = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.softTex, transparent: true, depthWrite: false, opacity: 0,
      }));
    }
    s.material.color.setHex(color);
    s.material.opacity = opacity;
    s.position.copy(point);
    s.scale.setScalar(size);
    s.visible = true;
    this.scene.add(s);
    this.puffs.push({ sprite: s, life, maxLife: life, size, opacity });
  }

  smoke(pos, size = 0.5) {
    this._puff(pos, size, 1.4, 0x9a948a, 0.3);
    _smokeTmp.copy(pos);
    _smokeTmp.x += (Math.random() - 0.5) * 0.1;
    _smokeTmp.y += 0.05;
    _smokeTmp.z += (Math.random() - 0.5) * 0.1;
    this._puff(_smokeTmp, size * 0.7, 1.0, 0xb5aea2, 0.25);
  }

  explosion(pos) {
    // bola de fuego: sprite aditivo que crece y se apaga
    let fb = this._fireball;
    if (!fb) {
      fb = this._fireball = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.softTex, color: 0xffa030, transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      this.scene.add(fb);
    }
    fb.position.copy(pos).add(new THREE.Vector3(0, 0.4, 0));
    fb.visible = true;
    this._fbT = 0.4;
    this._fbMax = 6.5;

    // onda de choque: anillo que se expande por el suelo
    let ring = this._ring;
    if (!ring) {
      ring = this._ring = new THREE.Mesh(
        new THREE.RingGeometry(0.4, 0.55, 32),
        new THREE.MeshBasicMaterial({ color: 0xffd090, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })
      );
      ring.rotation.x = -Math.PI / 2;
      this.scene.add(ring);
    }
    ring.position.copy(pos);
    ring.position.y = 0.15;
    ring.visible = true;
    this._ringT = 0.45;

    // humo y chispas
    for (let i = 0; i < 6; i++) {
      const off = new THREE.Vector3((Math.random() - 0.5) * 2.4, Math.random() * 1.2, (Math.random() - 0.5) * 2.4);
      this._puff(pos.clone().add(off), 1 + Math.random(), 1.6 + Math.random(), i % 2 ? 0x555049 : 0x2e2b27, 0.55);
    }
    this._emitSparks(pos, new THREE.Vector3(0, 1, 0), Math.floor(40 * this.quality.particles), 0xffb040);
    // trozos de metal que salen volando con física
    this.debrisBurst(pos, Math.floor(10 * this.quality.particles));
  }

  // escombros con rebote (como los casquillos pero más grandes)
  debrisBurst(pos, count = 10) {
    for (let i = 0; i < count; i++) {
      if (this.debris.length > 42) {
        const old = this.debris.shift();
        this.scene.remove(old.mesh);
      }
      const m = new THREE.Mesh(this.debrisGeo, this.debrisMat);
      m.position.copy(pos);
      this.scene.add(m);
      const a = Math.random() * Math.PI * 2;
      const sp = 2.5 + Math.random() * 4.5;
      this.debris.push({
        mesh: m, life: 1.8 + Math.random() * 1.2,
        vel: new THREE.Vector3(Math.cos(a) * sp, 3.5 + Math.random() * 4, Math.sin(a) * sp),
        rot: new THREE.Vector3(Math.random() * 10, Math.random() * 10, Math.random() * 10),
        landed: false,
      });
    }
  }

  updateFxExtras(dt) {
    if (this._fbT > 0) {
      this._fbT -= dt;
      const k = 1 - Math.max(0, this._fbT) / 0.4;
      this._fireball.scale.setScalar(this._fbMax * (0.3 + k * 0.9));
      this._fireball.material.opacity = 1 - k;
      if (this._fbT <= 0) this._fireball.visible = false;
    }
    if (this._ringT > 0) {
      this._ringT -= dt;
      const k = 1 - Math.max(0, this._ringT) / 0.45;
      this._ring.scale.setScalar(1 + k * 11);
      this._ring.material.opacity = 0.7 * (1 - k);
      if (this._ringT <= 0) this._ring.visible = false;
    }
    // onda de choque del pisotón del jefe
    if (this._shockT > 0) {
      this._shockT -= dt;
      const k = 1 - Math.max(0, this._shockT) / 0.55;
      this._shockRing.scale.setScalar(1 + k * this._shockMax);
      this._shockRing.material.opacity = 0.75 * (1 - k);
      if (this._shockT <= 0) this._shockRing.visible = false;
    }
  }

  // onda de choque expandiéndose por el suelo (pisotón del jefe, muerte del jefe)
  shock(pos, maxR = 6) {
    if (!this._shockRing) {
      this._shockRing = new THREE.Mesh(
        new THREE.RingGeometry(0.42, 0.58, 40),
        new THREE.MeshBasicMaterial({
          color: 0xffc080, transparent: true, opacity: 0.75,
          side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
        })
      );
      this._shockRing.rotation.x = -Math.PI / 2;
      this.scene.add(this._shockRing);
    }
    this._shockRing.position.set(pos.x, 0.12, pos.z);
    this._shockRing.visible = true;
    this._shockT = 0.55;
    this._shockMax = maxR;
    // polvo levantado en el anillo
    for (let i = 0; i < 5; i++) {
      const a = Math.random() * Math.PI * 2;
      this._puff(new THREE.Vector3(pos.x + Math.cos(a) * 1.2, 0.3, pos.z + Math.sin(a) * 1.2), 0.8, 0.55, 0x8a8070, 0.5);
    }
  }

  tracer(from, to, color = 0xffd980) {
    const t = this.tracers[this.tracerCursor];
    this.tracerCursor = (this.tracerCursor + 1) % this.tracers.length;
    const m = t.mesh;
    m.position.copy(from);
    const dir = to.clone().sub(from);
    const len = dir.length();
    m.lookAt(to);
    m.scale.set(1, 1, len);
    m.material.color.setHex(color);
    m.material.opacity = 0.9;
    m.visible = true;
    t.life = 0.07;
  }

  shell(pos, rightVec) {
    if (this.shells.length > 26) {
      const old = this.shells.shift();
      this.scene.remove(old.mesh);
    }
    const m = new THREE.Mesh(this.shellGeo, this.shellMat);
    m.position.copy(pos);
    m.castShadow = false;
    this.scene.add(m);
    this.shells.push({
      mesh: m, life: 2.2,
      vel: new THREE.Vector3(
        rightVec.x * (1.6 + Math.random()) + (Math.random() - 0.5),
        1.6 + Math.random() * 1.2,
        rightVec.z * (1.6 + Math.random()) + (Math.random() - 0.5)),
      rot: new THREE.Vector3(Math.random() * 8, Math.random() * 8, Math.random() * 8),
      landed: false,
    });
  }

  // carga que se eyecta al recargar: cae, rebota y queda en el suelo
  magDrop(pos, vel) {
    if (this.mags.length > 12) {
      const old = this.mags.shift();
      this.scene.remove(old.mesh);
    }
    const m = new THREE.Mesh(this.magGeo, this.magMat);
    m.position.copy(pos);
    m.castShadow = false;
    this.scene.add(m);
    this.mags.push({
      mesh: m, life: 6,
      vel: vel.clone(),
      rot: new THREE.Vector3((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 10),
      landed: false,
    });
  }

  // quemadura en el suelo + brasa residual que humea tras una explosión
  scorch(pos) {
    if (this.scorches.length > 10) {
      const old = this.scorches.shift();
      this.scene.remove(old.mesh);
    }
    const m = new THREE.Mesh(this.scorchGeo, this.scorchMat);
    m.position.set(pos.x, 0.02, pos.z);
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = Math.random() * Math.PI * 2;
    const s = 2.6 + Math.random() * 1.2;
    m.scale.set(s, s, 1);
    m.renderOrder = 1;
    this.scene.add(m);
    this.scorches.push({ mesh: m });
    this.smolders.push({ pos: pos.clone(), t: 0, next: 0.15 });
  }

  // mancha de sangre donde cae un enemigo (persiste entre cadáveres)
  bloodStain(pos) {
    if (this.stains.length > 14) {
      const old = this.stains.shift();
      this.scene.remove(old);
    }
    const m = new THREE.Mesh(this.scorchGeo, this.bloodMat);
    m.position.set(pos.x, 0.025, pos.z);
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = Math.random() * Math.PI * 2;
    const s = 1.1 + Math.random() * 0.7;
    m.scale.set(s, s, 1);
    m.renderOrder = 1;
    this.scene.add(m);
    this.stains.push(m);
  }

  update(dt) {
    this.updateFxExtras(dt);
    // chispas
    let anySpark = false;
    for (let i = 0; i < this.maxSparks; i++) {
      if (this.sparkLife[i] <= 0) continue;
      anySpark = true;
      this.sparkLife[i] -= dt;
      this.sparkVel[i * 3 + 1] -= 12 * dt;
      this.sparkPos[i * 3] += this.sparkVel[i * 3] * dt;
      this.sparkPos[i * 3 + 1] += this.sparkVel[i * 3 + 1] * dt;
      this.sparkPos[i * 3 + 2] += this.sparkVel[i * 3 + 2] * dt;
      if (this.sparkPos[i * 3 + 1] < 0.02) {
        this.sparkPos[i * 3 + 1] = 0.02;
        this.sparkVel[i * 3 + 1] *= -0.3;
      }
      if (this.sparkLife[i] <= 0) this.sparkPos[i * 3 + 1] = -1000;
    }
    if (anySpark) this.sparkGeo.attributes.position.needsUpdate = true;

    // puffs
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i];
      p.life -= dt;
      if (p.life <= 0) {
        p.sprite.visible = false;
        this.scene.remove(p.sprite);
        this.puffPool.push(p.sprite);
        this.puffs.splice(i, 1);
        continue;
      }
      const k = p.life / p.maxLife;
      p.sprite.material.opacity = p.opacity * k;
      p.sprite.scale.setScalar(p.size * (1 + (1 - k) * 1.6));
      p.sprite.position.y += dt * 0.5;
    }

    // trazadoras
    for (const t of this.tracers) {
      if (t.life <= 0) continue;
      t.life -= dt;
      t.mesh.material.opacity = Math.max(0, t.life / 0.07) * 0.9;
      if (t.life <= 0) t.mesh.visible = false;
    }

    // escombros de explosiones
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const s = this.debris[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.scene.remove(s.mesh);
        this.debris.splice(i, 1);
        continue;
      }
      if (!s.landed) {
        s.vel.y -= 14 * dt;
        s.mesh.position.addScaledVector(s.vel, dt);
        s.mesh.rotation.x += s.rot.x * dt;
        s.mesh.rotation.y += s.rot.y * dt;
        s.mesh.rotation.z += s.rot.z * dt;
        if (s.mesh.position.y < 0.06) {
          s.mesh.position.y = 0.06;
          s.vel.y *= -0.4;
          s.vel.x *= 0.55; s.vel.z *= 0.55;
          if (Math.abs(s.vel.y) < 0.6) s.landed = true;
        }
      }
    }

    // casquillos
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.scene.remove(s.mesh);
        this.shells.splice(i, 1);
        continue;
      }
      if (!s.landed) {
        s.vel.y -= 14 * dt;
        s.mesh.position.addScaledVector(s.vel, dt);
        s.mesh.rotation.x += s.rot.x * dt;
        s.mesh.rotation.y += s.rot.y * dt;
        s.mesh.rotation.z += s.rot.z * dt;
        if (s.mesh.position.y < 0.03) {
          s.mesh.position.y = 0.03;
          s.vel.y *= -0.35;
          s.vel.x *= 0.6; s.vel.z *= 0.6;
          // tintineo de latón: en cada rebote, cada vez más flojo
          if (!s.tinked) { s.tinked = true; sfx.shellTink(); }
          else if (Math.abs(s.vel.y) > 0.9) sfx.shellTink();
          if (Math.abs(s.vel.y) < 0.4) s.landed = true;
        }
      }
    }

    // cargas eyectadas
    for (let i = this.mags.length - 1; i >= 0; i--) {
      const s = this.mags[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.scene.remove(s.mesh);
        this.mags.splice(i, 1);
        continue;
      }
      if (!s.landed) {
        s.vel.y -= 12 * dt;
        s.mesh.position.addScaledVector(s.vel, dt);
        s.mesh.rotation.x += s.rot.x * dt;
        s.mesh.rotation.y += s.rot.y * dt;
        s.mesh.rotation.z += s.rot.z * dt;
        if (s.mesh.position.y < 0.035) {
          s.mesh.position.y = 0.035;
          s.vel.y *= -0.25;
          s.vel.x *= 0.45; s.vel.z *= 0.45;
          s.rot.multiplyScalar(0.4);
          if (Math.abs(s.vel.y) < 0.35) {
            s.landed = true;
            // queda tumbada de forma estable
            s.mesh.rotation.x = -Math.PI / 2 + (Math.random() - 0.5) * 0.3;
          }
        }
      }
    }

    // brasas residuales: humo delgado que sube tras la explosión
    for (let i = this.smolders.length - 1; i >= 0; i--) {
      const s = this.smolders[i];
      s.t += dt;
      if (s.t > s.next && s.t < 3.0) {
        s.next = s.t + 0.3;
        this._puff(new THREE.Vector3(
          s.pos.x + (Math.random() - 0.5) * 0.5,
          0.25 + s.t * 0.7,
          s.pos.z + (Math.random() - 0.5) * 0.5),
          0.35, 1.4, 0x2a2622, 0.35);
      }
      if (s.t > 3.2) this.smolders.splice(i, 1);
    }
  }

  clear() {
    for (const d of this.decals) { this.scene.remove(d.mesh); this.decalPool.push(d.mesh); }
    this.decals.length = 0;
    for (const p of this.puffs) { this.scene.remove(p.sprite); this.puffPool.push(p.sprite); }
    this.puffs.length = 0;
    for (const s of this.shells) this.scene.remove(s.mesh);
    this.shells.length = 0;
    for (const s of this.debris) this.scene.remove(s.mesh);
    this.debris.length = 0;
    for (const m of this.mags) this.scene.remove(m.mesh);
    this.mags.length = 0;
    for (const s of this.scorches) this.scene.remove(s.mesh);
    this.scorches.length = 0;
    this._shockT = 0;
    if (this._shockRing) this._shockRing.visible = false;
    // ni la bola de fuego, ni el anillo, ni las trazadoras sobreviven al
    // reinicio: arrancan partidas nuevas limpias
    this._fbT = 0;
    if (this._fireball) this._fireball.visible = false;
    this._ringT = 0;
    if (this._ring) this._ring.visible = false;
    for (const t of this.tracers || []) { t.life = 0; t.mesh.visible = false; }
    for (const s of this.stains) this.scene.remove(s);
    this.stains.length = 0;
    this.smolders.length = 0;
    for (let i = 0; i < this.maxSparks; i++) { this.sparkLife[i] = 0; this.sparkPos[i * 3 + 1] = -1000; }
    this.sparkGeo.attributes.position.needsUpdate = true;
  }
}
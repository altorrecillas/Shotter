// Agrupado estático (static batching) de la geometría quieta del mundo.
//
// El barrio se construye con ~2.400 mallas sueltas: eso son otras tantas
// llamadas de dibujo por frame, y otra vez lo mismo en el pase de sombras.
// Aquí se fusionan por material (más sombra/orden/uv) en unas pocas mallas
// grandes que solo sirven para DIBUJAR.
//
// Las mallas originales no se destruyen: salen de la escena con su
// transformación de mundo horneada y siguen siendo los objetivos de los
// raycasts (balas, línea de visión de la IA, farolas, userData...). Así el
// coste de los raycasts no cambia (cada proxy conserva su caja envolvente) y
// ningún sistema de juego nota la diferencia.
//
// Qué NO se fusiona (se queda tal cual en la escena):
//   - todo lo referenciado desde world.* (farolas, barriles, coches, gatos,
//     neones, helicóptero...) y sus descendientes: el juego los mueve/oculta;
//   - lo marcado con userData.dynamic (también en un ancestro);
//   - mallas invisibles, con hijos, instanciadas o con shaders propios
//     (onBeforeCompile usa modelMatrix: el viento de las palmeras);
//   - grupos de un solo elemento (no ganan nada).
// Las mallas con shader propio cuyo material declara userData.instanceable
// (su shader sabe leer instanceMatrix) se juntan en un InstancedMesh por
// geometría+material en vez de fusionarse: las frondas de las palmeras.
import * as THREE from "three";

const SKIP_KEYS = new Set(["rayTargets", "losOnly", "colliders", "spawnPoints"]);

// Object3D vivos: los que world.* expone a la lógica de juego
function collectDynamic(world, scene) {
  const dyn = new Set();
  const seen = new Set();
  const walk = (v, depth) => {
    if (!v || typeof v !== "object" || depth > 5 || seen.has(v)) return;
    seen.add(v);
    if (v.isObject3D) { if (v !== scene) dyn.add(v); return; }
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    // solo objetos planos: materiales, texturas, vectores... no esconden mallas
    if (Object.getPrototypeOf(v) !== Object.prototype) return;
    for (const k of Object.keys(v)) walk(v[k], depth + 1);
  };
  for (const k of Object.keys(world)) if (!SKIP_KEYS.has(k)) walk(world[k], 0);
  return dyn;
}

function isFrozen(o, scene, dyn) {
  for (let p = o; p && p !== scene; p = p.parent) {
    if (dyn.has(p) || p.userData.dynamic || !p.visible) return false;
    if (p !== o && (p.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender)) return false;
  }
  return true;
}

function batchableMaterial(m) {
  // un shader propio solo es seguro si trabaja en espacio de mundo (no lee la
  // matriz del objeto, que en la malla fusionada es la identidad): weathering.js
  return m && m.visible !== false && !m.isShaderMaterial
    && (!Object.prototype.hasOwnProperty.call(m, "onBeforeCompile") || m.userData.worldSpaceShader)
    && !m.userData.noBatch;
}

// cubo de fusión: arrays crudos que crecen pieza a pieza
function makeBucket(mat, o, hasUv) {
  return {
    mat, hasUv,
    cast: o.castShadow, recv: o.receiveShadow, order: o.renderOrder, layers: o.layers.mask,
    pos: [], nrm: [], uv: [], idx: [], verts: 0, sources: new Set(),
  };
}

const _v = new THREE.Vector3();
const _nm = new THREE.Matrix3();

// copia a b los triángulos [start, start+count) de geo, en espacio de mundo
function appendPiece(b, geo, mw, start, count) {
  const P = geo.attributes.position, N = geo.attributes.normal, UV = geo.attributes.uv;
  const index = geo.index;
  const flip = mw.determinant() < 0; // espejado: hay que invertir el giro
  _nm.getNormalMatrix(mw);
  const remap = new Map();
  const local = (vi) => {
    let r = remap.get(vi);
    if (r !== undefined) return r;
    r = b.verts++;
    remap.set(vi, r);
    _v.fromBufferAttribute(P, vi).applyMatrix4(mw);
    b.pos.push(_v.x, _v.y, _v.z);
    _v.fromBufferAttribute(N, vi).applyMatrix3(_nm).normalize();
    b.nrm.push(_v.x, _v.y, _v.z);
    if (b.hasUv) b.uv.push(UV.getX(vi), UV.getY(vi));
    return r;
  };
  const end = Math.min(start + count, index ? index.count : P.count);
  for (let i = start; i + 2 < end; i += 3) {
    const a = index ? index.getX(i) : i;
    const c1 = index ? index.getX(i + 1) : i + 1;
    const c2 = index ? index.getX(i + 2) : i + 2;
    const ia = local(a), ib = local(c1), ic = local(c2);
    if (flip) b.idx.push(ia, ic, ib);
    else b.idx.push(ia, ib, ic);
  }
}

function buildMesh(b) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(b.pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(b.nrm, 3));
  if (b.hasUv) g.setAttribute("uv", new THREE.Float32BufferAttribute(b.uv, 2));
  g.setIndex(b.verts > 65535 ? new THREE.Uint32BufferAttribute(b.idx, 1) : new THREE.Uint16BufferAttribute(b.idx, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, b.mat);
  m.name = "batch:" + (b.mat.name || b.mat.type);
  m.castShadow = b.cast;
  m.receiveShadow = b.recv;
  // un lote transparente (calcos de suciedad, manchas, malla de valla) se
  // ordena por el centro de TODO el lote, que cae a mitad del mapa: se dibuja
  // antes que cualquier transparente suelto (humo, sprites, conos de luz) para
  // que una mancha de pared nunca se pinte encima del humo que tiene delante
  m.renderOrder = b.mat.transparent ? b.order - 10 : b.order;
  m.layers.mask = b.layers;
  m.matrixAutoUpdate = false;
  m.matrixWorldAutoUpdate = false;
  m.userData.batched = true;
  return m;
}

// la malla original sale de la escena con su transformación de mundo
// horneada en la local: un updateMatrixWorld() posterior no la mueve
function detach(o) {
  const mw = o.matrixWorld.clone();
  o.removeFromParent();
  o.matrix.copy(mw);
  mw.decompose(o.position, o.quaternion, o.scale);
  o.matrixWorld.copy(mw);
  o.matrixAutoUpdate = false;
  o.userData.batchedInto = true;
}

// modo desarrollo: si algún sistema intenta mover/ocultar/cambiar de material
// una malla ya fusionada, el cambio no se vería. Se avisa por consola para
// que las pruebas lo cacen y se marque esa malla con userData.dynamic.
function tripwire(o) {
  const label = o.name || o.geometry?.type || "mesh";
  let warned = false;
  const report = (what) => {
    if (warned) return;
    warned = true;
    console.error(`[batch] se ha mutado una malla fusionada (${label}: ${what}); márcala con userData.dynamic`);
  };
  const guard = (obj, key) => {
    let val = obj[key];
    Object.defineProperty(obj, key, {
      configurable: true, enumerable: true,
      get() { return val; },
      set(v) { if (v !== val) report(key); val = v; },
    });
  };
  for (const vec of [o.position, o.scale]) for (const ax of ["x", "y", "z"]) guard(vec, ax);
  guard(o, "visible");
  guard(o, "material");
  const rotCb = o.rotation._onChangeCallback;
  o.rotation._onChange(() => { report("rotation"); rotCb(); });
  const quatCb = o.quaternion._onChangeCallback;
  o.quaternion._onChange(() => { report("quaternion"); quatCb(); });
}

export function batchStatic(scene, world, { dev = false } = {}) {
  scene.updateMatrixWorld(true);
  const dyn = collectDynamic(world, scene);
  const buckets = new Map();
  const candidates = [];
  const instGroups = new Map();
  scene.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.isBatchedMesh) return;
    if (o.children.length || !o.frustumCulled) return;
    if (o.onBeforeRender !== THREE.Mesh.prototype.onBeforeRender) return;
    const geo = o.geometry;
    if (!geo || !geo.attributes.position || !geo.attributes.normal) return;
    if (geo.attributes.position.isInterleavedBufferAttribute) return;
    if (Object.keys(geo.morphAttributes).length) return;
    if (geo.drawRange.start !== 0 || geo.drawRange.count !== Infinity) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (!Array.isArray(o.material) && o.material?.userData.instanceable) {
      if (!isFrozen(o, scene, dyn)) return;
      const key = `${geo.uuid}|${o.material.uuid}|${o.castShadow}|${o.receiveShadow}|${o.renderOrder}|${o.layers.mask}`;
      if (!instGroups.has(key)) instGroups.set(key, []);
      instGroups.get(key).push(o);
      return;
    }
    if (!mats.every(batchableMaterial)) return;
    if (Array.isArray(o.material) && !geo.groups.length) return;
    if (!isFrozen(o, scene, dyn)) return;
    candidates.push(o);
  });

  for (const o of candidates) {
    const geo = o.geometry;
    const hasUv = !!geo.attributes.uv;
    const pieces = Array.isArray(o.material)
      ? geo.groups.map((g) => ({ mat: o.material[g.materialIndex], start: g.start, count: g.count }))
      : [{ mat: o.material, start: 0, count: Infinity }];
    for (const p of pieces) {
      if (!p.mat) continue;
      const key = `${p.mat.uuid}|${o.castShadow}|${o.receiveShadow}|${o.renderOrder}|${o.layers.mask}|${hasUv}`;
      let b = buckets.get(key);
      if (!b) { b = makeBucket(p.mat, o, hasUv); buckets.set(key, b); }
      b.sources.add(o);
      b.pieces = b.pieces || [];
      b.pieces.push({ o, start: p.start, count: p.count });
    }
  }

  // solo se fusiona una malla si TODOS sus trozos caen en cubos de 2+ mallas
  // (si no, partir un edificio multi-material no ahorra nada)
  const worth = (b) => b.sources.size >= 2;
  const merged = new Set();
  for (const o of candidates) {
    let ok = true;
    for (const b of buckets.values()) if (b.sources.has(o) && !worth(b)) { ok = false; break; }
    if (ok) merged.add(o);
  }

  let drawn = 0;
  for (const b of buckets.values()) {
    const pieces = b.pieces.filter((p) => merged.has(p.o));
    if (!pieces.length) continue;
    for (const p of pieces) appendPiece(b, p.o.geometry, p.o.matrixWorld, p.start, p.count);
    scene.add(buildMesh(b));
    drawn++;
  }
  // instancing: un InstancedMesh por geometría+material
  let instanced = 0;
  for (const list of instGroups.values()) {
    if (list.length < 2) continue;
    const o0 = list[0];
    const im = new THREE.InstancedMesh(o0.geometry, o0.material, list.length);
    list.forEach((o, i) => im.setMatrixAt(i, o.matrixWorld));
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    im.castShadow = o0.castShadow;
    im.receiveShadow = o0.receiveShadow;
    im.renderOrder = o0.renderOrder;
    im.layers.mask = o0.layers.mask;
    im.matrixAutoUpdate = false;
    im.matrixWorldAutoUpdate = false;
    im.userData.batched = true;
    im.name = "instanced:" + (o0.material.name || o0.material.type);
    scene.add(im);
    drawn++;
    for (const o of list) { merged.add(o); instanced++; }
  }

  for (const o of merged) {
    detach(o);
    if (dev) tripwire(o);
  }
  return { meshes: merged.size, batches: drawn, instanced, candidates: candidates.length, dynamic: dyn.size };
}

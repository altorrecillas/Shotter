// Soldado enemigo con esqueleto (assets/soldier.glb: el operador CC BY que
// importa tools_import_soldier.py o el procedural de tools_soldier.py, mismo
// formato): una malla con pesos para el cuerpo, variantes de cabeza y de
// arma, un material con texturas en atlas que se tiñe por enemigo y cajas de
// impacto invisibles colgadas de los huesos (el raycast contra mallas con
// esqueleto sería caro e impreciso).
import * as THREE from "three";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";

export const HEADS = ["mask", "goggles"];
export const GUNS = ["carbine", "dmr", "smg", "shotgun"];

// material de las cajas de impacto: nunca se dibujan (visible=false en la
// malla), pero el Raycaster de three no mira la visibilidad
const HIT_MAT = new THREE.MeshBasicMaterial({ color: 0xff00ff, wireframe: true });
const _boxCache = new Map();
function hitGeo(s) {
  const k = s.join(",");
  let g = _boxCache.get(k);
  if (!g) {
    g = new THREE.BoxGeometry(s[0], s[1], s[2]);
    g.userData.glbShared = true; // compartida: el dispose del enemigo no la toca
    _boxCache.set(k, g);
  }
  return g;
}
export function isSoldierShared(obj) {
  return obj === HIT_MAT;
}

// Canal B del mapa ORM: 0 sin tinte, 1/3 equipo, 2/3 uniforme, 1 metal.
// El albedo de las zonas teñibles va en gris con el camuflaje en luminancia;
// camo (0-1) lo atenúa: 1 = patrón entero, 0 = uniforme liso (los pliegues,
// costuras y la suciedad siguen en el mapa de normales y el AO)
export function soldierMaterial(src, cloth, gear, camo = 1) {
  const m = src.clone();
  m.metalness = 1.0; // el shader decide el metal por la máscara
  m.roughness = 1.0;
  const U = {
    uCloth: { value: new THREE.Color(cloth) },
    uGear: { value: new THREE.Color(gear) },
    uCamo: { value: camo },
  };
  m.userData.tint = U;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uCloth;\nuniform vec3 uGear;\nuniform float uCamo;")
      .replace("#include <map_fragment>", `#include <map_fragment>
  float sCode = texture2D( roughnessMap, vRoughnessMapUv ).b * 3.0;
  float wGear = clamp( 1.0 - abs( sCode - 1.0 ), 0.0, 1.0 );
  float wCloth = clamp( 1.0 - abs( sCode - 2.0 ), 0.0, 1.0 );
  float wMetal = clamp( sCode - 2.0, 0.0, 1.0 );
  // 0.6 = gris base de la tela en lineal: el camuflaje se comprime hacia él
  diffuseColor.rgb = mix( diffuseColor.rgb, mix( vec3( 0.6 ), diffuseColor.rgb, uCamo ), wCloth );
  diffuseColor.rgb *= mix( vec3( 1.0 ), uGear, wGear ) * mix( vec3( 1.0 ), uCloth, wCloth );`)
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = metalness * wMetal;");
  };
  m.customProgramCacheKey = () => "soldier-v1";
  return m;
}

export function soldierMeta(template) {
  const root = template.getObjectByName("soldier");
  return root ? root.userData : null;
}

// Copia lista para la escena. opts: { head, gun, cloth, gear, camo }
// El GLB puede traer alias en sus metadatos (heads / guns: nombre del kit ->
// malla, null = sin pieza): el operador importado (tools_import_soldier.py)
// tiene visión nocturna o no en vez de máscara/gafas y un solo fusil
export function makeSoldier(template, opts = {}) {
  const g = cloneSkinned(template);
  const meta = soldierMeta(g) || {};
  const pick = (alias, k) => (alias && k in alias ? alias[k] : k);
  const head = pick(meta.heads, opts.head || "mask");
  const gun = pick(meta.guns, opts.gun || "carbine");
  const drop = [];
  let srcMat = null;
  const meshes = [];
  g.traverse((o) => {
    if (!o.isMesh) return;
    const n = o.name.replace(/^sold_/, "");
    const keep = n === "body" || n === head || n === "gun_" + gun;
    if (!keep) { drop.push(o); return; }
    srcMat = srcMat || o.material;
    meshes.push(o);
  });
  for (const o of drop) o.parent.remove(o);
  // texturas fotográficas: el camuflaje no se comprime (aplanaría el tejido)
  const camo = meta.photo ? 1 : (opts.camo ?? 1);
  const mat = soldierMaterial(srcMat, opts.cloth ?? 0x5b6148, opts.gear ?? 0x4a4c3c, camo);
  for (const o of meshes) {
    o.material = mat;
    o.castShadow = true;
    o.receiveShadow = false;
    // el reposo ya es la postura de tiro y la animación solo suma giros
    // pequeños: la esfera de la pose base con margen basta para recortar
    // por frustum (la plantilla lo traía apagado)
    const gs = o.geometry.boundingSphere || (o.geometry.computeBoundingSphere(), o.geometry.boundingSphere);
    o.boundingSphere = gs.clone();
    o.boundingSphere.radius *= 1.25;
    o.frustumCulled = true;
  }
  const bone = (n) => g.getObjectByName(n);
  const hits = [];
  for (const h of meta.hit || []) {
    const b = bone(h.bone);
    if (!b) continue;
    const m = new THREE.Mesh(hitGeo(h.s), HIT_MAT);
    m.position.fromArray(h.c);
    m.quaternion.fromArray(h.q);
    m.visible = false;
    m.userData.part = h.part;
    b.add(m);
    hits.push(m);
  }
  const muzzle = new THREE.Vector3().fromArray((meta.muzzle && meta.muzzle[gun]) || [0.12, 1.48, -0.95]);
  const optic = new THREE.Vector3().fromArray((meta.optic && meta.optic[gun]) || muzzle.toArray());
  return { group: g, material: mat, meshes, hits, bone, muzzle, optic, meta };
}

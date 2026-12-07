// Superficie del arma en primera persona: los GLB traen colores planos y
// aristas vivas de caja, y de cerca un rifle así parece de plástico. Aquí cada
// material recibe:
//   · BISEL SIMULADO: cada arista viva (normales partidas, ángulo > 30°,
//     convexa) se redondea en el sombreado los últimos ~3 mm: la normal se
//     inclina hacia fuera y la arista atrapa la luz como metal mecanizado.
//     La geometría no cambia; las distancias a las aristas van en atributos
//     calculados al cargar (bevelGeometry).
//   · DESGASTE EN LOS CANTOS: la pintura salta donde roza (metal desnudo más
//     claro y pulido; polímero rozado más gris).
//   · micro-relieve procedural (bump por derivadas de pantalla), variación de
//     rugosidad y grano de color.
// Trabaja en espacio de OBJETO: el arma se mueve con la cámara y el detalle
// tiene que ir pegado a la pieza.
//
// Tres familias según el material:
//   metal    (metalness > 0.5): cepillado fino, cantos de metal desnudo
//   polímero (resto rígido): punteado tipo stipple, mate, cantos rozados
//   tela     (roughness >= 0.8: guantes, mangas, correas): trama, bisel ancho
import * as THREE from "three";

// soft: superficies blandas (bisel ancho, sin relieve ni desgaste)
export const KIND = { metal: 0, polymer: 1, cloth: 2, soft: 3 };
// detail: micro-relieve y grano (main.js lo apaga en calidad baja; bisel y
// cantos quedan)
export const SURF = { detail: true };

const BEVEL_R = 0.0032;     // radio del bisel simulado en metal y polímero (m)
const BEVEL_CLOTH = 0.014;  // guantes y mangas: cajas que deben parecer tela

const VERT_DECL = /* glsl */ `
varying vec3 vObjPos;
attribute vec3 aBary;
attribute vec3 aEdgeH;
attribute vec3 aOut0;
attribute vec3 aOut1;
attribute vec3 aOut2;
varying vec3 vBary;
varying vec3 vEdgeH;
varying vec3 vOut0;
varying vec3 vOut1;
varying vec3 vOut2;
`;
// posición local en METROS: los nodos del GLB pueden llevar escala, así que se
// aplica la escala acumulada de la matriz del modelo (sin rotación ni traslación)
const VERT_SET = /* glsl */ `
vObjPos = position * vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
vBary = aBary;
vEdgeH = aEdgeH;
// direcciones «hacia la arista», en el plano de la cara, a espacio de vista
vOut0 = (modelViewMatrix * vec4(aOut0, 0.0)).xyz;
vOut1 = (modelViewMatrix * vec4(aOut1, 0.0)).xyz;
vOut2 = (modelViewMatrix * vec4(aOut2, 0.0)).xyz;
`;

const FRAG = /* glsl */ `
varying vec3 vObjPos;
varying vec3 vBary;
varying vec3 vEdgeH;
varying vec3 vOut0;
varying vec3 vOut1;
varying vec3 vOut2;
uniform float uGunKind;
float gHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float gNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(gHash(i), gHash(i + vec3(1,0,0)), f.x), mix(gHash(i + vec3(0,1,0)), gHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(gHash(i + vec3(0,0,1)), gHash(i + vec3(1,0,1)), f.x), mix(gHash(i + vec3(0,1,1)), gHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
// altura del micro-relieve por familia
float gHeight(vec3 p) {
  if (uGunKind < 0.5) return gNoise(p * vec3(900.0, 900.0, 60.0)) * 0.6 + gNoise(p * 220.0) * 0.4;   // metal cepillado a lo largo del cañón
  if (uGunKind < 1.5) return gNoise(p * 520.0) * 0.7 + gNoise(p * 140.0) * 0.3;                       // stipple
  return abs(sin(p.x * 900.0 + gNoise(p * 300.0) * 2.0)) * 0.5 + abs(sin(p.z * 900.0)) * 0.5;        // trama
}
// cercanía a una arista viva (0 lejos, 1 en el filo) y dirección del bisel.
// Distancia a la arista i = coordenada baricéntrica i · altura del triángulo
// desde el vértice i (aEdgeH = 0: esa arista no es viva)
float gEdgeTerm(float b, float h, float r) {
  if (h <= 0.0) return 0.0;
  float w = 1.0 - clamp(b * h / min(r, h * 0.4), 0.0, 1.0);
  return w * w;
}
float gEdge(out vec3 dir) {
  // la tela (guantes, mangas) se redondea mucho más: acolchado, no caja
  float r = uGunKind > 1.5 ? ${BEVEL_CLOTH.toFixed(5)} : ${BEVEL_R.toFixed(5)};
  float w0 = gEdgeTerm(vBary.x, vEdgeH.x, r);
  float w1 = gEdgeTerm(vBary.y, vEdgeH.y, r);
  float w2 = gEdgeTerm(vBary.z, vEdgeH.z, r);
  dir = vec3(0.0);
  if (w0 > 0.0) dir += normalize(vOut0) * w0;
  if (w1 > 0.0) dir += normalize(vOut1) * w1;
  if (w2 > 0.0) dir += normalize(vOut2) * w2;
  return max(w0, max(w1, w2));
}
`;

const BUMP = /* glsl */ `
{
  // bisel simulado: en el filo la normal queda a 45°, a medio camino entre
  // las dos caras, como en una arista redondeada de verdad (gDirA/gEdgeRaw
  // vienen de ALBEDO: la cercanía a las aristas se evalúa UNA vez por píxel)
  if (gEdgeRaw > 0.0) normal = normalize(normal + gDirA);
  #ifndef GUN_LOW
  if (uGunKind < 2.5) {
    float gh = gHeight(vObjPos);
    // antialiasing: si un píxel cubre más de ~3 mm el relieve se desvanece
    // (si no, el ruido por debajo del píxel chisporrotea al mover el arma)
    float gAA = clamp(1.0 - length(fwidth(vObjPos)) * 300.0, 0.0, 1.0);
    // misma formulación que perturbNormalArb de three: derivadas normalizadas,
    // así dH es directamente la inclinación por píxel
    vec2 dH = vec2(dFdx(gh), dFdy(gh)) * gAA * (uGunKind < 0.5 ? 0.25 : uGunKind < 1.5 ? 0.6 : 0.45);
    vec3 sp = -vViewPosition;
    vec3 sx = normalize(dFdx(sp)), sy = normalize(dFdy(sp));
    vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
    float det = dot(sx, r1);
    vec3 grad = sign(det) * (dH.x * r1 + dH.y * r2);
    normal = normalize(abs(det) * normal - grad);
  }
  #endif
}
`;

const ALBEDO = /* glsl */ `
vec3 gDirA;
float gEdgeRaw = gEdge(gDirA);
#ifdef GUN_LOW
// calidad baja (móvil): sin ruido ni derivadas; bisel y cantos gastados
// enteros. El relieve completo costaba más que todo el resto del arma
float gWear = 0.5;
float gEdgeWear = uGunKind < 1.5 ? gEdgeRaw * 0.55 : 0.0;
#else
float gWear = gNoise(vObjPos * 38.0) * 0.65 + gNoise(vObjPos * 9.0) * 0.35;
if (uGunKind < 2.5) diffuseColor.rgb *= 0.9 + 0.16 * gNoise(vObjPos * 70.0);
// cantos gastados: no todo el filo, a tramos (ruido), como el uso real
float gEdgeWear = (uGunKind < 1.5 && gEdgeRaw > 0.0)
  ? gEdgeRaw * smoothstep(0.3, 0.65, gNoise(vObjPos * 95.0) * 0.7 + gWear * 0.3) : 0.0;
#endif
if (uGunKind < 0.5) {
  // el pavonado salta y asoma acero claro
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.42, 0.43), gEdgeWear * 0.85);
  diffuseColor.rgb *= 1.0 + smoothstep(0.62, 0.85, gWear) * 0.3;
} else if (uGunKind < 1.5) {
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.7 + 0.05, gEdgeWear * 0.55);
}
`;

const ROUGH = /* glsl */ `
#ifndef GUN_LOW
if (uGunKind < 2.5) roughnessFactor = clamp(roughnessFactor * (0.78 + 0.45 * gWear), 0.08, 1.0);
#endif
// el canto metálico gastado está pulido por el roce
if (uGunKind < 0.5) roughnessFactor = mix(roughnessFactor, 0.22, gEdgeWear);
`;

function patch(shader, mat) {
  shader.uniforms.uGunKind = { value: mat.userData.gunKind };
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\n" + VERT_DECL)
    .replace("#include <begin_vertex>", "#include <begin_vertex>\n" + VERT_SET);
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", "#include <common>\n" + FRAG)
    .replace("#include <map_fragment>", "#include <map_fragment>\n" + ALBEDO)
    .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n" + ROUGH)
    .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n" + BUMP);
}

const _gray = new THREE.Color();
// el metal de los GLB tira a azul (y con el cielo reflejado, a azul marino):
// las armas reales van en pavonado/anodizado NEGRO neutro
function neutralize(c) {
  const l = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
  _gray.setRGB(l, l, l);
  c.lerp(_gray, 0.75).multiplyScalar(0.72);
}

// kind: forzado por quien llama; si no, se deduce del material y
// el metal del arma se neutraliza
export function applyGunSurface(mat, kind) {
  if (!mat || !mat.isMeshStandardMaterial || mat.userData.gunKind !== undefined) return;
  // cristales de miras y emisivos de punto rojo quedan lisos
  if (mat.transparent || (mat.roughness ?? 1) < 0.1) return;
  const forced = kind !== undefined;
  if (!forced) kind = mat.metalness > 0.5 ? KIND.metal : mat.roughness >= 0.8 ? KIND.cloth : KIND.polymer;
  mat.userData.gunKind = kind;
  if (kind === KIND.metal && !forced) {
    neutralize(mat.color);
    if (mat.userData.baseColor) neutralize(mat.userData.baseColor); // skins (weapons.js)
  }
  if (!SURF.detail) mat.defines = { ...(mat.defines || {}), GUN_LOW: 1 };
  mat.onBeforeCompile = (shader) => patch(shader, mat);
  mat.customProgramCacheKey = () => "gunsurface";
}

// ---------------------------------------------------------------- aristas
// Para cada triángulo: sus coordenadas baricéntricas por vértice, la altura
// desde cada vértice (distancia vértice → arista opuesta, en metros) SOLO si
// esa arista es viva, y la dirección «hacia la arista» en el plano de la cara
// (espacio de objeto). Exige geometría no indexada: cada triángulo, los suyos.
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _e = new THREE.Vector3(), _p = new THREE.Vector3(), _n = new THREE.Vector3();
const _q = new THREE.Quaternion(), _s = new THREE.Vector3();
const _inv = new THREE.Matrix4();
const COS_HARD = Math.cos(THREE.MathUtils.degToRad(30));

function bevelGeometry(src, matrixWorld) {
  const g = src.index ? src.toNonIndexed() : src.clone();
  const pos = g.attributes.position, nrm = g.attributes.normal;
  const n = pos.count, T = (n / 3) | 0;
  if (!nrm || T === 0) return null;
  // posiciones y normales de cara en MUNDO (metros reales, sin escalas)
  const P = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    _a.fromBufferAttribute(pos, i).applyMatrix4(matrixWorld);
    P[i * 3] = _a.x; P[i * 3 + 1] = _a.y; P[i * 3 + 2] = _a.z;
  }
  const FN = new Float32Array(T * 3);
  const area2 = new Float32Array(T);
  for (let t = 0; t < T; t++) {
    _a.fromArray(P, t * 9); _b.fromArray(P, t * 9 + 3); _c.fromArray(P, t * 9 + 6);
    _n.subVectors(_b, _a).cross(_e.subVectors(_c, _a));
    area2[t] = _n.length();
    if (area2[t] > 1e-12) _n.divideScalar(area2[t]);
    FN[t * 3] = _n.x; FN[t * 3 + 1] = _n.y; FN[t * 3 + 2] = _n.z;
  }
  // aristas por extremos cuantizados (0,05 mm): los GLB parten los vértices
  // por cara, así que la vecindad se reconstruye por posición
  const q = (i) => `${Math.round(P[i * 3] * 2e4)},${Math.round(P[i * 3 + 1] * 2e4)},${Math.round(P[i * 3 + 2] * 2e4)}`;
  const keys = new Array(n);
  for (let i = 0; i < n; i++) keys[i] = q(i);
  const edgeKey = (i1, i2) => (keys[i1] < keys[i2] ? keys[i1] + "|" + keys[i2] : keys[i2] + "|" + keys[i1]);
  const edges = new Map();
  for (let t = 0; t < T; t++) {
    for (let e = 0; e < 3; e++) {
      const k = edgeKey(t * 3 + (e + 1) % 3, t * 3 + (e + 2) % 3);
      let l = edges.get(k);
      if (!l) edges.set(k, (l = []));
      l.push(t * 3 + e); // triángulo t, arista e (opuesta al vértice e)
    }
  }
  const nDot = (i, j) => nrm.getX(i) * nrm.getX(j) + nrm.getY(i) * nrm.getY(j) + nrm.getZ(i) * nrm.getZ(j);
  // ¿la arista e del triángulo t es viva y convexa?
  const isHard = (t, e) => {
    if (area2[t] <= 1e-12) return false;
    const i1 = t * 3 + (e + 1) % 3, i2 = t * 3 + (e + 2) % 3;
    let hard = false;
    for (const te of edges.get(edgeKey(i1, i2))) {
      const t2 = (te / 3) | 0, e2 = te % 3;
      if (t2 === t || area2[t2] <= 1e-12) continue;
      const cosA = FN[t * 3] * FN[t2 * 3] + FN[t * 3 + 1] * FN[t2 * 3 + 1] + FN[t * 3 + 2] * FN[t2 * 3 + 2];
      if (cosA > COS_HARD) return false; // vecina casi coplanaria: diagonal de un quad
      // sombreado suave a propósito (cilindros): si las normales de vértice
      // coinciden a ambos lados, no es un filo
      const k1 = t2 * 3 + (e2 + 1) % 3, k2 = t2 * 3 + (e2 + 2) % 3;
      const j1 = keys[k1] === keys[i1] ? k1 : k2, j2 = j1 === k1 ? k2 : k1;
      if (nDot(i1, j1) > 0.995 && nDot(i2, j2) > 0.995) return false;
      // convexa: el vértice opuesto de la vecina queda por DEBAJO de esta cara
      const o = t2 * 3 + e2;
      const d = (P[o * 3] - P[i1 * 3]) * FN[t * 3] + (P[o * 3 + 1] - P[i1 * 3 + 1]) * FN[t * 3 + 1] + (P[o * 3 + 2] - P[i1 * 3 + 2]) * FN[t * 3 + 2];
      if (d < -1e-6) hard = true;
    }
    return hard;
  };
  _inv.copy(matrixWorld).invert();
  const bary = new Float32Array(n * 3), eh = new Float32Array(n * 3);
  const outs = [new Float32Array(n * 3), new Float32Array(n * 3), new Float32Array(n * 3)];
  let hardCount = 0;
  for (let t = 0; t < T; t++) {
    for (let e = 0; e < 3; e++) {
      for (let v = 0; v < 3; v++) bary[(t * 3 + v) * 3 + e] = v === e ? 1 : 0;
      if (!isHard(t, e)) continue;
      const iv = t * 3 + e, i1 = t * 3 + (e + 1) % 3, i2 = t * 3 + (e + 2) % 3;
      _a.fromArray(P, iv * 3); _b.fromArray(P, i1 * 3); _c.fromArray(P, i2 * 3);
      _e.subVectors(_c, _b);
      const len = _e.length();
      if (len < 1e-7) continue;
      hardCount++;
      const h = area2[t] / len; // altura desde el vértice e
      // perpendicular a la arista en el plano de la cara, alejándose del vértice
      _n.fromArray(FN, t * 3);
      _p.crossVectors(_e, _n).normalize();
      if (_p.dot(_a.sub(_b)) > 0) _p.negate();
      _p.transformDirection(_inv); // a espacio de objeto
      for (let v = 0; v < 3; v++) {
        const o = (t * 3 + v) * 3;
        eh[o + e] = h;
        outs[e][o] = _p.x; outs[e][o + 1] = _p.y; outs[e][o + 2] = _p.z;
      }
    }
  }
  if (!hardCount) return null;
  g.setAttribute("aBary", new THREE.BufferAttribute(bary, 3));
  g.setAttribute("aEdgeH", new THREE.BufferAttribute(eh, 3));
  g.setAttribute("aOut0", new THREE.BufferAttribute(outs[0], 3));
  g.setAttribute("aOut1", new THREE.BufferAttribute(outs[1], 3));
  g.setAttribute("aOut2", new THREE.BufferAttribute(outs[2], 3));
  return g;
}

// sustituye las geometrías de un árbol por sus versiones con aristas. Una
// geometría compartida por nodos con distinta escala se procesa una vez por
// escala (las alturas van en metros reales). filter(o) decide qué mallas.
export function bevelTree(root, filter = () => true) {
  root.updateWorldMatrix(true, true);
  const done = new Map();
  let edges = 0;
  root.traverse((o) => {
    if (!o.isMesh || !filter(o)) return;
    if (o.isSkinnedMesh || o.isInstancedMesh || !o.geometry.attributes.position) return;
    if (o.geometry.attributes.aEdgeH) return; // ya procesada
    o.matrixWorld.decompose(_s.set(0, 0, 0), _q, _e);
    const key = o.geometry.uuid + "|" + _e.x.toFixed(4) + "," + _e.y.toFixed(4) + "," + _e.z.toFixed(4);
    let g = done.get(key);
    if (g === undefined) {
      g = bevelGeometry(o.geometry, o.matrixWorld);
      // las plantillas GLB marcan su geometría como compartida (models.js)
      if (g && o.geometry.userData.glbShared) g.userData.glbShared = true;
      done.set(key, g);
    }
    if (g) { o.geometry = g; edges++; }
  });
  return edges;
}

// recorre un viewmodel y trata sus materiales (ya clonados por arma) y sus
// geometrías
export function applyGunSurfaceTree(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => applyGunSurface(m));
  });
  return bevelTree(root, (o) => (Array.isArray(o.material) ? o.material : [o.material])
    .some((m) => m.userData.gunKind !== undefined));
}

// Desgaste procedural en espacio de mundo: lo que separa una caja con textura
// de una pared que lleva años al sol. Se inyecta en MeshStandardMaterial con
// onBeforeCompile y SOLO usa la posición/normal de mundo, así que da lo mismo
// que la malla esté suelta o fusionada por batch.js (marca worldSpaceShader).
//
// Capas (cada una con su peso por material, uWeather):
//   x  variación macro del albedo (rompe la repetición de las texturas)
//   y  suciedad de arranque: banda oscura y parda en la base de los muros
//   z  chorretones verticales de lluvia/óxido en paredes
//   w  polvo sobre las caras horizontales (cornisas, tapas, techos)
// La mugre sube la rugosidad: lo sucio no brilla.
import * as THREE from "three";

const COMMON = /* glsl */ `
varying vec3 vWPos;
varying vec3 vWNrm;
uniform vec4 uWeather;
uniform vec2 uWinGrid;
float wHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float wNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x),
             mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float wFbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < WEATHER_OCTAVES; i++) { s += a * wNoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
}
`;

// la mugre sale de aquí y la usan albedo y rugosidad
const GRIME = /* glsl */ `
float wGrime = 0.0;
{
  vec3 n = normalize(vWNrm);
  float vert = 1.0 - smoothstep(0.35, 0.75, abs(n.y));
  // coordenada horizontal a lo largo de la pared (tangente en el plano XZ)
  float along = dot(vWPos.xz, vec2(-n.z, n.x));
  vec2 wallUv = vec2(along, vWPos.y);
  vec2 topUv = vWPos.xz;
  vec2 uvM = mix(topUv, wallUv, vert);
  // 1) macro: manchas grandes de tono + manchas de humedad de ~2 m
  float macro = wFbm(uvM * 0.11 + 3.7);
  diffuseColor.rgb *= mix(1.0, mix(0.7, 1.12, macro), uWeather.x);
  // (humedad y salpicaduras: fuera en calidad baja, que va justa de GPU)
  #if WEATHER_OCTAVES > 2
  float damp = smoothstep(0.5, 0.8, wNoise(uvM * 0.45 + 11.0));
  diffuseColor.rgb *= 1.0 - damp * 0.16 * uWeather.x;
  wGrime = max(wGrime, damp * 0.4 * uWeather.x);
  // 1b) salpicaduras de hollín y grasa de palmo: lo que hace que una pared
  // parezca USADA y no solo vieja (más en vertical que en el suelo)
  float spl = wNoise(uvM * 1.7 + 5.3) * 0.6 + wNoise(uvM * 4.3 + 2.1) * 0.4;
  spl = smoothstep(0.64, 0.8, spl) * mix(0.5, 1.0, vert);
  diffuseColor.rgb *= 1.0 - spl * 0.3 * uWeather.x;
  wGrime = max(wGrime, spl * 0.6 * uWeather.x);
  #endif
  // 2) arranque del muro: sube hasta 1-2.5 m con borde irregular
  float edge = 1.2 + wFbm(vec2(along * 0.35, 1.3)) * 2.0;
  float ground = pow(1.0 - smoothstep(0.0, edge, vWPos.y), 0.8) * vert;
  ground *= 0.6 + 0.4 * wNoise(wallUv * vec2(2.5, 6.0));
  wGrime = max(wGrime, ground * uWeather.y);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.42, 0.38, 0.31), ground * uWeather.y);
  // 3) chorretones: ruido muy estirado en vertical, más intenso arriba
  #if WEATHER_OCTAVES > 2
  float st = wNoise(vec2(along * 2.6, vWPos.y * 0.06));
  st = smoothstep(0.58, 0.95, st) * (0.5 + 0.5 * wNoise(vec2(along * 9.0, vWPos.y * 0.4)));
  wGrime = max(wGrime, st * uWeather.z * vert);
  diffuseColor.rgb *= 1.0 - st * uWeather.z * vert * 0.4;
  #endif
  // 3b) fachadas: la lluvia lava el polvo del alféizar y lo deja caer en
  // chorretones bajo CADA ventana. La rejilla de ventanas de la textura llega
  // en uWinGrid (columnas, filas por tesela); el lienzo pinta la ventana entre
  // el 22 % y el 72 % de cada celda y el alféizar justo debajo
  #if defined(WEATHER_WINDOWS) && defined(USE_MAP)
  {
    vec2 cell = vec2(vMapUv.x * uWinGrid.x, (1.0 - vMapUv.y) * uWinGrid.y);
    vec2 cf = fract(cell);
    float d = cf.y > 0.75 ? cf.y - 0.75 : (cf.y < 0.2 ? cf.y + 0.25 : -1.0);
    if (d >= 0.0) {
      vec2 owner = floor(cell) - vec2(0.0, cf.y < 0.2 ? 1.0 : 0.0);
      float inX = smoothstep(0.16, 0.24, cf.x) * (1.0 - smoothstep(0.76, 0.84, cf.x));
      float col = smoothstep(0.42, 0.85, wNoise(vec2(cf.x * 24.0 + d * 4.0, owner.x * 7.1 + owner.y * 3.3)));
      float fall = pow(max(0.0, 1.0 - d / 0.45), 1.4) * (0.35 + 0.65 * wHash(owner + 0.37));
      float win = col * fall * inX * vert * uWeather.z;
      wGrime = max(wGrime, win);
      diffuseColor.rgb *= 1.0 - win * 0.6;
    }
  }
  #endif
  // 4) polvo arriba: velo claro y desaturado sobre lo horizontal que mira al cielo
  float top = smoothstep(0.6, 0.95, n.y) * uWeather.w * (0.55 + 0.45 * wFbm(topUv * 0.7));
  float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(lum) * vec3(1.08, 1.0, 0.86) + 0.04, top * 0.6);
  wGrime = max(wGrime, top * 0.5);
}
`;

function patch(shader, mat) {
  shader.uniforms.uWeather = { value: mat.userData.weather };
  shader.uniforms.uWinGrid = { value: mat.userData.winGrid };
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;")
    .replace("#include <project_vertex>", `#include <project_vertex>
      {
        vec4 wp = vec4(transformed, 1.0);
        vec3 wn = objectNormal;
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          wn = mat3(instanceMatrix) * wn;
        #endif
        vWPos = (modelMatrix * wp).xyz;
        vWNrm = mat3(modelMatrix) * wn;
      }`);
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", "#include <common>\n" + COMMON)
    .replace("#include <map_fragment>", "#include <map_fragment>\n" + GRIME)
    .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = min(1.0, roughnessFactor + wGrime * 0.25);");
}

// pesos por tipo de superficie: [macro, arranque, chorretones, polvo]
export const WEATHER = {
  facade:   [0.9, 0.85, 0.7, 0.5],
  trim:     [0.6, 0.5, 0.5, 0.8],
  concrete: [0.7, 0.6, 0.35, 0.6],
  sidewalk: [0.6, 0.0, 0.0, 0.0],
  road:     [0.55, 0.0, 0.0, 0.0],
  ground:   [0.8, 0.0, 0.0, 0.0],
  prop:     [0.5, 0.7, 0.25, 0.7],
  metal:    [0.45, 0.6, 0.45, 0.55],
};

// octavas según calidad: el móvil se queda con macro + arranque baratos
let OCTAVES = 3;
export function setWeatherQuality(q) { OCTAVES = q.name === "low" ? 2 : 3; }

export function applyWeathering(mat, kind) {
  if (!mat || mat.userData.weather) return mat;
  const w = WEATHER[kind] || WEATHER.prop;
  mat.userData.weather = new THREE.Vector4(...w);
  mat.userData.worldSpaceShader = true; // batch.js: seguro de fusionar
  mat.defines = { ...(mat.defines || {}), WEATHER_OCTAVES: OCTAVES };
  // fachada con ventanas: chorretones bajo los alféizares (userData.grid)
  const grid = mat.userData.grid;
  mat.userData.winGrid = new THREE.Vector2(grid ? grid.cols : 1, grid ? grid.rows : 1);
  if (grid && mat.map) mat.defines.WEATHER_WINDOWS = 1;
  mat.onBeforeCompile = (shader) => patch(shader, mat);
  // un programa por combinación de defines; el código inyectado es el mismo
  mat.customProgramCacheKey = () => "weather" + OCTAVES;
  return mat;
}

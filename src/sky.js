// Cielo procedural: gradiente atmosférico, sol con disco, nubes FBM con deriva
import * as THREE from "three";

export const SUN_DIR = new THREE.Vector3(0.42, 0.5, 0.35).normalize();

const skyVert = `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const skyFrag = `
uniform vec3 uSunDir;
uniform float uTime;
uniform float uClouds;
varying vec3 vDir;

float hash(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i), b = hash(i + vec2(1,0)), c = hash(i + vec2(0,1)), d = hash(i + vec2(1,1));
  return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.55;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = rot * p * 2.03 + 17.0;
    a *= 0.52;
  }
  return v;
}

void main() {
  vec3 dir = normalize(vDir);
  float h = clamp(dir.y, -1.0, 1.0);

  // gradiente atmosférico
  vec3 zenith  = vec3(0.16, 0.36, 0.72);
  vec3 midSky  = vec3(0.55, 0.72, 0.88);
  vec3 horizon = vec3(0.86, 0.83, 0.72);
  vec3 col = h > 0.0
    ? mix(midSky, zenith, pow(h, 0.55))
    : mix(midSky, horizon, pow(min(1.0, -h * 3.0), 0.7));

  // halo cálido alrededor del sol
  float sunDot = max(dot(dir, uSunDir), 0.0);
  col += vec3(1.0, 0.72, 0.42) * pow(sunDot, 6.0) * 0.16;
  col += vec3(1.0, 0.86, 0.6)  * pow(sunDot, 48.0) * 0.35;

  // disco solar
  float disk = smoothstep(0.99965, 0.99995, sunDot);
  col += vec3(14.0, 12.0, 9.0) * disk;

  // nubes: proyección plano-círculo con FBM y deriva
  if (h > 0.015) {
    vec2 uv = dir.xz / (dir.y + 0.12) * 1.4;
    vec2 wind = vec2(uTime * 0.006, uTime * 0.0023);
    float base = fbm(uv * 1.1 + wind);
    float detail = fbm(uv * 3.1 - wind * 1.7);
    float clouds = smoothstep(0.52, 0.78, base * 0.72 + detail * 0.38) * uClouds;
    // desvanecer hacia el horizonte
    clouds *= smoothstep(0.015, 0.16, h);
    // sombreado: el borde hacia el sol es brillante
    float shade = fbm((uv + uSunDir.xz * 0.06) * 1.1 + wind);
    vec3 cloudCol = mix(vec3(0.72, 0.74, 0.78), vec3(1.05, 1.0, 0.94), clamp((base - shade) * 3.0 + 0.55, 0.0, 1.0));
    // iluminación del sol en los flancos
    cloudCol += vec3(1.0, 0.8, 0.55) * pow(sunDot, 10.0) * 0.4;
    col = mix(col, cloudCol, clouds * 0.88);
  }

  // leve grano dithering para banding
  col += (hash(dir.xz * 913.0 + dir.y) - 0.5) * 0.004;

  gl_FragColor = vec4(col, 1.0);
}`;

export function createSky(scene, renderer, { clouds = 1.0 } = {}) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: SUN_DIR.clone() },
      uTime: { value: 0 },
      uClouds: { value: clouds },
    },
    vertexShader: skyVert,
    fragmentShader: skyFrag,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), mat);
  sky.frustumCulled = false;
  scene.add(sky);

  return {
    mesh: sky,
    material: mat,
    update(dt) { mat.uniforms.uTime.value += dt; },
  };
}

// Genera la textura de entorno PBR a partir del propio cielo (reflejos coherentes)
export function buildSkyEnvironment(renderer, clouds = 1.0) {
  const envScene = new THREE.Scene();
  const envSky = createSky(envScene, renderer, { clouds });
  envSky.material.uniforms.uTime.value = 40; // nubes "desarrolladas"
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, 0.02);
  pmrem.dispose();
  envSky.mesh.geometry.dispose();
  envSky.material.dispose();
  return rt.texture;
}
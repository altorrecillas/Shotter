// Modelos 3D del juego (GLB creados con Blender: tools_blender_models.py).
// Se precargan al inicio; si un GLB falta, el juego usa la geometría
// procedural de respaldo sin ningún error visible.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

// "sniper" se queda fuera a propósito: su mira se ajustó al respaldo
// procedural y el GLB tapa el encuadre al apuntar.
const NAMES = ["rifle", "shotgun", "smg", "lmg", "grenade", "ammo", "medkit", "soldier"];
const templates = {}; // nombre -> THREE.Group plantilla
export const models = { loaded: 0, total: NAMES.length };

export function preloadModels() {
  const loader = new GLTFLoader();
  return Promise.all(NAMES.map((name) => new Promise((resolve) => {
    loader.load(`./assets/${name}.glb`,
      (gltf) => {
        const root = gltf.scene;
        root.traverse((o) => {
          if (o.isMesh) {
            o.castShadow = false;
            o.receiveShadow = false;
            o.frustumCulled = false;
            // marca para que los dispose() individuales no toque la geometría
            // compartida entre clones
            o.geometry.userData.glbShared = true;
          }
        });
        templates[name] = root;
        models.loaded++;
        resolve();
      },
      undefined,
      () => resolve() // fallo silencioso: se mantiene el respaldo procedural
    );
  }))).then(() => models);
}

export function hasModel(name) { return !!templates[name]; }
// la plantilla en sí (para procesar su geometría UNA vez para todos los clones)
export function templateOf(name) { return templates[name] || null; }

// Copia lista para insertar en la escena (comparte geometría y materiales).
export function cloneModel(name, scale = 1) {
  const t = templates[name];
  if (!t) return null;
  const c = t.clone(true);
  c.scale.setScalar(scale);
  return c;
}
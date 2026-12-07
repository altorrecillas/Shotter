// Jugador: movimiento, colisiones, cámara, vida
import * as THREE from "three";
import { resolveCollision } from "./world.js";
import { sfx } from "./audio.js";
import { resolveDifficulty, settings } from "./settings.js";

const EYE_STAND = 1.62;
const EYE_CROUCH = 1.05;
const RADIUS = 0.42;
const SPEED_WALK = 5.2;
const SPEED_SPRINT = 8.2;
const SPEED_ADS = 2.6;
const SPEED_CROUCH = 2.4;
const ACCEL = 42;
const FRICTION = 11;
const GRAVITY = 22;
const JUMP_V = 7.4;

export class Player {
  constructor(camera, world) {
    this.camera = camera;
    this.world = world;
    this.pos = new THREE.Vector3(0, 0, 0);   // pies
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = 0;
    this.onGround = true;
    this.groundY = 0;
    this.crouch = false;
    this.sprint = false;
    this.ads = false;
    this.eye = EYE_STAND;
    this.health = 100;
    this.maxHealth = 100;
    this.alive = true;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.shake = 0;
    this.stepTimer = 0;
    this.bobPhase = 0;
    this.deathTimer = 0;
    this.roll = 0;
  }

  reset(spawn) {
    this.pos.copy(spawn);
    this.vel.set(0, 0, 0);
    this.yaw = Math.atan2(-spawn.x, -spawn.z);
    this.pitch = 0;
    this.health = this.maxHealth;
    this.alive = true;
    this.crouch = false;
    this.onGround = true;
    this.groundY = 0;
    this.recoilPitch = this.recoilYaw = 0;
    this.deathTimer = 0;
    this.hurtT = 99;
    this.roll = 0;
    // nada de sacudida, cabeceo ni latidos heredados de la partida anterior
    this.shake = 0;
    this.bobPhase = 0;
    this.landDip = 0;
    this.sprint = false;
    this.ads = false;
    if (this.stepTimer !== undefined) this.stepTimer = 0;
    if (this.heartT !== undefined) this.heartT = 0;
    this.camera.rotation.set(0, 0, 0);
  }

  look(dx, dy, sensMult, invertY) {
    const s = 0.0022 * sensMult;
    this.yaw -= dx * s;
    this.pitch -= dy * s * (invertY ? -1 : 1);
    this.pitch = Math.max(-Math.PI / 2 + 0.05, Math.min(Math.PI / 2 - 0.05, this.pitch));
  }

  addRecoil(p, y) {
    this.recoilPitch += p;
    this.recoilYaw += y;
  }

  damage(amount) {
    if (!this.alive) return false;
    this.health -= amount;
    this.hurtT = 0; // reinicia la regeneración
    this.shake = Math.min(1, this.shake + amount * 0.03);
    sfx.hurt();
    if (this.health <= 0) {
      this.health = 0;
      this.alive = false;
      return true; // murió
    }
    return false;
  }

  update(dt, input) {
    // --- regeneración estilo arcade: pasados unos segundos sin daño (según dificultad) ---
    const D = resolveDifficulty();
    this.hurtT = (this.hurtT ?? 99) + dt;
    if (this.alive && this.hurtT > D.regenDelay && this.health < this.maxHealth) {
      this.health = Math.min(this.maxHealth, this.health + D.regenRate * dt);
    }
    // --- orientación con recoil que se recupera ---
    this.recoilPitch *= Math.pow(0.001, dt);
    this.recoilYaw *= Math.pow(0.001, dt);
    if (Math.abs(this.recoilPitch) < 0.0005) this.recoilPitch = 0;
    if (Math.abs(this.recoilYaw) < 0.0005) this.recoilYaw = 0;

    // sacudida por daño
    this.shake = Math.max(0, this.shake - dt * 2.2);

    // latido doble con vida baja (urgencia sonora)
    if (this.alive && this.health > 0 && this.health <= 35) {
      this.heartT = (this.heartT ?? 0) + dt;
      if (this.heartT >= 1.05) {
        this.heartT = 0;
        sfx.heartbeat();
      }
    } else this.heartT = 0;

    if (!this.alive) {
      // cámara de muerte: se inclina al suelo
      this.deathTimer = Math.min(1, this.deathTimer + dt * 1.6);
      const e = 1 - Math.pow(1 - this.deathTimer, 3);
      this.eye = THREE.MathUtils.lerp(EYE_STAND, 0.25, e);
      this.camera.rotation.set(this.pitch + this.recoilPitch, this.yaw + this.recoilYaw, e * 1.15, "YXZ");
      this.camera.position.set(this.pos.x, this.pos.y + this.eye, this.pos.z);
      return;
    }

    // --- agacharse ---
    this.crouch = input.crouch;
    const targetEye = this.crouch ? EYE_CROUCH : EYE_STAND;
    this.eye += (targetEye - this.eye) * Math.min(1, dt * 12);

    // --- velocidad deseada ---
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    // input.moveX: derecha+, moveY: adelante+
    let wx = input.moveX * cos - input.moveY * sin;
    let wz = -input.moveX * sin - input.moveY * cos;
    const wl = Math.hypot(wx, wz);
    if (wl > 1) { wx /= wl; wz /= wl; }

    let speed = SPEED_WALK;
    this.sprint = input.sprint && !this.ads && !this.crouch && input.moveY > 0.5;
    if (this.ads) speed = SPEED_ADS;
    else if (this.crouch) speed = SPEED_CROUCH;
    else if (this.sprint) speed = SPEED_SPRINT;
    if (!this.onGround) speed *= 0.85;

    const targetVX = wx * speed, targetVZ = wz * speed;
    const moving = wl > 0.05;
    const rate = moving ? ACCEL : FRICTION;
    this.vel.x += THREE.MathUtils.clamp(targetVX - this.vel.x, -rate * dt, rate * dt);
    this.vel.z += THREE.MathUtils.clamp(targetVZ - this.vel.z, -rate * dt, rate * dt);

    // --- salto / gravedad ---
    if (input.jump && this.onGround) {
      this.vel.y = JUMP_V;
      this.onGround = false;
      sfx.jump();
    }
    input.jump = false; // consumo de flanco
    this.vel.y -= GRAVITY * dt;

    // --- integración ---
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.pos.y += this.vel.y * dt;

    // --- límites del mapa ---
    const L = this.world.limit;
    this.pos.x = THREE.MathUtils.clamp(this.pos.x, -L, L);
    this.pos.z = THREE.MathUtils.clamp(this.pos.z, -L, L);

    // --- colisiones ---
    const standTop = resolveCollision(this.pos, RADIUS, this.pos.y, this.world.colliders);
    const groundLevel = standTop ?? 0;

    if (this.pos.y <= groundLevel + 0.001 && this.vel.y <= 0) {
      if (!this.onGround && this.vel.y < -6) sfx.land();
      // cabeceo de cámara al aterrizar fuerte (una caída grande hunde la vista)
      if (!this.onGround && this.vel.y < -5) {
        this.landDip = Math.min(0.16, (-this.vel.y - 5) * 0.014 + 0.04);
        this.shake = Math.min(1, this.shake + Math.min(0.35, (-this.vel.y - 5) * 0.03));
      }
      this.pos.y = groundLevel;
      this.vel.y = 0;
      this.onGround = true;
      this.groundY = groundLevel;
    } else {
      this.onGround = false;
    }
    this.landDip = (this.landDip ?? 0) * Math.pow(0.002, dt); // recupera rápido

    // --- pasos y cabeceo ---
    const hspeed = Math.hypot(this.vel.x, this.vel.z);
    if (this.onGround && hspeed > 1.5) {
      this.bobPhase += dt * hspeed * 1.35;
      this.stepTimer -= dt * hspeed;
      if (this.stepTimer <= 0) {
        this.stepTimer = this.sprint ? 2.5 : this.crouch ? 4.0 : 3.1;
        sfx.step(this.sprint ? 1 : this.crouch ? 0.4 : 0.7, this.surface || "road");
        if (this.onStep) this.onStep(this.pos, this.sprint);
      }
    } else {
      this.bobPhase += dt * 0.6;
    }

    // --- cámara ---
    const bobAmp = this.onGround ? Math.min(1, hspeed / SPEED_WALK) * (this.ads ? 0.25 : 1) * (this.sprint ? 1.6 : 1) : 0;
    const bobY = Math.sin(this.bobPhase * 2) * 0.035 * bobAmp;
    const bobX = Math.cos(this.bobPhase) * 0.02 * bobAmp;
    // la sacudida respeta el ajuste de accesibilidad (0-100 %)
    const shK = (settings.shake ?? 100) / 100;
    const shX = (Math.random() - 0.5) * this.shake * 0.06 * shK;
    const shY = (Math.random() - 0.5) * this.shake * 0.06 * shK;

    // inclinación al strafe (roll lateral estilo shooter)
    const lateral = this.vel.x * Math.cos(this.yaw) + this.vel.z * Math.sin(this.yaw);
    this.roll += ((-lateral * 0.006) - this.roll) * Math.min(1, dt * 8);

    this.camera.rotation.set(
      this.pitch + this.recoilPitch + shY,
      this.yaw + this.recoilYaw + shX,
      Math.cos(this.bobPhase) * 0.004 * bobAmp + this.roll,
      "YXZ"
    );
    this.camera.position.set(this.pos.x + bobX * Math.cos(this.yaw), this.pos.y + this.eye + bobY - (this.landDip ?? 0), this.pos.z - bobX * Math.sin(this.yaw));
  }

  // Dirección forward con la cámara (para disparos)
  getForward(out = new THREE.Vector3()) {
    this.camera.getWorldDirection(out);
    return out;
  }

  getEyePos(out = new THREE.Vector3()) {
    return out.set(this.camera.position.x, this.camera.position.y, this.camera.position.z);
  }
}
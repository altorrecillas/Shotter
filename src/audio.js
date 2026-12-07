// Audio procedural con WebAudio (sin archivos externos)
import { settings } from "./settings.js";

let ctx = null;
let master = null;
let noiseBuf = null;
let ambient = null;

function ensure() {
  if (ctx) return true;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = settings.vol / 100;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 6;
    master.connect(comp); comp.connect(ctx.destination);
    // buffer de ruido reutilizable (2 s)
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return true;
  } catch { return false; }
}

export function resumeAudio() {
  if (!ensure()) return;
  if (ctx.state === "suspended") ctx.resume();
}

export function setVolume(v) {
  settings.vol = v;
  if (master) master.gain.value = v / 100;
}

function noise(dur, { gain = 0.5, freq = 2000, type = "lowpass", q = 0.7, decay = null, attack = 0.001 } = {}) {
  if (!ensure()) return;
  const t = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + (decay ?? dur));
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t, Math.random() * 1.5);
  src.stop(t + dur + 0.05);
}

function tone(freq, dur, { gain = 0.3, type = "sine", slide = null, attack = 0.002 } = {}) {
  if (!ensure()) return;
  const t = ctx.currentTime;
  const o = ctx.createOscillator();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + dur + 0.05);
}

export const sfx = {
  shot() {
    noise(0.22, { gain: 0.9, freq: 900, decay: 0.16 });
    noise(0.06, { gain: 0.5, freq: 5200, type: "highpass" });
    tone(160, 0.09, { gain: 0.5, type: "triangle", slide: 60 });
  },
  shotgun() {
    noise(0.42, { gain: 1.0, freq: 500, decay: 0.34 });
    noise(0.09, { gain: 0.6, freq: 3200, type: "highpass" });
    tone(90, 0.22, { gain: 0.7, type: "triangle", slide: 38 });
  },
  // ametralladora: tronido más grave y con cola metálica del feeding
  mgshot() {
    noise(0.26, { gain: 0.95, freq: 620, decay: 0.2 });
    noise(0.05, { gain: 0.45, freq: 4200, type: "highpass" });
    tone(110, 0.12, { gain: 0.6, type: "triangle", slide: 45 });
    tone(2400, 0.03, { gain: 0.08, type: "square", slide: 1500 }); // chasquido del carrusel
  },
  // jet sobre el barrio: ruido con ataque lento + doppler (sube y se aleja)
  jet(dur = 3) {
    noise(dur, { gain: 0.5, freq: 900, decay: dur * 0.9, attack: dur * 0.35 });
    tone(1150, dur * 0.45, { gain: 0.10, type: "sawtooth", slide: 320 });
    setTimeout(() => tone(420, dur * 0.5, { gain: 0.09, type: "sawtooth", slide: 1400 }), dur * 480);
  },
  // pasos del enemigo: pisada grave con botas, a distancia (0..1 de ganancia)
  enemyStep(vol = 0.3) {
    if (vol <= 0.01) return;
    noise(0.06, { gain: 0.12 * vol, freq: 240 + Math.random() * 90, decay: 0.05 });
    noise(0.035, { gain: 0.05 * vol, freq: 1300 + Math.random() * 500, type: "bandpass", q: 1.2, decay: 0.03 });
  },
  // pasas del perro: uñas de quitina contra el asfalto (rasguño doble y rápido)
  dogStep(vol = 0.3) {
    if (vol <= 0.01) return;
    noise(0.04, { gain: 0.11 * vol, freq: 1900 + Math.random() * 700, type: "bandpass", q: 2.2, decay: 0.035 });
    setTimeout(() => noise(0.03, { gain: 0.06 * vol, freq: 2400 + Math.random() * 600, type: "bandpass", q: 2.5, decay: 0.025 }), 40 + Math.random() * 30);
  },
  // batido de alas de paloma: tres aletazos de ruido corto
  flap(vol = 0.4) {
    if (vol <= 0.02) return;
    for (let i = 0; i < 3; i++) {
      setTimeout(() => noise(0.04, { gain: 0.07 * vol, freq: 500 + Math.random() * 250, decay: 0.04 }), i * 95);
    }
  },
  // maullido del gato del barrio: garrotillo breve con dos registros
  catMeow(vol = 0.5) {
    if (vol <= 0.02) return;
    const g = 0.12 * vol;
    tone(620, 0.16, { gain: g, type: "sawtooth", slide: 880 });
    setTimeout(() => tone(840, 0.22, { gain: g * 0.8, type: "sawtooth", slide: 420 }), 140);
  },
  // gruñido al recibir un impacto (esfuerzo breve y grave)
  grunt() {
    tone(140 + Math.random() * 40, 0.12, { gain: 0.16, type: "sawtooth", slide: 90 });
    noise(0.08, { gain: 0.08, freq: 700, decay: 0.07 });
  },
  // grito de caída: sílaba grave que se quiebra y se apaga
  deathCry() {
    const f = 200 + Math.random() * 60;
    tone(f, 0.16, { gain: 0.2, type: "sawtooth", slide: f * 1.5, attack: 0.02 });
    tone(f * 1.4, 0.4, { gain: 0.16, type: "sawtooth", slide: f * 0.5, attack: 0.04 });
    noise(0.3, { gain: 0.06, freq: 500, decay: 0.28, attack: 0.08 });
  },
  // disparo del francotirador: chasquido seco y grave, con cola metálica
  sniper() {
    noise(0.3, { gain: 1.0, freq: 700, decay: 0.24, attack: 0.002 });
    noise(0.07, { gain: 0.6, freq: 6000, type: "highpass" });
    tone(120, 0.3, { gain: 0.8, type: "triangle", slide: 30 });
    // el cerrojo se manipula tras el disparo
    setTimeout(() => { noise(0.05, { gain: 0.2, freq: 2500, type: "bandpass", q: 2, decay: 0.04 }); }, 380);
    setTimeout(() => { noise(0.05, { gain: 0.22, freq: 1800, type: "bandpass", q: 2, decay: 0.05 }); }, 560);
  },
  boom(dist = 0) {
    const v = Math.max(0.15, 1 - dist * 0.02);
    noise(1.1, { gain: 1.1 * v, freq: 300, decay: 0.9, attack: 0.004 });
    noise(0.15, { gain: 0.8 * v, freq: 4000, type: "highpass" });
    tone(60, 0.7, { gain: 0.9 * v, type: "sine", slide: 24 });
  },
  pickup() { tone(880, 0.08, { gain: 0.2, type: "triangle", slide: 1320 }); tone(1320, 0.1, { gain: 0.15, slide: 1760 }); },
  // alarma de coche aparcado: bip bip grave que despierta al barrio
  carAlarm(dist = 5) {
    if (!ensure()) return;
    const g = Math.max(0.05, 0.4 - dist * 0.03);
    for (let i = 0; i < 6; i++) {
      setTimeout(() => {
        tone(880, 0.09, { gain: g, type: "square" });
        tone(660, 0.09, { gain: g * 0.8, type: "square" });
      }, i * 260);
    }
  },
  // escopeta enemiga: tronido grave con cola (el abanico suena junto)
  enemyBoom(dist) {
    if (!ensure()) return;
    const v = Math.max(0.08, 0.7 - dist * 0.008);
    noise(0.16, { gain: v * 0.5, freq: 300 + Math.max(0, 600 - dist * 20), decay: 0.16 });
    tone(150, 0.12, { gain: v * 0.3, type: "triangle", slide: 70 });
  },
  enemyShot(dist, pan = 0) {
    if (!ensure()) return;
    const v = Math.max(0.05, 0.55 - dist * 0.006);
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = Math.max(400, 2400 - dist * 30); // lejanía = más grave
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    let out = g;
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p); p.connect(master);
    } else {
      g.connect(master);
    }
    src.connect(f); f.connect(g);
    src.start(t, Math.random() * 1.5);
    src.stop(t + 0.3);
    tone(110, 0.08, { gain: v * 0.6, type: "triangle", slide: 50 });
  },
  hit() { tone(1250, 0.05, { gain: 0.28, type: "square", slide: 900 }); },
  // la bala pasa rozando: silbido agudo que barre hacia abajo, con panorámica
  whiz(pan = 0) {
    if (!ensure()) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass"; f.Q.value = 6;
    f.frequency.setValueAtTime(3800, t);
    f.frequency.exponentialRampToValueAtTime(700, t + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    src.connect(f); f.connect(g);
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p); p.connect(master);
    } else g.connect(master);
    src.start(t, Math.random() * 1.5);
    src.stop(t + 0.3);
  },
  headshot() { tone(1600, 0.06, { gain: 0.32, type: "square", slide: 500 }); tone(2400, 0.08, { gain: 0.2, slide: 1200 }); },
  kill() { tone(700, 0.1, { gain: 0.3, type: "triangle", slide: 1400 }); tone(1050, 0.14, { gain: 0.22, slide: 2100 }); },
  impact(dist) { noise(0.08, { gain: Math.min(0.35, 0.3 - dist * 0.004), freq: 1400, decay: 0.06 }); },
  // impacto de bala del jugador según la superficie (se apaga con la distancia)
  surfaceHit(kind, dist) {
    const k = Math.max(0, 1 - dist / 55);
    if (k <= 0.02) return;
    switch (kind) {
      case "metal":
        tone(2300 + Math.random() * 900, 0.12, { gain: 0.1 * k, type: "triangle", slide: 1400 });
        noise(0.04, { gain: 0.16 * k, freq: 4200, type: "highpass" });
        // a veces la bala rebota y silba
        if (Math.random() < 0.3) tone(3400 + Math.random() * 900, 0.3, { gain: 0.05 * k, slide: 800 });
        break;
      case "glass":
        tone(3800 + Math.random() * 800, 0.08, { gain: 0.07 * k, type: "triangle", slide: 2600 });
        noise(0.07, { gain: 0.14 * k, freq: 5200, type: "highpass" });
        break;
      case "wood":
        noise(0.06, { gain: 0.24 * k, freq: 850, type: "bandpass", q: 1.3, decay: 0.05 });
        tone(210, 0.05, { gain: 0.08 * k, type: "triangle", slide: 120 });
        break;
      case "dirt":
      case "soft":
        noise(0.09, { gain: 0.16 * k, freq: 480, decay: 0.08 });
        break;
      default:
        noise(0.05, { gain: 0.17 * k, freq: 2500, type: "bandpass", q: 0.9, decay: 0.045 });
    }
  },
  reloadStart() { noise(0.05, { gain: 0.3, freq: 3000, type: "highpass" }); tone(500, 0.05, { gain: 0.15, type: "square" }); },
  // recarga de ametralladora: Metal pesado de caja y carrusel
  mgReloadStart() { noise(0.08, { gain: 0.32, freq: 1800, type: "highpass" }); tone(300, 0.09, { gain: 0.2, type: "square", slide: 160 }); },
  mgReloadDone() {
    noise(0.07, { gain: 0.4, freq: 1500, type: "highpass" });
    tone(420, 0.07, { gain: 0.25, type: "square", slide: 220 });
    setTimeout(() => tone(650, 0.05, { gain: 0.2, type: "square", slide: 900 }), 120); // el cerrojo entra
  },
  // recarga enemiga lejana: dos chasquidos metálicos que se apagan con distancia
  enemyReload(dist = 10) {
    const g = Math.max(0, 1 - dist / 30) * 0.5;
    if (g <= 0.02) return;
    noise(0.04, { gain: 0.14 * g, freq: 2600, type: "highpass", decay: 0.04 });
    setTimeout(() => {
      noise(0.03, { gain: 0.08 * g, freq: 3400, type: "highpass", decay: 0.03 });
      tone(700, 0.04, { gain: 0.05 * g, type: "square", slide: 1100 });
    }, 240);
  },
  reloadDone() { noise(0.06, { gain: 0.35, freq: 2200, type: "highpass" }); tone(800, 0.06, { gain: 0.2, type: "square", slide: 1200 }); },
  magDrop() { noise(0.03, { gain: 0.18, freq: 4200, type: "highpass" }); tone(2600, 0.03, { gain: 0.08, type: "triangle", slide: 1800 }); },
  empty() { tone(2000, 0.04, { gain: 0.22, type: "square", slide: 1400 }); },
  hurt() { noise(0.25, { gain: 0.5, freq: 500, decay: 0.2 }); tone(90, 0.25, { gain: 0.4, slide: 45 }); },

  // pasos sobre asfalto/tierra: chapoteo corto con un poco de grava
  jump() { noise(0.08, { gain: 0.12, freq: 800 }); },
  land() { noise(0.12, { gain: 0.25, freq: 400, decay: 0.1 }); },
  bodyFall(dist) {
    const v = Math.min(0.4, 0.34 - dist * 0.004);
    if (v <= 0.02) return;
    noise(0.14, { gain: v * 0.8, freq: 300, decay: 0.12 });
    tone(75, 0.16, { gain: v, type: "triangle", slide: 42 });
  },
  swing() { noise(0.16, { gain: 0.22, freq: 900, decay: 0.14 }); tone(300, 0.1, { gain: 0.06, type: "sine", slide: 700 }); },
  // casquillo de latón al tintinear contra el suelo (dos chasqueos)
  shellTink() {
    noise(0.03, { gain: 0.10, freq: 4200, decay: 0.03 });
    tone(2600 + Math.random() * 700, 0.05, { gain: 0.05, type: "sine", slide: 1900 });
    setTimeout(() => noise(0.02, { gain: 0.05, freq: 3600, decay: 0.02 }), 55 + Math.random() * 40);
  },
  knifeHit() { noise(0.07, { gain: 0.4, freq: 1600, decay: 0.06 }); tone(180, 0.1, { gain: 0.25, type: "triangle", slide: 70 }); },
  // pasos: el asfalto chapotea metálico; la tierra, crujido grave y suave
  step(vol = 0.6, surf = "road") {
    noise(0.07, { gain: 0.16 * vol, freq: 300 + Math.random() * 140, decay: 0.06 });
    if (surf === "road") {
      noise(0.045, { gain: 0.07 * vol, freq: 1600 + Math.random() * 900, type: "bandpass", q: 1.4, decay: 0.035 });
    } else {
      noise(0.06, { gain: 0.10 * vol, freq: 850 + Math.random() * 450, type: "bandpass", q: 0.9, decay: 0.05 });
    }
  },

  // latido doble cuando la vida está baja
  heartbeat() {
    tone(52, 0.10, { gain: 0.30, slide: 40 });
    setTimeout(() => tone(48, 0.09, { gain: 0.22, slide: 38 }), 140);
  },
  wave() { tone(440, 0.5, { gain: 0.25, type: "sawtooth", slide: 440 }); tone(554, 0.5, { gain: 0.2, slide: 554 }); tone(659, 0.7, { gain: 0.22, slide: 659 }); },
  rankup() {
    // arpegio ascendente brillante para subir de rango
    tone(523, 0.12, { gain: 0.22, type: "triangle" });
    setTimeout(() => tone(659, 0.12, { gain: 0.22, type: "triangle" }), 110);
    setTimeout(() => tone(784, 0.14, { gain: 0.24, type: "triangle" }), 220);
    setTimeout(() => tone(1047, 0.3, { gain: 0.26, type: "triangle", slide: 1047 }), 330);
  },
  click() { tone(900, 0.04, { gain: 0.15, type: "square", slide: 700 }); },
  gameover() { tone(300, 1.2, { gain: 0.3, type: "sawtooth", slide: 60 }); },
  bossroar() {
    // rugido grave del COLOSUS: sierra descendente + golpe de aire
    tone(82, 0.9, { gain: 0.5, type: "sawtooth", slide: 46 });
    noise(0.6, { gain: 0.3, freq: 260, decay: 0.45 });
    setTimeout(() => tone(58, 0.8, { gain: 0.45, type: "sawtooth", slide: 40 }), 280);
  },
  // gruñido bajo del perro al entrar (sierra grave con temblor)
  dog() {
    tone(150, 0.4, { gain: 0.22, type: "sawtooth", slide: 85 });
    noise(0.35, { gain: 0.12, freq: 450, decay: 0.3 });
  },
  // el perro cae: gemido corto que se apaga (final de la carga)
  dogDeath() {
    tone(220, 0.35, { gain: 0.2, type: "sawtooth", slide: 90, attack: 0.05 });
    noise(0.2, { gain: 0.1, freq: 600, decay: 0.2 });
  },
  // grito de contacto: voz más aguda y corta al descubrir al jugador
  spotShout() {
    tone(300, 0.14, { gain: 0.14, type: "sawtooth", slide: 380, attack: 0.02 });
    tone(450, 0.1, { gain: 0.08, type: "square", slide: 520, attack: 0.02 });
  },
  // grito de acometida del escopetero (voz grave rasgada, sin letra)
  pushShout() {
    tone(190, 0.28, { gain: 0.22, type: "sawtooth", slide: 120, attack: 0.03 });
    tone(285, 0.22, { gain: 0.12, type: "square", slide: 160, attack: 0.03 });
    noise(0.12, { gain: 0.08, freq: 900, decay: 0.12 });
  },
  // mordisco: chapoteo seco de mandíbula + golpe grave
  dogBite() {
    noise(0.07, { gain: 0.5, freq: 1100, decay: 0.06 });
    tone(300, 0.09, { gain: 0.32, type: "square", slide: 130 });
    tone(70, 0.14, { gain: 0.3, type: "triangle", slide: 45 });
  },
  // aullido de manada: sube y cae, con un segundo lobo respondiendo lejos
  dogHowl() {
    const howl = (delay, f0, gain) => {
      setTimeout(() => {
        tone(f0 * 0.7, 0.5, { gain: gain * 0.6, type: "sawtooth", slide: f0 * 1.3, attack: 0.12 });
        tone(f0 * 1.28, 0.7, { gain, type: "sawtooth", slide: f0 * 0.75, attack: 0.15 });
        noise(0.5, { gain: gain * 0.25, freq: 900, decay: 0.45, attack: 0.1 });
      }, delay);
    };
    howl(0, 320, 0.16);
    howl(900 + Math.random() * 500, 300, 0.05); // eco lejano
  },
  // chasquido sónico: la bala del francotirador rompe el aire al pasar
  crack() {
    noise(0.05, { gain: 0.4, freq: 5200, type: "highpass" });
    noise(0.09, { gain: 0.25, freq: 2600, type: "bandpass", q: 3, decay: 0.08 });
  },
  // rotor a distancia: ruido grave batido por una LFO (el "chop" del helicóptero)
  heli(dur = 16) {
    if (!ensure()) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass"; f.frequency.value = 320;
    const chop = ctx.createGain();          // modulación del rotor
    chop.gain.value = 0.5;
    const lfo = ctx.createOscillator();
    lfo.type = "square"; lfo.frequency.value = 13;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 0.5;
    lfo.connect(lfoG); lfoG.connect(chop.gain);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 2.5);          // se acerca
    g.gain.setValueAtTime(0.22, t + dur - 4);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);        // se aleja
    src.connect(f); f.connect(chop); chop.connect(g); g.connect(master);
    src.start(t); src.stop(t + dur + 0.2);
    lfo.start(t); lfo.stop(t + dur + 0.2);
    // golpe de aire por debajo del grave
    tone(52, dur, { gain: 0.10, type: "sine", slide: 44 });
  },
};

export function startAmbient() {
  if (!ensure() || ambient) return;
  // viento: ruido filtrado con modulación lenta
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf; src.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = "bandpass"; f.frequency.value = 300; f.Q.value = 0.4;
  const g = ctx.createGain(); g.gain.value = 0.05;
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.13;
  const lfoG = ctx.createGain(); lfoG.gain.value = 120;
  lfo.connect(lfoG); lfoG.connect(f.frequency);
  src.connect(f); f.connect(g); g.connect(master);
  src.start(); lfo.start();
  ambient = { src, lfo, g };
}

export function stopAmbient() {
  // los grillos también: su intervalo no debe seguir dando pitidos en el menú
  crickets(false);
  // la música también se apaga (el pulso no debe seguir sonando)
  if (music) {
    if (music.pulseTimer) clearInterval(music.pulseTimer);
    const t = ctx ? ctx.currentTime : 0;
    music.droneG.gain.setTargetAtTime(0, t, 0.3);
    const m = music; music = null;
    setTimeout(() => {
      try { m.o1.stop(); m.o2.stop(); } catch { /* ya parados */ }
      try { m.droneG.disconnect(); } catch { /* ya fuera */ }
    }, 1500);
  }
  if (!ambient) return;
  try { ambient.src.stop(); ambient.lfo.stop(); } catch { /* ya parado */ }
  ambient = null;
  try { if (rainAmb) rainAmb.src.stop(); } catch { /* ya parado */ }
  rainAmb = null;
}

// grillos nocturnos: pitidos agudos aleatorios mientras dura la noche
let cricketTimer = null;
function crickets(on) {
  if (on && !cricketTimer) {
    cricketTimer = setInterval(() => {
      if (!ambient || Math.random() < 0.25) return;
      const n = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) {
        setTimeout(() => tone(4100 + Math.random() * 500, 0.035, { gain: 0.018 }), i * 90);
      }
    }, 2200);
  } else if (!on && cricketTimer) {
    clearInterval(cricketTimer);
    cricketTimer = null;
  }
}

// adapta el ambiente a la hora del día: k 0 día, 1 atardecer, 2 noche
export function setAmbientTone(k) {
  if (!ambient) return;
  const night = Math.max(0, Math.min(1, k - 1));
  const t = ctx.currentTime;
  ambient.g.gain.setTargetAtTime(0.05 - night * 0.022, t, 0.6);
  crickets(night > 0.5);
}

// ---------------- música adaptativa ----------------
// Capas procedurales que suben con la tensión del combate: un dron grave
// constante y un pulso de tambor cuya velocidad y volumen siguen a la intensidad.
let music = null; // { droneG, filt, level, pulseTimer }

function _ensureMusic() {
  if (music || !ensure()) return;
  // dron: dos sierras desafinadas por un lowpass cerrado
  const o1 = ctx.createOscillator(); o1.type = "sawtooth"; o1.frequency.value = 55;
  const o2 = ctx.createOscillator(); o2.type = "sawtooth"; o2.frequency.value = 55.7;
  const filt = ctx.createBiquadFilter();
  filt.type = "lowpass"; filt.frequency.value = 140; filt.Q.value = 1.2;
  const droneG = ctx.createGain(); droneG.gain.value = 0;
  o1.connect(filt); o2.connect(filt); filt.connect(droneG); droneG.connect(master);
  o1.start(); o2.start();
  music = { o1, o2, droneG, filt, level: 0, pulseTimer: null };
}

// intensidad 0..1: 0 silencio, 1 máximo peligro (jefe + poca vida + muchos bots)
export function setCombatIntensity(v) {
  _ensureMusic();
  if (!music) return;
  const t = ctx.currentTime;
  music.level = v;
  music.droneG.gain.setTargetAtTime(v * 0.055, t, 0.8);
  music.filt.frequency.setTargetAtTime(140 + v * 260, t, 0.8);
  // pulso: golpe grave cada vez más rápido y fuerte
  if (music.pulseTimer) { clearInterval(music.pulseTimer); music.pulseTimer = null; }
  if (v > 0.25) {
    const period = Math.round(900 - v * 420); // ms entre pulsos
    music.pulseTimer = setInterval(() => {
      if (!music || !ambient) return;
      tone(62, 0.16, { gain: 0.05 + music.level * 0.09, type: "sine", slide: 40 });
      if (music.level > 0.6 && Math.random() < 0.5) {
        tone(124, 0.1, { gain: 0.03 + music.level * 0.05, type: "triangle", slide: 90 });
      }
    }, period);
  }
}

export function musicLevel() { return music ? music.level : 0; }

// trueno: rodar grave de ruido filtrado que llega segundos después del destello
export function thunder(delay = 0) {
  if (!ensure()) return;
  setTimeout(() => {
    if (!ctx) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass"; f.frequency.value = 150;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.38, t + 0.15);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
    src.connect(f); f.connect(g); g.connect(master);
    src.start(); src.stop(t + 2.6);
  }, delay * 1000);
}

// tormenta de arena: vendaval grave que aúlla con subidas y bajadas (LFO)
let sandAmb = null;
export function setSandAudio(on) {
  if (!ensure()) return;
  const t = ctx.currentTime;
  if (on && !sandAmb) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass"; f.frequency.value = 320; f.Q.value = 0.8;
    const g = ctx.createGain(); g.gain.value = 0;
    // el aullido: una LFO lenta modula el filtro (el viento entra y sale)
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.13;
    const lg = ctx.createGain(); lg.gain.value = 190;
    lfo.connect(lg); lg.connect(f.frequency);
    src.connect(f); f.connect(g); g.connect(master);
    src.start(); lfo.start();
    g.gain.setTargetAtTime(0.16, t, 1.8);
    sandAmb = { src, lfo, g };
  } else if (!on && sandAmb) {
    const s = sandAmb; sandAmb = null;
    s.g.gain.setTargetAtTime(0, t, 1.0);
    setTimeout(() => {
      try { s.src.stop(); s.lfo.stop(); } catch { /* ya parado */ }
    }, 3200);
  }
}

// lluvia: chisporroteo de ruido filtrado en agudos que sube y baja suave
let rainAmb = null;
export function setRain(on) {
  if (!ensure()) return;
  const t = ctx.currentTime;
  if (on && !rainAmb) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = "highpass"; f.frequency.value = 1100;
    const g = ctx.createGain(); g.gain.value = 0;
    src.connect(f); f.connect(g); g.connect(master);
    src.start();
    g.gain.setTargetAtTime(0.055, t, 1.4);
    rainAmb = { src, g };
  } else if (!on && rainAmb) {
    const r = rainAmb; rainAmb = null;
    r.g.gain.setTargetAtTime(0, t, 0.8);
    setTimeout(() => { try { r.src.stop(); } catch { /* ya parado */ } }, 2600);
  }
}
# SHOTTER — Operación Arena

![CI](https://img.shields.io/badge/tests-45%2F45%20passing-brightgreen)
![Three.js](https://img.shields.io/badge/three.js-r170-orange)
![License](https://img.shields.io/badge/license-MIT-blue)

FPS arcade por oleadas hecho con **Three.js r170**. Sin dependencias más allá del propio Three.js
(vendido local en `vendor/`): **todos los assets son procedurales** (texturas, modelos, sonidos),
así que el juego funciona sin conexión y pesa ~1.5 MB.

![Combate](docs/screenshots/combate.png)

| Menú | Móvil |
|---|---|
| ![Menú](docs/screenshots/menu.png) | ![Móvil](docs/screenshots/movil.png) |

## Cómo ejecutarlo

Cualquier servidor estático sirve (módulos ES ⇒ no vale `file://`):

```sh
cd shotter
python3 -m http.server 8877
# abrir http://127.0.0.1:8877
```

En el móvil: abre `http://IP-DE-TU-PC:8877` desde la misma red.

## Características

### Combate
- **Dos armas**: rifle AR-15 «Víbora» (automático, 30+100) y escopeta M-870 «Demónio» (8 perdigones,
  letal de cerca). Cambio con animación (`Q`/`X`/`1`/`2` o botón ARMA en móvil).
- **Granadas de fragmentación** (`G` o botón GRENA): física con rebotes, mecha de 1.6 s, daño por
  área con caída, bola de fuego, onda de choque, luz dinámica y sacudida de cámara. +1 por oleada.
- Headshots ×2.2, caída de daño con la distancia, dispersión dinámica, ADS con mira de punto rojo,
  recoil con recuperación, casquillos con física.
- **Botín**: los enemigos pueden soltar cajas de munición y botiquines; suministro garantizado entre oleadas.

### Enemigos (3 clases)
- **Rifle**: equilibrado, avanza y hostiga en strafe.
- **Agresivo** (rojo): rápido, baja vida, entra a quemarropa con ráfagas largas.
- **Tirador** (verde): lento, precisión alta, dispara a 80 m, daño pesado.
- Línea de visión real contra el escenario, barras de vida, animación de marcha/muerte,
  sombra de contacto, visera, mochila y hombreras.

### Presentación
- Cielo procedural con **nubes FBM animadas** y entorno PBR derivado del cielo (PMREM).
- Mapa detallado: aceras, pasos de peatones, sumideros, farolas, palmeras, coches, sacos de arena,
  contenedores, vallas, cajas estenciladas, edificios con cornisa, toldos, marquesinas y antenas.
- Post-procesado: bloom, MSAA 4×, SMAA y **gradado cinematográfico** (viñeta + grano + split-toning).
- Polvo ambiental, polvo al esprintar, humo de disparo, trazadoras, decals, hitmarkers.
- **Audio 100% procedural** (WebAudio) con **panorama espacial**: los disparos enemigos se mueven
  según su posición relativa a ti y se amortiguan con la distancia.
- Indicador de **dirección de daño**, FOV dinámico al esprintar, roll al strafear, respiración del arma.

### Móvil
- Joystick (fijo o dinámico) + zona de mirada + 8 botones: DISPARAR, APUNTAR, SALTAR, RECARGA,
  AGACHAR, ESPRINT, ARMA, GRENA.
- **Editor de controles completo**: arrastra cada botón, cambia tamaño y opacidad, ocúltalos.
  Modo zurdo (espeja el layout), joystick fijo/dinámico, sensibilidad táctil independiente,
  asistencia de apuntado. Todo persiste en `localStorage`.

### Calidad gráfica
Perfiles *automática / baja / media / alta / extrema* (sombras 1–4K, bloom, MSAA, SMAA, resolución
50–150 % ajustable). La automática elige según hardware.

## Controles

### Teclado y ratón
| Acción | Tecla |
|---|---|
| Moverse / Esprintar | WASD / Shift |
| Disparar / Apuntar | Clic izq. / Clic der. |
| Saltar / Agacharse | Espacio / C o Ctrl |
| Recargar | R |
| Cambiar arma | Q, X, 1, 2 |
| Granada | G |
| Pausa | Esc |

### Móvil
Joystick izquierdo, arrastre derecho para mirar y botones táctiles personalizables (ver arriba).

## Pruebas

`tools_test.py` (Playwright + Chromium, funciona con render por software) cubre **45 verificaciones**:
carga, menús, movimiento, cadencia, recarga, **cambio de armas**, **granadas**, oleadas, kills,
puntuación, daño, pausa, game over, ajustes, calidad, y en móvil emulado: los 8 botones, joystick,
mirada por arrastre, editor de layout y persistencia. CI en GitHub Actions incluida.

```sh
pip install playwright && python -m playwright install chromium
python -m http.server 8877 &
python tools_test.py
```

Estado: **45/45 en verde**, 0 errores de consola.

## Estructura

```
index.html               interfaz, menús y HUD
style.css                estilos
src/main.js              bucle, oleadas, menús, calidad, post-procesado
src/sky.js               cielo procedural con nubes + entorno PBR
src/player.js            movimiento, colisiones, cámara, vida
src/weapons.js           rifle + escopeta, hitscan, ADS, WeaponManager
src/grenades.js          granadas con física y explosión
src/enemies.js           3 clases de bots con IA
src/pickups.js           botín (munición / vida)
src/world.js             mapa procedural detallado
src/fx.js                partículas, explosiones, polvo, casquillos
src/touch.js             controles táctiles personalizables + editor
src/hud.js               radar, killfeed, dirección de daño, banners
src/audio.js             sonido procedural espacializado
src/settings.js          ajustes persistentes y perfiles de calidad
vendor/                  three.js r170 + addons
tools_test.py            batería de pruebas Playwright (45 checks)
.github/workflows/       CI de pruebas
```

## Licencia

MIT — ver [LICENSE](LICENSE). Three.js es MIT © sus autores.
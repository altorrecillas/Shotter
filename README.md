# SHOTTER DE BARRIO — Operación Arena

![CI](https://img.shields.io/badge/tests-91%2F91%20passing-brightgreen)
![Three.js](https://img.shields.io/badge/three.js-r170-orange)
![License](https://img.shields.io/badge/license-MIT-blue)

FPS arcade por oleadas hecho con **Three.js r170**. Sin dependencias más allá del propio Three.js
(vendido local en `vendor/`). Los **modelos 3D heroicos** (armas, granada, botín y soldados) están
**modelados en Blender** y exportados como GLB; texturas y sonidos son procedurales, así que el
juego funciona sin conexión y pesa ~2.5 MB.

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
- **Menú cinematográfico**: el barrio se ve en vivo detrás del menú con un fly-by
  a nivel de calle por la avenida principal.
- **Soldados con carácter**: cara descubierta (ojos, cejas, nariz y boca), tonos
  de piel y de uniforme irrepetibles, texturas de tejido y nylon en Blender,
  estatura y ritmo propios, cabeza que sigue con retardo, ojeo en reposo,
  pisadas audibles, gruñidos, culatazazo a quemarropa y aturdimiento por headshot.
- **Cinco armas** con modelos 3D en primera persona: rifle AR-15 «Víbora» (automático, 30+100),
  escopeta M-870 «Demónio» (8 perdigones, letal de cerca), SMG «Vespa» (26+90, cadencia
  brutal), el francotirador SR-9 «Cuévano» (cerrojo de 5, daño 95 y headshot ×3) y la
  ametralladora M-249 «Toro» (caja de 75, sostén largo). Cambio con animación (`Q`/`X`/`1`…`5` o botón ARMA en móvil).
- **Granadas de fragmentación** (`G` o botón GRENA): física con rebotes, mecha de 1.6 s, daño por
  área con caída, bola de fuego, onda de choque, luz dinámica y sacudida de cámara. +1 por oleada.
- Headshots ×2.2, **vida autorregenerante**, caída de daño con la distancia, dispersión dinámica, **ADS con mira de punto rojo
  y zoom de FOV**, recoil con recuperación, casquillos con física, **impactos de sangre** y
  **balanceo del arma con la mirada**.
- **Cuerpo a cuerpo** (`V`/`F` o botón CUCHILLO en móvil): tajada animada con alcance real,
  muerte instantánea y decal de sangre.
- **Recarga con carga eyeectada**: el cargador vacío cae al suelo con física, rebota y queda;
  la carga nueva aparece a mitad de la animación.
- **Botín** con cajas y botiquines modelados en 3D; suministro garantizado entre oleadas.
- **Barriles explosivos** por el mapa: un par de disparos los revienta, dañan a
  enemigos y jugador, dejan quemadura y **detonan a los barriles vecinos** (efecto cadena).

### Enemigos (4 clases + perro + jefe)
- Soldados **modelados en Blender** con equipo táctil detallado: casco balístico con raíles,
  shroud de NVG y bolsa trasera, gafas con correa, headset con micrófono, chaleco de placas
  modulares con webbing MOLLE, bolsas de cargador y granadas, botiquín IFAK, mochila con rollo,
  radio con LED, capucha, rodilleras y botas con cordones. **Codos y rodillas articulados**: la
  marcha flexa la rodilla en la fase de recojo, los codos sostienen el rifle delante del pecho y
  el torso contra-rota al caminar.
- **Camuflaje por capas**: el uniforme base se tiñe por enemigo y dos tonos de parche (claro y
  oscuro) reciben variantes del mismo color — nada de bloques pastosos. De noche el uniforme
  lleva un **emisivo tenue** que lo mantiene legible en la oscuridad.
- **Rifle**: equilibrado, avanza y hostiga en strafe.
- **Agresivo** (rojo): rápido, baja vida, entra a quemarropa con ráfagas largas.
- **Tirador** (verde): lento, precisión alta, dispara a 80 m, daño pesado.
- **Escopetero** (ocre): desde la oleada 5 avanza a media carga y abre un abanico de
  perdigones demoledor a quemarropa.
- Línea de visión real contra el escenario, barras de vida, animación de marcha, **camuflaje que
  cambia por oleada**, retroceso de arma en las ráfagas, sacudida al impactar y cabeza que sigue
  al jugador.
- **Muerte pseudo-rágalido**: el cuerpo se tumba en dirección aleatoria mientras las extremidades
  se relajan, levanta polvo al golpear el suelo y suena un golpe sordo.
- **Perros de guerra** desde la oleada 6: galopan en zigzag hasta el jugador
  y muerden de cerca con embestida animada; poca vida, muchos dolores.
- **Élites dorados** desde la oleada 8: uniforme dorado, 2,4× vida, mejor puntería,
  botín garantizado y puntos dobles.

### Presentación
- **Ventanas que se encienden** al caer la tarde, **luna con halo y crateres**, farolas con
  **cono de luz volumétrica** de noche, mapas de normales procedurales en asfalto y aceras,
  aberración cromática sutil y curva de contraste en el post-procesado.
- **Clima dinámico**: chaparrones ocasionales desde la oleada 3 — gotas, **suelo mojado que
  brilla y se oscurece**, salpicaduras, **relámpagos con trueno retardado** y niebla más densa.
- **Sonido táctil**: la bala silba al rozar la cabeza (con panorámica) y los élités estallan
  en polvo dorado al caer.
- Glare de sol con fantasmas, viento en la hierba y las palmeras, balizas rojas en las
  antenas de los edificios altos.
- **Fachadas nivel captura**: bajantes con codos y abrazaderas, clones de aire acondicionado
  con rejilla, suciedad y goteo en la base y **escaleras de incendios** completas en las
  fachadas altas — en ambas paredes visibles de cada esquina.
- **Atmósfera urbana**: vapor que sube de arquetas y rejillas de conducto (más denso de
  noche), y **linternas nocturnas en los enemigos**: haz visible y foco real en los tres
  más cercanos.
- Cielo procedural con **nubes FBM animadas** y entorno PBR derivado del cielo (PMREM).
- Mapa detallado: aceras, pasos de peatones, sumideros, farolas **con cables tendidos**, palmeras,
  coches, sacos de arena, conos, hidrantes, manchas de aceite, cajas estenciladas, **carteles y
  propaganda en fachadas**, edificios con cornisa, toldos, marquesinas y antenas, una **tienda
  entrable** y un **garaje-taller entrable** con fluorescentes parpadeantes, banco de trabajo,
  estantería, neumáticos y bidés.
- **Escenario de combate**: vallas de hormigón jersey, nidos de sacos, vallas de malla con
  pulgueras y palets como cobertura real (con colisión), más basura callejera — contenedores,
  bolsas, cartones y papeles — pegada a las aceras.
- Post-procesado: bloom, MSAA 4×, SMAA y **gradado cinematográfico** (viñeta + grano + split-toning).
- Polvo ambiental, polvo al esprintar, humo de disparo, trazadoras, decals, hitmarkers.
- **HUD táctico**: radar que **rota con el jugador y atenúa a los enemigos tras muros**
  (línea de visión), **brújula** con ticks y cardinales, indicador de dirección de daño,
  FOV dinámico al esprintar, roll al strafear y respiración del arma.
- **Audio 100% procedural** (WebAudio) con **panorama espacial**: los disparos enemigos se mueven
  según su posición relativa a ti y se amortiguan con la distancia.
- Indicador de **dirección de daño**, FOV dinámico al esprintar, roll al strafear, respiración del arma.

### Móvil
- Joystick (fijo o dinámico) + zona de mirada + 9 botones: DISPARAR, APUNTAR, SALTAR, RECARGA,
  AGACHAR, ESPRINT, ARMA, GRENA, CUCHILLO.
- **Editor de controles completo**: arrastra cada botón, cambia tamaño y opacidad, ocúltalos.
  Modo zurdo (espeja el layout), joystick fijo/dinámico, sensibilidad táctil independiente,
  asistencia de apuntado y **campo de visión ajustable (60–100°)**. Todo persiste en `localStorage`.

### Dificultad
Tres niveles seleccionables en Ajustes (persisten):
- **Fácil**: los bots golpean al 55 %, fallan más, van más lentos y disparan menos;
  oleadas más cortas; regeneración más rápida (3 s, 40/s). Puntos ×0,75.
- **Normal**: el equilibrio original. Puntos ×1.
- **Difícil**: bots al 145 % de daño, más precisos, rápidos y con oleadas un 40 %
  más grandes; regeneración lenta. Puntos ×1,4.

### Carrera persistente (XP y rangos)
- Cada baja da XP (el headshot y las rachas pagan más; los élités x2) y cada oleada
  superada da un bono. El **rango** (RECLUTA → SOLDADO → … → LEYENDA, 10 niveles)
  se guarda entre partidas junto con las estadísticas de por vida.
- El HUD muestra el rango y una **barra de XP** bajo la puntuación; al subir de rango
  suena un arpegio y salta un banner. El resumen de fin de partida incluye el XP de
  la partida, el progreso al siguiente rango y el registro de vida (partidas, bajas,
  headshots, mejor oleada).

### Jefe: COLOSUS (cada 5 oleadas)
- Un gigante carmesí de 2,7 m con **barra de vida propia** en el HUD, que entra
  rugiendo entre polvo mientras su escolta te rodea.
- **Pisotón**: si te acercas a 5 m levanta el pie y golpea el suelo — onda de choque
  que te daña y empuja.
- **Furia**: por debajo del 30 % de vida arde en rojo, carga un 50 % más rápido y
  dispara ráfagas más largas.
- Al caer: onda de choque final, XP gordo (+1200) y botín garantizado.

### Oleadas especiales, potenciadores y música adaptativa
- **Rajada de ataque aéreo**: cada 30 bajas se arma; con un grupo denso
  entra un jet con estela y bombardea la zona (onda, daño de área, sacudida).
- **Tormenta de arena**: modificador de oleada con banco de granos ocre,
  niebla densa y sol atenuado por el polvo.
- **Oleadas especiales** (desde la 3, sin jefe): noche cerrada, tormenta, banco de
  niebla, tormenta de arena, escuadrón de tiradores o presa rápida (más bots, más
  veloces). Banner de aviso al empezar.
- **IA táctica**: parte de la escuadra flanquea en vez de cargar en línea recta y
  otros se repliegan a cobertura tras recibir fuego; los agresivos te lanzan
  **granadas** en arco (con aviso en pantalla y fuego amigo entre bots). Bajo el
  banco de niebla apenas se comprometen a distancia.
- **Voces de combate**: aviso al descubrirte, grito de acometida del escopetero a
  quemarropa, gruñidos al recibir impactos y grito ahogado al caer.
- **Barrio vivo**: gatos que huyen (y espantan palomas), palomas que despegan a
  tiro limpia, puestos de mercado, sacos de arena como cobertura, papeles que
  arrastra el viento, fuegos lejanos que arden tras los bloques, helicóptero que
  sobrevuela de vez en cuando, letreros de neón que titilan de noche y alarmas de
  coche cuando revienta algo cerca.
- **Detalles de combate**: mecha de granada cocinada con barra en el HUD, cuenta
  atrás «siguiente oleada», marcador táctil en móviles y fogonazos con tamaño por
  arma (la M-249 truena más).
- **Potenciadores** que sueltan los élités y el jefe: cristal rojo de **daño ×2**
  (15 s) y cristal cian de **cadencia rápida** (10 s), con cuenta atrás en el HUD.
- **Skins de armas** desbloqueables por rango (Desierto, Lobo urbano, Carmesí, Oro)
  con candado en Ajustes.
- **Música adaptativa** procedural: un dron grave y un pulso de tambor que suben de
  velocidad y volumen con la tensión (bots vivos, jefe presente, vida baja).
- **Cámara de muerte** cinematográfica: órbita lenta alrededor del caer.

### Calidad gráfica
Perfiles *automática / baja / media / alta / extrema* (sombras 1–4K, bloom, MSAA, SMAA, resolución
50–150 % ajustable). La automática elige según hardware.

## Modelos 3D (Blender)

Los GLB de `assets/` se generan con un script headless de Blender 4.3:

```sh
blender --background --python tools_blender_models.py
```

Genera `rifle.glb`, `shotgun.glb`, `grenade.glb`, `ammo.glb`, `medkit.glb` y `soldier.glb`
(convención: metros, cañón hacia −Z, +Y arriba). El juego los carga con `GLTFLoader`
(`src/models.js`) y **si un GLB falta cae a geometría procedural** sin errores.
`tools_modelview.html?m=<nombre>&a=<ángulo>` sirve de visor para comprobación visual.

## Controles

### Teclado y ratón
| Acción | Tecla |
|---|---|
| Moverse / Esprintar | WASD / Shift |
| Disparar / Apuntar | Clic izq. / Clic der. |
| Saltar / Agacharse | Espacio / C o Ctrl |
| Recargar | R |
| Cambiar arma | Q, X, 1, 2, 3, 4 |
| Granada | G |
| Cuchillo | V o F |
| Inspeccionar arma | I |
| Pausa | Esc |

### Móvil
Joystick izquierdo, arrastre derecho para mirar y botones táctiles personalizables (ver arriba).

## Pruebas

`tools_test.py` (Playwright + Chromium, funciona con render por software) cubre **91 verificaciones**:
carga, menús, movimiento, cadencia, recarga, **cambio de armas**, **granadas**, oleadas, kills,
puntuación, **carrera (XP y rango)**, daño, pausa, game over, ajustes, calidad, y en móvil emulado:
los 8 botones, joystick, mirada por arrastre, editor de layout y persistencia. CI en GitHub Actions incluida.

```sh
pip install playwright && python -m playwright install chromium
python -m http.server 8877 &
python tools_test.py
```

Estado: **91/91 en verde**, 0 errores de consola.

## Estructura

```
index.html               interfaz, menús y HUD
style.css                estilos
assets/                  GLB modelados en Blender (armas, granada, botín, soldado)
src/main.js              bucle, oleadas, menús, calidad, post-procesado
src/models.js            carga de GLB con respaldo procedural
src/sky.js               cielo procedural con nubes + entorno PBR
src/player.js            movimiento, colisiones, cámara, vida
src/weapons.js           rifle + escopeta, hitscan, ADS, WeaponManager
src/grenades.js          granadas con física y explosión
src/enemies.js           3 clases de bots con IA (cuerpos GLB)
src/pickups.js           botín (munición / vida)
src/world.js             mapa procedural detallado
src/fx.js                partículas, explosiones, polvo, casquillos
src/touch.js             controles táctiles personalizables + editor
src/hud.js               radar, killfeed, dirección de daño, banners
src/audio.js             sonido procedural espacializado
src/settings.js          ajustes persistentes y perfiles de calidad
vendor/                  three.js r170 + addons
tools_blender_models.py  generador headless de los GLB (Blender 4.3)
tools_modelview.html     visor de los GLB para comprobación visual
tools_test.py            batería de pruebas Playwright (77 checks)
.github/workflows/       CI de pruebas
```

## Licencia

MIT — ver [LICENSE](LICENSE). Three.js es MIT © sus autores.
# SHOTTER DE BARRIO — Operación Arena

![CI](https://img.shields.io/badge/tests-95%2F95%20passing-brightgreen)
![Three.js](https://img.shields.io/badge/three.js-r170-orange)
![License](https://img.shields.io/badge/license-MIT-blue)

FPS arcade por oleadas hecho con **Three.js r170**. Sin dependencias más allá del propio Three.js
(vendido local en `vendor/`). Los **modelos 3D heroicos** (armas, granada y botín) están
**modelados en Blender** y exportados como GLB; el **soldado enemigo** es un operador realista con
licencia CC BY (ver [Créditos](#créditos)) que una herramienta propia en Python pone en postura de
tiro y adapta al juego (`tools_import_soldier.py`; `tools_soldier.py` genera la alternativa
procedural). El resto de texturas y los sonidos son procedurales, así que el juego funciona sin
conexión.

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
- **Soldados con carácter**: uniforme y equipo teñidos por clase, estatura y ritmo
  propios, cabeza que sigue con retardo, ojeo en reposo, pisadas audibles,
  gruñidos, culatazo a quemarropa y aturdimiento por headshot.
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
- **Operadores realistas**: casco balístico con visión nocturna abatida, pasamontañas, cascos
  auditivos, portaplacas con portacargadores, guantes y botas, y carabina M4 con visor
  holográfico y láser. Esqueleto de 12 huesos en postura de tiro: **codos y rodillas
  articulados**, la marcha flexa la rodilla en la fase de recojo y el torso contra-rota al caminar.
- **Tinte por clase** sobre texturas fotográficas: el tejido, las costuras y el desgaste se
  conservan y solo cambia el color del uniforme y del equipo. De noche el uniforme lleva un
  **emisivo tenue** que lo mantiene legible en la oscuridad.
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
- Post-procesado: **oclusión ambiental GTAO** (alta/extrema, solo el mundo: el arma no se
  oscurece), bloom, MSAA 4×, SMAA, tone mapping **AgX** y **gradado cinematográfico** frío y
  contenido (viñeta + grano + split-toning, contraste y saturación moderados).
- **Desgaste procedural** (`src/weathering.js`) en espacio de mundo sobre fachadas, hormigón,
  asfalto, metal y madera: variación de tono a gran escala, manchas de humedad, base de los muros
  ennegrecida, chorretones de lluvia y de óxido, **chorretones bajo cada alféizar** alineados con
  las ventanas, y polvo sobre las caras que miran al cielo. Lo sucio sube la rugosidad. Las
  fachadas tienen UV a escala real (las ventanas miden lo mismo en un bloque de 4 m que en uno de 12).
- **Superficie de las armas** (`src/gunsurface.js`): **bisel simulado** en cada arista viva
  (al cargar se calculan las distancias a los filos y el sombreado los redondea ~3 mm, así que
  los cantos atrapan la luz como metal mecanizado), **cantos con la pintura saltada**, metal en
  negro neutro (antes azulado), micro-relieve según material (metal cepillado, polímero
  punteado, trama en guantes y correas) y variación de rugosidad. Guantes y mangas reciben un
  bisel ancho: las cajas se leen como ropa acolchada.
  Una luz de estudio propia del arma, fija respecto a la vista, saca los cantos de día y de noche.
  En calidad baja (móvil) el arma conserva bisel y cantos pero sin micro-relieve y el desgaste
  del mundo prescinde de humedad y salpicaduras.
- **Sombras del sol** con encuadre ceñido, adelantado hacia donde mira el jugador y fijado a la
  rejilla de texeles: más nítidas (~6 cm por texel en alta) y sin «hervir» al caminar.
- **Soldados enemigos de operaciones especiales** (`src/soldier.js`): un operador de calidad
  fotográfica (modelo CC BY, ver [Créditos](#créditos)) importado con `tools_import_soldier.py`,
  ~33 k triángulos por soldado en tres mallas (cuerpo, visión nocturna y fusil) ya en postura de
  tiro: culata en el hueco del hombro, ojo derecho tras el visor holográfico, cabeza sobre la
  culata, torso perfilado y las manos con el agarre original del modelo gracias a cinemática
  inversa en los brazos. Texturas en un atlas de 2048 px (albedo, normales y rugosidad con
  oclusión ambiental horneada) y un tinte por enemigo: **operadores negros** como en la
  referencia, verde ranger y gris urbano en oleadas altas, oliva para el tirador, coyote para el
  escopetero y granate para el jefe; escopeteros, jefes y la mitad de los fusileros llevan la
  visión nocturna abatida sobre el casco. Los impactos van contra cajas invisibles colgadas de
  los huesos (cabeza, torso, cadera y miembros). La alternativa procedural de `tools_soldier.py`
  (máscara antigás M50 o gafas, y un arma por clase) usa el mismo formato.
- **Horizonte con ventanas** (shader en metros reales de cada bloque) y luces encendidas de
  noche; **charcos de agua** de verdad (oscuros, con Fresnel y borde irregular); **pasos de
  cebra con la pintura gastada** por las rodadas; hierba seca de tonos apagados.
- El reflejo del entorno (cielo de día) se atenúa de noche, y la curva de contraste se relaja
  para que las calles oscuras sigan siendo jugables.
- Polvo ambiental, polvo al esprintar, humo de disparo, trazadoras, decals, hitmarkers.
- **HUD táctico**: radar que **rota con el jugador y atenúa a los enemigos tras muros**
  (línea de visión), **brújula** con ticks y cardinales, indicador de dirección de daño,
  FOV dinámico al esprintar, roll al strafear y respiración del arma.
- **Audio 100% procedural** (WebAudio) con **panorama espacial**: los disparos enemigos se mueven
  según su posición relativa a ti y se amortiguan con la distancia.
- Indicador de **dirección de daño**, FOV dinámico al esprintar, roll al strafear, respiración del arma.
- **Arma en pase propio** (viewmodel): se dibuja sobre una profundidad limpia, así que el cañón
  nunca atraviesa paredes ni sacos; tiene su propio FOV (con el campo de visión a 100° conserva
  su tamaño) y una luz de relleno nocturna para que no sea una silueta negra de noche.
- **Impactos por superficie**: chispas y tañido con rebote en metal, astillas y golpe seco en
  madera, penacho de tierra en suelo y sacos, polvo gris en hormigón, destellos en cristal.

### Móvil
- Joystick (fijo o dinámico, con guía tenue en reposo) + zona de mirada + 9 botones con iconos
  vectoriales: disparar, apuntar, saltar, recargar, agachar, esprint, arma, granada y cuchillo.
- **Distribución de shooter móvil**: el racimo de acción rodea al botón de disparo, anclado a
  la esquina inferior derecha, y todo escala con el alto de la pantalla y respeta el notch.
  Apuntar, agachado y esprint se iluminan mientras están activos; la granada lleva el número que
  quedan y un anillo de mecha al cocinarla. En táctil la vida y la munición se agrupan abajo en el
  centro (sin brújula) y en vertical se pide girar el móvil.
- **Editor de controles completo**: arrastra cada botón, cambia tamaño y opacidad, ocúltalos y
  vuelve a mostrarlos, o restablece la distribución de fábrica.
  Modo zurdo (espeja botones y joystick), joystick fijo/dinámico, sensibilidad táctil independiente,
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
50–150 % ajustable). La automática elige según hardware. Las sombras y la niebla se aplican en
caliente al cambiar de perfil (sin recargar).

### Rendimiento
La geometría quieta del barrio (~2.600 mallas) se **fusiona por material al arrancar**
(`src/batch.js`): de ~3.300 llamadas de dibujo por frame a ~420 en alta (más ~300 del pase de
oclusión ambiental) y ~240 en baja. Las mallas
originales siguen siendo los objetivos de los raycasts (balas, visión de la IA), así que la
jugabilidad no cambia. Lo que se mueve (farolas, barriles, coches, gatos, neones...) queda fuera.
En desarrollo, si algún código intenta mover una malla ya fusionada, sale un `console.error`
que hace fallar las pruebas: márcala con `userData.dynamic = true`. `?nobatch` (solo en dev)
desactiva el agrupado para comparar.

Los shaders del mundo y del arma se **precompilan durante la pantalla de carga**
(`renderer.compileAsync`, en paralelo donde el driver lo permite): el menú ya no arranca con un
tirón mientras el primer fotograma compila todo.

## Modelos 3D (Blender)

Los GLB de `assets/` se generan con un script headless de Blender 4.3:

```sh
blender --background --python tools_blender_models.py
```

Genera `rifle.glb`, `shotgun.glb`, `grenade.glb`, `ammo.glb` y `medkit.glb`
(convención: metros, cañón hacia −Z, +Y arriba). El juego los carga con `GLTFLoader`
(`src/models.js`) y **si un GLB falta cae a geometría procedural** sin errores.
`tools_modelview.html?m=<nombre>&a=<ángulo>` sirve de visor para comprobación visual.

### Soldado enemigo (sin Blender)

`soldier.glb` sale de una de dos herramientas en Python puro (numpy, scipy y Pillow) con el mismo
formato de salida. La que usa el juego importa el operador CC BY de los [Créditos](#créditos)
(descargable sin cuenta desde la réplica de Objaverse):

```sh
curl -L -o /tmp/swat_operator.glb \
  https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-132/9e82fabf26194896b5ad4a364d864eab.glb
python3 -I tools_import_soldier.py /tmp/swat_operator.glb   # ~1 min; IMPORT_FAST=1 para ajustar la postura
```

Toma un fotograma de la animación de reposo del modelo como agarre de referencia, gira el tronco,
el cuello y la cabeza hasta que el ojo derecho mira por el visor con la culata en el hombro,
resuelve los brazos por cinemática inversa para que las manos conserven ese agarre y hornea la
postura repartiendo los 66 huesos de Mixamo entre los 12 del juego. Después reduce polígonos con
`tools_meshsimplify.py` (colapso de aristas por cuádricas que respeta costuras de UV y pesos),
junta las 15 texturas en un atlas de 2048 px con el formato de abajo (el metal del arma pasa a
dieléctrico, la tela se vuelve mate y los parches con insignias reales se sustituyen por velcro
liso) y hornea la oclusión ambiental. `tools_gltf.py` lee y escribe los GLB.

La alternativa procedural la escribe `tools_soldier.py`:

```sh
python3 tools_soldier.py          # ~1-2 min; SOLDIER_ATLAS=1024 para un atlas ligero (~2.7 MB)
```

Modela con parches paramétricos (barridos de superelipses, cajas redondeadas, elipsoides, tornos)
ya en postura de tiro, pesa los vértices a 12 huesos con los nombres de los antiguos pivotes
(`armL`, `elbowL`, `legL`, `kneeL`, `torso`, `head`, `gun`…) y hornea un atlas de 2048 px
(~690 px/m, GLB de ~4.8 MB):
albedo con el camuflaje en luminancia, normales (glTF), y ORM con oclusión por trazado de rayos
en rejilla de vóxeles, rugosidad y en el canal B el código de tinte (uniforme, equipo, metal).
Las variantes de cabeza y de arma van como mallas aparte y `src/soldier.js` deja solo las del
enemigo (el GLB puede traer alias: el importado cambia máscara/gafas por visión nocturna sí/no y
da el M4 a todas las clases). Las cajas de impacto, la boca del arma y la óptica viajan en `extras` del nodo raíz.
`tools_soldierview.html?head=mask&gun=dmr&cloth=2f3236&gear=1f2124&camo=0.25&pose=walk` lo
muestra con la luz del juego; `&kits=…;…` compara varios equipos lado a lado y `&hits=1`
enseña las cajas de impacto.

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

`tools_test.py` (Playwright + Chromium, funciona con render por software) cubre **95 verificaciones**:
carga, menús, movimiento, cadencia, recarga, **cambio de armas**, **granadas**, oleadas, kills,
puntuación, **carrera (XP y rango)**, daño, pausa, game over, ajustes, calidad, y en móvil emulado:
los 9 botones, joystick, mirada por arrastre, editor de layout y persistencia; además el presupuesto
de draw calls, el agrupado estático, las superficies de impacto y las sombras en caliente. Las esperas
van en **tiempo de juego** (`__SHOTTER__.playTime`) o en fotogramas reales, no de reloj: en
máquinas lentas el render por software va a 1–5 fps y el resultado no cambia. Cualquier
`console.error` hace fallar la suite.
CI en GitHub Actions incluida.

```sh
pip install playwright && python -m playwright install chromium
python -m http.server 8877 &
python tools_test.py
```

Estado: **95/95 en verde**, 0 errores de consola.

## Estructura

```
index.html               interfaz, menús y HUD
style.css                estilos
assets/                  GLB (armas, granada y botín de Blender; soldado de tools_soldier.py)
src/main.js              bucle, oleadas, menús, calidad, post-procesado
src/models.js            carga de GLB con respaldo procedural
src/sky.js               cielo procedural con nubes + entorno PBR
src/player.js            movimiento, colisiones, cámara, vida
src/weapons.js           rifle + escopeta, hitscan, ADS, WeaponManager
src/grenades.js          granadas con física y explosión
src/enemies.js           clases de bots con IA, animación y equipos por clase
src/soldier.js           soldado con esqueleto: tinte, variantes y cajas de impacto
src/pickups.js           botín (munición / vida)
src/world.js             mapa procedural detallado
src/batch.js             agrupado estático de la geometría quieta (rendimiento)
src/weathering.js        desgaste procedural en espacio de mundo (suciedad, chorretones)
src/gunsurface.js        micro-relieve y desgaste de los materiales de las armas
src/fx.js                partículas, explosiones, polvo, casquillos
src/touch.js             controles táctiles personalizables + editor
src/hud.js               radar, killfeed, dirección de daño, banners
src/audio.js             sonido procedural espacializado
src/settings.js          ajustes persistentes y perfiles de calidad
vendor/                  three.js r170 + addons
tools_blender_models.py  generador headless de los GLB (Blender 4.3)
tools_import_soldier.py  importador del operador enemigo (postura, atlas, Python puro)
tools_soldier.py         generador procedural alternativo del soldado (Python puro)
tools_meshsimplify.py    reducción de polígonos por cuádricas (numpy)
tools_gltf.py            lectura y escritura mínima de GLB
tools_modelview.html     visor de los GLB para comprobación visual
tools_soldierview.html   visor del soldado (equipos, poses, cajas de impacto)
tools_test.py            batería de pruebas Playwright (95 checks)
.github/workflows/       CI de pruebas
```

## Licencia

MIT — ver [LICENSE](LICENSE). Three.js es MIT © sus autores.

## Créditos

El soldado enemigo (`assets/soldier.glb`) es una obra derivada, con licencia
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.es), de
[«S.W.A.T. Operator»](https://sketchfab.com/3d-models/swat-operator-9e82fabf26194896b5ad4a364d864eab)
de **jeandiz** (Mateusz Woliński), que a su vez usa la carabina M4 de **bobeer** (CC BY) y piezas
de ropa y equipo compartidas por **ErhanMatur, Bzovius, SrGeneroso, shedmon, Albin y Mayess**.
Cambios: postura de tiro, esqueleto reducido a 12 huesos, menos polígonos, texturas reunidas en
un atlas con oclusión horneada y tela mate, metal del arma convertido a dieléctrico y parches con
insignias sustituidos por velcro liso. El juego muestra esta atribución en el menú principal.
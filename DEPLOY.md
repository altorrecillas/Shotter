# Publicar el juego

El juego es 100 % estático: sube una carpeta y sírvela. No hay backend ni
build paso.

## Qué se publica

```
index.html      la página del juego
style.css       estilos
src/            todo el código del juego
assets/         modelos GLB y texturas que carga el juego
vendor/         Three.js r170 (incluido a propósito, para jugar offline)
LICENSE
README.md
```

## Qué NO se publica

- `juego.png` — captura de 1,8 MB que nadie referencia.
- `docs/` — capturas y notas internas.
- `tools_*.py`, `tools_modelview.html`, `tools_soldierview.html` — herramientas de
  desarrollo (Blender, generador del soldado, pruebas, visores). No las carga el juego.
- `__pycache__/` — caché de Python de las herramientas.
- `.github/`, `.gitignore`, `DEPLOY.md` — administración del repo.

Una forma sencilla de montar la carpeta de publicación:

```sh
rsync -a --delete index.html style.css LICENSE README.md src assets vendor \
    /ruta/servidor/shotter/
```

## Notas de producción

- **HTTPS recomendado**: el pointer lock y some APIs del navegador exigen
  contexto seguro (localhost cuenta como seguro).
- La CSP de `index.html` permite solo lo propio (`'self'` + data:/blob: para
  texturas). Si añades un recurso externo, la página lo bloqueará a propósito.
- `connect-src` admite `blob:` y `data:` a propósito: GLTFLoader lee con
  `fetch()` las texturas embebidas en los GLB. Si lo quitas, soldados y armas
  se quedan sin texturas (la consola lo dice y las pruebas fallan).
- El importmap de three es un script inline y la CSP lo autoriza por hash.
  **Si editas el importmap, la CSP dejará de cargar el juego**: recalcula el
  hash con un navegador (el error de consola dice cuál es el nuevo) o prueba
  `python3 tools_test.py` contra la carpeta publicada.
- `window.__SHOTTER__` (API de pruebas) solo se activa en `localhost`,
  `127.0.0.1` o con `?dev=1` en la URL: en producción no queda la puerta de
  trucos.
- Prueba la carpeta publicada con `python3 -m http.server` y revisa la
  consola: el juego no pide nada fuera de su carpeta.
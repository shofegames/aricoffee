# Ari's Coffee

Página web de Ari's Coffee: café frío y caliente con envío a domicilio en Sosiego. Se arma el café (sabor, toppings, Nespresso) y el pedido se envía por WhatsApp.

Es `index.html` más las imágenes de `img/`. No necesita instalar nada.

## Qué editar

Al final de `index.html`, en el bloque **DATOS PARA EDITAR**:

- `WSP`: número de WhatsApp con código de país, sin `+` ni espacios (ej. `5491122334455`).
- `IG`: usuario de Instagram sin `@`.
- `TEMPS`, `FLAVORS`, `TOPPINGS`, `NESPRESSO`: precios, sabores, toppings y el precio del Nespresso.

## Publicar

Sirve tal cual en GitHub Pages, Vercel o Netlify (sitio estático, sin build).

## Vértice GP (`/juego/`)

Juego de carreras 3D de monoplazas para el navegador, sin relación con la página de Ari's Coffee. Equipos, pilotos, circuitos y marcas son ficticios.

- **Abrirlo:** necesita un servidor web, no funciona con doble clic en el archivo. En local: `python3 -m http.server` y entrar a `http://localhost:8000/juego/`.
- **Sin compilación ni dependencias externas:** three.js y las tipografías están en `juego/vendor` y `juego/fonts`, con sus licencias.
- **Modos:** carrera, clasificación, contrarreloj con fantasma y campeonato de tres fechas.
- **Controles:** teclado, mando o pantalla táctil. La lista completa está en el menú del juego.

| Archivo | Contenido |
| --- | --- |
| `js/data.js`, `js/circuits.js` | Equipos, pilotos, neumáticos, dificultad y circuitos |
| `js/track.js`, `js/physics.js`, `js/race.js` | Geometría de la pista, física del auto, rivales y reglas |
| `js/gfx.js`, `js/world.js`, `js/carmodel.js`, `js/effects.js`, `js/textures.js` | Render, escenario, autos y efectos |
| `js/audio.js`, `js/input.js`, `js/touch.js`, `js/hud.js`, `js/main.js` | Sonido, controles, controles táctiles, interfaz y bucle principal |
| `js/adapt.js` | Ajuste automático de efectos y resolución según el rendimiento del equipo |

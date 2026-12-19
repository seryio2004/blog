---
title: "Analítica sin cookies: Cloudflare Workers y Durable Objects"
section: "Infraestructura"
language: "es"
excerpt: "Cómo funciona la analítica first-party sin cookies de este blog con Next.js static export, Cloudflare Workers y un Durable Object con SQLite."
coverImage: "/assets/blog/editorial-cover.png"
date: "2026-12-19T18:45:00.000Z"
author:
  name: Sergio Rodriguez
  picture: "/assets/blog/authors/jj.jpeg"
ogImage:
  url: "/assets/blog/social-preview.png"
---

Cuando monté este blog como exportación estática de Next.js en Cloudflare, quería responder preguntas básicas sobre lo que escribo: qué artículos se leen de verdad hasta el final, desde qué dominios llegan las visitas, cuántos lectores copian un bloque de código o cambian de idioma. Lo que no quería era meter Google Analytics, cargar scripts de terceros ni poner un banner de cookies.

La opción obvia era activar **Cloudflare Web Analytics**, pero en la práctica se quedaba corta para un blog técnico: su script externo suele caer en bloqueadores, puede mostrar datos muestreados y no mide eventos propios como profundidad de lectura, tiempo visible real o clics en botones de copiar código.

Al final monté una analítica *first-party* muy pequeña usando **Cloudflare Workers** y un único **Durable Object con SQLite**. Comparte exactamente el mismo contrato HTTP en este blog (`continuousdisintegration.com`) y en `elpejae.com`, así que ambos alimentan un único panel privado de métricas que corre en mi [servidor doméstico](/posts/servidor-domestico-t3code-kanvas-tailscale/).

## Arquitectura general

Todo el sistema cabe en tres piezas: un módulo cliente en Next.js, un Worker que solo intercepta `/api/*` y un Durable Object con SQLite que guarda contadores agregados por día.

```text
Navegador (src/instrumentation-client.ts)
  │  POST /api/v  (same-origin, credentials: "omit", keepalive: true)
  ▼
Cloudflare Worker (worker/metrics.ts)
  ├─ resto de rutas ──► Static Assets (HTML/CSS/JS sin despertar el Worker)
  └─ /api/v         ──► valida origen, bots, DNT/GPC, rate limit y ruta real
                          │
                          ▼
               Durable Object SQLite (worker/metrics-store.ts)
                 ├─ daily_salt + seen  (únicos diarios, se borran a medianoche UTC)
                 ├─ totals             (vistas y visitantes por día, 90 días)
                 └─ counts             (dimensiones y eventos agregados, 90 días)
                          ▲
                          │  GET /api/s?desde=YYYY-MM-DD&hasta=YYYY-MM-DD
                          │  Authorization: Bearer <token>
               Panel privado de métricas
```

Lo importante en Cloudflare está en `wrangler.jsonc`. Con `run_worker_first: ["/api/*"]`, las páginas estáticas se sirven directamente desde **Static Assets** sin ejecutar el Worker; solo los dos endpoints de métricas pasan por código:

```jsonc
{
  "main": "./worker/index.ts",
  "assets": {
    "directory": "./out",
    "binding": "ASSETS",
    "html_handling": "force-trailing-slash",
    "run_worker_first": ["/api/*"]
  },
  "durable_objects": {
    "bindings": [
      { "name": "METRICS", "class_name": "Metrics" }
    ]
  },
  "migrations": [
    { "tag": "metrics-v1", "new_sqlite_classes": ["Metrics"] }
  ]
}
```

De este modo el coste en Cloudflare se mantiene prácticamente en cero: las visitas a páginas estáticas no consumen invocaciones del Worker, y el Durable Object solo guarda filas agregadas por día, nunca eventos individuales por usuario.

## Qué mide el cliente (`instrumentation-client.ts`)

Next.js ejecuta automáticamente `src/instrumentation-client.ts` una vez antes de la hidratación. En lugar de inyectar un `<script>` externo, toda la instrumentación vive en ese archivo sin dependencias:

- **Vistas de página**: carga inicial y navegaciones del cliente mediante `onRouterTransitionStart`. En un sitio bilingüe con *layouts* raíz separados (`/` y `/en/`), cambiar de idioma provoca una carga completa, así que el cliente evita duplicar la vista en ese caso.
- **Profundidad de lectura**: marcas del `25 %`, `50 %`, `75 %` y `100 %` calculadas sobre el rectángulo real de `main article`, una sola vez por vista.
- **Tiempo visible (`engaged`)**: segundos reales con la pestaña en estado `visible`, enviados al ocultarse la pestaña (`visibilitychange`) o al abandonar la página (`pagehide`), con un tope de 30 minutos en cada envío.
- **Eventos de interfaz**: clics en botones de copiar código (`code_copy`), enlaces externos (`outbound`), compartir, RSS y cambio de idioma.

Antes de enviar nada, el cliente comprueba las señales de privacidad del navegador y permite exclusión voluntaria en local:

```ts
const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
const doc = document as Document & { prerendering?: boolean };
const excluded = nav.webdriver || nav.globalPrivacyControl || nav.doNotTrack === "1";

if (!optedOut() && !excluded && SEND_HOSTS.includes(location.hostname)) {
  if (doc.prerendering) doc.addEventListener("prerenderingchange", start, { once: true });
  else start();
}
```

- Si el navegador envía **Do Not Track** (`DNT`), **Global Privacy Control** (`GPC`) o es un navegador automatizado (`navigator.webdriver`), no se inicializa nada.
- Si el navegador hace *prerendering* especulativo, espera a `prerenderingchange` para contar solo si alguien abre de verdad la pestaña.
- Para no contaminar mis propias métricas al revisar el blog, abrir cualquier URL con `?analytics=off` guarda una bandera en `localStorage` (`?analytics=on` la borra). Es lo único que toca el almacenamiento del navegador; no se crea ninguna cookie y las peticiones salen con `credentials: "omit"`.

## Validación y defensa en el Worker (`worker/metrics.ts`)

Un endpoint público `POST /api/v` sin cookies es un blanco fácil para ruido, bots y tráfico sintético. El Worker filtra antes de tocar el Durable Object:

1. **Mismo origen**: exige que `Origin` coincida con el dominio del sitio y rechaza cualquier `Sec-Fetch-Site` distinto de `same-origin` (los navegadores antiguos que no envían esa cabecera pasan si el `Origin` coincide). `Origin: null` solo se acepta cuando `Sec-Fetch-Site` es `same-origin`, como ocurre en peticiones con `no-referrer`.
2. **Privacidad también en servidor**: si llegan cabeceras `Sec-GPC: 1`, `DNT: 1`, `purpose: prefetch/prerender` o un `User-Agent` de bot conocido (`curl/`, `wget/`, crawlers, headless), responde `204` sin guardar nada.
3. **Límite de tamaño y tasa**: rechaza cuerpos de más de `1024` bytes (`413`) y aplica un *rate limit* en memoria de 120 peticiones por minuto por IP (hasheada con una sal aleatoria que rota cada minuto, sin conservar IPs en texto claro).
4. **Solo rutas publicadas**: antes de contar una vista o un evento, el Worker hace un `HEAD` interno contra `env.ASSETS` para comprobar que la ruta devuelve `200`:

```ts
async function published(path: string, origin: string, env: MetricsBindings): Promise<boolean> {
  const page = await env.ASSETS.fetch(new Request(origin + path, { method: "HEAD", redirect: "manual" }));
  return page.status === 200;
}
```

Así nadie puede ensuciar el panel enviando rutas inventadas o spam de URLs inexistentes. Lo mismo ocurre con el *referrer*: solo se guarda el dominio externo (descartando navegaciones internas del propio blog), y el país sale directamente de la propiedad `request.cf.country` que añade Cloudflare.

## Visitantes únicos diarios sin cookies en SQLite

El almacenamiento vive en un único Durable Object (`worker/metrics-store.ts`) respaldado por el SQLite integrado de Cloudflare. El esquema tiene cuatro tablas mínimas:

```sql
CREATE TABLE IF NOT EXISTS totals (
  day TEXT PRIMARY KEY, views INTEGER NOT NULL, visitors INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS counts (
  day TEXT NOT NULL, dimension TEXT NOT NULL, value TEXT NOT NULL, count INTEGER NOT NULL,
  PRIMARY KEY (day, dimension, value)
);
CREATE TABLE IF NOT EXISTS daily_salt (
  day TEXT PRIMARY KEY, secret BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS seen (
  digest BLOB PRIMARY KEY
);
```

¿Cómo se cuentan visitantes únicos diarios sin cookies ni IPs guardadas?

1. El Worker calcula un hash transitorio `SHA-256([ip, userAgent])` y nunca envía la IP ni el `User-Agent` al Durable Object.
2. El Durable Object genera cada día UTC un secreto aleatorio de 32 bytes (`daily_salt`) y firma ese digest con **HMAC-SHA-256**.
3. Intenta insertarlo con `INSERT OR IGNORE INTO seen VALUES (?) RETURNING 1`. Cada vista suma una a `views` en `totals`; solo si la fila es nueva suma también uno a `visitors`.
4. Al cambiar el día UTC (o cuando salta la alarma programada con `storage.setAlarm` para la medianoche siguiente), borra `daily_salt` y vacía `seen` dentro de la misma transacción.

El recuento es una estimación. Dos personas con la misma IP y el mismo `User-Agent` cuentan como una, y un lector que cambia de red puede contar dos veces.

Al borrar el secreto diario se descarta el identificador de ese día. Las tablas `totals` y `counts` purgan automáticamente cualquier dato con más de 90 días de antigüedad.

Además, para evitar explosión de cardinalidad en dimensiones controladas por el cliente (`referrer`, parámetros `utm_*`, enlaces `outbound`), cada dimensión dinámica tiene un límite de 100 valores distintos al día; a partir de ahí todo se agrupa bajo `(otros)`.

## Lectura segura desde el panel privado

El endpoint de consulta `GET /api/s?desde=YYYY-MM-DD&hasta=YYYY-MM-DD` devuelve los totales diarios y las sumas agrupadas por dimensión en ese rango (siempre dentro de la ventana de 90 días).

Para autenticarlo sin gestionar sesiones ni OAuth, el Worker guarda únicamente el hash `STATS_KEY_SHA256` en sus variables y compara el token `Bearer` recibido aplicando SHA-256 y una comparación en tiempo constante:

```ts
export async function authorized(header: string | null, hash: string): Promise<boolean> {
  const match = header?.match(/^Bearer ([a-f0-9]{64})$/);
  if (!match || !/^[a-f0-9]{64}$/.test(hash)) return false;
  const actual = await sha256(match[1]);
  let difference = 0;
  for (let i = 0; i < actual.length; i++) {
    difference |= actual[i] ^ Number.parseInt(hash.slice(i * 2, i * 2 + 2), 16);
  }
  return difference === 0;
}
```

Mi panel privado, que corre en la red interna sobre Tailscale igual que el resto de servicios que conté en [la guía del servidor doméstico con Nextcloud y Tailscale](/posts/servidor-personal-nextcloud-tailscale/), consulta `/api/s` periódicamente y pinta las métricas de ambos sitios juntos.

## Cloudflare Web Analytics frente a este enfoque

- **Recuento.** Los informes de Cloudflare pueden usar muestreo. Mi Worker cuenta cada vista que pasa los filtros.
- **Recogida de datos.** Los bloqueadores pueden impedir que se cargue el script externo de Cloudflare. Mi cliente envía la petición a `POST /api/v` en el propio dominio.
- **Eventos propios.** Además de las vistas, mido la profundidad de lectura, el tiempo visible, las copias de código y los clics en RSS.
- **Privacidad.** Ambos sistemas funcionan sin cookies. Mi Worker también respeta DNT y GPC y no guarda direcciones IP en claro.
- **Mantenimiento.** Cloudflare se encarga de su servicio. Yo mantengo unas 600 líneas de código y seis pruebas automatizadas.

Los tests (`worker/metrics.test.ts`) se ejecutan en menos de un segundo con el runner nativo de Node (`node --import tsx --test`) y `node:sqlite` en memoria, verificando agrupación por día, reinicio de únicos a medianoche, límite de cardinalidad, rechazo de bots/rutas falsas y autenticación de `/api/s` sin necesidad de levantar Wrangler ni tocar red.

## Limitaciones que asumo a propósito

No es una suite de analítica completa ni pretende serlo:

- **Sin visitantes únicos entre días**: al borrar `daily_salt` y `seen` cada medianoche UTC, un lector que vuelve dos días seguidos cuenta como un visitante único cada día. Es el precio directo de no guardar identificadores persistentes.
- **Un único Durable Object**: `idFromName("site")` simplifica mucho las consultas y las transacciones síncronas. Para un blog técnico sobra; con tráfico masivo habría que particionar por día o región.
- **Lectores invisibles**: quien navega con DNT/GPC activado o sin JavaScript no aparece en los números. Prefiero aceptar ese margen de error antes que ignorar sus preferencias.

De momento mantengo Cloudflare Web Analytics en paralelo para comparar: en la semana del 12 al 18 de diciembre contó 88 páginas vistas y mi sistema 71. Los datos muestreados de Cloudflare y los filtros de privacidad y bots de mi Worker podrían explicar parte de la diferencia.

A cambio tengo métricas sin muestreo, cero cookies, latencia imperceptible y un código que puedo leer entero en cinco minutos.

---
title: "Programar desde el móvil en mi servidor: T3 Code y Kanvas"
section: "Infraestructura"
language: "es"
excerpt: "Cómo montar un entorno para programar desde el móvil en un servidor doméstico Linux con Tailscale, T3 Code, Kanvas, Docker, systemd y servicios propios."
coverImage: "/assets/blog/editorial-cover.png"
date: "2026-12-02T15:15:00.000Z"
author:
  name: Sergio Rodriguez
  picture: "/assets/blog/authors/jj.jpeg"
ogImage:
  url: "/assets/blog/social-preview.png"
---

En el [artículo anterior sobre el servidor doméstico](/posts/servidor-personal-nextcloud-tailscale/) conté cómo convertí una torre vieja en una pequeña infraestructura con Ubuntu Server, Docker, Tailscale, Nextcloud, Jellyfin y monitorización con Prometheus y Grafana.

Al final de aquel texto dejé una lista de cosas pendientes y una frase bastante cierta: un servidor doméstico nunca se termina.

Un par de meses después, la máquina sigue siendo la misma torre —un Ryzen 5 2600 con 16 GB de RAM y los mismos cuatro discos—, pero el uso que le doy ha cambiado bastante. Ya no es solo el sitio donde guardo archivos o veo películas. Ahora ejecuta cerca de una veintena de servicios entre contenedores Docker y unidades de `systemd`, y se ha convertido en el entorno desde el que programo y coordino proyectos incluso desde el móvil.

El mapa general ha pasado a parecerse más a esto:

```text
                        ┌──────────────────────┐
                        │  Móvil / Portátil    │
                        └──────────┬───────────┘
                                   │
                               Tailscale
                                   │
                        ┌──────────▼───────────┐
                        │      sk-server       │
                        │    Ubuntu Server     │
                        └──────────┬───────────┘
                                   │
         ┌─────────────────────────┼─────────────────────────┐
         │                         │                         │
   Capa de entrada           Entorno de IA              Servicios
   y observabilidad          y desarrollo               y proyectos
         │                         │                         │
   Server Hub                T3 Code (:3773)           Nextcloud / Jellyfin
   DiskScope                 Kanvas (:8770)            TeiTraining
   Power Dashboard           kanvas-auto / mail        BassDojo Studio
   Port Manager              Folio (:3456)             Consultora OS
   Prometheus / Grafana      Orquestador IA            Casa en común / Minecraft
```

No todo ha crecido a lo loco, pero sí siguiendo una regla práctica: cada vez que aparecía una fricción real en el día a día, en lugar de buscar una suscripción externa, montaba un servicio pequeño en el servidor.

---

## Docker Compose y `systemd --user`: qué va en cada sitio

En la primera versión casi todo vivía en contenedores. Eso sigue siendo cierto para las aplicaciones web, las bases de datos y la observabilidad: [Docker Compose](https://docs.docker.com/compose/) hace muy fácil levantar, aislar y reconstruir servicios sin contaminar el host.

Pero al empezar a usar el servidor como entorno de desarrollo remoto apareció otro tipo de herramienta: servicios que necesitan hablar directamente con mis repositorios locales, con los *worktrees* de Git, con binarios de usuario o con otros demonios del sistema.

Para esos casos utilizo servicios de usuario de `systemd` (`systemd --user`):

```text
Docker Compose
├── Aplicaciones web y APIs (Nextcloud, TeiTraining, BassDojo Studio, Casa en común...)
├── Observabilidad y sistema (Prometheus, Grafana, DiskScope, Power Dashboard, Port Manager)
└── Portal de acceso (Server Hub)

systemd --user
├── T3 Code (servidor de sesiones de desarrollo asistido por IA)
├── Kanvas (tableros Kanban compartidos con agentes)
├── Folio (visor y editor de Markdown, PDF y Canvas)
├── Consultora OS (CRM y herramienta interna de gestión)
├── Minecraft Control (panel local del servidor de Minecraft)
└── Timers: kanvas-auto y kanvas-mail
```

Separar ambos mundos evita hacer malabares con permisos de volúmenes o exponer el socket de Docker donde no hace falta. Lo que es una app empaquetada va en contenedor; lo que forma parte de mi entorno de trabajo corre como servicio de usuario.

---

## Servicios propios en un servidor doméstico Linux

Nextcloud, Jellyfin, Prometheus y Grafana siguen funcionando exactamente igual que antes, con semanas de *uptime* sin dar guerra. Lo interesante es lo que ha crecido alrededor de esa base.

### Infraestructura, control de discos y observabilidad

Cuando pasas de cinco contenedores a casi veinte, el primer problema deja de ser instalar cosas y pasa a ser **saber qué tienes corriendo, dónde escucha y cómo está el hardware**.

- **Server Hub (`:8088`)**: es la puerta de entrada. Un panel web en Docker que muestra todos los proyectos y servicios del servidor con tarjetas y capturas reales. Además descubre automáticamente servicios HTTP/HTTPS activos y tiene enrutado automático entre red local y Tailscale: si estoy en casa abre la IP de la LAN; si estoy fuera, redirige al instante por la IP privada de Tailscale. Un solo marcador en el móvil en lugar de memorizar diecisiete puertos.
- **DiskScope (`:8086`)**: un monitor de almacenamiento hecho en FastAPI. Con cuatro discos montados (SSD de sistema, SSD para proyectos Docker, HDD interno de 1 TB y USB externo de 1 TB), quería ver de un vistazo ocupación por directorio, salud **SMART**, volúmenes Docker y poder explorar, montar o desmontar dispositivos USB sin entrar siempre por SSH.
- **Power Dashboard (`:8085`)**: ya estaba asomando en el artículo anterior, pero ahora está asentado. Lee métricas de Prometheus y guarda en SQLite el histórico de potencia en vatios, la energía acumulada en kWh y el coste estimado aplicando las franjas de la tarifa **PVPC 2.0TD**. Tener la máquina encendida 24/7 da bastante más tranquilidad cuando sabes exactamente cuánto cuesta al mes.
- **Port Manager (`:8765`)**: un inventario web de solo lectura que cruza los puertos TCP/UDP publicados por Docker con los sockets en escucha del host. Sirve para una cosa muy concreta: comprobar en dos segundos qué puertos están libres antes de desplegar algo nuevo y verificar que nada escucha en `0.0.0.0` cuando debería estar solo en `127.0.0.1` o en la interfaz de Tailscale.
- **Monitorización de GPU (`drm-exporter`, `:9401`)**: sumado a `node-exporter`, envía métricas de la gráfica a Prometheus y Grafana para completar el cuadro de observabilidad.

### Proyectos propios, CRM interno y Minecraft con PaperMC

Al final del primer artículo mencioné que quería usar el servidor como plataforma para desplegar proyectos propios. Esa parte es la que más vida le ha dado a la torre:

- **TeiTraining (`:8081`)**: la plataforma de entrenamientos del club de slalom que adelanté entonces. Corre en Docker con frontend web, API y su propia instancia de PostgreSQL 17 para gestionar temporadas, sesiones, calendarios y seguimiento de deportistas.
- **BassDojo Studio (`:8090`)**: un editor web de vídeo para covers de bajo. Combina el vídeo de cámara, el audio MP3 grabado aparte y la tablatura; sincroniza vídeo y audio automáticamente por correlación cruzada (con ajuste fino en milisegundos) y exporta el MP4 final listo para publicar.
- **Consultora OS (`:3010`)**: un pequeño CRM y herramienta interna hecha a medida en Next.js y SQLite para la consultora informática que quiero montar —gestión de clientes, prospección, catálogo y finanzas, sin depender de SaaS externos—. Como todavía está tomando forma, le dedicaré un artículo propio más adelante.
- **Casa en común (`:8000`)**: una aplicación sencilla en Flask y SQLite, pensada para usarse desde el móvil, para llevar los gastos compartidos del piso, recibos y reparto de saldos sin depender de aplicaciones externas.
- **Servidor de Minecraft con [PaperMC](https://papermc.io/) y panel propio (`:8877`)**: un servidor de Minecraft Java corriendo en Docker con PaperMC y copias de seguridad automáticas programadas, acompañado de un panel web propio en Python restringido únicamente a la red local para arrancar, detener, consultar estado y lanzar backups sin abrir una terminal cada vez que alguien quiere jugar.

---

## Cómo programar desde el móvil con Tailscale, Kanvas y T3 Code

La parte que más ha cambiado mi flujo de trabajo en los últimos meses no es ningún contenedor multimedia, sino la forma en la que desarrollo proyectos sobre el servidor cuando no estoy sentado delante del ordenador.

Programar desde un teléfono por SSH puro es viable para una emergencia, pero incómodo para cualquier tarea real: te peleas con el teclado, el tamaño de pantalla y sesiones que se cortan al cambiar de cobertura. La alternativa que me está funcionando bien consiste en **dejar que el servidor ejecute el trabajo pesado y usar el móvil como centro de control**: planificar, aprobar tareas, revisar resultados y dar dirección a los agentes.

La arquitectura descansa en varias piezas que encajan entre sí:

```text
   ┌──────────────────────────┐        ┌──────────────────────────┐
   │  Audio en WhatsApp       │        │    Navegador del móvil   │
   │  ──► Instinct ──► Correo │        │       (Tailscale)        │
   └────────────┬─────────────┘        └──────┬──────────┬────────┘
                │                             │          │
                ▼              ┌──────────────▼──┐    ┌──▼──────────────┐
         ┌─────────────┐       │  Kanvas (:8770) │    │ T3 Code (:3773) │
         │ kanvas-mail │──────►│   (XMihura)     │    │  sesiones IA    │
         └─────────────┘       └────────┬────────┘    └────────▲────────┘
                                        │                      │
                                        │   ~/boards/*.json    │  worktrees + ramas Git
                                        ▼                      │
                               ┌───────────────────────────────┴────────┐
                               │              kanvas-auto               │
                               │         (timer systemd --user)         │
                               └───────────────────────┬────────────────┘
                                                       │
                                                       ▼
                                               ┌───────────────┐
                                               │ Folio (:3456) │
                                               │ revisión docs │
                                               └───────────────┘
```

### 1. Acceso privado con Tailscale sin abrir puertos

Nada de esto está expuesto a Internet público. Todo el tráfico entre el móvil y `sk-server` viaja cifrado por la red privada de [Tailscale](https://tailscale.com/).

Eso simplifica enormemente la seguridad y el mantenimiento: no hay puertos abiertos en el router, no hay paneles de administración expuestos a bots y puedo abrir cualquiera de las interfaces web desde el navegador del teléfono exactamente igual que si estuviera en la red de casa.

### 2. Kanvas de XMihura como tablero compartido con agentes

La pieza de coordinación es [Kanvas](https://github.com/XMihura/Kanvas), creado por XMihura. Es un tablero Kanban muy ligero pensado específicamente para compartir tareas entre humanos y agentes de código.

Tiene un flujo de estados muy claro:

```text
proposed ──► todo ──► doing ──► review ──► done
```

El reparto de responsabilidades es lo que hace que funcione bien desde el móvil:

- Los agentes proponen tareas (`proposed`), toman las que están listas (`doing`), dejan notas o preguntas y, cuando terminan, las pasan a `review` con un resumen verificable.
- Yo solo apruebo propuestas (`todo`), respondo dudas o acepto/devuelvo revisiones (`done`).

En el servidor, Kanvas corre como servicio de usuario escuchando únicamente en local y en la interfaz de Tailscale:

```bash
kanvas serve --saved --no-open --tailscale --port 8770
```

Un detalle práctico que me ha ahorrado muchos líos: los archivos `kanvas.json` no viven dentro de cada repositorio, sino centralizados en `~/boards/<proyecto>/kanvas.json`. De ese modo, si hay varios *worktrees* de Git abiertos en paralelo sobre el mismo proyecto, todos los agentes leen y escriben el mismo tablero sin generar conflictos ni ensuciar el historial de commits.

### 3. De un audio en WhatsApp a un worktree: Instinct, `kanvas-mail` y `kanvas-auto`

Tener un tablero accesible desde el móvil está bien, pero lo que de verdad quita fricción cuando vas caminando o estás fuera de casa es no tener que abrir ni el navegador ni escribir en una pantalla pequeña.

Aquí entra un atajo que uso cada vez más: **grabar un audio en WhatsApp para Instinct**.

El recorrido completo funciona así:

```text
Audio en WhatsApp
      │
      ▼
  Instinct (interpreta la idea y redacta el correo)
      │
      ▼
  kanvas-mail (detecta el correo y actualiza Kanvas)
      │
      ▼
  kanvas-auto (detecta la tarea lista y abre hilo en T3 Code)
```

Le mando una nota de voz normal a Instinct explicándole qué quiero hacer —una mejora en un proyecto, un fallo que corregir o aprobar una tarea concreta—. Instinct traduce ese audio en un correo estructurado hacia el buzón del servidor con un asunto que entiende `kanvas-mail` (por ejemplo, para un proyecto ficticio `mi-proyecto`):

```text
Kanvas mi-proyecto: Artículos | Nuevo post sobre servicios del servidor
Kanvas mi-proyecto: aprobar MP-04
Kanvas mi-proyecto: nota MP-04
Kanvas mi-proyecto: hecho MP-04
Kanvas mi-proyecto: estado
```

En el servidor, dos *timers* ligeros de `systemd --user` cierran el bucle cada pocos minutos:

- **`kanvas-mail`**: revisa los correos no leídos de remitentes permitidos. Si llega una propuesta nueva, la crea en `~/boards/<proyecto>/kanvas.json` usando el cuerpo del correo como descripción y la firma como `instinct`. Si llega un comando de gestión (`aprobar`, `revisar`, `hecho`, `devolver`, `nota` o `estado`), aplica el cambio directamente en el tablero y responde por correo con la confirmación.
- **`kanvas-auto`**: vigila los tableros configurados. En cuanto una tarea pasa a aprobada (`todo`) y tiene sus dependencias resueltas, lanza automáticamente un hilo en T3 Code dentro de su propio *worktree* y rama de Git, eligiendo el modelo adecuado. Si añado una nota respondiendo a una duda o pidiendo cambios, la reenvía al hilo correspondiente; y cuando el agente termina y mueve la tarea a `review` —o se bloquea y lanza una pregunta—, me llega un aviso por correo con el resumen.

El resultado es que puedo dictar una idea en diez segundos por WhatsApp y, para cuando vuelvo a mirar el teléfono, la tarea ya está en Kanvas, con su rama creada y un agente trabajando en ella dentro del servidor.

### 4. T3 Code en el servidor como motor de ejecución

**T3 Code** corre como servicio permanente (`t3code.service`) en el puerto `3773` del servidor. Al ejecutarse directamente en `sk-server`, los agentes tienen acceso a las herramientas reales del proyecto: Node, Python, Docker, Git, tests y linters.

Desde el móvil puedo entrar en la interfaz web de T3 Code por Tailscale para:

- seguir en tiempo real un hilo que ha arrancado `kanvas-auto`;
- abrir una sesión manual rápida para investigar un fallo o pedir un cambio concreto;
- revisar archivos modificados, logs o salidas de compilación sin consumir batería ni CPU del teléfono.

Como cada tarea de larga duración puede aislarse en su propio *worktree*, es posible tener trabajo en marcha en paralelo sin pisar la rama principal ni dejar cambios a medias mezclados.

---

## Revisar borradores y documentación desde el móvil con Folio

A medida que los agentes empezaron a generar planes de arquitectura, reportes y borradores largos —como este mismo artículo—, leer Markdown crudo en una terminal o en un hilo de chat desde el móvil se volvió incómodo.

Ahí entró **Folio** (`:3456`), otro servicio propio corriendo con `systemd --user`. Es un visor y editor rápido de Markdown, PDF y Canvas visual sin base de datos: las carpetas y los archivos `.md` y `.pdf` en disco son la fuente de verdad.

Lo interesante para este flujo es que expone una API mínima para agentes:

```bash
curl -X POST http://100.x.x.x:3456/api/agent/upload \
  -H "Content-Type: application/json" \
  -d '{
    "folder": "Blog",
    "filename": "borrador.md",
    "content": "## Borrador...",
    "tags": ["revision"]
  }'
```

*(La dirección `100.x.x.x` es un marcador de ejemplo para la IP de Tailscale del servidor; el servicio vive solo en la red privada y admite autenticación con token Bearer si se comparte red).*

Con eso, un agente puede redactar un documento o un artículo, subirlo automáticamente a Folio y dejármelo listo en una interfaz cómoda para leer desde el móvil con tipografía limpia, modo oscuro, notas e historial de iteraciones antes de llevarlo a producción.

---

## Cómo se ve una sesión real desde el teléfono

En la práctica, un ciclo completo fuera de casa suele ser bastante menos épico y mucho más cotidiano de lo que suena:

1. Me acuerdo de una mejora o un artículo pendiente y le grabo un audio en WhatsApp a Instinct (o lo apunto directamente en Kanvas).
2. Instinct envía el correo con la tarea, `kanvas-mail` la detecta y la mete en el tablero.
3. Apruebo la tarea desde Kanvas —o con otro audio/correo de confirmación—.
4. `kanvas-auto` detecta la tarea lista y abre un hilo en T3 Code en un *worktree* nuevo.
5. Si el agente necesita una decisión, me llega el aviso; respondo desde Kanvas, por correo o entrando un momento en T3 Code.
6. Cuando termina, reviso el resumen en Kanvas, el código en T3 Code o el texto ya maquetado en Folio.

No sustituye a sentarse delante de un monitor grande para diseñar una arquitectura compleja desde cero o depurar algo delicado con calma. Pero para avanzar proyectos personales, mantener el servidor, preparar borradores y desbloquear tareas en ratos muertos, el cambio es enorme.

---

## Qué queda pendiente

Aunque la torre ya hace bastante más de lo que imaginaba cuando instalé Ubuntu Server por primera vez, la lista de mejoras nunca llega a cero:

- terminar de unificar el acceso interno con HTTPS mediante Tailscale Serve o un reverse proxy para dejar atrás las URLs con puerto;
- automatizar de una vez las copias de seguridad externas (sigue siendo la asignatura pendiente del primer artículo);
- pulir los paneles y alertas para que el servidor avise antes de que un disco se llene o un servicio falle.

Lo que empezó como una torre vieja para montar Nextcloud ha terminado convirtiéndose en mi entorno principal de desarrollo remoto. Y lo mejor es que todo corre bajo mi control, en casa, sin depender de nadie más.

Si te interesa ver cómo empezó todo esto, tienes la primera parte en [Nextcloud con Tailscale en un PC viejo: servidor con Docker](/posts/servidor-personal-nextcloud-tailscale/). También cuento cómo controlar varios equipos en [monitorización de equipos y sesiones RDP](/posts/rdp-session-monitoring/) o cómo aprovechar hardware antiguo desde el teléfono con [un centro multimedia controlado con TV Remote](/posts/linux-tv-remote/).

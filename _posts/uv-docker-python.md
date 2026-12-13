---
title: "uv con Docker: Dockerfiles rápidos para Python"
section: "Python"
language: "es"
excerpt: "Cómo usar uv en Docker para acelerar builds de Python con caché de capas, variables de entorno recomendadas y Dockerfiles multi-stage."
coverImage: "/assets/blog/editorial-cover.png"
date: "2026-12-13T12:00:00.000Z"
author:
  name: Sergio Rodriguez
  picture: "/assets/blog/authors/jj.jpeg"
ogImage:
  url: "/assets/blog/social-preview.png"
---

Si ya utilizas `uv` en local (como explicaba en la [guía de uv para Python](/posts/uv-python/)), el siguiente paso es llevarlo a Docker. Sustituir `pip install -r requirements.txt` por `uv sync` reduce el tiempo de construcción de las imágenes, mantiene las mismas versiones entre entornos mediante `uv.lock` y simplifica los builds multi-stage.

Sin embargo, meter un `uv sync` sin más en un `Dockerfile` suele provocar tres fallos habituales: invalidar la caché de Docker cada vez que editas un archivo `.py`, copiar tu `.venv` local dentro del contenedor o dejar herramientas de compilación en la imagen final.

La referencia oficial está en la [guía de integración de uv con Docker](https://docs.astral.sh/uv/guides/integration/docker/). A continuación resumo cómo encajan las piezas en un flujo reproducible.

## Cómo instalar `uv` en un Dockerfile

Hay dos formas limpias de disponer de `uv` dentro de una imagen sin instalar `curl` ni ejecutar scripts en cada build.

### Copiar el binario desde la imagen oficial

Es la opción más flexible si ya partes de una imagen base concreta, como `python:3.12-slim-bookworm` o una imagen interna:

```dockerfile
FROM python:3.12-slim-bookworm

COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/
```

> En producción conviene fijar una versión concreta en lugar de `:latest` (por ejemplo, `ghcr.io/astral-sh/uv:0.6.14` o un digest SHA256) para que una actualización futura no cambie builds ya validados.

### Partir de una imagen oficial de `uv` con Python

Astral publica imágenes que ya incluyen `uv` y una versión específica de Python preinstalada:

```dockerfile
FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim
```

Es la vía más directa cuando no necesitas una imagen base personalizada.

## Variables de entorno recomendadas

Antes de ejecutar `uv sync`, conviene definir cuatro variables de entorno que evitan avisos y mantienen limpia la imagen final:

| Variable | Qué hace | Por qué conviene en Docker |
| --- | --- | --- |
| `UV_COMPILE_BYTECODE=1` | Compila archivos `.pyc` al instalar paquetes | Acelera el arranque del contenedor a cambio de algo más de tiempo en el build |
| `UV_LINK_MODE=copy` | Copia los paquetes desde la caché en vez de usar hardlinks | Evita avisos al usar `--mount=type=cache` en sistemas de archivos distintos |
| `UV_NO_DEV=1` | Omite las dependencias de desarrollo | Mantiene fuera de producción linters, `pytest` y utilidades locales |
| `UV_PYTHON_DOWNLOADS=0` | Impide que `uv` descargue otra versión de Python | Asegura que se usa únicamente el intérprete de la imagen base |

En el `Dockerfile` se agrupan en una sola instrucción `ENV`:

```dockerfile
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_NO_DEV=1 \
    UV_PYTHON_DOWNLOADS=0
```

## Caché de capas con `uv sync` y BuildKit

El fallo más habitual al dockerizar un proyecto Python es ejecutar `COPY . /app` antes de instalar las dependencias. Cuando haces eso, cualquier cambio en el código fuente invalida la capa de instalación y obliga a reinstalar todos los paquetes.

Con `uv` la instalación se separa en dos pasos:

```text
1. Montar pyproject.toml + uv.lock
   → uv sync --locked --no-install-project   (capa cacheada)
2. COPY . /app
   → uv sync --locked                        (solo instala tu código)
```

De este modo, mientras no cambien las dependencias, Docker reutiliza la primera capa y el rebuild solo tarda unos segundos.

```dockerfile
FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim

WORKDIR /app

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_NO_DEV=1 \
    UV_PYTHON_DOWNLOADS=0

# 1. Instalar únicamente dependencias externas (capa cacheable)
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=uv.lock,target=uv.lock \
    --mount=type=bind,source=pyproject.toml,target=pyproject.toml \
    uv sync --locked --no-install-project

# 2. Copiar el código del proyecto e instalarlo
COPY . /app
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked

# Colocar el entorno virtual al principio del PATH
ENV PATH="/app/.venv/bin:$PATH"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
```

Qué hace cada opción:

- `--mount=type=cache,target=/root/.cache/uv`: conserva la caché de descargas entre builds en BuildKit sin añadir ese peso a la imagen final.
- `--locked`: comprueba que `uv.lock` coincide con `pyproject.toml` y detiene el build si están desincronizados.
- `--no-install-project`: instala solo las dependencias externas en la primera capa, dejando el paquete propio para el paso siguiente.
- `ENV PATH="/app/.venv/bin:$PATH"`: permite lanzar directamente `python`, `uvicorn` o `gunicorn` sin pasar por `uv run`.

### Si tu servidor no tiene BuildKit (`buildx`)

Las opciones `--mount=type=cache` y `--mount=type=bind` requieren BuildKit (`docker-buildx-plugin`). Si al construir aparece `the --mount option requires BuildKit`, puedes mantener la misma caché de capas copiando primero los metadatos y pasando `--no-cache` a `uv`:

```dockerfile
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-install-project --no-cache

COPY . /app
RUN uv sync --locked --no-cache
```

En la versión multi-stage solo habría que añadir `--no-editable` a ambos `uv sync`.

![Captura de terminal de docker build reutilizando la caché de uv sync tras editar una línea de código](/assets/blog/uv-docker-python/terminal-cache-rebuild-es.webp)

> Salida real al reconstruir un proyecto mínimo de FastAPI y Uvicorn tras editar `src/app/main.py`: el paso `uv sync --locked --no-install-project` se reutiliza desde caché y solo se reinstala el paquete propio.

## Dockerfile multi-stage para producción

El ejemplo anterior es suficiente para desarrollo o servicios sencillos, pero la imagen resultante sigue incluyendo el binario de `uv` y cualquier compilador que hayas necesitado para dependencias nativas (como `gcc` o `build-essential`).

Un build multi-stage separa la construcción (`builder`) de la imagen de ejecución:

```text
Fase builder (python-slim + uv + compiladores)
  → genera /app/.venv
        │
        ▼ COPY --from=builder
Fase runtime (python-slim + appuser + /app/.venv)
```

```dockerfile
# --- Fase 1: construcción ---
FROM python:3.12-slim-bookworm AS builder

COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

WORKDIR /app

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_NO_DEV=1 \
    UV_PYTHON_DOWNLOADS=0

# Instalar dependencias externas primero
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=uv.lock,target=uv.lock \
    --mount=type=bind,source=pyproject.toml,target=pyproject.toml \
    uv sync --locked --no-install-project --no-editable

# Copiar código e instalar el proyecto en modo no editable
COPY . /app
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-editable

# --- Fase 2: ejecución ---
FROM python:3.12-slim-bookworm

WORKDIR /app

RUN useradd --create-home --shell /bin/sh appuser

COPY --from=builder --chown=appuser:appuser /app/.venv /app/.venv

ENV PATH="/app/.venv/bin:$PATH"

USER appuser

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
```

### Matiz importante sobre `--no-editable`

El multi-stage anterior copia únicamente `/app/.venv` a la imagen final. Esto funciona cuando el proyecto define un `[build-system]` en `pyproject.toml`, porque `--no-editable` instala tu paquete completo dentro de `site-packages`.

Si tu proyecto es una aplicación con scripts sueltos o una carpeta `src/` sin `[build-system]`, el código no se instala dentro de `.venv`. En ese caso copia también el directorio de la aplicación a la fase final:

```dockerfile
COPY --from=builder --chown=appuser:appuser /app/.venv /app/.venv
COPY --from=builder --chown=appuser:appuser /app/src /app/src
```

Usa siempre la misma versión menor de Python y la misma base de sistema operativo en ambas fases (`python:3.12-slim-bookworm`) para que los enlaces simbólicos del entorno virtual y las bibliotecas compartidas sigan coincidiendo.

![Gráfica comparativa de tamaño de imagen en MB y tiempo de rebuild tras editar una línea entre uv multi-stage, pip clásico y uv single-stage](/assets/blog/uv-docker-python/benchmark-es.webp)

> Medición real sobre una API de FastAPI y Uvicorn (14 paquetes) con `python:3.12-slim-bookworm`. Multi-stage reduce 80 MB frente a single-stage y elimina `uv` y `pytest` de la imagen final; single-stage ofrece el rebuild local más rápido al no recopiar `.venv` entre fases.

## El `.dockerignore` mínimo

Crea un `.dockerignore` en la raíz del proyecto antes de construir la imagen:

```text
.venv
__pycache__
*.pyc
.git
.gitignore
.pytest_cache
.mypy_cache
.ruff_cache
dist
```

> Si no excluyes `.venv`, el comando `COPY . /app` sobrescribirá el entorno virtual creado dentro del contenedor con el `.venv` de tu máquina local, provocando errores de intérprete al arrancar.

## Conflictos de versiones al trabajar con varios repositorios

Uno de los mayores cambios al pasar de `pip` a `uv` dentro de Docker aparece cuando no especificas bien los rangos de versiones, sobre todo si tu aplicación depende de varios repositorios propios empaquetados entre sí (el flujo con paquetes privados que describo en la [guía de Forgejo y CI/CD](/posts/guia-workflows/)).

Con `pip`, si el proyecto principal y uno de los paquetes internos de los que depende piden versiones distintas de una misma dependencia, es habitual que el `docker build` termine igual: `pip` instala la versión que considera válida para ese entorno concreto —a veces dejando solo un aviso de conflicto en el log— y el contenedor arranca.

`uv` se comporta de forma opuesta: resuelve el grafo completo de dependencias de forma estricta y, si detecta que un paquete interno y el proyecto principal (o dos dependencias transitivas) no son compatibles, **te señala exactamente dónde está el choque pero no construye la imagen**.

Esto suele aparecer en dos situaciones muy concretas:

- **Subdependencias incompatibles entre repositorios:** el repositorio A fija una versión (por ejemplo `numpy==2.0`), el repositorio B que depende de A exige `numpy>2.1` y el build se frena hasta que alineas los rangos en `pyproject.toml`, publicas o actualizas el paquete y regeneras `uv.lock`.
- **`requires-python` más amplio que el de tus dependencias:** como ya explicaba en la [guía de uv para Python](/posts/uv-python/), `uv` exige que las dependencias sean válidas para **todas** las versiones declaradas en `requires-python`, no solo para el Python que corre en el contenedor. Si tu `Dockerfile` usa `python:3.12-slim` pero `pyproject.toml` declara `requires-python = ">=3.10"` y una dependencia (como `astropy>=7.2` o un paquete interno) requiere `>=3.11`, con `pip` el contenedor compila en 3.12 sin quejarse; con `uv` el build falla hasta que actualizas `requires-python = ">=3.11"`.

Al principio puede parecer que `uv` «rompe» un Dockerfile que antes funcionaba con `pip`, pero en realidad está sacando a la luz incoherencias de versiones que antes pasaban desapercibidas hasta fallar en ejecución.

> Si instalas paquetes desde un registro privado como Forgejo durante el build, pasa las credenciales mediante `--mount=type=secret` en lugar de `ARG` o `ENV` para no guardarlas en las capas de la imagen. Si el registro usa una CA interna, añade `UV_SYSTEM_CERTS=true` tras ejecutar `update-ca-certificates`.

## Otros errores frecuentes

### Usar `uv run` en `CMD`

Si arrancas el contenedor con `CMD ["uv", "run", "python", "main.py"]`, `uv` intenta comprobar y sincronizar el entorno en tiempo de ejecución. Esto añade latencia al arranque y falla si el contenedor corre sin permisos de escritura o sin acceso a internet.

En producción añade `/app/.venv/bin` al `PATH` y ejecuta el binario directamente. Si necesitas usar `uv run`, pasa `--no-sync` (`uv run --no-sync ...`).

### Aviso de hardlinks con la caché de BuildKit

Si el log del build muestra `Failed to hardlink files; falling back to full copy`, falta `ENV UV_LINK_MODE=copy`. La caché montada por Docker está en un sistema de archivos distinto al de `/app/.venv` y no admite hardlinks.

### El build falla con `uv sync --locked`

Cuando `pyproject.toml` cambia y no se regenera `uv.lock`, `--locked` detiene el build a propósito. La solución no es quitar `--locked` del `Dockerfile`, sino ejecutar `uv lock` en local y confirmar el `uv.lock` actualizado en el repositorio.

![Captura de terminal comprobando el usuario appuser, la ausencia de uv y pytest en producción y el error de uv sync --locked al desincronizar pyproject.toml](/assets/blog/uv-docker-python/terminal-verify-locked-es.webp)

### La imagen base no coincide con `requires-python`

Si tienes `UV_PYTHON_DOWNLOADS=0`, el `Dockerfile` parte de `python:3.11-slim-bookworm` y tu proyecto pide `requires-python = ">=3.12"`, `uv` fallará inmediatamente indicando que no encuentra un intérprete compatible. Actualiza la imagen base en ambas fases del `Dockerfile` en lugar de dejar que descargue otro Python durante el build.

### Dependencias que necesitan compiladores nativos

Si algún paquete necesita `gcc` o `build-essential` para compilar extensiones en C, instálalos solo en la fase `builder` del Dockerfile multi-stage. Como la fase `runtime` únicamente copia `/app/.venv`, esas herramientas de compilación nunca llegan a la imagen de producción.

Si quieres repasar los comandos básicos antes de dockerizar un proyecto, tienes la [guía de uv para Python](/posts/uv-python/). Si despliegas estos contenedores en un equipo propio con Docker Compose y acceso remoto, cuento la arquitectura completa en [Servidor doméstico con Docker, Tailscale y Nextcloud](/posts/servidor-personal-nextcloud-tailscale/).

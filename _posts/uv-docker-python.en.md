---
title: "uv with Docker: fast multi-stage Python Dockerfiles"
section: "Python"
language: "en"
excerpt: "How to use uv in Docker to speed up Python builds with BuildKit layer caching, recommended environment variables and multi-stage Dockerfiles."
coverImage: "/assets/blog/editorial-cover.png"
date: "2026-12-13T12:00:00.000Z"
author:
  name: Sergio Rodriguez
  picture: "/assets/blog/authors/jj.jpeg"
ogImage:
  url: "/assets/blog/social-preview.png"
---

If you already use `uv` locally (as covered in my [guide to uv for Python](/en/posts/uv-python/)), the next step is bringing it into Docker. Replacing `pip install -r requirements.txt` with `uv sync` cuts image build times, keeps versions consistent across environments via `uv.lock`, and simplifies multi-stage builds.

Dropping a bare `uv sync` into a `Dockerfile`, however, usually triggers three common mistakes: busting Docker's layer cache every time a `.py` file changes, copying your local `.venv` into the container, or shipping build tools into the final image.

The official reference is Astral's [Using uv in Docker guide](https://docs.astral.sh/uv/guides/integration/docker/). Below is how the pieces fit together in a reproducible workflow.

## How to install `uv` in a Dockerfile

There are two clean ways to add `uv` to an image without installing `curl` or running shell scripts on every build.

### Copy the binary from the official image

This is the most flexible option when you already start from a specific base image, such as `python:3.12-slim-bookworm` or an internal image:

```dockerfile
FROM python:3.12-slim-bookworm

COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/
```

> In production, pin a specific version instead of `:latest` (for example, `ghcr.io/astral-sh/uv:0.6.14` or a SHA256 digest) so future releases do not alter validated builds.

### Start from an official `uv` Python image

Astral publishes images that already bundle `uv` alongside a specific Python version:

```dockerfile
FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim
```

This is the most direct choice when you do not need a custom base image.

## Recommended environment variables

Before running `uv sync`, set four environment variables to avoid warnings and keep the final image clean:

| Variable | What it does | Why it matters in Docker |
| --- | --- | --- |
| `UV_COMPILE_BYTECODE=1` | Compiles `.pyc` files during installation | Faster container startup in exchange for slightly longer build times |
| `UV_LINK_MODE=copy` | Copies packages from cache instead of hardlinking | Avoids warnings when using `--mount=type=cache` across filesystems |
| `UV_NO_DEV=1` | Skips development dependencies | Keeps linters, `pytest` and local tools out of production |
| `UV_PYTHON_DOWNLOADS=0` | Disables automatic Python downloads | Ensures `uv` only uses the base image's Python interpreter |

In your `Dockerfile`, group them in a single `ENV` instruction:

```dockerfile
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_NO_DEV=1 \
    UV_PYTHON_DOWNLOADS=0
```

## Layer caching with `uv sync` and BuildKit

The most common mistake when containerizing a Python project is running `COPY . /app` before installing dependencies. Doing that invalidates the dependency layer on every source edit and forces Docker to reinstall every package.

With `uv`, split installation into two steps:

```text
1. Bind-mount pyproject.toml + uv.lock
   → uv sync --locked --no-install-project   (cached layer)
2. COPY . /app
   → uv sync --locked                        (installs only your code)
```

As long as dependencies stay the same, Docker reuses the first layer and rebuilds take only a few seconds.

```dockerfile
FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim

WORKDIR /app

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_NO_DEV=1 \
    UV_PYTHON_DOWNLOADS=0

# 1. Install external dependencies only (cached layer)
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=uv.lock,target=uv.lock \
    --mount=type=bind,source=pyproject.toml,target=pyproject.toml \
    uv sync --locked --no-install-project

# 2. Copy the project source and install it
COPY . /app
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked

# Put the virtual environment first on PATH
ENV PATH="/app/.venv/bin:$PATH"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
```

What each option does:

- `--mount=type=cache,target=/root/.cache/uv`: keeps `uv`'s download cache across BuildKit builds without adding that weight to the final image.
- `--locked`: verifies that `uv.lock` matches `pyproject.toml` and stops the build if they drift.
- `--no-install-project`: installs only third-party dependencies in the first layer, leaving your own package for the next step.
- `ENV PATH="/app/.venv/bin:$PATH"`: lets you run `python`, `uvicorn` or `gunicorn` directly without calling `uv run`.

### If your host does not have BuildKit (`buildx`)

Both `--mount=type=cache` and `--mount=type=bind` require BuildKit (`docker-buildx-plugin`). If `docker build` fails with `the --mount option requires BuildKit`, you can keep the same two-step layer caching by copying the metadata files first and passing `--no-cache` to `uv`:

```dockerfile
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-install-project --no-cache

COPY . /app
RUN uv sync --locked --no-cache
```

For the multi-stage version, simply add `--no-editable` to both `uv sync` commands.

![Terminal output of docker build reusing the uv sync dependency cache after a one-line code edit](/assets/blog/uv-docker-python/terminal-cache-rebuild-en.webp)

> Real output when rebuilding a minimal FastAPI and Uvicorn project after editing `src/app/main.py`: `uv sync --locked --no-install-project` hits the cache and only the project package itself is rebuilt.

## Multi-stage Dockerfile for production

The single-stage example works well for development or small services, but the resulting image still carries the `uv` binary and any compilers installed for native dependencies (such as `gcc` or `build-essential`).

A multi-stage build separates the `builder` stage from the runtime image:

```text
Builder stage (python-slim + uv + compilers)
  → builds /app/.venv
        │
        ▼ COPY --from=builder
Runtime stage (python-slim + appuser + /app/.venv)
```

```dockerfile
# --- Stage 1: builder ---
FROM python:3.12-slim-bookworm AS builder

COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

WORKDIR /app

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_NO_DEV=1 \
    UV_PYTHON_DOWNLOADS=0

# Install external dependencies first
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=uv.lock,target=uv.lock \
    --mount=type=bind,source=pyproject.toml,target=pyproject.toml \
    uv sync --locked --no-install-project --no-editable

# Copy source code and install the project non-editably
COPY . /app
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-editable

# --- Stage 2: runtime ---
FROM python:3.12-slim-bookworm

WORKDIR /app

RUN useradd --create-home --shell /bin/sh appuser

COPY --from=builder --chown=appuser:appuser /app/.venv /app/.venv

ENV PATH="/app/.venv/bin:$PATH"

USER appuser

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
```

### An important detail about `--no-editable`

The multi-stage example above only copies `/app/.venv` into the final image. That works when the project defines a `[build-system]` table in `pyproject.toml`, because `--no-editable` installs your package directly into `site-packages`.

If your repository is a flat app or a `src/` layout without `[build-system]`, your source files are not installed into `.venv`. In that case, copy the application directory into the runtime stage as well:

```dockerfile
COPY --from=builder --chown=appuser:appuser /app/.venv /app/.venv
COPY --from=builder --chown=appuser:appuser /app/src /app/src
```

Always use the same minor Python version and OS base in both stages (`python:3.12-slim-bookworm`) so virtual environment symlinks and shared libraries remain valid.

![Bar chart comparing final Docker image size in MB and one-line rebuild time across uv multi-stage, classic pip and uv single-stage](/assets/blog/uv-docker-python/benchmark-en.webp)

> Measured on a minimal FastAPI and Uvicorn API (14 packages) on `python:3.12-slim-bookworm`. Multi-stage trims 80 MB compared to single-stage and drops `uv` and `pytest` from runtime, while single-stage gives the fastest local rebuild because it does not copy `.venv` across stages.

## The minimal `.dockerignore`

Create a `.dockerignore` file at the root of your repository before building the image:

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

> Without excluding `.venv`, `COPY . /app` overwrites the container's virtual environment with your host `.venv`, causing missing-interpreter errors on startup.

## Version conflicts when working across multiple repositories

One of the biggest shifts when moving from `pip` to `uv` in Docker shows up when version constraints are loose or inconsistent, especially when an application depends on several internal repositories packaged for one another (the private-package workflow covered in my [Forgejo runners and CI/CD guide](/en/posts/guia-workflows/)).

With `pip`, if the main project and one of its internal packages require conflicting versions of a shared dependency, `docker build` often still succeeds: `pip` installs whatever version fits that container's environment—sometimes printing only a conflict warning—and the container boots anyway.

`uv` behaves the opposite way: it resolves the full dependency graph strictly and, if an internal package and the main repository (or two transitive dependencies) disagree, **it points out the exact conflict and refuses to build the image**.

This usually surfaces in two concrete scenarios:

- **Incompatible transitive dependencies across repositories:** repository A pins a version (for example `numpy==2.0`), repository B depends on A and requires `numpy>2.1`, and the build stops until you align the version ranges in `pyproject.toml`, publish or update the internal package, and regenerate `uv.lock`.
- **`requires-python` wider than your dependencies allow:** as explained in my [uv for Python guide](/en/posts/uv-python/), `uv` validates dependencies against **every** Python version declared in `requires-python`, not just the interpreter running inside the container. If your `Dockerfile` uses `python:3.12-slim` while `pyproject.toml` still says `requires-python = ">=3.10"` and a dependency (such as `astropy>=7.2` or an internal package) requires `>=3.11`, `pip` builds fine on 3.12 while `uv` fails until you update `requires-python = ">=3.11"`.

At first it can feel like `uv` broke a Dockerfile that used to work with `pip`, when it is actually surfacing version mismatches that previously slipped through until runtime.

> If you install packages from a private registry such as Forgejo during the build, pass credentials with `--mount=type=secret` rather than `ARG` or `ENV` so they are not baked into image layers. When the registry uses an internal CA, set `UV_SYSTEM_CERTS=true` after running `update-ca-certificates`.

## Other common pitfalls

### Running `uv run` in `CMD`

If your container starts with `CMD ["uv", "run", "python", "main.py"]`, `uv` tries to check and sync the environment at startup. That adds latency and fails in read-only or offline containers.

In production, add `/app/.venv/bin` to `PATH` and run the binary directly. If you need `uv run`, pass `--no-sync` (`uv run --no-sync ...`).

### Hardlink warnings with BuildKit cache mounts

If the build log prints `Failed to hardlink files; falling back to full copy`, `ENV UV_LINK_MODE=copy` is missing. Docker's mounted cache directory lives on a different filesystem from `/app/.venv` and does not support hardlinks.

### Builds failing on `uv sync --locked`

When `pyproject.toml` changes without regenerating `uv.lock`, `--locked` stops the build intentionally. The fix is not removing `--locked` from the `Dockerfile`, but running `uv lock` locally and committing the updated lockfile.

![Terminal output verifying the non-root appuser, absence of uv and pytest in runtime, and the uv sync --locked error when pyproject.toml drifts](/assets/blog/uv-docker-python/terminal-verify-locked-en.webp)

### Base image mismatch with `requires-python`

With `UV_PYTHON_DOWNLOADS=0`, if your `Dockerfile` starts from `python:3.11-slim-bookworm` while the project declares `requires-python = ">=3.12"`, `uv` fails immediately because no matching interpreter exists. Update the base image in both stages instead of letting `uv` download a second Python at build time.

### Dependencies requiring native compilers

If a package needs `gcc` or `build-essential` to compile C extensions, install those tools only in the `builder` stage of the multi-stage Dockerfile. Because the `runtime` stage only copies `/app/.venv`, build compilers never end up in the production image.

If you want a refresher on local `uv` commands before containerizing a project, check out the [uv Python package and project manager guide](/en/posts/uv-python/). If you deploy these containers on your own hardware with Docker Compose and remote access, I cover the full setup in [Home server with Docker, Tailscale and Nextcloud](/en/posts/servidor-personal-nextcloud-tailscale/).

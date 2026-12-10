---
title: "Coding from my phone on a home server: T3 Code and Kanvas"
section: "Infrastructure"
language: "en"
excerpt: "How I turned my Linux home server into a remote coding setup controlled from my phone with Tailscale, T3 Code, Kanvas, Docker, systemd and self-hosted tools."
coverImage: "/assets/blog/editorial-cover.png"
date: "2026-12-02T15:15:00.000Z"
author:
  name: Sergio Rodriguez
  picture: "/assets/blog/authors/jj.jpeg"
ogImage:
  url: "/assets/blog/social-preview.png"
---

In the [previous article about my home server](/en/posts/servidor-personal-nextcloud-tailscale/), I explained how I turned an old tower PC into a small infrastructure running Ubuntu Server, Docker, Tailscale, Nextcloud, Jellyfin and Prometheus + Grafana monitoring.

At the end of that post I left a to-do list and a fairly accurate remark: a home server is never finished.

A couple of months later, the machine is still the same tower —a Ryzen 5 2600 with 16 GB of RAM and the same four drives— but the way I use it has changed quite a bit. It is no longer just the place where I store files or stream media. It now runs close to twenty services across Docker containers and `systemd` units, and it has become the environment where I code and coordinate projects even from my phone.

The overall map now looks more like this:

```text
                        ┌──────────────────────┐
                        │    Phone / Laptop    │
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
    Entry point &              AI & coding               Services &
    observability              environment                projects
         │                         │                         │
   Server Hub                T3 Code (:3773)           Nextcloud / Jellyfin
   DiskScope                 Kanvas (:8770)            TeiTraining
   Power Dashboard           kanvas-auto / mail        BassDojo Studio
   Port Manager              Folio (:3456)             Consultora OS
   Prometheus / Grafana      AI Orchestrator           Home expenses / Minecraft
```

Not everything grew randomly; it followed a practical rule: whenever real day-to-day friction showed up, instead of paying for another SaaS subscription, I built or deployed a small service on the server.

---

## Docker Compose and `systemd --user`: what goes where

In the first version almost everything lived inside containers. That is still true for web apps, databases and observability: [Docker Compose](https://docs.docker.com/compose/) makes it easy to spin up, isolate and rebuild services without cluttering the host.

Once I started using the server as a remote development environment, a different class of tools appeared: services that need direct access to my local repositories, Git worktrees, user binaries or other local daemons.

For those, I use user-level `systemd` services (`systemd --user`):

```text
Docker Compose
├── Web apps and APIs (Nextcloud, TeiTraining, BassDojo Studio, Home expenses...)
├── Observability and system (Prometheus, Grafana, DiskScope, Power Dashboard, Port Manager)
└── Access portal (Server Hub)

systemd --user
├── T3 Code (AI-assisted coding session server)
├── Kanvas (Kanban boards shared with coding agents)
├── Folio (Markdown, PDF and Canvas viewer/editor)
├── Consultora OS (custom internal CRM and management tool)
├── Minecraft Control (local panel for the Minecraft server)
└── Timers: kanvas-auto and kanvas-mail
```

Separating both worlds avoids fighting volume permissions or exposing the Docker socket where it does not belong. Packaged apps go in containers; tools that are part of my working environment run as user services.

---

## Self-hosted services running on a Linux home server

Nextcloud, Jellyfin, Prometheus and Grafana keep running just as before, with weeks of uptime and no trouble. The interesting part is what grew around that core.

### Infrastructure, disk health and observability

When you go from five containers to almost twenty, the main challenge stops being installing things and becomes **knowing what is running, where it listens and how the hardware is holding up**.

- **Server Hub (`:8088`)**: the entry point. A Docker web dashboard listing all projects and services with cards and live previews. It automatically discovers active HTTP/HTTPS services and handles smart routing between LAN and Tailscale: at home it opens the LAN IP; away from home it switches straight to the private Tailscale IP. One bookmark on my phone instead of memorizing seventeen ports.
- **DiskScope (`:8086`)**: a storage monitor built with FastAPI. With four drives mounted (system SSD, Docker projects SSD, 1 TB internal HDD and 1 TB external USB), I wanted a single view for per-directory usage, **SMART** health, Docker volumes and mounting or unmounting USB drives without jumping into SSH every time.
- **Power Dashboard (`:8085`)**: already hinted at in the first article, now settled. It reads Prometheus metrics and stores power draw in watts, accumulated kWh and estimated electricity cost under Spain's **PVPC 2.0TD** time-of-use tariff in SQLite. Keeping a machine on 24/7 feels much better when you know exactly what it costs each month.
- **Port Manager (`:8765`)**: a read-only web inventory combining TCP/UDP ports published by Docker with listening host sockets. It solves one concrete job: checking free ports in two seconds before deploying something new and verifying nothing binds to `0.0.0.0` when it should stay on `127.0.0.1` or Tailscale.
- **GPU monitoring (`drm-exporter`, `:9401`)**: alongside `node-exporter`, it feeds GPU metrics into Prometheus and Grafana to complete the observability picture.

### Personal projects, internal CRM and Minecraft with PaperMC

At the end of the first post I mentioned using the server as a platform for my own projects. That is what gave the tower the most life:

- **TeiTraining (`:8081`)**: the slalom club training platform I previewed back then. It runs in Docker with a web frontend, an API and its own PostgreSQL 17 instance to manage seasons, sessions, calendars and athlete tracking.
- **BassDojo Studio (`:8090`)**: a web video editor for bass covers. It combines camera video, separately recorded MP3 audio and tablature, synchronizes video and audio automatically via cross-correlation (with millisecond fine-tuning) and exports the final MP4.
- **Consultora OS (`:3010`)**: a small custom CRM and internal tool built with Next.js and SQLite for the IT consultancy I want to launch —handling clients, prospecting, catalog and finances without external SaaS tools—. Since it is still taking shape, it will get its own dedicated article later on.
- **Casa en común (`:8000`)**: a lightweight mobile-friendly Flask + SQLite app for tracking shared apartment expenses, bills and balances without relying on third-party services.
- **Minecraft server with [PaperMC](https://papermc.io/) and custom panel (`:8877`)**: a Java Minecraft server running in Docker on PaperMC with scheduled automatic backups, paired with a small Python web panel restricted strictly to the local network to start, stop, check status and trigger backups without opening a terminal whenever someone wants to play.

---

## How to code from your phone with Tailscale, Kanvas and T3 Code

What changed my workflow the most over the last few months is not a media container, but how I build projects on the server when I am away from my desk.

Coding over raw SSH on a phone works in an emergency, but it is painful for real tasks: cramped keyboards, tiny screens and dropped sessions when switching networks. The alternative that actually works for me is **letting the server do the heavy lifting and using the phone as a control panel**: planning, approving tasks, reviewing outputs and steering coding agents.

The architecture rests on several pieces that fit together:

```text
   ┌──────────────────────────┐        ┌──────────────────────────┐
   │  WhatsApp voice note     │        │      Phone browser       │
   │  ──► Instinct ──► Email  │        │       (Tailscale)        │
   └────────────┬─────────────┘        └──────┬──────────┬────────┘
                │                             │          │
                ▼              ┌──────────────▼──┐    ┌──▼──────────────┐
         ┌─────────────┐       │  Kanvas (:8770) │    │ T3 Code (:3773) │
         │ kanvas-mail │──────►│   (XMihura)     │    │   AI sessions   │
         └─────────────┘       └────────┬────────┘    └────────▲────────┘
                                        │                      │
                                        │   ~/boards/*.json    │  Git worktrees + branches
                                        ▼                      │
                               ┌───────────────────────────────┴────────┐
                               │              kanvas-auto               │
                               │         (systemd --user timer)         │
                               └───────────────────────┬────────────────┘
                                                       │
                                                       ▼
                                               ┌───────────────┐
                                               │ Folio (:3456) │
                                               │  doc review   │
                                               └───────────────┘
```

### 1. Private access over Tailscale without opening ports

None of this is exposed to the public internet. All traffic between my phone and `sk-server` travels encrypted over [Tailscale](https://tailscale.com/).

That keeps security and maintenance simple: no router port forwarding, no admin panels exposed to internet bots, and I can open any web interface from my phone's browser just as if I were on home Wi-Fi.

### 2. XMihura's Kanvas as a shared board for coding agents

The coordination layer is [Kanvas](https://github.com/XMihura/Kanvas), created by XMihura. It is a lightweight Kanban board designed specifically for sharing tasks between humans and coding agents.

Its state flow is straightforward:

```text
proposed ──► todo ──► doing ──► review ──► done
```

The split of responsibilities is what makes it work smoothly from a phone:

- Agents propose tasks (`proposed`), pick up ready ones (`doing`), leave notes or questions and move finished work to `review` with a verifiable summary.
- I only approve proposals (`todo`), answer questions or accept/send back reviews (`done`).

On the server, Kanvas runs as a user service bound only to localhost and the Tailscale interface:

```bash
kanvas serve --saved --no-open --tailscale --port 8770
```

One practical detail that saved a lot of headaches: the `kanvas.json` board files live outside each repository, centralized under `~/boards/<project>/kanvas.json`. That way, when multiple Git worktrees are active in parallel on the same repository, every agent reads and updates the same board without merge conflicts or noisy commits.

### 3. From a WhatsApp voice note to a Git worktree: Instinct, `kanvas-mail` and `kanvas-auto`

Having a mobile-friendly board is great, but what removes the remaining friction while walking or away from a desk is not even having to open a browser or type on a small screen.

That is where a shortcut I use constantly comes in: **sending a WhatsApp voice note to Instinct**.

The full pipeline looks like this:

```text
WhatsApp voice note
      │
      ▼
  Instinct (interprets the idea and sends an email)
      │
      ▼
  kanvas-mail (picks up the email and updates Kanvas)
      │
      ▼
  kanvas-auto (detects the ready task and opens a T3 Code thread)
```

I send a normal voice note to Instinct explaining what I want —an improvement to a project, a bug to fix or approving a specific task—. Instinct turns that audio into a structured email sent to the server's mailbox with a subject line `kanvas-mail` understands (using a sample project name `my-project`):

```text
Kanvas my-project: Articles | New post about home server services
Kanvas my-project: approve MP-04
Kanvas my-project: note MP-04
Kanvas my-project: done MP-04
Kanvas my-project: status
```

On the server, two lightweight `systemd --user` timers close the loop every few minutes:

- **`kanvas-mail`**: checks unread emails from allowed senders. If a new proposal arrives, it adds it to `~/boards/<project>/kanvas.json` using the email body as the description and signs it as `instinct`. If a management command arrives (`approve`, `review`, `done`, `back`, `note` or `status`), it applies the change directly on the board and replies with confirmation.
- **`kanvas-auto`**: watches configured boards. As soon as a task is approved (`todo`) with its dependencies satisfied, it automatically opens a new T3 Code thread in its own Git worktree and branch, selecting the right model. Any reply or note I add gets forwarded to that thread; when the agent finishes and moves the task to `review` —or asks a question— I get an email notification with the summary.

As a result, I can dictate an idea in ten seconds on WhatsApp and, by the time I check my phone again, the task is already on Kanvas with its branch created and an agent working on it inside the server.

### 4. T3 Code on the server as the execution engine

**T3 Code** runs as a persistent user service (`t3code.service`) on port `3773`. Because it runs directly on `sk-server`, agents have access to the real project toolchain: Node, Python, Docker, Git, tests and linters.

From my phone I can open the T3 Code web UI over Tailscale to:

- follow a thread launched by `kanvas-auto` in real time;
- start a quick manual session to debug an issue or ask for a targeted change;
- inspect diffs, logs or build outputs without draining my phone's battery or CPU.

Because each longer task can be isolated in its own Git worktree, multiple pieces of work can move forward in parallel without touching the main branch or mixing half-finished changes.

---

## Reviewing drafts and docs from a phone with Folio

Once agents started producing architecture plans, reports and long drafts —including this very article— reading raw Markdown in a terminal or chat window on a phone quickly became awkward.

That is where **Folio** (`:3456`) came in, another self-hosted service running under `systemd --user`. It is a fast Markdown, PDF and visual Canvas viewer/editor with no database: the folders and `.md`/`.pdf` files on disk are the source of truth.

What makes it click with this workflow is a minimal agent API:

```bash
curl -X POST http://100.x.x.x:3456/api/agent/upload \
  -H "Content-Type: application/json" \
  -d '{
    "folder": "Blog",
    "filename": "draft.md",
    "content": "## Draft...",
    "tags": ["review"]
  }'
```

*(The `100.x.x.x` address is a placeholder for the server's Tailscale IP; the service lives strictly on the private network and supports Bearer token authentication when sharing a network).*

With that endpoint, an agent can write a document or article, push it straight into Folio and leave it ready to read on my phone with clean typography, dark mode, notes and iteration snapshots before publishing.

---

## What a real mobile session looks like

In practice, a full cycle away from home is much less dramatic and much more everyday than it sounds:

1. I think of an improvement or a pending article and record a WhatsApp voice note for Instinct (or add it directly in Kanvas).
2. Instinct sends the task email, `kanvas-mail` picks it up and puts it on the board.
3. I approve the task in Kanvas —or with another quick voice note/email—.
4. `kanvas-auto` spots the ready task and opens a T3 Code thread in a fresh worktree.
5. If the agent needs a decision, I get an email alert and reply from Kanvas, by email or directly inside T3 Code.
6. Once it finishes, I review the summary in Kanvas, the diff in T3 Code or the formatted text in Folio.

It does not replace sitting in front of a large monitor to design a complex architecture from scratch or debug something tricky calmly. But for moving personal projects forward, maintaining the server, drafting posts and unblocking tasks in spare moments, the difference is huge.

---

## What is still left to do

Even though the tower already does far more than I expected when I first installed Ubuntu Server, the improvement list never reaches zero:

- finish unifying internal access over HTTPS with Tailscale Serve or a reverse proxy so I can stop dealing with port numbers;
- finally automate off-site backups (still the main unfinished item from the first post);
- polish dashboards and alerts so the server warns me before a disk fills up or a service goes down.

What started as an old tower to host Nextcloud has turned into my main remote development environment. Best of all, everything runs under my own control, at home, without depending on anyone else.

If you want to see how it started, read the first part in [Nextcloud with Tailscale on an old PC: Docker home server](/en/posts/servidor-personal-nextcloud-tailscale/). I also wrote about tracking multiple machines in [computer and RDP session monitoring](/en/posts/rdp-session-monitoring/) and turning an old laptop into a [phone-controlled media center with TV Remote](/en/posts/linux-tv-remote/).

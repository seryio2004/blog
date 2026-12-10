"use client";

import { useEffect, useRef, useState } from "react";

const COLS = 80;
const ROWS = 28;
const HI_SCORE_KEY = "cd_orbit_ascii_hiscore_v1";

type ThreatDef = {
  tag: string;
  killJoke: string;
};

const THREATS_ES: readonly ThreatDef[] = [
  { tag: "git push -f", killJoke: "git push --force bloqueado: el lunes te lo agradecerás" },
  { tag: "DEPLOY VIERNES", killJoke: "Deploy en viernes a las 17:59 abortado a tiempo" },
  { tag: "WORKS ON MY PC", killJoke: "«En mi máquina funciona» desintegrado en órbita" },
  { tag: "rm -rf /", killJoke: "rm -rf / detenido a 2 ms del desastre" },
  { tag: "ES DNS", killJoke: "Siempre era DNS. Ya no." },
  { tag: "ERROR CORS", killJoke: "Error de CORS vaporizado (hasta el próximo deploy)" },
  { tag: "node_modules", killJoke: "Agujero negro de 1.4 GB en node_modules pulverizado" },
  { tag: "chmod 777", killJoke: "chmod -R 777 neutralizado antes de la auditoría" },
  { tag: "DROP TABLE", killJoke: "DELETE sin WHERE evitado por los pelos" },
  { tag: "YAML INDENT", killJoke: "Tabulador en YAML corregido a cañonazos" },
  { tag: "TODO 2019", killJoke: "«// TODO: arreglar luego» de 2019 por fin cerrado" },
  { tag: ".env EN GIT", killJoke: "API_KEY en repo público revocada con láser" },
  { tag: "HOTFIX v9", killJoke: "Commit «fix_final_definitivo_2» interceptado" },
  { tag: "REGEX", killJoke: "Expresión regular ilegible devuelta al abismo" },
  { tag: "SIN TESTS", killJoke: "«Los tests ya los escribo luego» destruido" },
  { tag: "MERGE CONFLICT", killJoke: "<<<<<<< HEAD resuelto por la fuerza bruta" },
];

const THREATS_EN: readonly ThreatDef[] = [
  { tag: "git push -f", killJoke: "git push --force blocked: Monday-you says thanks" },
  { tag: "FRIDAY DEPLOY", killJoke: "Friday 5:59 PM deploy aborted just in time" },
  { tag: "WORKS ON MY PC", killJoke: "\"Works on my machine\" disintegrated in orbit" },
  { tag: "rm -rf /", killJoke: "rm -rf / stopped 2ms before total wipe" },
  { tag: "IT'S DNS", killJoke: "It was always DNS. Not anymore." },
  { tag: "CORS ERROR", killJoke: "CORS error vaporized (until next deploy)" },
  { tag: "node_modules", killJoke: "1.4 GB node_modules black hole pulverized" },
  { tag: "chmod 777", killJoke: "chmod -R 777 neutralized before security audit" },
  { tag: "DROP TABLE", killJoke: "DELETE without WHERE narrowly avoided" },
  { tag: "YAML INDENT", killJoke: "Stray tab in YAML fixed with plasma fire" },
  { tag: "TODO 2019", killJoke: "\"// TODO: fix later\" from 2019 finally closed" },
  { tag: ".env IN GIT", killJoke: "Leaked API_KEY in public repo lasered out" },
  { tag: "HOTFIX v9", killJoke: "Commit \"fix_final_really_final_2\" intercepted" },
  { tag: "REGEX", killJoke: "Unreadable regex sent back to the void" },
  { tag: "NO TESTS", killJoke: "\"I'll write tests later\" obliterated" },
  { tag: "MERGE CONFLICT", killJoke: "<<<<<<< HEAD resolved via orbital cannon" },
];

const DAMAGE_JOKES_ES = [
  "PRODUCCIÓN EN LLAMAS — ¿QUIÉN TOCÓ EL .ENV?",
  "ALERTA DE PAGERDUTY A LAS 03:14 AM",
  "ROLLBACK FALLIDO — ESCUDO DAÑADO",
  "502 BAD GATEWAY EN EL CASCO",
];

const DAMAGE_JOKES_EN = [
  "PRODUCTION ON FIRE — WHO TOUCHED .ENV?",
  "PAGERDUTY ALERT AT 03:14 AM",
  "ROLLBACK FAILED — SHIELD DAMAGED",
  "502 BAD GATEWAY ON HULL",
];

// Detailed shaded ringed planet (matches hero ASCII aesthetic)
const BG_PLANET = [
  "                           ..,,,:::::,..       ",
  "             .,:i111i;:.  .,,:;i1tfLLCCCCCLf1; ",
  "          :tL08@@880Cfi:,.:1fG088@@@@@@@@@880G.",
  "       ;L8@@@@@0CL1;.    ....:tLfttttttfLG08@@@",
  "     10@@@@@80Cf1;..........   ..,,;LG8@@@@fiCf",
  "   ,G@@@@@@8GLt;,..........,,       ,;tG@8f1Lft",
  "  ;8@@@@@@0Cf1:.............,.          itfL1: ",
  " ,tC@@@@@@@0Lti,....,,,,,.,..    .    ..:tfi.  ",
  "1fC08@@@@@@@0Lt;,..,,,,,,,,,.      ..:i1ti;:   ",
  "LC08@8LG@@@@@8Cfi:,,,,::::,,.    .,:;iitfti:   ",
  "CG8@8C1;.:@@@@@0Lt;,,:::::,.. .,:itfLCCCLf1;.  ",
  "C0@@8L;,.  t@@@@0C1:,,,,... .,;1LG08800GLf1:.  ",
  "0@@8Gt,:,.  1@@@Gf;.   ..,:i1fC08888GCLf1;,.   ",
  "@@@@0Ct:,..  :C0Cf1:;i1fLG088880GCLt1;:.       ",
  "@@@@80GLffttffffG0008888880GCLf1i:,.           ",
  "G088@@@@@@@@@8888000GGCLfti;:..                ",
  "GCLLLCCCCCCCCLLLfft1i;:,..                     ",
];

// Distant ASCII nebula wisps
const NEBULA_CLOUDS = [
  {
    x: 10,
    y: 3,
    lines: [
      "   .::░▒░░:.   ",
      " .:░▒▒▓▓▒▒░:.  ",
      "  '·::░░::·'   ",
    ],
  },
  {
    x: 34,
    y: 19,
    lines: [
      "  .·:░░:·. ",
      " :░▒▓▒░:   ",
      "  '·::·'   ",
    ],
  },
];

type Mode = "demo" | "playing" | "gameover";
type EnemyKind = "scout" | "asteroid" | "monolith" | "boss";
type PowerupKind = "shield" | "spread" | "emp";

type Star = { x: number; y: number; speed: number; char: string; color: string; phase: number };
type Bullet = { x: number; y: number; vx: number; vy: number; friendly: boolean; char: string };
type Enemy = {
  id: number;
  kind: EnemyKind;
  variant: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  w: number;
  h: number;
  flash: number;
  fireCd: number;
  tag: string;
  killJoke: string;
};
type Particle = { x: number; y: number; vx: number; vy: number; life: number; maxLife: number; color: string };
type Powerup = { x: number; y: number; vx: number; kind: PowerupKind };
type FloatText = { x: number; y: number; text: string; life: number; color: string };

type HudSnapshot = {
  mode: Mode;
  score: number;
  hiScore: number;
  wave: number;
  shield: number;
  maxShield: number;
  combo: number;
  emp: number;
  spreadTimer: number;
  ticker: string;
  tickerTone: "ok" | "warn" | "info";
};

type Cell = { ch: string; color: string };

function playTone(
  ctxRef: React.MutableRefObject<AudioContext | null>,
  enabled: boolean,
  freq: number,
  endFreq: number,
  duration: number,
  type: OscillatorType = "square",
  gainValue = 0.045,
) {
  if (!enabled || typeof window === "undefined") return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!ctxRef.current) ctxRef.current = new AudioCtx();
    const ctx = ctxRef.current;
    if (ctx.state === "suspended") void ctx.resume();

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), now + duration);
    gain.gain.setValueAtTime(gainValue, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  } catch {
    // Ignore audio errors on locked browsers
  }
}

export function OrbitArcade({ locale = "es" }: { locale?: "es" | "en" }) {
  const threats = locale === "es" ? THREATS_ES : THREATS_EN;
  const damageJokes = locale === "es" ? DAMAGE_JOKES_ES : DAMAGE_JOKES_EN;

  const text = locale === "es" ? {
    eyebrow: "// IDEAS EN CONSTRUCCIÓN",
    titleA: "Todo sistema",
    titleB: "merece una",
    titleC: "segunda vida.",
    body: "Construir, romper y volver a intentarlo. Cada proyecto deja aprendizajes que vale la pena documentar y compartir.",
    active: "ARCHIVO ACTIVO",
    status: "IDEAS / PROCESO / CÓDIGO",
    ariaLabel: "Defensa orbital ASCII interactiva. Mueve el ratón o usa WASD/flechas, haz clic o pulsa Espacio para disparar, E o Shift para pulso EMP.",
    demoHint: "CLIC O ESPACIO PARA TOMAR EL CONTROL",
    playHint: "RATÓN/WASD: MOVER · CLIC/ESPACIO: FUEGO · E/CLIC DER.: sudo killall -9",
    gameOverHint: "CLIC O INTRO -> REINTENTAR",
    playBtn: "JUGAR",
    retryBtn: "REINTENTAR",
    empReady: "sudo killall -9 LISTO [E]",
    demoMode: "DEMO",
    manualMode: "PROD",
    bossIncoming: "¡KERNEL PANIC! CAÍDA DE PRODUCCIÓN ENTRANTE",
    bossTag: "KERNEL PANIC",
    bossKilled: "KERNEL PANIC RESUELTO — INCIDENTE CERRADO SIN POSTMORTEM",
    waveClear: "SPRINT COMPLETADO",
    shieldUp: "BACKUP RESTAURADO (+1 ESCUDO)",
    spreadUp: "MULTIHILO ACTIVO (LÁSER TRIPLE 8s)",
    empUp: "CARGA sudo killall -9 (+50%)",
    empFired: "sudo killall -9 — PROCESOS ZOMBIE ELIMINADOS",
    readyTicker: "PILOTO AUTOMÁTICO DEFENDIENDO PROD — HAZ CLIC PARA JUGAR",
    verdictLow: "«EN MI MÁQUINA FUNCIONABA...»",
    verdictMid: "SEGFAULT (CORE DUMPED) — MÁS CAFÉ",
    verdictHigh: "DEPLOY EN VIERNES SOBREVIVIDO (SENIOR)",
  } : {
    eyebrow: "// IDEAS IN PROGRESS",
    titleA: "Every system",
    titleB: "deserves a",
    titleC: "second life.",
    body: "Build, break and try again. Every project leaves lessons worth documenting and sharing.",
    active: "ARCHIVE ACTIVE",
    status: "IDEAS / PROCESS / CODE",
    ariaLabel: "Interactive ASCII orbital defense game. Move mouse or use WASD/arrows, click or press Space to fire, E or Shift for EMP pulse.",
    demoHint: "CLICK OR PRESS SPACE TO TAKE CONTROL",
    playHint: "MOUSE/WASD: MOVE · CLICK/SPACE: FIRE · E/RIGHT-CLICK: sudo killall -9",
    gameOverHint: "CLICK OR ENTER -> RETRY",
    playBtn: "PLAY",
    retryBtn: "RETRY",
    empReady: "sudo killall -9 READY [E]",
    demoMode: "DEMO",
    manualMode: "PROD",
    bossIncoming: "KERNEL PANIC! PRODUCTION OUTAGE INCOMING",
    bossTag: "KERNEL PANIC",
    bossKilled: "KERNEL PANIC FIXED — INCIDENT CLOSED WITHOUT POSTMORTEM",
    waveClear: "SPRINT CLEARED",
    shieldUp: "BACKUP RESTORED (+1 SHIELD)",
    spreadUp: "MULTITHREADING ON (TRIPLE LASER 8s)",
    empUp: "sudo killall -9 CHARGE (+50%)",
    empFired: "sudo killall -9 — ZOMBIE PROCESSES CLEARED",
    readyTicker: "AUTOPILOT DEFENDING PROD — CLICK ANYWHERE TO PLAY",
    verdictLow: "\"IT WORKED ON MY MACHINE...\"",
    verdictMid: "SEGFAULT (CORE DUMPED) — NEED COFFEE",
    verdictHigh: "SURVIVED A FRIDAY DEPLOY (SENIOR DEV)",
  };

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const sfxRef = useRef(false);
  const [sfxOn, setSfxOn] = useState(false);

  const [hud, setHud] = useState<HudSnapshot>({
    mode: "demo",
    score: 0,
    hiScore: 0,
    wave: 1,
    shield: 4,
    maxShield: 4,
    combo: 1,
    emp: 50,
    spreadTimer: 0,
    ticker: text.readyTicker,
    tickerTone: "info",
  });

  const engineRef = useRef<{
    startManual: () => void;
    triggerEmp: () => void;
  } | null>(null);

  useEffect(() => {
    sfxRef.current = sfxOn;
  }, [sfxOn]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let savedHi = 0;
    try {
      savedHi = Number.parseInt(window.localStorage.getItem(HI_SCORE_KEY) || "0", 10) || 0;
    } catch {
      savedHi = 0;
    }

    const stars: Star[] = Array.from({ length: 68 }, (_, i) => {
      const layer = i % 3;
      return {
        x: Math.random() * COLS,
        y: Math.random() * ROWS,
        speed: layer === 0 ? 2.8 : layer === 1 ? 7.5 : 15,
        char: layer === 0 ? "." : layer === 1 ? "·" : i % 6 === 0 ? "*" : "+",
        color: layer === 0 ? "#5a2752" : layer === 1 ? "#8a5282" : "#cfa2c8",
        phase: Math.random() * Math.PI * 2,
      };
    });

    const state = {
      mode: "demo" as Mode,
      score: 0,
      hiScore: savedHi,
      wave: 1,
      killsInWave: 0,
      shield: 4,
      maxShield: 4,
      combo: 1,
      maxCombo: 1,
      comboTimer: 0,
      emp: 50,
      empWaveRadius: -1,
      empOriginX: 10,
      empOriginY: Math.floor(ROWS / 2),
      spreadTimer: 0,
      shipX: 9,
      shipY: Math.floor(ROWS / 2),
      invuln: 0,
      fireCd: 0,
      spawnCd: 0.6,
      shake: 0,
      tick: 0,
      nextId: 1,
      bossSpawnedForWave: 0,
      ticker: text.readyTicker,
      tickerTone: "info" as "ok" | "warn" | "info",
      bullets: [] as Bullet[],
      enemies: [] as Enemy[],
      particles: [] as Particle[],
      powerups: [] as Powerup[],
      floats: [] as FloatText[],
      keys: new Set<string>(),
      pointerActive: false,
      pointerDown: false,
      pointerX: 9,
      pointerY: Math.floor(ROWS / 2),
    };

    const syncHud = () => {
      setHud({
        mode: state.mode,
        score: state.score,
        hiScore: state.hiScore,
        wave: state.wave,
        shield: state.shield,
        maxShield: state.maxShield,
        combo: state.combo,
        emp: Math.floor(state.emp),
        spreadTimer: state.spreadTimer,
        ticker: state.ticker,
        tickerTone: state.tickerTone,
      });
    };

    const saveHiScore = () => {
      if (state.score > state.hiScore) {
        state.hiScore = state.score;
        try {
          window.localStorage.setItem(HI_SCORE_KEY, String(state.hiScore));
        } catch {
          // Ignore storage quota errors
        }
      }
    };

    const spawnExplosion = (x: number, y: number, count: number, color = "#e95420") => {
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
        const speed = 6 + Math.random() * 17;
        state.particles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed * 0.52,
          life: 0.35 + Math.random() * 0.4,
          maxLife: 0.75,
          color: i % 3 === 0 ? "#fbfaf4" : i % 2 === 0 ? color : "#f0c4e8",
        });
      }
    };

    const spawnEnemy = (forceBoss = false) => {
      const def = threats[Math.floor(Math.random() * threats.length)];
      if (forceBoss) {
        state.enemies.push({
          id: state.nextId++,
          kind: "boss",
          variant: 0,
          x: COLS + 4,
          y: ROWS / 2,
          vx: -4.6,
          vy: 4.2,
          hp: 14 + state.wave * 2,
          maxHp: 14 + state.wave * 2,
          w: 17,
          h: 7,
          flash: 0,
          fireCd: 1.3,
          tag: text.bossTag,
          killJoke: text.bossKilled,
        });
        state.ticker = `[!] ${text.bossIncoming}`;
        state.tickerTone = "warn";
        playTone(audioRef, sfxRef.current, 160, 72, 0.38, "sawtooth", 0.06);
        return;
      }

      const roll = Math.random();
      const speedScale = 1 + (state.wave - 1) * 0.09;
      let kind: EnemyKind = "scout";
      if (roll > 0.76 && state.wave >= 2) kind = "monolith";
      else if (roll > 0.34) kind = "asteroid";

      if (kind === "scout") {
        state.enemies.push({
          id: state.nextId++,
          kind,
          variant: Math.floor(Math.random() * 2),
          x: COLS + 3,
          y: 3 + Math.random() * (ROWS - 6),
          vx: -(19 + Math.random() * 8) * speedScale,
          vy: (Math.random() - 0.5) * 3.2,
          hp: 1,
          maxHp: 1,
          w: 7,
          h: 3,
          flash: 0,
          fireCd: 99,
          tag: def.tag,
          killJoke: def.killJoke,
        });
      } else if (kind === "asteroid") {
        state.enemies.push({
          id: state.nextId++,
          kind,
          variant: Math.floor(Math.random() * 2),
          x: COLS + 4,
          y: 4 + Math.random() * (ROWS - 8),
          vx: -(10.5 + Math.random() * 4.5) * speedScale,
          vy: (Math.random() - 0.5) * 1.6,
          hp: 3,
          maxHp: 3,
          w: 11,
          h: 5,
          flash: 0,
          fireCd: 99,
          tag: def.tag,
          killJoke: def.killJoke,
        });
      } else {
        state.enemies.push({
          id: state.nextId++,
          kind,
          variant: Math.floor(Math.random() * 3),
          x: COLS + 4,
          y: 4.5 + Math.random() * (ROWS - 9),
          vx: -(7.8 + Math.random() * 2.4) * speedScale,
          vy: 0,
          hp: 5,
          maxHp: 5,
          w: 7,
          h: 5,
          flash: 0,
          fireCd: 2.2,
          tag: def.tag,
          killJoke: def.killJoke,
        });
      }
    };

    const firePlayer = () => {
      if (state.fireCd > 0) return;
      state.fireCd = state.spreadTimer > 0 ? 0.11 : 0.14;
      const sx = state.shipX + 5;
      const sy = state.shipY;
      if (state.spreadTimer > 0) {
        state.bullets.push({ x: sx - 1, y: sy - 1.2, vx: 60, vy: -4.2, friendly: true, char: "═" });
        state.bullets.push({ x: sx + 1, y: sy, vx: 66, vy: 0, friendly: true, char: "»" });
        state.bullets.push({ x: sx - 1, y: sy + 1.2, vx: 60, vy: 4.2, friendly: true, char: "═" });
      } else {
        state.bullets.push({ x: sx, y: sy, vx: 64, vy: 0, friendly: true, char: "»" });
      }
      if (state.mode === "playing") {
        playTone(audioRef, sfxRef.current, 740, 280, 0.055, "square", 0.03);
      }
    };

    const damagePlayer = () => {
      if (state.invuln > 0 || state.mode !== "playing") return;
      state.shield -= 1;
      state.combo = 1;
      state.comboTimer = 0;
      state.invuln = 1.4;
      state.shake = 0.3;
      const joke = damageJokes[Math.floor(Math.random() * damageJokes.length)];
      state.ticker = `[!] ${joke}`;
      state.tickerTone = "warn";
      spawnExplosion(state.shipX, state.shipY, 18, "#e95420");
      playTone(audioRef, sfxRef.current, 180, 48, 0.28, "sawtooth", 0.07);
      if (state.shield <= 0) {
        state.mode = "gameover";
        saveHiScore();
      }
      syncHud();
    };

    const triggerEmp = () => {
      if (state.mode !== "playing" || state.emp < 100) return;
      state.emp = 0;
      state.empWaveRadius = 1;
      state.empOriginX = state.shipX + 2;
      state.empOriginY = state.shipY;
      state.shake = 0.25;
      state.ticker = `[⚡] ${text.empFired}`;
      state.tickerTone = "ok";
      state.bullets = state.bullets.filter(b => b.friendly);
      for (const e of state.enemies) {
        e.hp -= 5;
        e.flash = 0.28;
      }
      playTone(audioRef, sfxRef.current, 420, 90, 0.38, "triangle", 0.08);
      syncHud();
    };

    const startManual = () => {
      state.mode = "playing";
      state.score = 0;
      state.wave = 1;
      state.killsInWave = 0;
      state.shield = 4;
      state.combo = 1;
      state.maxCombo = 1;
      state.comboTimer = 0;
      state.emp = 50;
      state.empWaveRadius = -1;
      state.spreadTimer = 0;
      state.shipX = 9;
      state.shipY = Math.floor(ROWS / 2);
      state.invuln = 0.6;
      state.fireCd = 0;
      state.spawnCd = 0.45;
      state.bossSpawnedForWave = 0;
      state.bullets = [];
      state.enemies = [];
      state.particles = [];
      state.powerups = [];
      state.floats = [];
      state.ticker = text.playHint;
      state.tickerTone = "info";
      playTone(audioRef, sfxRef.current, 330, 660, 0.14, "square", 0.04);
      syncHud();
    };

    engineRef.current = { startManual, triggerEmp };

    const killEnemy = (e: Enemy) => {
      const basePts = e.kind === "boss" ? 2000 : e.kind === "monolith" ? 450 : e.kind === "asteroid" ? 250 : 120;
      const pts = basePts * state.combo;
      if (state.mode === "playing") {
        state.score += pts;
        saveHiScore();
        state.combo = Math.min(8, state.combo + 1);
        state.maxCombo = Math.max(state.maxCombo, state.combo);
        state.comboTimer = 3.5;
        state.emp = Math.min(100, state.emp + (e.kind === "boss" ? 45 : e.kind === "monolith" ? 20 : 11));
        state.killsInWave += 1;
        state.ticker = `[OK] ${e.killJoke}`;
        state.tickerTone = "ok";
        state.floats.push({
          x: e.x - 2,
          y: e.y,
          text: `+${pts}${state.combo > 1 ? ` x${state.combo}` : ""}`,
          life: 0.85,
          color: "#fbfaf4",
        });

        const targetKills = 7 + state.wave * 3;
        if (e.kind === "boss" || (state.wave % 3 !== 0 && state.killsInWave >= targetKills)) {
          state.wave += 1;
          state.killsInWave = 0;
          state.floats.push({ x: COLS / 2 - 9, y: 6, text: `>> ${text.waveClear} #${state.wave - 1} <<`, life: 1.5, color: "#a9e9dd" });
          playTone(audioRef, sfxRef.current, 520, 880, 0.18, "triangle", 0.05);
        }

        const dropChance = e.kind === "boss" ? 1 : e.kind === "monolith" ? 0.55 : 0.13;
        if (Math.random() < dropChance) {
          const pRoll = Math.random();
          const kind: PowerupKind =
            state.shield < state.maxShield && pRoll < 0.42 ? "shield" : pRoll < 0.78 ? "spread" : "emp";
          state.powerups.push({ x: e.x, y: e.y, vx: -8.5, kind });
        }
        playTone(
          audioRef,
          sfxRef.current,
          e.kind === "boss" ? 220 : 300,
          65,
          e.kind === "boss" ? 0.35 : 0.14,
          "sawtooth",
          0.05,
        );
      } else {
        state.ticker = `[DEMO] ${e.killJoke}`;
        state.tickerTone = "info";
      }

      spawnExplosion(
        e.x,
        e.y,
        e.kind === "boss" ? 34 : e.kind === "monolith" ? 18 : e.kind === "asteroid" ? 14 : 9,
        e.kind === "boss" ? "#e95420" : "#f0c4e8",
      );
      if (e.kind === "boss" || e.kind === "monolith") state.shake = Math.max(state.shake, 0.2);
    };

    const update = (dt: number) => {
      state.tick += dt;
      if (state.shake > 0) state.shake = Math.max(0, state.shake - dt);
      if (state.invuln > 0) state.invuln = Math.max(0, state.invuln - dt);
      if (state.fireCd > 0) state.fireCd = Math.max(0, state.fireCd - dt);
      if (state.spreadTimer > 0) state.spreadTimer = Math.max(0, state.spreadTimer - dt);
      if (state.comboTimer > 0) {
        state.comboTimer -= dt;
        if (state.comboTimer <= 0) state.combo = 1;
      }
      if (state.empWaveRadius >= 0) {
        state.empWaveRadius += dt * 92;
        if (state.empWaveRadius > COLS + 16) state.empWaveRadius = -1;
      }

      const starScale = reducedMotion ? 0.35 : 1;
      for (const s of stars) {
        s.x -= s.speed * dt * starScale;
        if (s.x < 0) {
          s.x = COLS - 0.1;
          s.y = Math.random() * ROWS;
        }
      }

      if (state.mode === "gameover") {
        for (const p of state.particles) {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.life -= dt;
        }
        state.particles = state.particles.filter(p => p.life > 0);
        return;
      }

      // Ship movement
      if (state.mode === "demo") {
        const target = state.enemies
          .filter(e => e.x > state.shipX + 5)
          .sort((a, b) => a.x - b.x)[0];
        const desiredY = target ? target.y : ROWS / 2 + Math.sin(state.tick * 1.3) * 6;
        state.shipY += (desiredY - state.shipY) * Math.min(1, dt * 6.5);
        state.shipX = 9 + Math.sin(state.tick * 1.1) * 1.6;
        if (target && Math.abs(target.y - state.shipY) < 2.2 && target.x < COLS - 4) {
          firePlayer();
        }
      } else {
        const moveSpeed = 28;
        let kbMoved = false;
        if (state.keys.has("ArrowUp") || state.keys.has("w") || state.keys.has("W")) {
          state.shipY -= moveSpeed * dt;
          kbMoved = true;
        }
        if (state.keys.has("ArrowDown") || state.keys.has("s") || state.keys.has("S")) {
          state.shipY += moveSpeed * dt;
          kbMoved = true;
        }
        if (state.keys.has("ArrowLeft") || state.keys.has("a") || state.keys.has("A")) {
          state.shipX -= moveSpeed * dt * 1.15;
          kbMoved = true;
        }
        if (state.keys.has("ArrowRight") || state.keys.has("d") || state.keys.has("D")) {
          state.shipX += moveSpeed * dt * 1.15;
          kbMoved = true;
        }
        if (kbMoved) state.pointerActive = false;
        if (state.pointerActive) {
          state.shipX += (state.pointerX - state.shipX) * Math.min(1, dt * 16);
          state.shipY += (state.pointerY - state.shipY) * Math.min(1, dt * 18);
        }
        state.shipX = Math.max(5, Math.min(COLS * 0.42, state.shipX));
        state.shipY = Math.max(3, Math.min(ROWS - 4, state.shipY));

        if (state.pointerDown || state.keys.has(" ")) {
          firePlayer();
        }
      }

      // Spawning
      state.spawnCd -= dt;
      const hasBoss = state.enemies.some(e => e.kind === "boss");
      if (
        state.mode === "playing" &&
        state.wave % 3 === 0 &&
        state.bossSpawnedForWave !== state.wave &&
        !hasBoss
      ) {
        state.bossSpawnedForWave = state.wave;
        spawnEnemy(true);
        state.spawnCd = 1.8;
      } else if (state.spawnCd <= 0 && state.enemies.length < (state.mode === "demo" ? 5 : 8 + state.wave)) {
        spawnEnemy(false);
        const baseCd = state.mode === "demo" ? 1.25 : Math.max(0.45, 1.25 - state.wave * 0.08);
        state.spawnCd = baseCd * (0.75 + Math.random() * 0.5);
      }

      // Bullets
      for (const b of state.bullets) {
        b.x += b.vx * dt;
        b.y += b.vy * dt;
      }
      state.bullets = state.bullets.filter(b => b.x >= -2 && b.x <= COLS + 2 && b.y >= -1 && b.y <= ROWS + 1);

      // Enemies
      for (const e of state.enemies) {
        if (e.flash > 0) e.flash -= dt;
        if (e.kind === "boss") {
          if (e.x > COLS - 16) e.x += e.vx * dt;
          e.y += e.vy * dt;
          if (e.y < 5 || e.y > ROWS - 6) e.vy *= -1;
          e.fireCd -= dt;
          if (e.fireCd <= 0) {
            e.fireCd = 1.2;
            state.bullets.push({ x: e.x - 8, y: e.y, vx: -28, vy: 0, friendly: false, char: "●" });
            state.bullets.push({ x: e.x - 8, y: e.y - 2, vx: -25, vy: -3.5, friendly: false, char: "«" });
            state.bullets.push({ x: e.x - 8, y: e.y + 2, vx: -25, vy: 3.5, friendly: false, char: "«" });
          }
        } else {
          e.x += e.vx * dt;
          e.y += e.vy * dt;
          if (e.y < 3 || e.y > ROWS - 4) e.vy *= -1;
          if (e.kind === "monolith") {
            e.fireCd -= dt;
            if (e.fireCd <= 0 && e.x < COLS - 5) {
              e.fireCd = 2.5;
              state.bullets.push({ x: e.x - 4, y: e.y, vx: -24, vy: 0, friendly: false, char: "«" });
            }
          }
        }
      }

      // Bullet vs Enemy collisions
      for (let bi = state.bullets.length - 1; bi >= 0; bi--) {
        const b = state.bullets[bi];
        if (!b.friendly) {
          if (Math.abs(b.x - state.shipX) < 3.4 && Math.abs(b.y - state.shipY) < 1.8) {
            state.bullets.splice(bi, 1);
            damagePlayer();
          }
          continue;
        }
        let hit = false;
        for (const e of state.enemies) {
          if (e.hp <= 0) continue;
          if (Math.abs(b.x - e.x) <= e.w * 0.52 + 1.0 && Math.abs(b.y - e.y) <= e.h * 0.52 + 0.6) {
            e.hp -= 1;
            e.flash = 0.1;
            hit = true;
            spawnExplosion(b.x, b.y, 4, "#fbfaf4");
            if (e.hp > 0 && state.mode === "playing") {
              playTone(audioRef, sfxRef.current, 500, 320, 0.04, "triangle", 0.025);
            }
            break;
          }
        }
        if (hit) state.bullets.splice(bi, 1);
      }

      // Collect dead enemies + ship collisions / perimeter breach
      const survivors: Enemy[] = [];
      for (const e of state.enemies) {
        if (e.hp <= 0) {
          killEnemy(e);
          continue;
        }
        if (Math.abs(e.x - state.shipX) < e.w * 0.45 + 3.0 && Math.abs(e.y - state.shipY) < e.h * 0.45 + 1.6) {
          spawnExplosion(e.x, e.y, 12, "#e95420");
          damagePlayer();
          if (e.kind === "boss") survivors.push(e);
          continue;
        }
        if (e.x < -5) {
          if (state.mode === "playing") damagePlayer();
          continue;
        }
        survivors.push(e);
      }
      state.enemies = survivors;

      // Powerups
      const keptPowerups: Powerup[] = [];
      for (const p of state.powerups) {
        p.x += p.vx * dt;
        if (Math.abs(p.x - state.shipX) < 4.5 && Math.abs(p.y - state.shipY) < 2.2) {
          if (p.kind === "shield") {
            state.shield = Math.min(state.maxShield, state.shield + 1);
            state.ticker = `[+] ${text.shieldUp}`;
          } else if (p.kind === "spread") {
            state.spreadTimer = 8;
            state.ticker = `[W] ${text.spreadUp}`;
          } else {
            state.emp = Math.min(100, state.emp + 50);
            state.ticker = `[E] ${text.empUp}`;
          }
          state.tickerTone = "ok";
          state.floats.push({ x: state.shipX + 2, y: state.shipY - 2, text: p.kind.toUpperCase() + "!", life: 0.9, color: "#a9e9dd" });
          playTone(audioRef, sfxRef.current, 440, 880, 0.14, "sine", 0.05);
          continue;
        }
        if (p.x > -3) keptPowerups.push(p);
      }
      state.powerups = keptPowerups;

      for (const p of state.particles) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
      }
      state.particles = state.particles.filter(p => p.life > 0);
      for (const f of state.floats) {
        f.y -= dt * 2.4;
        f.life -= dt;
      }
      state.floats = state.floats.filter(f => f.life > 0);
    };

    const draw = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = Math.max(280, Math.floor(rect.width));
      const cssH = Math.max(300, Math.floor(rect.height));

      if (canvas.width !== Math.floor(cssW * dpr) || canvas.height !== Math.floor(cssH * dpr)) {
        canvas.width = Math.floor(cssW * dpr);
        canvas.height = Math.floor(cssH * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#300a24";
      ctx.fillRect(0, 0, cssW, cssH);

      const grid: Cell[][] = Array.from({ length: ROWS }, () =>
        Array.from({ length: COLS }, () => ({ ch: " ", color: "#f0c4e8" })),
      );

      const put = (x: number, y: number, ch: string, color: string) => {
        const cx = Math.round(x);
        const cy = Math.round(y);
        if (cx >= 0 && cx < COLS && cy >= 0 && cy < ROWS && ch !== " ") {
          grid[cy][cx] = { ch, color };
        }
      };

      const putStr = (x: number, y: number, str: string, color: string) => {
        const cy = Math.round(y);
        if (cy < 0 || cy >= ROWS) return;
        const startX = Math.round(x);
        for (let i = 0; i < str.length; i++) {
          const ch = str[i];
          const cx = startX + i;
          if (cx >= 0 && cx < COLS && ch !== " ") {
            grid[cy][cx] = { ch, color };
          }
        }
      };

      // 1. Distant nebula clouds (slow drift)
      const drift = reducedMotion ? 0 : (state.tick * 0.9) % COLS;
      for (const cloud of NEBULA_CLOUDS) {
        const cx = (cloud.x - drift + COLS) % COLS;
        for (let r = 0; r < cloud.lines.length; r++) {
          putStr(cx, cloud.y + r, cloud.lines[r], "#481840");
          if (cx + cloud.lines[r].length > COLS) {
            putStr(cx - COLS, cloud.y + r, cloud.lines[r], "#481840");
          }
        }
      }

      // 2. Parallax twinkling starfield
      for (const s of stars) {
        const twinkle = Math.sin(state.tick * 3.5 + s.phase);
        const ch = s.char === "*" && twinkle < -0.3 ? "·" : s.char;
        put(s.x, s.y, ch, s.color);
      }

      // 3. Detailed ringed planet in the background (bottom-right)
      const pStartX = COLS - BG_PLANET[0].length + 2;
      const pStartY = ROWS - BG_PLANET.length;
      for (let r = 0; r < BG_PLANET.length; r++) {
        const line = BG_PLANET[r];
        for (let c = 0; c < line.length; c++) {
          const ch = line[c];
          if (ch !== " ") {
            const col = "08@".includes(ch) ? "#7d3d72" : "tfLCG".includes(ch) ? "#612958" : "#491a41";
            put(pStartX + c, pStartY + r, ch, col);
          }
        }
      }

      // 4. Subtle left production perimeter radar line
      for (let r = 0; r < ROWS; r++) {
        put(1, r, r % 4 === 0 ? "├" : "│", "#4c1c44");
      }

      // 5. EMP shockwave ring
      if (state.empWaveRadius >= 0) {
        const r = state.empWaveRadius;
        for (let a = 0; a < 56; a++) {
          const ang = (Math.PI * 2 * a) / 56;
          const ex = state.empOriginX + Math.cos(ang) * r;
          const ey = state.empOriginY + Math.sin(ang) * r * 0.48;
          put(ex, ey, a % 2 === 0 ? ")" : "*", "#a9e9dd");
        }
      }

      // 6. Powerups
      for (const p of state.powerups) {
        const label = p.kind === "shield" ? "[+SHD]" : p.kind === "spread" ? "[3xWPN]" : "[+EMP]";
        putStr(p.x - 3, p.y, label, "#a9e9dd");
      }

      // 7. Detailed ASCII Enemies + floating dev-joke tags
      for (const e of state.enemies) {
        const hitColor = e.flash > 0 ? "#fbfaf4" : undefined;
        if (e.kind === "scout") {
          const col = hitColor ?? "#e95420";
          putStr(e.x - 2, e.y - 1, " /==", col);
          putStr(e.x - 3, e.y, "<@##*~~", col);
          putStr(e.x - 2, e.y + 1, " \\==", col);
          putStr(e.x - Math.floor(e.tag.length / 2), e.y - 2, e.tag, "#c8a9c3");
        } else if (e.kind === "asteroid") {
          const col = hitColor ?? (e.hp === 1 ? "#e95420" : e.hp === 2 ? "#ffb685" : "#f0c4e8");
          if (e.hp >= 3) {
            if (e.variant === 0) {
              putStr(e.x - 4, e.y - 2, " .:oO0o:. ", col);
              putStr(e.x - 5, e.y - 1, " o0@##80Oo ", col);
              putStr(e.x - 5, e.y, "(0#8@00#@0)", col);
              putStr(e.x - 5, e.y + 1, " '0O#@80o' ", col);
              putStr(e.x - 3, e.y + 2, " ':oO:' ", col);
            } else {
              putStr(e.x - 4, e.y - 2, " ,:0880:. ", col);
              putStr(e.x - 5, e.y - 1, "/0@#00#@8\\", col);
              putStr(e.x - 5, e.y, "|@80##08@|", col);
              putStr(e.x - 5, e.y + 1, "\\o0#@80Oo/", col);
              putStr(e.x - 3, e.y + 2, " '::o:' ", col);
            }
          } else if (e.hp === 2) {
            putStr(e.x - 4, e.y - 2, " .:o  o:. ", col);
            putStr(e.x - 5, e.y - 1, " o0@/ #0Oo ", col);
            putStr(e.x - 5, e.y, "(0#/ \\ #@0)", col);
            putStr(e.x - 5, e.y + 1, " '0O\\ /8o' ", col);
            putStr(e.x - 3, e.y + 2, " ':  :' ", col);
          } else {
            putStr(e.x - 3, e.y - 1, ".: / :.", col);
            putStr(e.x - 4, e.y, "(0*  \\#)", col);
            putStr(e.x - 3, e.y + 1, "': \\ :'", col);
          }
          putStr(e.x - Math.floor(e.tag.length / 2), e.y - 3, e.tag, "#c8a9c3");
        } else if (e.kind === "monolith") {
          const col = hitColor ?? "#ffb685";
          const code = e.variant === 0 ? " 502 " : e.variant === 1 ? " 500 " : " OOM ";
          putStr(e.x - 3, e.y - 2, "╔═════╗", col);
          putStr(e.x - 3, e.y - 1, "║[ERR]║", col);
          putStr(e.x - 3, e.y, e.hp <= 2 ? "║!▒/▓!║" : "║!▓#▓!║", "#e95420");
          putStr(e.x - 3, e.y + 1, `║${code}║`, col);
          putStr(e.x - 3, e.y + 2, "╚═════╝", col);
          putStr(e.x - Math.floor(e.tag.length / 2), e.y - 3, e.tag, "#ffb685");
        } else {
          const col = hitColor ?? "#e95420";
          const coreCol = hitColor ?? "#fbfaf4";
          putStr(e.x - 6, e.y - 3, "   /═══╦═══\\   ", col);
          putStr(e.x - 8, e.y - 2, "  __/ ░▒▓█▓▒░ \\__ ", col);
          putStr(e.x - 8, e.y - 1, "<═╣  [!! 500 !!]  ╠", col);
          putStr(e.x - 8, e.y, "<═╣  ║ ▓@#█#@▓ ║  ╠", coreCol);
          putStr(e.x - 8, e.y + 1, "<═╣  [PANIC 0x0]  ╠", col);
          putStr(e.x - 8, e.y + 2, "  ‾‾\\ ░▒▓█▓▒░ /‾‾ ", col);
          putStr(e.x - 6, e.y + 3, "   \\═══╩═══/   ", col);
          const ratio = Math.max(0, e.hp / e.maxHp);
          const bars = Math.round(ratio * 13);
          putStr(e.x - 7, e.y - 4, `[${"█".repeat(bars)}${"░".repeat(13 - bars)}]`, "#fbfaf4");
        }
      }

      // 8. Bullets
      for (const b of state.bullets) {
        if (b.friendly) {
          putStr(b.x - 2, b.y, "══" + b.char, state.spreadTimer > 0 ? "#a9e9dd" : "#fbfaf4");
        } else {
          put(b.x, b.y, b.char, "#e95420");
        }
      }

      // 9. Detailed 5-row Player Ship
      const showShip = state.mode !== "gameover" && (state.invuln <= 0 || Math.floor(state.tick * 16) % 2 === 0);
      if (showShip) {
        const shipCol = state.spreadTimer > 0 ? "#a9e9dd" : "#fbfaf4";
        const accentCol = "#f0c4e8";
        const flame = Math.floor(state.tick * 20) % 2 === 0 ? "~==" : " -=";
        putStr(state.shipX - 1, state.shipY - 2, " __", accentCol);
        putStr(state.shipX - 2, state.shipY - 1, "_/==\\_", shipCol);
        putStr(state.shipX - 5, state.shipY, flame, "#e95420");
        putStr(state.shipX - 2, state.shipY, "|##[>>==>", shipCol);
        putStr(state.shipX - 2, state.shipY + 1, "‾\\==/‾", shipCol);
        putStr(state.shipX - 1, state.shipY + 2, " ‾‾", accentCol);
      }

      // 10. Particles
      const pChars = ["·", "+", "*", "#", "@"];
      for (const p of state.particles) {
        const idx = Math.min(pChars.length - 1, Math.max(0, Math.floor((p.life / p.maxLife) * pChars.length)));
        put(p.x, p.y, pChars[idx], p.color);
      }

      // 11. Floating score popups
      for (const f of state.floats) {
        putStr(f.x, f.y, f.text, f.color);
      }

      // 12. Game Over ASCII modal with witty dev verdict
      if (state.mode === "gameover") {
        const verdict =
          state.score >= 5000 ? text.verdictHigh : state.score >= 1500 ? text.verdictMid : text.verdictLow;
        const boxW = 46;
        const bx = Math.floor((COLS - boxW) / 2);
        const by = 8;
        const border = "╔" + "═".repeat(boxW - 2) + "╗";
        const bottom = "╚" + "═".repeat(boxW - 2) + "╝";
        const padLine = (s: string) => {
          const inner = boxW - 2;
          const clipped = s.slice(0, inner);
          const left = Math.floor((inner - clipped.length) / 2);
          return "║" + " ".repeat(left) + clipped + " ".repeat(inner - left - clipped.length) + "║";
        };
        const rows = [
          border,
          padLine("GAME OVER // PROD DOWN"),
          padLine("────────────────────────────────────────"),
          padLine(verdict),
          padLine(""),
          padLine(`SCORE: ${String(state.score).padStart(6, "0")}   SPRINT: ${String(state.wave).padStart(2, "0")}`),
          padLine(`HI: ${String(state.hiScore).padStart(6, "0")}   MAX COMBO: x${state.maxCombo}`),
          padLine(""),
          padLine(`[ ${text.gameOverHint} ]`),
          bottom,
        ];
        for (let r = 0; r < rows.length; r++) {
          const col = r === 1 ? "#e95420" : r === 3 ? "#f0c4e8" : r === 8 ? "#a9e9dd" : "#fbfaf4";
          for (let c = 0; c < boxW; c++) {
            grid[by + r][bx + c] = { ch: rows[r][c], color: col };
          }
        }
      }

      // Render character grid to canvas
      const padX = 10;
      const padY = 10;
      const cellW = (cssW - padX * 2) / COLS;
      const cellH = (cssH - padY * 2) / ROWS;
      const fontSize = Math.max(7.5, Math.min(cellW * 1.58, cellH * 0.88));

      const shakeX = state.shake > 0 ? (Math.random() - 0.5) * 7 : 0;
      const shakeY = state.shake > 0 ? (Math.random() - 0.5) * 5 : 0;

      ctx.font = `700 ${fontSize.toFixed(1)}px "Courier New", ui-monospace, monospace`;
      ctx.textBaseline = "middle";
      ctx.textAlign = "center";

      for (let r = 0; r < ROWS; r++) {
        const py = padY + (r + 0.5) * cellH + shakeY;
        const row = grid[r];
        for (let c = 0; c < COLS; c++) {
          const cell = row[c];
          if (cell.ch === " ") continue;
          ctx.fillStyle = cell.color;
          ctx.fillText(cell.ch, padX + (c + 0.5) * cellW + shakeX, py);
        }
      }
    };

    const mapPointer = (clientX: number, clientY: number) => {
      const rect = container.getBoundingClientRect();
      const nx = ((clientX - rect.left) / Math.max(1, rect.width)) * COLS;
      const ny = ((clientY - rect.top) / Math.max(1, rect.height)) * ROWS;
      state.pointerX = Math.max(5, Math.min(COLS * 0.42, nx));
      state.pointerY = Math.max(3, Math.min(ROWS - 4, ny));
      state.pointerActive = true;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button === 2) {
        e.preventDefault();
        triggerEmp();
        return;
      }
      container.focus({ preventScroll: true });
      mapPointer(e.clientX, e.clientY);
      state.pointerDown = true;
      if (state.mode !== "playing") {
        startManual();
      } else {
        firePlayer();
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (state.mode === "playing" && (e.pointerType === "mouse" || state.pointerDown)) {
        mapPointer(e.clientX, e.clientY);
      }
    };

    const onPointerUp = () => {
      state.pointerDown = false;
    };

    const onContextMenu = (e: MouseEvent) => {
      if (state.mode === "playing") {
        e.preventDefault();
        triggerEmp();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(e.key)) {
        e.preventDefault();
      }
      state.keys.add(e.key);
      if (state.mode !== "playing" && (e.key === " " || e.key === "Enter")) {
        startManual();
        return;
      }
      if (state.mode === "playing" && (e.key === "e" || e.key === "E" || e.key === "Shift")) {
        triggerEmp();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      state.keys.delete(e.key);
    };

    container.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    container.addEventListener("contextmenu", onContextMenu);
    container.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);

    let raf = 0;
    let lastTime = performance.now();
    let hudAccum = 0;

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      update(dt);
      draw();
      hudAccum += dt;
      if (hudAccum >= 0.1) {
        hudAccum = 0;
        syncHud();
      }
      raf = window.requestAnimationFrame(loop);
    };

    raf = window.requestAnimationFrame(loop);

    return () => {
      window.cancelAnimationFrame(raf);
      container.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      container.removeEventListener("contextmenu", onContextMenu);
      container.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [locale]);

  const shieldBar = "█".repeat(hud.shield) + "░".repeat(Math.max(0, hud.maxShield - hud.shield));
  const empBlocks = Math.floor(hud.emp / 20);
  const empBar = "▓".repeat(empBlocks) + "░".repeat(5 - empBlocks);

  return (
    <section className="orbit-feature" aria-labelledby="orbit-feature-title">
      <div className={`orbit-terminal ${hud.mode === "playing" ? "is-active" : ""}`}>
        <div className="hero-terminal__bar">
          <span><i /><i /><i /></span>
          <span>~/defense/orbit-ascii.sh</span>
          <span className="orbit-terminal__bar-actions">
            <button
              type="button"
              className="orbit-bar-btn"
              onClick={() => setSfxOn(v => !v)}
              aria-pressed={sfxOn}
            >
              SFX:{sfxOn ? "ON" : "OFF"}
            </button>
            <button
              type="button"
              className="orbit-bar-btn orbit-bar-btn--accent"
              onClick={() => engineRef.current?.startManual()}
            >
              {hud.mode === "gameover" ? text.retryBtn : text.playBtn}
            </button>
          </span>
        </div>

        <div className="orbit-hud">
          <span>SCORE <b>{String(hud.score).padStart(6, "0")}</b></span>
          <span>HI <b>{String(hud.hiScore).padStart(6, "0")}</b></span>
          <span>SPRINT <b>{String(hud.wave).padStart(2, "0")}</b>{hud.combo > 1 ? ` x${hud.combo}` : ""}</span>
          <span>SHD <b className={hud.shield <= 1 ? "is-danger" : ""}>{shieldBar}</b></span>
          <button
            type="button"
            className={`orbit-hud__emp ${hud.emp >= 100 && hud.mode === "playing" ? "is-ready" : ""}`}
            onClick={() => engineRef.current?.triggerEmp()}
            disabled={hud.mode !== "playing" || hud.emp < 100}
            title={text.empReady}
          >
            killall [{empBar}]
          </button>
        </div>

        <div
          ref={containerRef}
          className="orbit-stage"
          role="application"
          tabIndex={0}
          aria-label={text.ariaLabel}
        >
          <canvas ref={canvasRef} className="orbit-stage__canvas" />
          {hud.mode === "demo" && (
            <div className="orbit-stage__prompt" aria-hidden="true">
              <span>{text.demoMode}</span>
              <b>[ {text.demoHint} ]</b>
            </div>
          )}
        </div>

        <div className={`orbit-ticker orbit-ticker--${hud.tickerTone}`} aria-live="polite">
          <span>{hud.mode === "playing" ? text.manualMode : text.demoMode}</span>
          <strong>{hud.ticker}</strong>
        </div>
      </div>

      <div className="orbit-feature__copy">
        <p className="eyebrow">{text.eyebrow}</p>
        <h2 id="orbit-feature-title">{text.titleA}<br />{text.titleB} <em>{text.titleC}</em><span className="heading-star">*</span></h2>
        <p>{text.body}</p>
        <div className="orbit-feature__status"><span><i /> {text.active}</span><span>{text.status}</span></div>
      </div>
    </section>
  );
}

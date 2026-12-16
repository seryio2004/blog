"use client";

import { useEffect, useRef } from "react";

const COLS = 126;
const ROWS = 32;
const CHAR_ASPECT = 1.8;
const RAMP = " .,:;i1tfLCG08@";

const CAM_Z = 8.4;
const TAN_HALF_FOV = 0.242;

const PLANET_R = 1.12;
const RING_INNER = 1.44;
const RING_OUTER = 2.24;

const MOON_R = 0.15;
const MOON_ORBIT_R = 2.48;

const OUTER_R = 0.34;
const OUTER_ORBIT_R = 3.05;
const OUTER_ORBIT_TILT = -0.22;
const ORBIT_TRACE_STEPS = 88;

const BASE_PITCH = 0.38;
const BASE_ROLL = 0.26;
const FRAME_INTERVAL_MS = 1000 / 24;

// Normalized directional light from upper-left-front
const LIGHT_LEN = Math.hypot(-0.64, 0.48, 0.6);
const LIGHT_X = -0.64 / LIGHT_LEN;
const LIGHT_Y = 0.48 / LIGHT_LEN;
const LIGHT_Z = 0.6 / LIGHT_LEN;

const SUB_OFFSETS = [
  [-0.22, -0.22],
  [0.22, 0.22],
] as const;

type Tone = "space" | "dim" | "mid" | "hi";

function charTone(ch: string): Tone {
  if (ch === " ") return "space";
  if ("08@".includes(ch)) return "hi";
  if ("tfLCG".includes(ch)) return "mid";
  return "dim";
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function renderOrbitLines(t: number, pointerPitch = 0, pointerRoll = 0): string[] {
  const pitch = BASE_PITCH + Math.sin(t * 0.26) * 0.1 + pointerPitch;
  const roll = BASE_ROLL + Math.cos(t * 0.18) * 0.05 + pointerRoll;
  const spin = t * 0.3;

  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);

  // World -> local rotation is Rx(-pitch) * Rz(-roll)
  const toLocalX = (x: number, y: number) => cr * x + sr * y;
  const toLocalY = (x: number, y: number, z: number) => {
    const y1 = -sr * x + cr * y;
    return cp * y1 + sp * z;
  };
  const toLocalZ = (x: number, y: number, z: number) => {
    const y1 = -sr * x + cr * y;
    return -sp * y1 + cp * z;
  };

  // Local -> world rotation is Rz(roll) * Rx(pitch)
  const toWorldX = (x: number, y: number, z: number) => {
    const y1 = cp * y - sp * z;
    return cr * x - sr * y1;
  };
  const toWorldY = (x: number, y: number, z: number) => {
    const y1 = cp * y - sp * z;
    return sr * x + cr * y1;
  };
  const toWorldZ = (y: number, z: number) => sp * y + cp * z;

  // Camera origin in planet-local space (world camera is at (0, 0, CAM_Z))
  const ox = 0;
  const oy = sp * CAM_Z;
  const oz = cp * CAM_Z;
  const ooPlanet = ox * ox + oy * oy + oz * oz - PLANET_R * PLANET_R;

  // Light direction in planet-local space
  const lx = toLocalX(LIGHT_X, LIGHT_Y);
  const ly = toLocalY(LIGHT_X, LIGHT_Y, LIGHT_Z);
  const lz = toLocalZ(LIGHT_X, LIGHT_Y, LIGHT_Z);

  // Inner orbiting moon in planet-local space
  const moonAngle = t * 0.54 + 0.55;
  const mx = Math.cos(moonAngle) * MOON_ORBIT_R;
  const my = Math.sin(moonAngle) * 0.38;
  const mz = Math.sin(moonAngle) * MOON_ORBIT_R;
  const omx = ox - mx;
  const omy = oy - my;
  const omz = oz - mz;
  const ooMoon = omx * omx + omy * omy + omz * omz - MOON_R * MOON_R;

  // Extra outer planet on a wider, slower counter-inclined 3D orbit
  const outerAngle = t * 0.24 - 2.35;
  const cTilt = Math.cos(OUTER_ORBIT_TILT);
  const sTilt = Math.sin(OUTER_ORBIT_TILT);
  const outerBaseX = Math.cos(outerAngle) * OUTER_ORBIT_R;
  const outerBaseZ = Math.sin(outerAngle) * OUTER_ORBIT_R;
  const ex = outerBaseX * cTilt;
  const ey = outerBaseX * sTilt;
  const ez = outerBaseZ;
  const oex = ox - ex;
  const oey = oy - ey;
  const oez = oz - ez;
  const ooOuter = oex * oex + oey * oey + oez * oez - OUTER_R * OUTER_R;

  const gridAspect = COLS / (ROWS * CHAR_ASPECT);
  const rampMax = RAMP.length - 1;
  const totalCells = ROWS * COLS;
  const charBuf = new Array<string>(totalCells);
  const depthBuf = new Float64Array(totalCells);
  const vOffset = -0.028;

  for (let row = 0; row < ROWS; row++) {
    const rowBase = row * COLS;

    for (let col = 0; col < COLS; col++) {
      let lumSum = 0;
      let hits = 0;
      let minDepth = Infinity;

      for (let s = 0; s < SUB_OFFSETS.length; s++) {
        const [oxSub, oySub] = SUB_OFFSETS[s];
        const u = ((col + 0.5 + oxSub) / COLS - 0.5) * 2 * gridAspect * TAN_HALF_FOV;
        const v = (0.5 - (row + 0.5 + oySub) / ROWS) * 2 * TAN_HALF_FOV + vOffset;
        const invLen = 1 / Math.hypot(u, v, 1);
        const wx = u * invLen;
        const wy = v * invLen;
        const wz = -invLen;

        const dx = toLocalX(wx, wy);
        const dy = toLocalY(wx, wy, wz);
        const dz = toLocalZ(wx, wy, wz);

        let bestT = Infinity;
        let sampleLum = -1;

        // 1. Central ringed planet sphere
        const bPlanet = ox * dx + oy * dy + oz * dz;
        const discPlanet = bPlanet * bPlanet - ooPlanet;
        if (discPlanet >= 0) {
          const tHit = -bPlanet - Math.sqrt(discPlanet);
          if (tHit > 0 && tHit < bestT) {
            const px = ox + tHit * dx;
            const py = oy + tHit * dy;
            const pz = oz + tHit * dz;
            const nx = px / PLANET_R;
            const ny = py / PLANET_R;
            const nz = pz / PLANET_R;

            let diff = Math.max(0, nx * lx + ny * ly + nz * lz);

            // Ring shadow cast onto planet
            if (diff > 0 && Math.abs(ly) > 1e-4) {
              const ts = -py / ly;
              if (ts > 0) {
                const sx = px + ts * lx;
                const sz = pz + ts * lz;
                const srDist = Math.hypot(sx, sz);
                if (srDist >= RING_INNER && srDist <= RING_OUTER) {
                  const srn = (srDist - RING_INNER) / (RING_OUTER - RING_INNER);
                  const gap = Math.abs(srn - 0.6) < 0.05;
                  if (!gap) diff *= 0.44;
                }
              }
            }

            // Rotating atmospheric bands + subtle swirl
            const lat = Math.asin(clamp(ny, -1, 1));
            const lon = Math.atan2(nz, nx) + spin;
            const bands = 0.5 + 0.5 * Math.sin(lat * 8.5 + 0.45 * Math.sin(lon * 2.0 + lat * 3.0));
            const swirl = 0.5 + 0.5 * Math.cos(lon * 3.0 - lat * 4.0) * Math.cos(lat * 2.0);
            const albedo = 0.72 + 0.2 * bands + 0.08 * swirl;

            // Specular highlight & subtle dark-side limb
            const hx = lx - dx;
            const hy = ly - dy;
            const hz = lz - dz;
            const hInv = 1 / (Math.hypot(hx, hy, hz) || 1);
            const ndh = Math.max(0, (nx * hx + ny * hy + nz * hz) * hInv);
            const spec = Math.pow(ndh, 16) * 0.24;
            const ndv = Math.max(0, -(nx * dx + ny * dy + nz * dz));
            const rim = Math.pow(1 - ndv, 3.0) * 0.14;

            bestT = tHit;
            sampleLum = clamp(0.06 + diff * albedo * 0.88 + spec + rim, 0.05, 1);
          }
        }

        // 2. Ring annulus (y = 0 plane in planet-local space)
        if (Math.abs(dy) > 1e-4) {
          const tRing = -oy / dy;
          if (tRing > 0 && tRing < bestT) {
            const px = ox + tRing * dx;
            const pz = oz + tRing * dz;
            const r = Math.hypot(px, pz);
            if (r >= RING_INNER && r <= RING_OUTER) {
              const rn = (r - RING_INNER) / (RING_OUTER - RING_INNER);
              const edgeFade = smoothstep(0, 0.1, rn) * smoothstep(1, 0.88, rn);
              const cassini = 1 - 0.82 * Math.exp(-Math.pow((rn - 0.6) / 0.055, 2));
              const ringlets = 0.86 + 0.14 * Math.sin(rn * 14.0);
              const ang = Math.atan2(pz, px) - t * 0.42;
              const shimmer = 0.82 + 0.18 * Math.sin(ang * 3.0 + rn * 5.0);
              const density = edgeFade * cassini * ringlets * shimmer;

              if (density >= 0.18) {
                const bs = px * lx + pz * lz;
                const cs = px * px + pz * pz - PLANET_R * PLANET_R;
                const inShadow = bs < 0 && bs * bs - cs > 0;
                const shadowFactor = inShadow ? 0.22 : 1;

                const phase = 0.5 + 0.5 * ((-0.45 * px + 0.55 * pz) / RING_OUTER);
                bestT = tRing;
                sampleLum = clamp(density * (0.3 + 0.68 * phase) * shadowFactor, 0.06, 0.96);
              }
            }
          }
        }

        // 3. Inner orbiting moon
        const bMoon = omx * dx + omy * dy + omz * dz;
        const discMoon = bMoon * bMoon - ooMoon;
        if (discMoon >= 0) {
          const tMoon = -bMoon - Math.sqrt(discMoon);
          if (tMoon > 0 && tMoon < bestT) {
            const px = ox + tMoon * dx - mx;
            const py = oy + tMoon * dy - my;
            const pz = oz + tMoon * dz - mz;
            const nx = px / MOON_R;
            const ny = py / MOON_R;
            const nz = pz / MOON_R;
            const diff = Math.max(0, nx * lx + ny * ly + nz * lz);
            bestT = tMoon;
            sampleLum = clamp(0.18 + diff * 0.82, 0.12, 1);
          }
        }

        // 4. Extra outer planet
        const bOuter = oex * dx + oey * dy + oez * dz;
        const discOuter = bOuter * bOuter - ooOuter;
        if (discOuter >= 0) {
          const tOuter = -bOuter - Math.sqrt(discOuter);
          if (tOuter > 0 && tOuter < bestT) {
            const px = ox + tOuter * dx - ex;
            const py = oy + tOuter * dy - ey;
            const pz = oz + tOuter * dz - ez;
            const nx = px / OUTER_R;
            const ny = py / OUTER_R;
            const nz = pz / OUTER_R;
            const diff = Math.max(0, nx * lx + ny * ly + nz * lz);
            const lat = Math.asin(clamp(ny, -1, 1));
            const lon = Math.atan2(nz, nx) - spin * 1.4;
            const band = 0.78 + 0.22 * Math.cos(lat * 5.0 + 0.5 * Math.sin(lon * 2.0));
            const ndv = Math.max(0, -(nx * dx + ny * dy + nz * dz));
            const rim = Math.pow(1 - ndv, 2.8) * 0.18;
            bestT = tOuter;
            sampleLum = clamp(0.1 + diff * band * 0.86 + rim, 0.08, 1);
          }
        }

        if (sampleLum >= 0) {
          lumSum += sampleLum;
          hits++;
          if (bestT < minDepth) minDepth = bestT;
        }
      }

      const idxCell = rowBase + col;
      depthBuf[idxCell] = minDepth;
      if (hits === 0) {
        charBuf[idxCell] = " ";
      } else {
        const avgLum = lumSum / SUB_OFFSETS.length;
        const idx = clamp(Math.round(avgLum * rampMax), 1, rampMax);
        charBuf[idxCell] = RAMP[idx];
      }
    }
  }

  // 5. Faint dotted 3D orbital track for the extra planet (depth-tested)
  for (let i = 0; i < ORBIT_TRACE_STEPS; i++) {
    if (i % 2 === 1) continue;
    const ang = (i / ORBIT_TRACE_STEPS) * Math.PI * 2;
    const bx = Math.cos(ang) * OUTER_ORBIT_R;
    const bz = Math.sin(ang) * OUTER_ORBIT_R;
    const lxPt = bx * cTilt;
    const lyPt = bx * sTilt;
    const lzPt = bz;

    const wx = toWorldX(lxPt, lyPt, lzPt);
    const wy = toWorldY(lxPt, lyPt, lzPt);
    const wz = toWorldZ(lyPt, lzPt);

    const dzCam = CAM_Z - wz;
    if (dzCam <= 0.5) continue;

    const u = wx / dzCam;
    const v = wy / dzCam;
    const col = Math.floor(((u / (gridAspect * TAN_HALF_FOV)) * 0.5 + 0.5) * COLS);
    const row = Math.floor((0.5 - ((v - vOffset) / TAN_HALF_FOV) * 0.5) * ROWS);

    if (col < 0 || col >= COLS || row < 0 || row >= ROWS) continue;
    const dist = Math.hypot(wx, wy, dzCam);
    const idxCell = row * COLS + col;
    if (dist < depthBuf[idxCell] && charBuf[idxCell] === " ") {
      charBuf[idxCell] = wz > 0 ? ":" : ".";
      depthBuf[idxCell] = dist;
    }
  }

  const lines: string[] = new Array(ROWS);
  for (let row = 0; row < ROWS; row++) {
    lines[row] = charBuf.slice(row * COLS, (row + 1) * COLS).join("");
  }
  return lines;
}

function splitRuns(line: string): Array<{ tone: Tone; text: string }> {
  const runs: Array<{ tone: Tone; text: string }> = [];
  for (const ch of line) {
    const tone = charTone(ch);
    const last = runs[runs.length - 1];
    if (last && last.tone === tone) {
      last.text += ch;
    } else {
      runs.push({ tone, text: ch });
    }
  }
  return runs;
}

function linesToHtml(lines: string[]): string {
  let html = "";
  for (let i = 0; i < lines.length; i++) {
    html += '<span class="hero-terminal__ascii-line">';
    const line = lines[i];
    let runTone: Tone | null = null;
    let runText = "";

    for (let j = 0; j < line.length; j++) {
      const ch = line[j];
      const tone = charTone(ch);
      if (tone === runTone) {
        runText += ch;
      } else {
        if (runTone !== null) {
          html +=
            runTone === "space"
              ? runText
              : `<span class="hero-terminal__ascii-${runTone}">${runText}</span>`;
        }
        runTone = tone;
        runText = ch;
      }
    }

    if (runTone !== null) {
      html +=
        runTone === "space"
          ? runText
          : `<span class="hero-terminal__ascii-${runTone}">${runText}</span>`;
    }
    html += "</span>";
  }
  return html;
}

const INITIAL_LINES = renderOrbitLines(0);

export function OrbitAscii() {
  const preRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    const el = preRef.current;
    if (!el) return;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reducedMotion = motionQuery.matches;
    let isVisible = true;
    let isDocumentVisible = document.visibilityState === "visible";

    let rafId = 0;
    let lastFrameTime = 0;
    let elapsed = 0;
    let prevTick = performance.now();

    let targetPitch = 0;
    let targetRoll = 0;
    let currentPitch = 0;
    let currentRoll = 0;

    const renderFrame = (timeSec: number) => {
      el.innerHTML = linesToHtml(renderOrbitLines(timeSec, currentPitch, currentRoll));
    };

    const tick = (now: number) => {
      rafId = 0;
      if (reducedMotion || !isVisible || !isDocumentVisible) return;

      const dt = Math.min((now - prevTick) / 1000, 0.1);
      prevTick = now;
      elapsed += dt;

      const lerp = 1 - Math.exp(-dt * 6);
      currentPitch += (targetPitch - currentPitch) * lerp;
      currentRoll += (targetRoll - currentRoll) * lerp;

      if (now - lastFrameTime >= FRAME_INTERVAL_MS) {
        lastFrameTime = now;
        renderFrame(elapsed);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const syncLoop = () => {
      if (!reducedMotion && isVisible && isDocumentVisible) {
        if (!rafId) {
          prevTick = performance.now();
          rafId = window.requestAnimationFrame(tick);
        }
      } else if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const onMotionChange = (event: MediaQueryListEvent) => {
      reducedMotion = event.matches;
      if (reducedMotion) {
        currentPitch = 0;
        currentRoll = 0;
        renderFrame(0);
      }
      syncLoop();
    };

    const onVisibilityChange = () => {
      isDocumentVisible = document.visibilityState === "visible";
      syncLoop();
    };

    const host = el.closest(".hero-terminal") ?? el;
    const onPointerMove = (event: Event) => {
      if (reducedMotion) return;
      const pe = event as PointerEvent;
      if (pe.pointerType === "touch") return;
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = clamp((pe.clientX - rect.left) / rect.width - 0.5, -0.5, 0.5) * 2;
      const ny = clamp((pe.clientY - rect.top) / rect.height - 0.5, -0.5, 0.5) * 2;
      targetPitch = -ny * 0.16;
      targetRoll = nx * 0.14;
    };

    const onPointerLeave = () => {
      targetPitch = 0;
      targetRoll = 0;
    };

    const observer = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
        syncLoop();
      },
      { threshold: 0.05 },
    );

    observer.observe(el);
    motionQuery.addEventListener("change", onMotionChange);
    document.addEventListener("visibilitychange", onVisibilityChange);
    host.addEventListener("pointermove", onPointerMove);
    host.addEventListener("pointerleave", onPointerLeave);

    syncLoop();

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      motionQuery.removeEventListener("change", onMotionChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      host.removeEventListener("pointermove", onPointerMove);
      host.removeEventListener("pointerleave", onPointerLeave);
    };
  }, []);

  return (
    <pre ref={preRef} className="hero-terminal__ascii" aria-hidden="true">
      {INITIAL_LINES.map((line, lineIndex) => (
        <span key={lineIndex} className="hero-terminal__ascii-line">
          {splitRuns(line).map((run, runIndex) =>
            run.tone === "space" ? (
              run.text
            ) : (
              <span key={runIndex} className={`hero-terminal__ascii-${run.tone}`}>
                {run.text}
              </span>
            ),
          )}
        </span>
      ))}
    </pre>
  );
}

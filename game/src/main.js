// Mothlight Express — night biplane lantern-drop flight game.
// Canvas 2D, no assets, no network. Rules live in logic.js.
import {
  MISSIONS, STALL_KT, clamp, lerp, riverBend, newFlight, nextTarget,
  predictDrop, releaseCrate, stepFlight, stalled, effectiveWind,
} from './logic.js';

const cv = document.getElementById('sky');
const ctx = cv.getContext('2d');
const W = 1280, H = 720;
const params = new URLSearchParams(location.search);
const shot = params.get('shot');
if (shot) document.body.classList.add('shot');

let screen = 'title'; // title | flying | paused | done
let missionIndex = 0;
let s = newFlight(0);
let camera = 'chase'; // chase | cockpit
let tGlobal = 0;
let lastScore = 0;
let muted = false;
let best = 0;
try { best = Number(localStorage.getItem('mothlight-best') || 0); } catch (e) { best = 0; }
const keys = {};
let pointer = null; let pointerId = null;
const particles = [];
const popups = []; // floating "+320 BULLSEYE" score text
const buttons = [];

function seeded(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

// ---------- audio (synthesised, starts on first gesture) ----------
let AC = null, engineOsc = null, engineGain = null;
function ensureAudio() {
  if (AC || shot) return;
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)();
    engineOsc = AC.createOscillator(); engineOsc.type = 'sawtooth';
    const filt = AC.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 420;
    engineGain = AC.createGain(); engineGain.gain.value = 0;
    engineOsc.connect(filt).connect(engineGain).connect(AC.destination);
    engineOsc.start();
  } catch (e) { AC = null; }
}
function chime(freq = 880, dur = 0.22, vol = 0.12) {
  if (!AC || muted) return;
  const o = AC.createOscillator(), g = AC.createGain();
  o.type = 'sine'; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, AC.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, AC.currentTime + dur);
  o.connect(g).connect(AC.destination); o.start(); o.stop(AC.currentTime + dur);
}
function updateEngine() {
  if (!AC || !engineOsc) return;
  const on = screen === 'flying' && !muted && s.phase !== 'done';
  engineOsc.frequency.value = 52 + s.throttle * 74 + s.speed * 0.22;
  engineGain.gain.value = on ? 0.028 + s.throttle * 0.05 : 0;
}

// ---------- game flow ----------
function startMission(i) {
  missionIndex = i; s = newFlight(i); lastScore = 0;
  particles.length = 0; popups.length = 0; screen = 'flying';
}
function inputState() {
  const inp = {
    left: !!(keys.ArrowLeft || keys.KeyA), right: !!(keys.ArrowRight || keys.KeyD),
    up: !!(keys.ArrowUp), down: !!(keys.ArrowDown),
    throttleUp: !!(keys.KeyW), throttleDown: !!(keys.KeyS),
    brake: !!(keys.Space),
  };
  if (pointer && screen === 'flying') {
    const dx = pointer.x - W / 2, dy = pointer.y - H * 0.52;
    if (dx < -70) inp.left = true; if (dx > 70) inp.right = true;
    if (dy < -60) inp.up = true; if (dy > 60) inp.down = true;
  }
  for (const b of buttons) if (b.held && b.input) inp[b.input] = true;
  return inp;
}
function doDrop() {
  const c = releaseCrate(s);
  if (c) { chime(520, 0.15, 0.08); }
  else if (s.crates <= 0) { s.message = 'Crates all gone'; s.messageT = 2; }
  else if (s.alt < 90) { s.message = 'Too low to drop'; s.messageT = 2; }
}

addEventListener('keydown', e => {
  ensureAudio();
  if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Space'].includes(e.code)) e.preventDefault();
  if (e.repeat) { keys[e.code] = true; return; }
  keys[e.code] = true;
  if (screen === 'title') {
    if (e.code === 'Digit1') startMission(0);
    else if (e.code === 'Digit2') startMission(1);
    else if (e.code === 'Digit3') startMission(2);
    else if (e.code === 'Enter' || e.code === 'Space') startMission(missionIndex);
    return;
  }
  if (e.code === 'KeyP' || e.code === 'Escape') {
    if (screen === 'flying') screen = 'paused';
    else if (screen === 'paused') screen = 'flying';
  }
  if (e.code === 'KeyM') muted = !muted;
  if (screen !== 'flying') {
    if (screen === 'done' && e.code === 'Enter') startMission((missionIndex + 1) % 3);
    if ((screen === 'done' || screen === 'paused') && e.code === 'KeyR') startMission(missionIndex);
    return;
  }
  if (e.code === 'KeyX' || e.code === 'KeyB') doDrop();
  if (e.code === 'KeyF') { s.flaps = !s.flaps; chime(s.flaps ? 660 : 440, 0.1, 0.05); }
  if (e.code === 'KeyG') { s.gear = !s.gear; chime(s.gear ? 580 : 380, 0.1, 0.05); }
  if (e.code === 'KeyC') camera = camera === 'chase' ? 'cockpit' : 'chase';
  if (e.code === 'KeyR') startMission(missionIndex);
});
addEventListener('keyup', e => { keys[e.code] = false; });

function canvasPos(e) {
  const r = cv.getBoundingClientRect();
  return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
}
cv.addEventListener('pointerdown', e => {
  ensureAudio();
  try { cv.setPointerCapture(e.pointerId); } catch (err) {}
  const p = canvasPos(e);
  if (screen === 'flying' || screen === 'paused') {
    for (const b of buttons) {
      if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) {
        b.held = true; b.pointerId = e.pointerId;
        if (b.action && (screen === 'flying' || b.label === 'PAUSE')) b.action();
        return;
      }
    }
  }
  if (screen === 'title') {
    for (let i = 0; i < 3; i++) {
      const y = 238 + i * 92;
      if (p.y >= y - 38 && p.y <= y + 42 && p.x >= W / 2 - 380 && p.x <= W / 2 + 380) {
        startMission(i); return;
      }
    }
    startMission(missionIndex); return;
  }
  if (screen === 'done') { startMission((missionIndex + 1) % 3); return; }
  pointer = p; pointerId = e.pointerId;
});
cv.addEventListener('pointermove', e => { if (pointer && e.pointerId === pointerId) pointer = canvasPos(e); });
function releasePointer(e) {
  if (e.pointerId === pointerId) { pointer = null; pointerId = null; }
  for (const b of buttons) if (b.pointerId === e.pointerId) { b.held = false; b.pointerId = null; }
}
cv.addEventListener('pointerup', releasePointer);
cv.addEventListener('pointercancel', releasePointer);
addEventListener('blur', () => {
  for (const k in keys) keys[k] = false;
  pointer = null; pointerId = null;
  for (const b of buttons) { b.held = false; b.pointerId = null; }
});

// ---------- projection ----------
function horizonY() { return 318 - s.pitch * 46 - clamp(s.alt - 520, -420, 700) * 0.045; }
function project(dist, x, alt) {
  const dz = dist - s.dist;
  if (dz < -140) return null;
  const scale = 920 / (Math.max(dz, -60) + 300);
  const lat = (x - s.x) - dz * Math.sin(s.heading * Math.PI / 180) * 0.72;
  return {
    x: W / 2 + lat * scale * 1.12,
    y: horizonY() + (s.alt - alt) * scale * 0.44,
    scale, dz,
  };
}
function poly(points, fill) {
  ctx.beginPath();
  points.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
  ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
}
function rr(x, y, w, h, r, fill) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fillStyle = fill; ctx.fill();
}
function text(str, x, y, size, color, align = 'center', weight = 700) {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillStyle = color; ctx.fillText(str, x, y);
}

// ---------- scenery ----------
function drawSky() {
  const m = MISSIONS[s.mission];
  // The sortie races the dawn: the eastern horizon warms as the pier nears.
  const dawn = clamp(s.dist / m.length, 0, 1);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  if (m.rain) { g.addColorStop(0, '#101a33'); g.addColorStop(0.55, '#1d2c4a'); g.addColorStop(1, '#274058'); }
  else {
    const mix = (a, b, f) => {
      const pa = [1, 3, 5].map(i => parseInt(a.slice(i, i + 2), 16));
      const pb = [1, 3, 5].map(i => parseInt(b.slice(i, i + 2), 16));
      return `rgb(${pa.map((v, i) => Math.round(lerp(v, pb[i], f))).join(',')})`;
    };
    const df = clamp((dawn - 0.3) / 0.7, 0, 1);
    g.addColorStop(0, '#0a1030'); g.addColorStop(0.5, '#1b2450');
    g.addColorStop(0.78, mix('#3a2f5e', '#6e4060', df));
    g.addColorStop(1, mix('#5c3a5e', '#c96a4a', df));
  }
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  if (!m.rain && dawn > 0.35) {
    const sunX = W * 0.78 - s.heading * 5, sunY = horizonY() + 26 - dawn * 52;
    const sg = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 340);
    sg.addColorStop(0, `rgba(255,166,88,${0.34 * dawn})`);
    sg.addColorStop(1, 'rgba(255,166,88,0)');
    ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sunX, sunY, 340, 0, 7); ctx.fill();
  }
  // rising sky lanterns released by the villages below
  for (let i = 0; i < 26; i++) {
    const cycle = 46 + seeded(i + 210) * 30;
    const lt = ((tGlobal + seeded(i + 220) * cycle) % cycle) / cycle;
    const lx = seeded(i + 230) * W + Math.sin(tGlobal * 0.4 + i * 2.1) * 26 - s.heading * 3;
    const ly = horizonY() + 30 - lt * (horizonY() + 120);
    const lr = 3 + seeded(i + 240) * 6 * (1 - lt * 0.5);
    ctx.globalAlpha = (m.rain ? 0.25 : 0.9) * Math.sin(lt * Math.PI);
    const glow = ctx.createRadialGradient(lx, ly, 0, lx, ly, lr * 3.4);
    glow.addColorStop(0, 'rgba(255,176,84,0.95)'); glow.addColorStop(1, 'rgba(255,176,84,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(lx, ly, lr * 3.4, 0, 7); ctx.fill();
    ctx.fillStyle = '#ffbe62';
    ctx.beginPath(); ctx.ellipse(lx, ly, lr * 0.72, lr, 0, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // occasional shooting star
  const starT = (tGlobal % 17);
  if (!m.rain && starT < 0.9) {
    const sx = W * 0.68 - starT * 420, sy = 66 + starT * 150;
    const grad = ctx.createLinearGradient(sx, sy, sx + 120, sy - 42);
    grad.addColorStop(0, 'rgba(255,246,220,0.95)'); grad.addColorStop(1, 'rgba(255,246,220,0)');
    ctx.strokeStyle = grad; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + 120, sy - 42); ctx.stroke();
  }
  // stars
  for (let i = 0; i < 170; i++) {
    const sx = seeded(i) * W, sy = seeded(i + 500) * 330;
    const tw = 0.35 + 0.65 * Math.abs(Math.sin(tGlobal * 1.4 + i));
    ctx.globalAlpha = (m.rain ? 0.25 : 0.85) * tw;
    ctx.fillStyle = i % 7 ? '#e8ecff' : '#ffd9a0';
    const r = seeded(i + 900) * 1.7 + 0.5;
    ctx.beginPath(); ctx.arc(sx, sy, r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // moon + halo
  const mx = 362 - s.heading * 6, my = 196;
  const halo = ctx.createRadialGradient(mx, my, 10, mx, my, 150);
  halo.addColorStop(0, 'rgba(255,238,196,0.5)'); halo.addColorStop(1, 'rgba(255,238,196,0)');
  ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(mx, my, 150, 0, 7); ctx.fill();
  ctx.fillStyle = '#f7ead0'; ctx.beginPath(); ctx.arc(mx, my, 44, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(190,170,140,0.5)';
  for (const [dx, dy, r] of [[-14, -8, 9], [16, 12, 7], [4, -22, 6], [-24, 16, 5]]) {
    ctx.beginPath(); ctx.arc(mx + dx, my + dy, r, 0, 7); ctx.fill();
  }
  // distant hills, two layers, sliding with heading/dist
  for (const [base, amp, col, par] of [[horizonY() + 6, 74, '#1c2750', 0.012], [horizonY() + 26, 52, '#141e3e', 0.03]]) {
    ctx.beginPath(); ctx.moveTo(0, base + 90);
    for (let x = 0; x <= W; x += 32) {
      const n = Math.sin((x + s.dist * par * 10 - s.heading * 14) * 0.006) * amp
        + Math.sin((x - s.dist * par * 6) * 0.017 + 2) * amp * 0.35;
      ctx.lineTo(x, base - Math.abs(n));
    }
    ctx.lineTo(W, base + 90); ctx.closePath(); ctx.fillStyle = col; ctx.fill();
  }
}

function drawGround() {
  const hy = horizonY();
  const g = ctx.createLinearGradient(0, hy, 0, H);
  g.addColorStop(0, '#16283e'); g.addColorStop(1, '#0d1b2c');
  ctx.fillStyle = g; ctx.fillRect(0, hy, W, H - hy);
  // perspective strips: fields, banks, river with lantern reflections
  const steps = [0, 90, 200, 340, 520, 760, 1080, 1500, 2050, 2800, 3800, 5200];
  for (let i = steps.length - 1; i > 0; i--) {
    const d0 = s.dist + steps[i - 1], d1 = s.dist + steps[i];
    const band = Math.floor(d0 / 260) % 2;
    const quad = (x0a, x1a, x0b, x1b, fill) => {
      const p = [project(d0, x0a, 0), project(d0, x1a, 0), project(d1, x1b, 0), project(d1, x0b, 0)];
      if (p.every(Boolean)) poly(p, fill);
    };
    const b0 = riverBend(d0), b1 = riverBend(d1);
    // terraced fields either side
    quad(-2600, b0 - 305, -2600, b1 - 305, band ? '#173527' : '#1a3d2c');
    quad(b0 + 305, 2600, b1 + 305, 2600, band ? '#1a3d2c' : '#15301f');
    // reed banks
    quad(b0 - 305, b0 - 255, b1 - 305, b1 - 255, '#24503a');
    quad(b0 + 255, b0 + 305, b1 + 255, b1 + 305, '#24503a');
    // river
    quad(b0 - 255, b0 + 255, b1 - 255, b1 + 255, band ? '#173d5c' : '#1a4566');
    // terraced paddy patches catching lantern light
    const patch = Math.floor(d0 / 520);
    if (patch % 2 === 0) {
      quad(b0 - 1500, b0 - 620, b1 - 1500, b1 - 620, 'rgba(120,200,160,0.10)');
      quad(b0 + 700, b0 + 1650, b1 + 700, b1 + 1650, 'rgba(255,205,130,0.07)');
    } else {
      quad(b0 - 1750, b0 - 900, b1 - 1750, b1 - 900, 'rgba(255,205,130,0.06)');
      quad(b0 + 560, b0 + 1400, b1 + 560, b1 + 1400, 'rgba(120,200,160,0.09)');
    }
    // moon glitter lane
    quad(b0 + 60, b0 + 150, b1 + 60, b1 + 150, 'rgba(255,232,180,0.10)');
  }
  // bank lanterns + village lights (deterministic stations)
  const first = Math.floor(s.dist / 240) * 240;
  for (let d = first; d < s.dist + 4200; d += 240) {
    for (const side of [-1, 1]) {
      const lx = riverBend(d) + side * (330 + seeded(d / 240 + side * 7) * 260);
      const p = project(d, lx, 14);
      if (!p || p.x < -30 || p.x > W + 30) continue;
      const r = clamp(9 * p.scale, 1.2, 9);
      const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 4.2);
      glow.addColorStop(0, 'rgba(255,180,84,0.85)'); glow.addColorStop(1, 'rgba(255,180,84,0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(p.x, p.y, r * 4.2, 0, 7); ctx.fill();
      ctx.fillStyle = '#ffcf8a'; ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.55, 0, 7); ctx.fill();
      // reflection streak on water for near bank lights
      if (p.dz < 1600) {
        ctx.fillStyle = 'rgba(255,180,84,0.16)';
        ctx.fillRect(p.x - r * 0.4, p.y + r, r * 0.8, r * 5);
      }
    }
  }
  // riverside villages: clustered houses with lit windows and tiled roofs
  const firstHouse = Math.floor(s.dist / 760) * 760;
  for (let d = firstHouse; d < s.dist + 4600; d += 760) {
    const side = seeded(d / 760) > 0.42 ? 1 : -1;
    const baseX = riverBend(d) + side * (520 + seeded(d / 760 + 3) * 320);
    const nH = 3 + Math.floor(seeded(d / 760 + 5) * 4);
    for (let i = 0; i < nH; i++) {
      const hd = d + (seeded(d + i * 13) - 0.5) * 340;
      const hx = baseX + (seeded(d + i * 29) - 0.5) * 300;
      const p = project(hd, hx, 0);
      if (!p || p.x < -90 || p.x > W + 90 || p.dz > 4400) continue;
      const sc = p.scale, hw = 62 * sc, hh = (44 + seeded(d + i) * 30) * sc;
      ctx.fillStyle = '#24344c';
      ctx.fillRect(p.x - hw / 2, p.y - hh, hw, hh);
      poly([
        { x: p.x - hw * 0.62, y: p.y - hh }, { x: p.x, y: p.y - hh - 26 * sc },
        { x: p.x + hw * 0.62, y: p.y - hh },
      ], '#59322e');
      ctx.fillStyle = '#ffd98f';
      for (let wy = 0; wy < 2; wy++) for (let wx = 0; wx < 3; wx++) {
        if (seeded(d * 3 + i * 17 + wy * 5 + wx) < 0.38) continue;
        ctx.fillRect(p.x - hw * 0.36 + wx * hw * 0.3, p.y - hh + 10 * sc + wy * hh * 0.42,
          Math.max(1.4, 9 * sc), Math.max(1.4, 11 * sc));
      }
      if (p.dz < 2200) { // warm pool under the eaves
        ctx.fillStyle = 'rgba(255,190,100,0.10)';
        ctx.beginPath(); ctx.ellipse(p.x, p.y + 4 * sc, hw * 0.85, 9 * sc, 0, 0, 7); ctx.fill();
      }
    }
  }
  // arched stone bridges with a string of festival lanterns
  const firstBridge = Math.floor(s.dist / 2600) * 2600 + 1900;
  for (let d = firstBridge; d < s.dist + 4800; d += 2600) {
    const bend = riverBend(d);
    const left = project(d, bend - 330, 26), right = project(d, bend + 330, 26);
    const mid = project(d, bend, 118);
    if (!left || !right || !mid || mid.dz > 4600) continue;
    ctx.strokeStyle = '#33465f'; ctx.lineWidth = Math.max(2, 17 * mid.scale);
    ctx.beginPath(); ctx.moveTo(left.x, left.y);
    ctx.quadraticCurveTo(mid.x, mid.y - 30 * mid.scale, right.x, right.y); ctx.stroke();
    ctx.strokeStyle = '#42597a'; ctx.lineWidth = Math.max(1.2, 5 * mid.scale);
    ctx.beginPath(); ctx.moveTo(left.x, left.y - 9 * mid.scale);
    ctx.quadraticCurveTo(mid.x, mid.y - 39 * mid.scale, right.x, right.y - 9 * mid.scale); ctx.stroke();
    for (let i = 0; i <= 8; i++) {
      const f = i / 8;
      const lx = lerp(left.x, right.x, f);
      const ly = lerp(left.y, right.y, f) - Math.sin(f * Math.PI) * 62 * mid.scale - 16 * mid.scale;
      const r = clamp(8.5 * mid.scale, 1.2, 9);
      const glow = ctx.createRadialGradient(lx, ly, 0, lx, ly, r * 3.6);
      glow.addColorStop(0, 'rgba(255,170,80,0.9)'); glow.addColorStop(1, 'rgba(255,170,80,0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(lx, ly, r * 3.6, 0, 7); ctx.fill();
      ctx.fillStyle = i % 2 ? '#ff9d5c' : '#ffd166';
      ctx.beginPath(); ctx.ellipse(lx, ly, r * 0.7, r, 0, 0, 7); ctx.fill();
    }
  }
  // floating river lanterns drifting downstream with the current
  for (let i = 0; i < 30; i++) {
    const fd = s.dist + ((seeded(i + 310) * 3400 + tGlobal * 17) % 3400);
    const fx = riverBend(fd) + (seeded(i + 320) - 0.5) * 400;
    const p = project(fd, fx, 3);
    if (!p || p.x < -20 || p.x > W + 20) continue;
    const r = clamp(6.5 * p.scale, 0.9, 6.5);
    ctx.globalAlpha = 0.55 + 0.45 * Math.sin(tGlobal * 2.2 + i * 1.9);
    ctx.fillStyle = i % 3 ? '#ffb35c' : '#ff8fa8';
    ctx.beginPath(); ctx.ellipse(p.x, p.y, r, r * 0.62, 0, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,190,100,0.20)';
    ctx.fillRect(p.x - r * 0.35, p.y + r * 0.6, r * 0.7, r * 2.6);
  }
  ctx.globalAlpha = 1;
  // fireflies drifting over the reeds
  for (let i = 0; i < 42; i++) {
    const fd = s.dist + ((seeded(i + 40) * 2600 + tGlobal * 26) % 2600);
    const fx = riverBend(fd) + (seeded(i + 80) - 0.5) * 760;
    const p = project(fd, fx, 30 + seeded(i + 120) * 130 + Math.sin(tGlobal * 2 + i) * 12);
    if (!p) continue;
    ctx.globalAlpha = 0.35 + 0.6 * Math.abs(Math.sin(tGlobal * 2.6 + i * 1.7));
    ctx.fillStyle = '#c8ff9a';
    ctx.beginPath(); ctx.arc(p.x, p.y, clamp(3.4 * p.scale, 0.8, 3.4), 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawBarge(t) {
  const p = project(t.dist, t.x, 0);
  if (!p || p.dz > 4600 || p.x < -260 || p.x > W + 260) return;
  const sc = p.scale, wHalf = 118 * sc, deckY = p.y - 20 * sc;
  // wake / reflection
  ctx.fillStyle = 'rgba(255,190,100,0.13)';
  ctx.beginPath(); ctx.ellipse(p.x, p.y + 16 * sc, wHalf * 1.15, 15 * sc, 0, 0, 7); ctx.fill();
  // hull
  poly([
    { x: p.x - wHalf, y: deckY }, { x: p.x + wHalf, y: deckY },
    { x: p.x + wHalf * 0.78, y: p.y + 12 * sc }, { x: p.x - wHalf * 0.78, y: p.y + 12 * sc },
  ], t.done ? '#3d4a55' : '#5a3d2a');
  ctx.fillStyle = t.done ? '#54626e' : '#7a5233';
  ctx.fillRect(p.x - wHalf, deckY - 7 * sc, wHalf * 2, 8 * sc);
  // cabin + mast lanterns
  ctx.fillStyle = '#2e3b4d';
  ctx.fillRect(p.x + wHalf * 0.42, deckY - 44 * sc, 52 * sc, 38 * sc);
  ctx.fillStyle = '#ffd98f';
  ctx.fillRect(p.x + wHalf * 0.42 + 8 * sc, deckY - 36 * sc, 13 * sc, 13 * sc);
  ctx.fillRect(p.x + wHalf * 0.42 + 29 * sc, deckY - 36 * sc, 13 * sc, 13 * sc);
  ctx.strokeStyle = '#1d2735'; ctx.lineWidth = Math.max(1, 3.4 * sc);
  ctx.beginPath(); ctx.moveTo(p.x - wHalf * 0.55, deckY); ctx.lineTo(p.x - wHalf * 0.55, deckY - 88 * sc); ctx.stroke();
  for (let i = 0; i < 4; i++) {
    const lx = p.x - wHalf * 0.55 + (i / 3) * wHalf * 1.25;
    const ly = deckY - 88 * sc + Math.sin(i / 3 * Math.PI) * 16 * sc;
    const r = clamp(11 * sc, 1.4, 12);
    const glow = ctx.createRadialGradient(lx, ly, 0, lx, ly, r * 3.6);
    glow.addColorStop(0, t.done ? 'rgba(150,220,170,0.8)' : 'rgba(255,170,70,0.9)');
    glow.addColorStop(1, 'rgba(255,170,70,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(lx, ly, r * 3.6, 0, 7); ctx.fill();
    ctx.fillStyle = t.done ? '#b8ffd2' : '#ffbe62';
    ctx.beginPath(); ctx.ellipse(lx, ly, r * 0.72, r, 0, 0, 7); ctx.fill();
  }
  // crew silhouettes waiting on deck, one waving the plane in
  if (p.dz < 2600) {
    ctx.fillStyle = '#141e30';
    ctx.strokeStyle = '#141e30'; ctx.lineCap = 'round';
    const crew = (cx, wave) => {
      const ch = 34 * sc;
      ctx.beginPath(); ctx.arc(cx, deckY - ch, 6.4 * sc, 0, 7); ctx.fill(); // head
      ctx.lineWidth = Math.max(1.6, 5.4 * sc);
      ctx.beginPath(); ctx.moveTo(cx, deckY - ch + 6 * sc); ctx.lineTo(cx, deckY - 8 * sc); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx, deckY - 8 * sc);
      ctx.lineTo(cx - 7 * sc, deckY); ctx.moveTo(cx, deckY - 8 * sc);
      ctx.lineTo(cx + 7 * sc, deckY); ctx.stroke();
      const wa = wave ? Math.sin(tGlobal * 6.2) * 0.7 : 0.25;
      ctx.beginPath(); ctx.moveTo(cx, deckY - ch + 10 * sc);
      ctx.lineTo(cx + Math.sin(wa + 2.4) * 17 * sc, deckY - ch - Math.cos(wa) * 9 * sc); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx, deckY - ch + 10 * sc);
      ctx.lineTo(cx - 13 * sc, deckY - ch + 22 * sc); ctx.stroke();
    };
    crew(p.x + wHalf * 0.16, !t.done);
    crew(p.x - wHalf * 0.72, false);
  }
  if (t.golden && !t.done) {
    // festival gold trim so the double-points barge reads at a glance
    ctx.strokeStyle = 'rgba(255,209,102,0.95)'; ctx.lineWidth = Math.max(1.6, 4.6 * sc);
    ctx.strokeRect(p.x - wHalf, deckY - 9 * sc, wHalf * 2, 11 * sc);
    const bob = Math.sin(tGlobal * 3.4) * 4 * sc;
    text('★ GOLDEN ×2', p.x, deckY - 152 * sc + bob, clamp(23 * sc, 11, 23), '#ffd166');
  }
  // target rings on deck (the bullseye the drop sight aims at)
  if (!t.done) {
    const pulse = 1 + Math.sin(tGlobal * 4) * 0.06;
    for (const [rad, col] of [[132, 'rgba(255,120,90,0.8)'], [76, 'rgba(255,205,110,0.95)'], [40, '#fff3c4']]) {
      ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.2, 4.4 * sc);
      ctx.beginPath();
      ctx.ellipse(p.x - wHalf * 0.18, deckY - 4 * sc, rad * sc * pulse, rad * sc * 0.3 * pulse, 0, 0, 7);
      ctx.stroke();
    }
  } else if (t.points > 0) {
    text('✓ ' + t.points, p.x, deckY - 108 * sc, clamp(30 * sc, 11, 30), '#aef2c0');
  }
  if (p.dz < 2400 && p.dz > 60) {
    text(t.label.toUpperCase(), p.x, deckY - 128 * sc, clamp(21 * sc, 10, 21),
      t.done ? 'rgba(190,220,200,0.75)' : '#ffe2ae');
  }
}

function drawHoop(t) {
  const p = project(t.dist, t.x, t.alt);
  if (!p || p.dz > 4600 || p.x < -320 || p.x > W + 320) return;
  const sc = p.scale, r = 128 * sc;
  // festival towers either side, with streaming banners
  for (const side of [-1, 1]) {
    const foot = project(t.dist, t.x + side * 175, 0);
    if (!foot) continue;
    ctx.strokeStyle = '#26344c'; ctx.lineWidth = Math.max(1.4, 7 * sc);
    ctx.beginPath(); ctx.moveTo(foot.x, foot.y); ctx.lineTo(p.x + side * r * 0.94, p.y + r * 0.35); ctx.stroke();
    const topX = p.x + side * r * 0.94, topY = p.y + r * 0.35;
    for (let i = 0; i < 3; i++) {
      const fy = topY + i * 34 * sc;
      const flutter = Math.sin(tGlobal * 5.4 + i * 1.6 + side) * 9 * sc;
      poly([
        { x: topX, y: fy }, { x: topX + side * (52 * sc), y: fy + 11 * sc + flutter },
        { x: topX, y: fy + 24 * sc },
      ], ['#e84f6a', '#ffd166', '#2ea89a'][i]);
    }
  }
  // bunting strung over the top of the ring
  for (let i = 0; i <= 10; i++) {
    const f = i / 10, a = Math.PI * (1.08 - f * 1.16);
    const bx = p.x + Math.cos(a) * r * 1.12;
    const by = p.y - Math.sin(a) * r * 1.04 + Math.sin(f * Math.PI) * 15 * sc;
    poly([
      { x: bx - 8 * sc, y: by }, { x: bx + 8 * sc, y: by },
      { x: bx, y: by + 19 * sc },
    ], ['#ff9d5c', '#ffd166', '#ff7d9c', '#8ce8c3'][i % 4]);
  }
  // lantern ring
  const n = 16;
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2 + tGlobal * 0.25;
    const lx = p.x + Math.cos(a) * r, ly = p.y + Math.sin(a) * r * 0.92;
    const lr = clamp(13 * sc, 1.6, 14);
    const cols = ['#ff9d5c', '#ffd166', '#ff7d9c', '#8ce8c3'];
    const glow = ctx.createRadialGradient(lx, ly, 0, lx, ly, lr * 3.4);
    glow.addColorStop(0, t.done ? 'rgba(150,220,170,0.75)' : 'rgba(255,190,90,0.9)');
    glow.addColorStop(1, 'rgba(255,190,90,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(lx, ly, lr * 3.4, 0, 7); ctx.fill();
    ctx.fillStyle = t.done ? '#9fd8b4' : cols[i % 4];
    ctx.beginPath(); ctx.ellipse(lx, ly, lr * 0.74, lr, 0, 0, 7); ctx.fill();
  }
  ctx.strokeStyle = t.done ? 'rgba(160,220,180,0.5)' : 'rgba(255,220,150,0.65)';
  ctx.lineWidth = Math.max(1.2, 3.6 * sc);
  ctx.beginPath(); ctx.ellipse(p.x, p.y, r, r * 0.92, 0, 0, 7); ctx.stroke();
  if (p.dz < 2400 && p.dz > 60) {
    text(t.label.toUpperCase(), p.x, p.y - r - 24 * sc, clamp(21 * sc, 10, 21), '#ffe2ae');
  }
}

function drawDock() {
  const m = MISSIONS[s.mission];
  const near = project(m.length, 0, 0), far = project(m.length + 950, 0, 0);
  if (!near || !far || near.dz > 5200) return;
  const quadAt = (d0, d1, half, fill, alt = 0) => {
    const p = [project(d0, -half, alt), project(d0, half, alt), project(d1, half, alt), project(d1, -half, alt)];
    if (p.every(Boolean)) poly(p, fill);
  };
  quadAt(m.length - 60, m.length + 1010, 150, '#22364a'); // floating pontoon shadow
  quadAt(m.length, m.length + 950, 105, '#4c3a28');        // plank deck
  for (let d = m.length; d < m.length + 950; d += 95) {
    quadAt(d, d + 46, 105, (Math.floor((d - m.length) / 95) % 2) ? '#57432e' : '#463322');
  }
  quadAt(m.length, m.length + 950, 7, 'rgba(255,240,200,0.75)'); // centreline
  quadAt(m.length + 40, m.length + 130, 62, 'rgba(255,255,255,0.8)'); // threshold bars zone
  // edge lanterns, sequenced chase toward the far end
  for (let i = 0; i <= 10; i++) {
    const d = m.length + i * 95;
    for (const side of [-1, 1]) {
      const p = project(d, side * 118, 16);
      if (!p) continue;
      const seq = (Math.floor(tGlobal * 5) - i) % 11 === 0;
      const r = clamp(10 * p.scale, 1.3, 10);
      const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * (seq ? 5 : 3));
      glow.addColorStop(0, seq ? 'rgba(160,255,190,0.95)' : 'rgba(255,190,90,0.85)');
      glow.addColorStop(1, 'rgba(255,190,90,0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(p.x, p.y, r * (seq ? 5 : 3), 0, 7); ctx.fill();
      ctx.fillStyle = seq ? '#c9ffd8' : '#ffcf8a';
      ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.6, 0, 7); ctx.fill();
    }
  }
  // pier house + sign at far end
  const hp = project(m.length + 1020, 190, 0);
  if (hp && hp.dz < 4200) {
    const sc = hp.scale;
    ctx.fillStyle = '#2c3e57'; ctx.fillRect(hp.x - 70 * sc, hp.y - 120 * sc, 140 * sc, 120 * sc);
    poly([{ x: hp.x - 84 * sc, y: hp.y - 118 * sc }, { x: hp.x, y: hp.y - 172 * sc }, { x: hp.x + 84 * sc, y: hp.y - 118 * sc }], '#6e3b34');
    ctx.fillStyle = '#ffd98f';
    ctx.fillRect(hp.x - 46 * sc, hp.y - 92 * sc, 26 * sc, 30 * sc);
    ctx.fillRect(hp.x + 20 * sc, hp.y - 92 * sc, 26 * sc, 30 * sc);
    if (hp.dz < 2600) text('MOTHLIGHT PIER', hp.x, hp.y - 196 * sc, clamp(24 * sc, 10, 24), '#ffe2ae');
  }
  // PAPI-style approach lanterns: white = high, red = low, two-and-two = on slope
  if (near.dz < 3400 && near.dz > 30) {
    const slope = s.alt / Math.max(near.dz, 1); // ideal ~0.16
    const whites = slope > 0.24 ? 4 : slope > 0.185 ? 3 : slope > 0.13 ? 2 : slope > 0.085 ? 1 : 0;
    for (let i = 0; i < 4; i++) {
      const p = project(m.length + 30, -168 - i * 34, 22);
      if (!p) continue;
      const col = i < whites ? '#fff6e0' : '#ff5a4a';
      const r = clamp(11 * p.scale, 2, 12);
      const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3.6);
      glow.addColorStop(0, col); glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.75; ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(p.x, p.y, r * 3.6, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.62, 0, 7); ctx.fill();
    }
    if (near.dz < 2400) {
      text(whites === 2 ? 'ON SLOPE' : whites > 2 ? 'TOO HIGH' : 'TOO LOW',
        clamp(near.x - 210 * near.scale, 90, W - 90), near.y - 66 * near.scale,
        clamp(19 * near.scale, 10, 19), whites === 2 ? '#aef2c0' : '#ffd166');
    }
  }
  if (near.dz < 3000 && near.dz > 40) {
    text('▼ DOCK ▼', near.x, near.y - 90 * near.scale, clamp(24 * near.scale, 11, 24), '#aef2c0');
  }
}

function drawDropSight() {
  if (s.phase !== 'flying' || s.crates <= 0 || s.alt < 90) return;
  const nt = nextTarget(s);
  if (!nt || nt.type !== 'drop') return;
  const pred = predictDrop(s);
  const p = project(pred.dist, pred.x, 0);
  if (!p || p.dz > 3600) return;
  const err = Math.hypot(pred.dist - nt.dist, (pred.x - nt.x) * 1.25);
  const col = err <= 132 ? '#7dff9a' : err <= 240 ? '#ffd166' : 'rgba(255,150,120,0.9)';
  const r = clamp(52 * p.scale, 12, 64);
  if (p.y > H - 64) {
    text('▼ DROP SIGHT BELOW — descend or slow', clamp(p.x, 240, W - 240), H - 52, 17, col);
    p.y = H - 64;
  }
  ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.setLineDash([9, 7]);
  ctx.beginPath(); ctx.ellipse(p.x, p.y, r, r * 0.34, 0, 0, 7); ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(p.x - r * 0.55, p.y); ctx.lineTo(p.x + r * 0.55, p.y);
  ctx.moveTo(p.x, p.y - r * 0.3); ctx.lineTo(p.x, p.y + r * 0.3);
  ctx.stroke();
  // dotted fall line from the plane
  ctx.strokeStyle = 'rgba(255,225,170,0.4)'; ctx.lineWidth = 2; ctx.setLineDash([3, 9]);
  ctx.beginPath(); ctx.moveTo(W / 2, 560); ctx.quadraticCurveTo(W / 2 + (p.x - W / 2) * 0.3, (560 + p.y) / 2, p.x, p.y);
  ctx.stroke(); ctx.setLineDash([]);
  if (err <= 240) text(err <= 56 ? 'BULLSEYE — DROP!' : err <= 132 ? 'ON DECK — DROP!' : 'ALONGSIDE…', p.x, p.y - r * 0.34 - 20, 19, col);
}

function drawSplashes() {
  for (const sp of s.splashes) {
    const p = project(sp.dist, sp.x, 0);
    if (!p || p.dz > 3600) continue;
    const grow = 1 - Math.exp(-sp.t * 1.7);
    const fade = clamp(1 - sp.t / 3.2, 0, 1);
    for (let i = 0; i < 3; i++) {
      const rr2 = (26 + i * 30) * grow * clamp(p.scale, 0.3, 1.5);
      ctx.strokeStyle = sp.points > 0
        ? `rgba(255,214,140,${0.75 * fade})` : `rgba(190,220,255,${0.6 * fade})`;
      ctx.lineWidth = Math.max(1.2, 3.2 * p.scale);
      ctx.beginPath(); ctx.ellipse(p.x, p.y, rr2, rr2 * 0.3, 0, 0, 7); ctx.stroke();
    }
    if (sp.t < 0.55) { // lantern burst where the crate met the water
      const r = (0.55 - sp.t) * 130 * clamp(p.scale, 0.3, 1.4);
      const glow = ctx.createRadialGradient(p.x, p.y - 12, 0, p.x, p.y - 12, Math.max(r, 2));
      glow.addColorStop(0, 'rgba(255,205,120,0.85)'); glow.addColorStop(1, 'rgba(255,205,120,0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(p.x, p.y - 12, Math.max(r, 2), 0, 7); ctx.fill();
    }
  }
}

function drawCrates() {
  for (const c of s.falling) {
    const p = project(c.dist, c.x + Math.sin(c.sway) * 7, c.alt);
    if (!p) continue;
    const sc = clamp(p.scale, 0.25, 1.35), bw = 30 * sc, bh = 24 * sc;
    // parachute canopy
    ctx.fillStyle = '#ff8f5c';
    ctx.beginPath(); ctx.arc(p.x, p.y - bh * 1.55, bw * 1.08, Math.PI, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffd166';
    ctx.beginPath(); ctx.arc(p.x, p.y - bh * 1.55, bw * 0.62, Math.PI, 0); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,240,210,0.85)'; ctx.lineWidth = Math.max(1, 1.6 * sc);
    for (const dx of [-1.15, -0.4, 0.4, 1.15]) {
      ctx.beginPath(); ctx.moveTo(p.x + dx * bw, p.y - bh * 1.55); ctx.lineTo(p.x, p.y - bh * 0.4); ctx.stroke();
    }
    // crate with lantern inside glowing through slats
    ctx.fillStyle = '#7a5233'; ctx.fillRect(p.x - bw / 2, p.y - bh / 2, bw, bh);
    ctx.fillStyle = '#ffcf8a'; ctx.fillRect(p.x - bw / 2 + 3, p.y - 2.5 * sc, bw - 6, 5 * sc);
    ctx.strokeStyle = '#4c3220'; ctx.lineWidth = Math.max(1, 2 * sc);
    ctx.strokeRect(p.x - bw / 2, p.y - bh / 2, bw, bh);
  }
}

// ---------- the biplane ----------
function drawPlane() {
  const cx = W / 2, cy = 512 - s.pitch * 34 + Math.sin(tGlobal * 2.1) * 3;
  // ground shadow / lantern pool
  const gp = project(s.dist + 60, s.x, 0);
  if (gp && s.alt < 900) {
    ctx.fillStyle = `rgba(0,0,0,${clamp(0.4 - s.alt / 2600, 0.08, 0.4)})`;
    ctx.beginPath(); ctx.ellipse(gp.x, gp.y, 120, 20, 0, 0, 7); ctx.fill();
    const pool = ctx.createRadialGradient(gp.x, gp.y, 4, gp.x, gp.y, 150);
    pool.addColorStop(0, 'rgba(255,190,100,0.20)'); pool.addColorStop(1, 'rgba(255,190,100,0)');
    ctx.fillStyle = pool; ctx.beginPath(); ctx.ellipse(gp.x, gp.y, 150, 30, 0, 0, 7); ctx.fill();
  }
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(s.bank * Math.PI / 180 * 0.82);
  const squash = 1 - Math.abs(s.pitch) * 0.1;
  ctx.scale(1, squash);
  // exhaust puffs spawn handled in loop; tail first
  ctx.fillStyle = '#8c3f36';
  poly([{ x: -14, y: 34 }, { x: 14, y: 34 }, { x: 58, y: 66 }, { x: -58, y: 66 }], '#8c3f36'); // tailplane
  poly([{ x: -5, y: 30 }, { x: 5, y: 30 }, { x: 7, y: -2 }, { x: -7, y: -2 }], '#a34a3e'); // fin hint
  // lower wing
  const wing = (y, half, colA, colB) => {
    const g = ctx.createLinearGradient(-half, y, half, y);
    g.addColorStop(0, colB); g.addColorStop(0.5, colA); g.addColorStop(1, colB);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-half, y + 8); ctx.quadraticCurveTo(-half, y - 9, -half + 26, y - 10);
    ctx.lineTo(half - 26, y - 10); ctx.quadraticCurveTo(half, y - 9, half, y + 8);
    ctx.quadraticCurveTo(0, y + 17, -half, y + 8); ctx.fill();
  };
  wing(26, 196, '#d97b4a', '#9c4f2e');
  // fuselage
  const fg = ctx.createLinearGradient(-30, 0, 30, 0);
  fg.addColorStop(0, '#7c4630'); fg.addColorStop(0.5, '#c47a4a'); fg.addColorStop(1, '#7c4630');
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.moveTo(0, -52);
  ctx.bezierCurveTo(30, -46, 34, 6, 20, 44);
  ctx.bezierCurveTo(12, 62, -12, 62, -20, 44);
  ctx.bezierCurveTo(-34, 6, -30, -46, 0, -52);
  ctx.fill();
  // cream stripe + moth roundel
  ctx.fillStyle = '#f3dfba'; ctx.fillRect(-21, 30, 42, 7);
  ctx.fillStyle = '#2c4a6e'; ctx.beginPath(); ctx.arc(0, 48, 10, 0, 7); ctx.fill();
  ctx.fillStyle = '#ffd166';
  ctx.beginPath(); ctx.ellipse(-5, 47, 5.5, 3.4, -0.6, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.ellipse(5, 47, 5.5, 3.4, 0.6, 0, 7); ctx.fill();
  // cockpit + pilot + scarf
  ctx.fillStyle = '#22344c'; ctx.beginPath(); ctx.ellipse(0, -6, 17, 21, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#e8b98d'; ctx.beginPath(); ctx.arc(0, -12, 10.5, 0, 7); ctx.fill();
  ctx.fillStyle = '#5a3a26'; ctx.beginPath(); ctx.arc(0, -16, 10.5, Math.PI, 0); ctx.fill(); // helmet
  ctx.fillStyle = '#1c2735'; ctx.fillRect(-10, -14, 20, 4.6); // goggles strap
  const scarfWave = Math.sin(tGlobal * 9) * 5;
  ctx.strokeStyle = '#e84f6a'; ctx.lineWidth = 6; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(6, -4);
  ctx.quadraticCurveTo(20, 8 + scarfWave, 15, 26 + scarfWave); ctx.stroke();
  // upper wing + struts
  ctx.strokeStyle = '#5a3a26'; ctx.lineWidth = 4.4;
  for (const sx of [-150, -62, 62, 150]) {
    ctx.beginPath(); ctx.moveTo(sx, 22); ctx.lineTo(sx * 0.94, -34); ctx.stroke();
  }
  wing(-40, 224, '#e8894f', '#a5562f');
  // wing ribs + moth roundels on the upper wing
  ctx.strokeStyle = 'rgba(122,66,34,0.55)'; ctx.lineWidth = 2;
  for (let rx = -196; rx <= 196; rx += 28) {
    if (Math.abs(rx) < 44) continue;
    ctx.beginPath(); ctx.moveTo(rx, -48); ctx.lineTo(rx, -31); ctx.stroke();
  }
  for (const sx of [-158, 158]) {
    ctx.fillStyle = '#2c4a6e'; ctx.beginPath(); ctx.ellipse(sx, -39, 21, 8.6, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = '#f3dfba'; ctx.lineWidth = 2.2; ctx.stroke();
    ctx.fillStyle = '#ffd166';
    ctx.beginPath(); ctx.ellipse(sx - 6, -40, 6.4, 3.6, -0.5, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(sx + 6, -40, 6.4, 3.6, 0.5, 0, 7); ctx.fill();
  }
  // tail stripes
  ctx.fillStyle = '#f3dfba';
  ctx.fillRect(-46, 58, 92, 4.6);
  ctx.fillStyle = '#2c4a6e';
  ctx.fillRect(-52, 63, 104, 3.6);
  ctx.fillStyle = 'rgba(243,223,186,0.9)';
  ctx.font = '800 17px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('M O T H - 7', 0, -34);
  // wingtip lanterns (red left, green right, blinking)
  const blink = (tGlobal % 1.1) < 0.72;
  for (const [lx, col] of [[-224, '#ff5a5a'], [224, '#5aff8a']]) {
    if (blink) {
      const glow = ctx.createRadialGradient(lx, -36, 0, lx, -36, 34);
      glow.addColorStop(0, col); glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.55; ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(lx, -36, 34, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
    }
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(lx, -36, 5.4, 0, 7); ctx.fill();
  }
  // slung crate under fuselage
  if (s.crates > 0 && s.phase === 'flying') {
    ctx.strokeStyle = '#3a2a1c'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(-13, 56); ctx.lineTo(-15, 72); ctx.moveTo(13, 56); ctx.lineTo(15, 72); ctx.stroke();
    ctx.fillStyle = '#7a5233'; ctx.fillRect(-17, 72, 34, 24);
    ctx.fillStyle = '#ffcf8a'; ctx.fillRect(-14, 81, 28, 4.6);
    ctx.strokeStyle = '#4c3220'; ctx.strokeRect(-17, 72, 34, 24);
  }
  // landing gear
  if (s.gear || s.phase === 'rollout') {
    ctx.strokeStyle = '#2c2c34'; ctx.lineWidth = 5;
    for (const sx of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(sx * 14, 44); ctx.lineTo(sx * 40, 78); ctx.stroke();
      ctx.fillStyle = '#1c1c22'; ctx.beginPath(); ctx.ellipse(sx * 42, 84, 10, 13, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#c8c8d2'; ctx.beginPath(); ctx.arc(sx * 42, 84, 4, 0, 7); ctx.fill();
    }
  }
  // propeller blur at the nose (seen from behind-above: arc over cowling)
  ctx.strokeStyle = 'rgba(240,230,210,0.35)'; ctx.lineWidth = 7;
  ctx.beginPath(); ctx.ellipse(0, -50, 58, 13, 0, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke();
  ctx.restore();
}

function drawCockpit() {
  // windscreen posts
  ctx.fillStyle = '#1a2436';
  poly([{ x: 0, y: 0 }, { x: 128, y: 0 }, { x: 210, y: H }, { x: 0, y: H }], '#141e30');
  poly([{ x: W, y: 0 }, { x: W - 128, y: 0 }, { x: W - 210, y: H }, { x: W, y: H }], '#141e30');
  ctx.fillRect(0, 0, W, 34);
  // panel
  const pg = ctx.createLinearGradient(0, 470, 0, H);
  pg.addColorStop(0, '#3a2c20'); pg.addColorStop(1, '#241a12');
  ctx.fillStyle = pg;
  ctx.beginPath();
  ctx.moveTo(150, H); ctx.lineTo(190, 500); ctx.quadraticCurveTo(W / 2, 452, W - 190, 500);
  ctx.lineTo(W - 150, H); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#8a6a44'; ctx.lineWidth = 3; ctx.stroke();
  // gauges
  const gauge = (x, y, r, frac, label, value, col = '#ffd98f') => {
    ctx.fillStyle = '#101826'; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    ctx.strokeStyle = '#c8a468'; ctx.lineWidth = 3.4; ctx.stroke();
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * 0.75 + i / 10 * Math.PI * 1.5;
      ctx.strokeStyle = 'rgba(240,230,200,0.8)'; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * (r - 9), y + Math.sin(a) * (r - 9));
      ctx.lineTo(x + Math.cos(a) * (r - 3), y + Math.sin(a) * (r - 3));
      ctx.stroke();
    }
    const a = Math.PI * 0.75 + clamp(frac, 0, 1) * Math.PI * 1.5;
    ctx.strokeStyle = col; ctx.lineWidth = 4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * (r - 13), y + Math.sin(a) * (r - 13)); ctx.stroke();
    ctx.fillStyle = '#e8dcc0'; ctx.beginPath(); ctx.arc(x, y, 4.4, 0, 7); ctx.fill();
    text(label, x, y + r * 0.52, 13, '#cbb98f');
    text(value, x, y - r * 0.42, 17, '#fff3d6');
  };
  gauge(478, 592, 64, s.speed / 150, 'KNOTS', String(Math.round(s.speed)));
  // artificial horizon
  const hx = W / 2, hy2 = 578, hr = 74;
  ctx.save();
  ctx.beginPath(); ctx.arc(hx, hy2, hr, 0, 7); ctx.clip();
  ctx.translate(hx, hy2); ctx.rotate(-s.bank * Math.PI / 180);
  ctx.fillStyle = '#2a4a7a'; ctx.fillRect(-hr - 30, -hr - 40 + s.pitch * 26, (hr + 30) * 2, hr + 40);
  ctx.fillStyle = '#6e4a2c'; ctx.fillRect(-hr - 30, s.pitch * 26, (hr + 30) * 2, hr + 40);
  ctx.fillStyle = '#fff3d6'; ctx.fillRect(-hr - 30, s.pitch * 26 - 2, (hr + 30) * 2, 4);
  ctx.restore();
  ctx.strokeStyle = '#c8a468'; ctx.lineWidth = 3.4;
  ctx.beginPath(); ctx.arc(hx, hy2, hr, 0, 7); ctx.stroke();
  ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 5; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(hx - 44, hy2); ctx.lineTo(hx - 14, hy2); ctx.lineTo(hx, hy2 + 9);
  ctx.lineTo(hx + 14, hy2); ctx.lineTo(hx + 44, hy2); ctx.stroke();
  text('HORIZON', hx, hy2 + hr * 0.66, 13, '#cbb98f');
  gauge(802, 592, 64, s.alt / 1400, 'FEET', String(Math.round(s.alt)));
  gauge(362, 622, 42, s.fuel / 100, 'FUEL', String(Math.round(s.fuel)), s.fuel < 22 ? '#ff7d6a' : '#ffd98f');
  gauge(918, 622, 42, ((s.heading + 180) % 360) / 360, 'HDG', String(Math.round((s.heading + 360) % 360)).padStart(3, '0') + '°');
  // annunciator lamps
  const lamp = (x, label, on, col) => {
    rr(x - 42, 492, 84, 26, 7, on ? col : 'rgba(30,38,52,0.9)');
    text(label, x, 506, 14, on ? '#1c1408' : '#7d8aa0');
  };
  lamp(448, 'GEAR', s.gear, '#7dff9a');
  lamp(548, 'FLAPS', s.flaps, '#ffd166');
  lamp(732, 'STALL', stalled(s), '#ff6a5a');
  lamp(832, 'CRATE', s.crates > 0, '#ffb35c');
  // yoke
  ctx.save(); ctx.translate(W / 2, 700); ctx.rotate(s.bank * Math.PI / 180 * 0.7);
  ctx.strokeStyle = '#14100c'; ctx.lineWidth = 13; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-86, -34); ctx.quadraticCurveTo(0, 8, 86, -34); ctx.stroke();
  ctx.strokeStyle = '#4c3826'; ctx.lineWidth = 8;
  ctx.beginPath(); ctx.moveTo(-86, -34); ctx.quadraticCurveTo(0, 8, 86, -34); ctx.stroke();
  ctx.restore();
  // hanging lantern charm swinging with bank
  const sway = Math.sin(tGlobal * 1.8) * 8 + s.bank * 0.9;
  ctx.strokeStyle = 'rgba(240,220,180,0.7)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(W / 2 + 190, 34); ctx.lineTo(W / 2 + 190 + sway, 96); ctx.stroke();
  const lg = ctx.createRadialGradient(W / 2 + 190 + sway, 112, 2, W / 2 + 190 + sway, 112, 46);
  lg.addColorStop(0, 'rgba(255,180,84,0.9)'); lg.addColorStop(1, 'rgba(255,180,84,0)');
  ctx.fillStyle = lg; ctx.beginPath(); ctx.arc(W / 2 + 190 + sway, 112, 46, 0, 7); ctx.fill();
  ctx.fillStyle = '#ffbe62';
  ctx.beginPath(); ctx.ellipse(W / 2 + 190 + sway, 112, 13, 17, 0, 0, 7); ctx.fill();
}

function drawRain() {
  if (!MISSIONS[s.mission].rain) return;
  ctx.strokeStyle = 'rgba(190,215,255,0.4)'; ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < 130; i++) {
    const rx = (seeded(i + 31) * W + tGlobal * 260) % W;
    const ry = (seeded(i + 77) * H + tGlobal * 720) % H;
    ctx.moveTo(rx, ry); ctx.lineTo(rx - 7, ry + 24);
  }
  ctx.stroke();
}

function drawParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy -= 26 * dt;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    ctx.globalAlpha = clamp(p.life, 0, 0.75);
    ctx.fillStyle = p.col;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
}
function burst(x, y, col, n = 22) {
  for (let i = 0; i < n; i++) {
    const a = seeded(i * 3 + Math.floor(tGlobal * 10)) * Math.PI * 2;
    const sp = 40 + seeded(i + 9) * 150;
    particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, life: 0.7 + seeded(i) * 0.6, r: 2.6 + seeded(i + 4) * 3.4, col });
  }
}

// ---------- HUD ----------
function tape(x, y, w, h, label, value, frac, col) {
  rr(x, y, w, h, 12, 'rgba(10,18,34,0.72)');
  ctx.strokeStyle = 'rgba(255,205,140,0.4)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 12); ctx.stroke();
  text(label, x + w / 2, y + 17, 13, '#cbb98f');
  text(value, x + w / 2, y + 44, 27, '#fff3d6');
  rr(x + 10, y + h - 20, w - 20, 8, 4, 'rgba(255,255,255,0.14)');
  rr(x + 10, y + h - 20, (w - 20) * clamp(frac, 0, 1), 8, 4, col);
}
function drawHUD() {
  const m = MISSIONS[s.mission];
  // heading tape
  rr(W / 2 - 210, 14, 420, 52, 13, 'rgba(10,18,34,0.72)');
  ctx.strokeStyle = 'rgba(255,205,140,0.4)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.roundRect(W / 2 - 210, 14, 420, 52, 13); ctx.stroke();
  const hdg = (s.heading + 360) % 360;
  for (let a = Math.floor((hdg - 62) / 15) * 15; a <= hdg + 62; a += 15) {
    const val = ((a % 360) + 360) % 360;
    const x = W / 2 + (a - hdg) * 3.1;
    ctx.fillStyle = '#8fa3c4'; ctx.fillRect(x - 1, 48, 2, 8);
    if (val % 30 !== 0) continue;
    const label = val === 0 ? 'N' : val === 90 ? 'E' : val === 180 ? 'S' : val === 270 ? 'W' : String(val / 10);
    text(label, x, 32, val % 90 === 0 ? 18 : 14, val % 90 === 0 ? '#ffd166' : '#b9c6de');
  }
  ctx.fillStyle = '#ffd166';
  poly([{ x: W / 2 - 8, y: 58 }, { x: W / 2 + 8, y: 58 }, { x: W / 2, y: 68 }], '#ffd166');
  // left / right tapes
  tape(18, 150, 118, 104, 'SPEED KT', String(Math.round(s.speed)), s.speed / 150,
    s.speed < STALL_KT + 6 ? '#ff6a5a' : '#7dd8ff');
  tape(W - 136, 150, 118, 104, 'ALT FT', String(Math.round(s.alt)), s.alt / 1400, '#aef2c0');
  text((s.vspeed >= 0 ? '▲ ' : '▼ ') + Math.abs(Math.round(s.vspeed)) + ' fpm', W - 77, 274, 14,
    s.vspeed < -220 ? '#ff9d8a' : '#b9c6de');
  // top-left mission card
  rr(18, 14, 300, 118, 13, 'rgba(10,18,34,0.72)');
  ctx.strokeStyle = 'rgba(255,205,140,0.4)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.roundRect(18, 14, 300, 118, 13); ctx.stroke();
  text(m.name.toUpperCase(), 34, 36, 19, '#ffd98f', 'left');
  text('SCORE ' + s.score, 34, 64, 24, '#fff3d6', 'left');
  const doneCount = s.targets.filter(t => t.done && t.points > 0).length;
  text(`Deliveries ${doneCount}/${s.targets.length}   Crates ×${s.crates}`,
    34, 92, 15, '#b9c6de', 'left', 600);
  const ew = effectiveWind(s);
  text(`Wind ${ew >= 0 ? '→' : '←'} ${Math.abs(ew)} kt${s.gustPhase === 'blow' ? ' GUST' : ''}   ${Math.floor(s.time / 60)}:${String(Math.floor(s.time % 60)).padStart(2, '0')}`,
    34, 114, 15, s.gustPhase === 'calm' ? '#b9c6de' : '#ffd166', 'left', 600);
  // top-right stores
  rr(W - 318, 14, 300, 118, 13, 'rgba(10,18,34,0.72)');
  ctx.strokeStyle = 'rgba(255,205,140,0.4)';
  ctx.beginPath(); ctx.roundRect(W - 318, 14, 300, 118, 13); ctx.stroke();
  const bar = (y, label, frac, col) => {
    text(label, W - 302, y, 14, '#cbb98f', 'left');
    rr(W - 232, y - 7, 196, 13, 6, 'rgba(255,255,255,0.14)');
    rr(W - 232, y - 7, 196 * clamp(frac, 0, 1), 13, 6, col);
  };
  bar(38, 'THR', s.throttle, '#ffd166');
  bar(66, 'FUEL', s.fuel / 100, s.fuel < 22 ? '#ff6a5a' : '#ffb35c');
  bar(94, 'HULL', s.hull / 100, s.hull < 35 ? '#ff6a5a' : '#8ce8c3');
  text(`GEAR ${s.gear ? 'DOWN' : 'UP'} · FLAPS ${s.flaps ? 'OUT' : 'IN'} · ${camera.toUpperCase()}`,
    W - 302, 118, 14, '#b9c6de', 'left', 600);
  // next target card
  const nt = nextTarget(s);
  const dockDist = Math.max(0, Math.round(m.length - s.dist));
  rr(W / 2 - 250, 76, 500, 44, 12, 'rgba(10,18,34,0.66)');
  if (nt) {
    const d = Math.max(0, Math.round(nt.dist - s.dist));
    const arrow = nt.x - s.x > 60 ? '▶' : nt.x - s.x < -60 ? '◀' : '▲';
    text(`${nt.type === 'drop' ? '▼ DROP' : '◎ HOOP'}  ${nt.golden ? '★ ' : ''}${nt.label}${nt.golden ? ' ×2' : ''}  ${arrow} ${d} m`,
      W / 2, 98, 19, nt.golden ? '#ffd166' : nt.type === 'drop' ? '#ffd98f' : '#aef2c0');
  } else {
    text(`▼ MOTHLIGHT PIER  ${dockDist} m — gear down, slow`, W / 2, 98, 18, '#aef2c0');
  }
  // course progress strip
  const px = W / 2 - 300, pw = 600, py = H - 26;
  rr(px, py, pw, 10, 5, 'rgba(10,18,34,0.7)');
  rr(px, py, pw * clamp(s.dist / (m.length + 950), 0, 1), 10, 5, '#ffb35c');
  for (const t of s.targets) {
    const tx = px + pw * t.dist / (m.length + 950);
    ctx.fillStyle = t.done ? (t.points > 0 ? '#7dff9a' : '#ff6a5a') : '#ffe2ae';
    ctx.beginPath(); ctx.arc(tx, py + 5, 5, 0, 7); ctx.fill();
  }
  text('⚑', px + pw * m.length / (m.length + 950), py - 12, 16, '#aef2c0');
  if (s.streak >= 2) text(`STREAK ×${s.streak}`, W / 2, 140, 19, '#ffd166');
  if (s.gustPhase !== 'calm' && Math.floor(tGlobal * 2.6) % 2 === 0) {
    rr(W / 2 - 190, 150, 380, 40, 10, s.gustPhase === 'warn' ? 'rgba(150,96,16,0.88)' : 'rgba(140,44,24,0.88)');
    text(s.gustPhase === 'warn'
      ? `⚠ GUST INCOMING ${s.gustDir > 0 ? '▶▶' : '◀◀'}`
      : `💨 GUST ${s.gustDir > 0 ? '▶▶▶' : '◀◀◀'} HOLD HER`,
      W / 2, 170, 21, '#fff3d6');
  }
  if (stalled(s) && Math.floor(tGlobal * 3) % 2 === 0) {
    rr(W / 2 - 110, 168, 220, 42, 10, 'rgba(160,30,20,0.85)');
    text('⚠ STALL', W / 2, 189, 24, '#fff');
  }
  if (s.messageT > 0 && s.message) {
    ctx.globalAlpha = clamp(s.messageT, 0, 1);
    rr(W / 2 - 300, 222, 600, 46, 12, 'rgba(12,22,40,0.8)');
    text(s.message, W / 2, 245, 22, '#ffe9bd');
    ctx.globalAlpha = 1;
  }
  drawButtons();
}

function drawButtons() {
  const heldBefore = new Map(buttons.map(b => [b.label, b]));
  buttons.length = 0;
  const defs = [
    { label: 'THR +', x: 18, y: H - 196, input: 'throttleUp' },
    { label: 'THR −', x: 18, y: H - 132, input: 'throttleDown' },
    { label: 'GEAR', x: 118, y: H - 132, action: () => { s.gear = !s.gear; } },
    { label: 'FLAPS', x: 218, y: H - 132, action: () => { s.flaps = !s.flaps; } },
    { label: 'BRAKE', x: 18, y: H - 260, input: 'brake' },
    { label: 'PAUSE', x: W - 118, y: H - 260, action: () => { screen = screen === 'flying' ? 'paused' : 'flying'; } },
    { label: 'CAM', x: W - 118, y: H - 196, action: () => { camera = camera === 'chase' ? 'cockpit' : 'chase'; } },
    { label: 'DROP', x: W - 218, y: H - 132, w: 200, action: doDrop, hot: true },
  ];
  for (const d of defs) {
    const prev = heldBefore.get(d.label);
    const b = { ...d, w: d.w || 92, h: 52, held: !!(prev && prev.held), pointerId: prev ? prev.pointerId : null };
    buttons.push(b);
    rr(b.x, b.y, b.w, b.h, 13, b.hot ? 'rgba(190,90,30,0.88)' : 'rgba(10,18,34,0.66)');
    ctx.strokeStyle = b.hot ? '#ffd166' : 'rgba(255,205,140,0.45)'; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.roundRect(b.x, b.y, b.w, b.h, 13); ctx.stroke();
    text(b.label, b.x + b.w / 2, b.y + b.h / 2, b.hot ? 24 : 17, '#fff3d6');
  }
}

// ---------- screens ----------
function panel(x, y, w, h) {
  rr(x, y, w, h, 20, 'rgba(9,16,32,0.88)');
  ctx.strokeStyle = 'rgba(255,205,140,0.55)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 20); ctx.stroke();
}
function drawTitle() {
  panel(W / 2 - 430, 66, 860, 560);
  text('🏮 MOTHLIGHT EXPRESS 🏮', W / 2, 128, 54, '#ffd98f');
  text('Fly the night river. Drop lantern crates on the barges. Dock before dawn.', W / 2, 176, 21, '#dbe7ff', 'center', 600);
  MISSIONS.forEach((m, i) => {
    const y = 238 + i * 92;
    rr(W / 2 - 380, y - 38, 760, 80, 14, i === missionIndex ? 'rgba(120,70,26,0.75)' : 'rgba(24,38,64,0.8)');
    ctx.strokeStyle = i === missionIndex ? '#ffd166' : 'rgba(160,180,220,0.35)';
    ctx.beginPath(); ctx.roundRect(W / 2 - 380, y - 38, 760, 80, 14); ctx.stroke();
    text(`${i + 1}.  ${m.name}`, W / 2 - 352, y - 14, 26, '#fff3d6', 'left');
    text(m.brief, W / 2 - 352, y + 18, 16.5, '#b9c6de', 'left', 600);
    text(`${m.targets.length} stops · wind ${Math.abs(m.wind)} kt`, W / 2 + 352, y - 14, 16, '#ffd98f', 'right', 600);
  });
  text('Press 1 / 2 / 3 or click to fly' + (best ? `    ·    Best score ${best}` : ''), W / 2, 528, 21, '#aef2c0');
  text('Arrows steer & climb · W/S throttle · X drop crate · F flaps · G gear · Space brake · C cockpit · P pause',
    W / 2, 566, 16.5, '#93a7c9', 'center', 600);
  text('The dashed sight shows where your crate will land — wind and speed move it. Green means drop!',
    W / 2, 596, 16.5, '#ffd98f', 'center', 600);
  text('★ The golden barge pays double · monsoon gusts telegraph before they blow · dock before dawn',
    W / 2, 622, 15.5, '#aef2c0', 'center', 600);
}
function drawDone() {
  const m = MISSIONS[s.mission];
  panel(W / 2 - 400, 84, 800, 540);
  text(s.landing && s.landing.ok ? '🏮 DELIVERED 🏮' : '🌊 SORTIE OVER', W / 2, 140, 42, '#ffd98f');
  text(s.verdict || '', W / 2, 188, 24, '#dbe7ff');
  // grade medallion
  const grade = s.breakdown ? s.breakdown.grade : 'D';
  const gg = ctx.createRadialGradient(W / 2 - 250, 268, 8, W / 2 - 250, 268, 72);
  gg.addColorStop(0, '#ffe9a8'); gg.addColorStop(1, '#c98a2e');
  ctx.fillStyle = gg; ctx.beginPath(); ctx.arc(W / 2 - 250, 268, 64, 0, 7); ctx.fill();
  ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = 4; ctx.stroke();
  text(grade, W / 2 - 250, 270, 74, '#4a2c08');
  text('GRADE', W / 2 - 250, 352, 15, '#cbb98f');
  const rows = [
    ['Score', s.score],
    ['Bullseyes / hoops', `${s.bullseyes} / ${s.hoopsHit}`],
    ['Best streak', '×' + s.bestStreak],
    ['Fuel / hull left', `${Math.round(s.fuel)} / ${Math.round(s.hull)}`],
    ['Time bonus', '+' + (s.breakdown ? s.breakdown.timeBonus : 0)],
    ['Stores bonus', '+' + (s.breakdown ? s.breakdown.storesBonus : 0)],
  ];
  rows.forEach(([k, v], i) => {
    const y = 226 + i * 40;
    text(k, W / 2 - 120, y, 20, '#b9c6de', 'left', 600);
    text(String(v), W / 2 + 300, y, 22, '#fff3d6', 'right');
  });
  const lines = s.targets.map(t => `${t.done && t.points > 0 ? '✓' : '✗'} ${t.label} ${t.points || 0}`).join('   ·   ');
  text(lines, W / 2, 492, 16, '#93a7c9', 'center', 600);
  text(`Mission: ${m.name}   ·   Best score ${best}`, W / 2, 528, 17, '#cbb98f', 'center', 600);
  text('Enter — next sortie      R — fly it again', W / 2, 578, 21, '#aef2c0');
}
function drawPaused() {
  ctx.fillStyle = 'rgba(5,10,22,0.55)'; ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 280, 240, 560, 220);
  text('⏸ PAUSED', W / 2, 300, 40, '#ffd98f');
  text('P or Esc to resume · R to restart', W / 2, 356, 20, '#dbe7ff', 'center', 600);
  text('Arrows steer · W/S throttle · X drop · F flaps · G gear · C camera', W / 2, 398, 16, '#93a7c9', 'center', 600);
}

function render(dt) {
  ctx.save();
  if (camera === 'chase' && screen !== 'title') {
    // horizon rolls against the bank
    ctx.translate(W / 2, horizonY());
    ctx.rotate(-s.bank * Math.PI / 180 * 0.35);
    ctx.translate(-W / 2, -horizonY());
  }
  drawSky();
  drawGround();
  // far-to-near: dock, then targets sorted by distance
  drawDock();
  const sorted = [...s.targets].sort((a, b) => b.dist - a.dist);
  for (const t of sorted) (t.type === 'drop' ? drawBarge : drawHoop)(t);
  drawSplashes();
  drawDropSight();
  drawCrates();
  ctx.restore();
  drawRain();
  if (screen !== 'title') {
    if (camera === 'cockpit') drawCockpit(); else drawPlane();
  } else {
    drawPlane();
  }
  drawParticles(dt);
  for (let i = popups.length - 1; i >= 0; i--) {
    const pu = popups[i];
    pu.t += dt; pu.y -= 46 * dt;
    if (pu.t > 1.7) { popups.splice(i, 1); continue; }
    ctx.globalAlpha = clamp(1.7 - pu.t, 0, 1);
    text(pu.str, pu.x + 2, pu.y + 2, 34, 'rgba(20,12,4,0.8)');
    text(pu.str, pu.x, pu.y, 34, '#ffd166');
    ctx.globalAlpha = 1;
  }
  if (screen === 'title') drawTitle();
  else {
    drawHUD();
    if (screen === 'paused') drawPaused();
    if (screen === 'done') drawDone();
  }
}

// ---------- screenshot staging (real game state, deterministic) ----------
function stageShot(name) {
  screen = 'flying'; tGlobal = 3.7;
  if (name === 'drop') {
    startMission(0); screen = 'flying';
    s.targets[0].done = true; s.targets[0].points = 320;
    Object.assign(s, { dist: 2246, x: 86, alt: 428, speed: 78, heading: 4, bank: 8, pitch: 0.06, throttle: 0.58, score: 320, streak: 1, crates: 6, time: 26, vspeed: -30, fuel: 88 });
    s.falling.push({ dist: 2442, x: 76, alt: 238, vDist: 52, vX: 4, vAlt: -108, sway: 1.2, wind: 2 });
    popups.push({ x: W / 2 + 252, y: 348, t: 0.25, str: '+320 BULLSEYE' });
    s.message = 'Barge Wren: BULLSEYE +320 — Otter next, sight green!'; s.messageT = 3;
  } else if (name === 'hoop') {
    startMission(1); screen = 'flying';
    [340, 220, 310, 340, 440].forEach((pts, i) => { s.targets[i].done = true; s.targets[i].points = pts; });
    Object.assign(s, { dist: 5920, x: -6, alt: 468, speed: 92, heading: -4, bank: -13, pitch: 0.12, throttle: 0.72, score: 1650, streak: 5, crates: 5, time: 52, vspeed: 54, fuel: 70 });
    s.message = 'Hoop 4 — dead centre pays 340, streak ×5'; s.messageT = 3;
  } else if (name === 'landing') {
    startMission(0); screen = 'flying';
    [270, 270, 440, 220, 270, 220].forEach((pts, i) => {
      s.targets[i].done = true; s.targets[i].points = pts;
    });
    Object.assign(s, {
      dist: MISSIONS[0].length - 540, x: 12, alt: 96, speed: 67, heading: -3,
      bank: -5, pitch: -0.18, throttle: 0.3, gear: true, flaps: true, score: 1690, crates: 2, fuel: 38, time: 68, vspeed: -118,
    });
    s.message = 'Mothlight Pier — gear down, ease her in'; s.messageT = 3;
  } else if (name === 'cockpit') {
    startMission(2); screen = 'flying'; camera = 'cockpit'; tGlobal = 3.9;
    Object.assign(s, { dist: 900, x: 60, alt: 548, speed: 88, heading: 7, bank: 11, pitch: 0.05, throttle: 0.66, score: 0, crates: 6, time: 24, vspeed: 28, gear: false, flaps: false, fuel: 76, gustPhase: 'warn', gustDir: 1 });
    s.falling.push({ dist: 1340, x: 120, alt: 392, vDist: 70, vX: 16, vAlt: -108, sway: 0.6, wind: 13 });
    s.message = 'Gust coming ▶ — hold her steady'; s.messageT = 3;
  }
  render(0);
}

// ---------- main loop ----------
let lastTs = performance.now();
function frame(ts) {
  const dt = clamp((ts - lastTs) / 1000, 0, 0.05);
  lastTs = ts;
  if (screen === 'flying') {
    tGlobal += dt;
    stepFlight(s, inputState(), dt);
    if (s.score > lastScore) {
      chime(880 + Math.min(s.streak, 5) * 90, 0.3, 0.13);
      burst(W / 2, 430, '#ffd166');
      popups.push({
        x: W / 2, y: 408, t: 0,
        str: '+' + (s.score - lastScore) + (s.streak >= 2 ? `  STREAK ×${s.streak}` : ''),
      });
      lastScore = s.score;
    }
    // exhaust puffs
    if (camera === 'chase' && Math.random() < 0.55) {
      particles.push({
        x: W / 2 + (Math.random() - 0.5) * 26, y: 578,
        vx: (Math.random() - 0.5) * 30, vy: 66 + Math.random() * 40,
        life: 0.55, r: 4 + Math.random() * 6, col: 'rgba(200,205,220,0.8)',
      });
    }
    if (s.phase === 'done') {
      screen = 'done';
      if (s.score > best) { best = s.score; try { localStorage.setItem('mothlight-best', String(best)); } catch (e) {} }
      chime(s.landing && s.landing.ok ? 1046 : 392, 0.5, 0.14);
    }
  } else if (screen === 'title') {
    tGlobal += dt;
    s.dist += dt * 120; // slow drift behind the title panel
    if (s.dist > 6000) s.dist = 0;
    s.bank = Math.sin(tGlobal * 0.5) * 9;
  }
  updateEngine();
  render(dt);
  requestAnimationFrame(frame);
}

if (shot) stageShot(shot);
else requestAnimationFrame(frame);

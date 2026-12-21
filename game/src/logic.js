// Mothlight Express — pure flight / drop / landing rules.
// Shared by the browser game and tools/selftest.mjs. No DOM, no canvas.
//
// The fantasy: a lantern-lit biplane flies the night river, dropping
// parachute crates of lamp oil and medicine onto waiting barges, threading
// lantern hoops strung between festival towers, and finally settling onto
// a floating dock runway. Speed, altitude and wind decide where a crate
// lands — the drop sight is honest physics, not a hint arrow.

export const STALL_KT = 48;
export const MAX_ALT = 1400;
export const COURSE_HALF_WIDTH = 430;

export const MISSIONS = [
  {
    id: 'lantern-run',
    name: 'Lantern Run',
    brief: 'Drop lamp-oil crates onto six waiting barges, then dock at Mothlight Pier.',
    length: 8600, fuel: 100, wind: 2, par: 78, crates: 8,
    targets: [
      { type: 'drop', dist: 1500, x: -70, label: 'Barge Wren' },
      { type: 'drop', dist: 2600, x: 80, label: 'Barge Otter' },
      { type: 'drop', dist: 3700, x: -110, label: 'Barge Heron', golden: true },
      { type: 'drop', dist: 4800, x: 30, label: 'Barge Kite' },
      { type: 'drop', dist: 5900, x: 130, label: 'Barge Mole' },
      { type: 'drop', dist: 7000, x: -40, label: 'Barge Vole' },
    ],
  },
  {
    id: 'firefly-slalom',
    name: 'Firefly Slalom',
    brief: 'Thread the festival lantern hoops and still make every barge drop.',
    length: 9800, fuel: 92, wind: -5, par: 88, crates: 7,
    targets: [
      { type: 'hoop', dist: 1400, x: -100, alt: 520, label: 'Hoop 1' },
      { type: 'drop', dist: 2400, x: 90, label: 'Barge Wren' },
      { type: 'hoop', dist: 3400, x: 140, alt: 380, label: 'Hoop 2' },
      { type: 'hoop', dist: 4400, x: -130, alt: 640, label: 'Hoop 3' },
      { type: 'drop', dist: 5400, x: -50, label: 'Barge Otter', golden: true },
      { type: 'hoop', dist: 6400, x: 30, alt: 460, label: 'Hoop 4' },
      { type: 'drop', dist: 7500, x: 130, label: 'Barge Heron' },
      { type: 'hoop', dist: 8500, x: -40, alt: 540, label: 'Hoop 5' },
    ],
  },
  {
    id: 'monsoon-dock',
    name: 'Monsoon Dock',
    brief: 'A 13-knot crosswind, rain on the goggles, and a floating dock that will not wait.',
    length: 9200, fuel: 84, wind: 13, par: 84, crates: 7, rain: true, gusts: true,
    targets: [
      { type: 'drop', dist: 1500, x: 110, label: 'Barge Kite' },
      { type: 'hoop', dist: 2700, x: -110, alt: 560, label: 'Hoop 1' },
      { type: 'drop', dist: 3900, x: -130, label: 'Barge Mole' },
      { type: 'drop', dist: 5100, x: 60, label: 'Barge Vole', golden: true },
      { type: 'hoop', dist: 6300, x: 130, alt: 420, label: 'Hoop 2' },
      { type: 'drop', dist: 7500, x: -30, label: 'Barge Wren' },
    ],
  },
];

export function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
export function lerp(a, b, t) { return a + (b - a) * t; }

// Deterministic scenery helpers (same river every run, no Math.random in rules).
export function riverBend(dist) {
  return Math.sin(dist * 0.00055) * 150 + Math.sin(dist * 0.0017 + 1.3) * 55;
}
export function bankHeight(x, dist) {
  const edge = Math.max(0, Math.abs(x - riverBend(dist)) - 300);
  return edge * 1.15 + Math.max(0, Math.sin(dist * 0.002 + x * 0.01)) * 18;
}

export function newFlight(missionIndex) {
  const m = MISSIONS[missionIndex];
  return {
    mission: missionIndex,
    dist: 0, x: 0, alt: 560, heading: 0, bank: 0, pitch: 0,
    speed: 86, throttle: 0.62, vspeed: 0,
    fuel: m.fuel, hull: 100, gear: false, flaps: false,
    crates: m.crates, score: 0, time: 0,
    targets: m.targets.map(t => ({ ...t, done: false, result: null, points: 0 })),
    falling: [], // crates under parachute
    dropsMade: 0, bullseyes: 0, hoopsHit: 0, streak: 0, bestStreak: 0,
    phase: 'flying', // flying | rollout | done
    verdict: null, landing: null, message: '', messageT: 0,
    scrapeCd: 0, dropCd: 0,
    splashes: [], // {dist, x, t, points} crate splash rings for the renderer
    gustPhase: 'calm', gustDir: 1, gustT: 9, // monsoon gust cycle
  };
}

export function nextTarget(s) {
  return s.targets.find(t => !t.done) || null;
}

// Monsoon gusts: calm -> 2 s telegraph (reeds flatten, HUD warns) -> 4 s blow.
// The drop sight and crate physics read the same effective wind, so a crate
// released mid-gust still lands where the sight said; the skill is timing
// the release around the telegraph.
export function effectiveWind(s) {
  const m = MISSIONS[s.mission];
  return m.wind + (s.gustPhase === 'blow' ? s.gustDir * 10 : 0);
}
function stepGust(s, dt) {
  const m = MISSIONS[s.mission];
  if (!m.gusts || s.phase !== 'flying') { s.gustPhase = 'calm'; return; }
  s.gustT -= dt;
  if (s.gustT > 0) return;
  if (s.gustPhase === 'calm') {
    s.gustPhase = 'warn'; s.gustT = 2;
    s.gustDir = (Math.floor(s.time / 15) % 2 === 0) ? 1 : -1;
    if (s.messageT < 0.8) { // do not eat a fresh delivery/tank message
      s.message = `Gust coming ${s.gustDir > 0 ? '▶' : '◀'} — hold her steady`;
      s.messageT = 2;
    }
  } else if (s.gustPhase === 'warn') {
    s.gustPhase = 'blow'; s.gustT = 4;
  } else {
    s.gustPhase = 'calm'; s.gustT = 9;
  }
}

// Where would a crate released right now land? Integrates the same physics
// stepCrate uses, so the painted drop sight never lies.
export function predictDrop(s) {
  const wind = effectiveWind(s); // frozen at release, like the crate itself
  let dist = s.dist, x = s.x, alt = s.alt;
  let vDist = s.speed * 1.55, vX = Math.sin(s.heading * Math.PI / 180) * s.speed * 1.1;
  let vAlt = s.vspeed * 0.4;
  const dt = 1 / 30;
  for (let i = 0; i < 30 * 20 && alt > 0; i++) {
    vAlt = Math.max(vAlt - 195 * dt, -112); // parachute terminal sink
    vDist *= (1 - 0.34 * dt);               // canopy drag kills forward speed
    vX += (wind * 6 - vX) * 0.8 * dt; // drift toward wind speed
    dist += vDist * dt; x += vX * dt; alt += vAlt * dt;
  }
  return { dist, x };
}

export function releaseCrate(s) {
  if (s.phase !== 'flying' || s.crates <= 0 || s.dropCd > 0 || s.alt < 90) return null;
  s.crates -= 1; s.dropsMade += 1; s.dropCd = 0.9;
  const crate = {
    dist: s.dist, x: s.x, alt: s.alt - 14,
    vDist: s.speed * 1.55,
    vX: Math.sin(s.heading * Math.PI / 180) * s.speed * 1.1,
    vAlt: s.vspeed * 0.4, sway: 0,
    // The canopy rides the air mass it was released into: wind is frozen
    // at release, so a gust starting or ending mid-fall cannot move the
    // landing away from where the sight promised.
    wind: effectiveWind(s),
  };
  s.falling.push(crate);
  return crate;
}

export function scoreDrop(error) {
  if (error <= 56) return { points: 320, label: 'BULLSEYE' };
  if (error <= 132) return { points: 220, label: 'On the deck' };
  if (error <= 225) return { points: 110, label: 'Alongside — fished out' };
  if (error <= 345) return { points: 40, label: 'Long swim for it' };
  return { points: 0, label: 'Lost to the river' };
}

function landCrate(s, crate) {
  // Nearest unfinished barge within reach takes the delivery.
  let best = null, bestErr = Infinity;
  for (const t of s.targets) {
    if (t.type !== 'drop' || t.done) continue;
    const err = Math.hypot(crate.dist - t.dist, (crate.x - t.x) * 1.25);
    if (err < bestErr) { bestErr = err; best = t; }
  }
  if (!best || bestErr > 420) {
    s.streak = 0;
    s.splashes.push({ dist: crate.dist, x: crate.x, t: 0, points: 0 });
    s.message = 'Crate splashes down alone'; s.messageT = 2.4;
    return { points: 0, label: 'No barge near', error: bestErr };
  }
  const scored = scoreDrop(bestErr);
  const streakBonus = scored.points >= 220 ? Math.min(s.streak * 30, 150) : 0;
  if (scored.points >= 220) { s.streak += 1; s.bestStreak = Math.max(s.bestStreak, s.streak); }
  else s.streak = 0;
  if (bestErr <= 56) s.bullseyes += 1;
  best.done = true; best.result = scored.label;
  // The golden barge carries the festival lanterns: every point counts double.
  best.points = (scored.points + streakBonus) * (best.golden ? 2 : 1);
  s.score += best.points;
  s.splashes.push({ dist: crate.dist, x: crate.x, t: 0, points: best.points });
  s.message = `${best.golden ? '★ ' : ''}${best.label}: ${scored.label} +${best.points}`;
  s.messageT = 2.8;
  return { ...scored, points: best.points, error: bestErr, target: best };
}

function stepCrates(s, dt) {
  for (const c of s.falling) {
    c.vAlt = Math.max(c.vAlt - 195 * dt, -112);
    c.vDist *= (1 - 0.34 * dt);
    c.vX += ((c.wind ?? effectiveWind(s)) * 6 - c.vX) * 0.8 * dt;
    c.dist += c.vDist * dt; c.x += c.vX * dt; c.alt += c.vAlt * dt;
    c.sway += dt * 2.2;
    if (c.alt <= 0) { c.alt = 0; c.landed = landCrate(s, c); }
  }
  s.falling = s.falling.filter(c => c.alt > 0);
}

export function judgeLanding(s) {
  const m = MISSIONS[s.mission];
  const onDock = s.dist >= m.length && s.dist <= m.length + 950;
  if (!onDock) return { ok: false, label: s.dist < m.length ? 'Ditched in the river' : 'Overshot the pier', points: 0 };
  if (!s.gear) return { ok: false, label: 'Belly-flopped on the dock', points: 60 };
  if (Math.abs(s.x) > 105) return { ok: false, label: 'Off the dock edge', points: 40 };
  if (Math.abs(s.heading) > 16) return { ok: false, label: 'Ground-looped sideways', points: 80 };
  if (s.speed > 96) return { ok: false, label: 'Too hot — bounced off the end', points: 90 };
  if (s.vspeed < -260) return { ok: false, label: 'Slammed the planks', points: 110 };
  const centre = 1 - Math.abs(s.x) / 105;
  const gentle = clamp(1 - Math.abs(s.vspeed) / 260, 0, 1);
  const slow = clamp(1 - Math.max(0, s.speed - 58) / 38, 0, 1);
  const points = Math.round(260 + centre * 220 + gentle * 160 + slow * 120);
  const label = points >= 640 ? 'Greased it — lanterns applaud'
    : points >= 520 ? 'Smooth dock landing'
    : points >= 400 ? 'Firm but fair' : 'Down, somehow';
  return { ok: true, label, points };
}

export function gradeFor(score, missionIndex) {
  const m = MISSIONS[missionIndex];
  // Denominator counts streak build-up and the golden barge's double.
  const maxish = m.targets.length * 370 + 420 + 760 + 300;
  const r = score / maxish;
  if (r >= 0.82) return 'S';
  if (r >= 0.66) return 'A';
  if (r >= 0.5) return 'B';
  if (r >= 0.34) return 'C';
  return 'D';
}

function finish(s, verdict) {
  const m = MISSIONS[s.mission];
  s.phase = 'done'; s.verdict = verdict;
  s.gustPhase = 'calm'; s.splashes = [];
  const arrived = !!(s.landing && s.landing.ok);
  const timeBonus = arrived ? Math.max(0, Math.round((m.par - s.time) * 4)) : 0;
  const storesBonus = Math.round((s.fuel * 1.6 + s.hull * 1.2 + s.crates * 15) * (arrived ? 1 : 0.25));
  s.score += timeBonus + storesBonus;
  s.breakdown = { timeBonus, storesBonus, grade: gradeFor(s.score, s.mission) };
}

// input: {left,right,up,down,throttleUp,throttleDown,brake}
export function stepFlight(s, input, dt) {
  if (s.phase === 'done') return s;
  const m = MISSIONS[s.mission];
  s.time += dt;
  s.messageT = Math.max(0, s.messageT - dt);
  s.scrapeCd = Math.max(0, s.scrapeCd - dt);
  s.dropCd = Math.max(0, s.dropCd - dt);
  stepGust(s, dt);
  for (const sp of s.splashes) sp.t += dt;
  s.splashes = s.splashes.filter(sp => sp.t < 3.2);
  stepCrates(s, dt);

  if (s.phase === 'rollout') {
    s.speed = Math.max(0, s.speed - (input.brake ? 46 : 22) * dt);
    s.dist += s.speed * 1.55 * dt;
    s.x += Math.sin(s.heading * Math.PI / 180) * s.speed * 1.1 * dt;
    s.heading *= (1 - 1.6 * dt); s.bank *= (1 - 4 * dt); s.alt = 0; s.vspeed = 0;
    if (s.dist > m.length + 980 && s.speed > 26) {
      s.hull = Math.max(0, s.hull - 25);
      if (s.landing) s.score += 70 - s.landing.points;
      s.landing = { ok: false, label: 'Rolled off the pier end', points: 70 };
      finish(s, s.landing.label);
    } else if (s.speed <= 1.5) {
      finish(s, s.landing ? s.landing.label : 'Docked');
    }
    return s;
  }

  // Throttle & speed: thrust, drag from gear/flaps, dive/climb exchange.
  if (input.throttleUp) s.throttle = clamp(s.throttle + 0.55 * dt, 0, 1);
  if (input.throttleDown) s.throttle = clamp(s.throttle - 0.55 * dt, 0, 1);
  const authority = clamp((s.speed - STALL_KT + 26) / 42, 0.25, 1);
  const targetBank = (input.left ? -34 : 0) + (input.right ? 34 : 0);
  s.bank = lerp(s.bank, targetBank * authority, 1 - Math.exp(-4.2 * dt));
  const targetPitch = (input.up ? 1 : 0) - (input.down ? 1 : 0);
  s.pitch = lerp(s.pitch, targetPitch * authority, 1 - Math.exp(-3.4 * dt));
  s.heading = clamp(s.heading + s.bank * 0.62 * dt * authority, -42, 42);
  if (!input.left && !input.right) s.heading = lerp(s.heading, 0, 1 - Math.exp(-0.55 * dt));

  const drag = 0.16 + (s.gear ? 0.1 : 0) + (s.flaps ? 0.13 : 0) + (input.brake ? 0.22 : 0);
  const thrust = s.fuel > 0 ? s.throttle * 34 : 0;
  s.speed += (thrust - drag * s.speed - s.pitch * 13) * dt;
  s.speed = clamp(s.speed, 30, 142);

  const lift = clamp((s.speed - STALL_KT) / 30, -1, 1.6);
  s.vspeed = s.pitch * 330 * authority + (lift < 0 ? lift * 240 : 0) - Math.abs(s.bank) * 1.5;
  if (s.flaps && s.speed < 92 && s.alt > 55) s.vspeed += 42; // flap lift, fades in ground effect
  s.alt = clamp(s.alt + s.vspeed * dt, 0, MAX_ALT);
  s.dist += Math.cos(s.heading * Math.PI / 180) * s.speed * 1.55 * dt;
  s.x += (Math.sin(s.heading * Math.PI / 180) * s.speed * 1.1 + effectiveWind(s) * 1.35) * dt;
  if (s.gustPhase === 'blow') s.bank += Math.sin(s.time * 7.3) * 14 * dt; // gust buffet
  s.x = clamp(s.x, -COURSE_HALF_WIDTH - 160, COURSE_HALF_WIDTH + 160);

  if (s.fuel > 0) s.fuel = Math.max(0, s.fuel - (0.16 + s.throttle * 0.62) * dt * 1.5);
  if (s.fuel <= 0 && s.throttle > 0) { s.throttle = 0; s.message = 'Tank dry — glide her home'; s.messageT = 3; }

  // Hoops & missed targets, judged as the nose crosses their station.
  for (const t of s.targets) {
    if (t.done) continue;
    if (t.type === 'hoop' && s.dist >= t.dist) {
      const err = Math.hypot((s.x - t.x) * 0.95, (s.alt - t.alt) * 0.82);
      t.done = true;
      if (err <= 125) {
        const centreBonus = Math.round((1 - err / 125) * 140);
        const streakBonus = Math.min(s.streak * 30, 150);
        t.points = 200 + centreBonus + streakBonus;
        t.result = err <= 45 ? 'Dead centre' : 'Through the lanterns';
        s.streak += 1; s.bestStreak = Math.max(s.bestStreak, s.streak);
        s.hoopsHit += 1; s.score += t.points;
        s.message = `${t.label}: ${t.result} +${t.points}`; s.messageT = 2.6;
      } else {
        t.points = 0; t.result = 'Missed the hoop'; s.streak = 0;
        s.message = `${t.label} missed`; s.messageT = 2.2;
      }
    }
    if (t.type === 'drop' && s.dist > t.dist + 520) {
      t.done = true; t.points = 0; t.result = 'Sailed past, still waiting';
      s.streak = 0; s.message = `${t.label} left behind`; s.messageT = 2.2;
    }
  }

  // Bank / hill scrape.
  const ground = bankHeight(s.x, s.dist);
  if (ground > 46 && s.alt < ground + 26 && s.dist < m.length - 350) {
    if (s.scrapeCd <= 0) {
      s.hull = Math.max(0, s.hull - 9); s.scrapeCd = 0.9;
      s.message = 'Wingtip through the reeds!'; s.messageT = 2.2;
    }
    s.alt = ground + 26; s.vspeed = Math.max(s.vspeed, 60);
    if (s.hull <= 0) { finish(s, 'Broke up on the riverbank'); return s; }
  }

  // Touchdown.
  if (s.alt <= 0.5 && s.vspeed <= 0) {
    s.alt = 0;
    s.landing = judgeLanding(s);
    s.score += s.landing.points;
    if (s.landing.ok || (s.dist >= m.length && s.dist <= m.length + 950 && s.gear)) {
      s.phase = 'rollout';
      s.message = s.landing.label; s.messageT = 3;
    } else {
      if (!s.landing.ok) s.hull = Math.max(0, s.hull - 40);
      finish(s, s.landing.label);
    }
  }
  if (s.dist > m.length + 1500 && s.phase === 'flying') {
    finish(s, 'Flew past the pier into the dark');
  }
  return s;
}

export function stalled(s) { return s.speed < STALL_KT + 4 && s.phase === 'flying'; }

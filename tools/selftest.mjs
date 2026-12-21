// Mothlight Express self-test: rules, drop physics, landing judgement,
// and an autopilot that flies all three sorties with the real physics.
import {
  MISSIONS, STALL_KT, clamp, newFlight, nextTarget, predictDrop,
  releaseCrate, scoreDrop, judgeLanding, gradeFor, stepFlight, stalled,
  riverBend, bankHeight,
} from '../game/src/logic.js';

let passed = 0, failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; }
  else { failed++; console.log('FAIL', name, extra); }
}
const idle = {};

// --- structure ---
check('three missions', MISSIONS.length === 3);
check('missions have drops and length', MISSIONS.every(m =>
  m.length > 7000 && m.targets.some(t => t.type === 'drop') && m.crates >= 6));
check('river bends deterministically', riverBend(1000) === riverBend(1000) && riverBend(0) !== riverBend(3000));
check('bank higher than river', bankHeight(riverBend(500) + 520, 500) > bankHeight(riverBend(500), 500));

// --- drop scoring tiers ---
check('bullseye tier', scoreDrop(10).points === 320);
check('deck tier', scoreDrop(110).points === 220);
check('alongside tier', scoreDrop(200).points === 110);
check('lost tier', scoreDrop(900).points === 0);

// --- drop sight honesty: predicted landing == simulated landing ---
{
  const s = newFlight(2); // monsoon wind
  Object.assign(s, { dist: 800, x: 40, alt: 520, speed: 88, heading: 6 });
  const pred = predictDrop(s);
  const crate = releaseCrate(s);
  check('crate released', !!crate && s.crates === MISSIONS[2].crates - 1);
  let guard = 0;
  while (s.falling.length && guard++ < 30 * 30) stepFlight(s, idle, 1 / 30);
  // crate landed somewhere near prediction (target scoring may consume it,
  // so compare against the recorded message/score path via a fresh sim)
  const s2 = newFlight(2);
  Object.assign(s2, { dist: 800, x: 40, alt: 520, speed: 88, heading: 6 });
  s2.targets.forEach(t => { t.done = true; }); // no barge: pure physics
  const c2 = releaseCrate(s2);
  guard = 0;
  while (c2.alt > 0 && guard++ < 30 * 30) stepFlight(s2, idle, 1 / 30);
  check('sight matches physics (dist)', Math.abs(c2.dist - pred.dist) < 26, `${c2.dist} vs ${pred.dist}`);
  check('sight matches physics (x)', Math.abs(c2.x - pred.x) < 26, `${c2.x} vs ${pred.x}`);
  check('wind drifts crate downwind', pred.x > 40, `pred.x=${pred.x}`);
  check('faster = longer throw', (() => {
    const a = newFlight(0); Object.assign(a, { dist: 0, x: 0, alt: 500, speed: 60 });
    const b = newFlight(0); Object.assign(b, { dist: 0, x: 0, alt: 500, speed: 120 });
    return predictDrop(b).dist > predictDrop(a).dist + 120;
  })());
  check('higher = longer throw', (() => {
    const a = newFlight(0); Object.assign(a, { dist: 0, x: 0, alt: 260, speed: 85 });
    const b = newFlight(0); Object.assign(b, { dist: 0, x: 0, alt: 760, speed: 85 });
    return predictDrop(b).dist > predictDrop(a).dist + 80;
  })());
  check('too low cannot drop', (() => {
    const a = newFlight(0); a.alt = 60; return releaseCrate(a) === null && a.crates === MISSIONS[0].crates;
  })());
  check('no crates cannot drop', (() => {
    const a = newFlight(0); a.crates = 0; return releaseCrate(a) === null;
  })());
}

// --- flight model ---
{
  const s = newFlight(0);
  const d0 = s.dist;
  for (let i = 0; i < 300; i++) stepFlight(s, idle, 1 / 30);
  check('plane advances', s.dist > d0 + 900, `dist=${s.dist}`);
  check('fuel burns', s.fuel < MISSIONS[0].fuel);
  const slow = newFlight(0);
  Object.assign(slow, { speed: STALL_KT - 6, throttle: 0 });
  check('stall flagged', stalled(slow));
  const altBefore = slow.alt;
  for (let i = 0; i < 60; i++) stepFlight(slow, idle, 1 / 30);
  check('stall sinks', slow.alt < altBefore - 60, `alt ${altBefore} -> ${slow.alt}`);
  const banked = newFlight(0);
  for (let i = 0; i < 90; i++) stepFlight(banked, { right: true }, 1 / 30);
  check('bank turns heading', banked.heading > 12, `hdg=${banked.heading}`);
  check('bank moves laterally', banked.x > 40, `x=${banked.x}`);
  const climb = newFlight(0);
  for (let i = 0; i < 90; i++) stepFlight(climb, { up: true, throttleUp: true }, 1 / 30);
  check('pitch climbs', climb.alt > 700, `alt=${climb.alt}`);
  const draggy = newFlight(0); draggy.gear = true; draggy.flaps = true;
  const clean = newFlight(0);
  for (let i = 0; i < 240; i++) { stepFlight(draggy, idle, 1 / 30); stepFlight(clean, idle, 1 / 30); }
  check('gear+flaps drag', draggy.speed < clean.speed - 4, `${draggy.speed} vs ${clean.speed}`);
}

// --- hoop judging ---
{
  const s = newFlight(1);
  const hoop = s.targets[0];
  Object.assign(s, { dist: hoop.dist - 30, x: hoop.x, alt: hoop.alt, speed: 90 });
  for (let i = 0; i < 30 && !hoop.done; i++) stepFlight(s, idle, 1 / 30);
  check('centred hoop scores big', hoop.done && hoop.points >= 320, `pts=${hoop.points}`);
  const s2 = newFlight(1);
  const h2 = s2.targets[0];
  Object.assign(s2, { dist: h2.dist - 30, x: h2.x + 380, alt: h2.alt + 320, speed: 90 });
  for (let i = 0; i < 30 && !h2.done; i++) stepFlight(s2, idle, 1 / 30);
  check('missed hoop scores zero', h2.done && h2.points === 0);
}

// --- landing judgement, every failure mode ---
{
  const base = () => {
    const s = newFlight(0);
    Object.assign(s, {
      dist: MISSIONS[0].length + 320, x: 0, alt: 0, speed: 64,
      heading: 0, gear: true, vspeed: -90,
    });
    return s;
  };
  check('good landing ok', judgeLanding(base()).ok && judgeLanding(base()).points >= 560);
  check('centre beats edge', judgeLanding(base()).points >
    judgeLanding(Object.assign(base(), { x: 92 })).points);
  check('gear up fails', !judgeLanding(Object.assign(base(), { gear: false })).ok);
  check('off edge fails', !judgeLanding(Object.assign(base(), { x: 220 })).ok);
  check('sideways fails', !judgeLanding(Object.assign(base(), { heading: 30 })).ok);
  check('too hot fails', !judgeLanding(Object.assign(base(), { speed: 122 })).ok);
  check('slammed fails', !judgeLanding(Object.assign(base(), { vspeed: -420 })).ok);
  check('short ditch fails', !judgeLanding(Object.assign(base(), { dist: 3000 })).ok);
  check('overshoot fails', !judgeLanding(Object.assign(base(), { dist: MISSIONS[0].length + 1600 })).ok);
  check('grades ordered', gradeFor(99999, 0) === 'S' && gradeFor(0, 0) === 'D');
}

// --- autopilot flies every sortie end to end ---
function autopilot(missionIndex) {
  const s = newFlight(missionIndex);
  const m = MISSIONS[missionIndex];
  const dt = 1 / 30;
  let guard = 0; let droppedFor = null;
  while (s.phase !== 'done' && guard++ < 30 * 240) {
    let nt = nextTarget(s);
    if (nt && droppedFor === nt && s.falling.length) {
      const after = s.targets[s.targets.indexOf(nt) + 1];
      if (after) nt = after;
    }
    let wantX = 0, wantAlt = 480, wantSpeed = 88;
    if (nt && nt.type === 'drop') { wantX = nt.x - m.wind * 18; wantAlt = 450; wantSpeed = 84; }
    else if (nt && nt.type === 'hoop') { wantX = nt.x; wantAlt = nt.alt; wantSpeed = 90; }
    else {
      wantX = 0;
      wantAlt = clamp((m.length + 330 - s.dist) * 0.24, 0, 520);
      wantSpeed = s.dist > m.length - 2400 ? 66 : 86;
      if (s.dist > m.length - 2600) { s.gear = true; s.flaps = true; }
    }
    if (nt && nt.type === 'drop' && s.crates > 0 && s.dropCd <= 0) {
      const pred = predictDrop(s);
      const err = Math.hypot(pred.dist - nt.dist, (pred.x - nt.x) * 1.25);
      if (err < 92 && s.dist < nt.dist && droppedFor !== nt) { releaseCrate(s); droppedFor = nt; }
    }
    const wantHeading = clamp((wantX - s.x) * 0.2 - m.wind * 0.55, -34, 34);
    const inp = {
      left: s.heading > wantHeading + 2.5,
      right: s.heading < wantHeading - 2.5,
      up: s.alt < wantAlt - (nt ? 26 : 9),
      down: s.alt > wantAlt + (nt ? 26 : 9),
      throttleUp: s.speed < wantSpeed - 3,
      throttleDown: s.speed > wantSpeed + 3,
      brake: !nt && s.speed > wantSpeed + 16,
    };
    if (s.phase === 'rollout') inp.brake = true;
    stepFlight(s, inp, dt);
  }
  return s;
}
for (let i = 0; i < 3; i++) {
  const s = autopilot(i);
  const hit = s.targets.filter(t => t.points > 0).length;
  console.log(`autopilot ${MISSIONS[i].name}: score=${s.score} stops=${hit}/${s.targets.length}` +
    ` bullseyes=${s.bullseyes} hoops=${s.hoopsHit} verdict="${s.verdict}" grade=${s.breakdown?.grade}` +
    ` fuel=${Math.round(s.fuel)} hull=${Math.round(s.hull)} time=${s.time.toFixed(0)}s`);
  check(`autopilot finishes ${MISSIONS[i].name}`, s.phase === 'done');
  check(`autopilot lands ${MISSIONS[i].name}`, !!(s.landing && s.landing.ok), s.verdict || '');
  check(`autopilot scores ${MISSIONS[i].name}`, hit >= s.targets.length - 1, `${hit}/${s.targets.length}`);
  check(`autopilot hull survives ${MISSIONS[i].name}`, s.hull > 40, `hull=${s.hull}`);
}

// --- golden barge + monsoon gusts (morning iteration) ---
{
  check('every mission has one golden barge',
    MISSIONS.every(m => m.targets.filter(t => t.golden).length === 1));
  const dropOn = (golden) => {
    const s = newFlight(0);
    const t = s.targets.find(x => x.type === 'drop');
    t.golden = golden;
    Object.assign(s, { dist: t.dist - 560, x: t.x - 14, alt: 430, speed: 78, heading: 0 });
    // walk the release point until the sight sits on the rings
    for (let i = 0; i < 400; i++) {
      const pred = predictDrop(s);
      if (Math.hypot(pred.dist - t.dist, (pred.x - t.x) * 1.25) < 40) break;
      s.dist += 2;
    }
    releaseCrate(s);
    let guard = 0;
    while (s.falling.length && guard++ < 30 * 30) stepFlight(s, idle, 1 / 30);
    return t.points;
  };
  const plain = dropOn(false), gold = dropOn(true);
  check('golden barge pays double', gold === plain * 2 && plain >= 220, `${plain} -> ${gold}`);

  const s = newFlight(2);
  check('gust starts calm', s.gustPhase === 'calm');
  const phases = [];
  for (let i = 0; i < 30 * 40; i++) {
    stepFlight(s, idle, 1 / 30);
    if (phases[phases.length - 1] !== s.gustPhase) phases.push(s.gustPhase);
    if (s.phase === 'done') break;
  }
  check('gust cycle telegraphs before blowing',
    phases.join(',').includes('warn,blow'), phases.join(','));
  const calm = newFlight(2); Object.assign(calm, { dist: 800, x: 0, alt: 520, speed: 88 });
  const gusty = newFlight(2);
  Object.assign(gusty, { dist: 800, x: 0, alt: 520, speed: 88, gustPhase: 'blow', gustDir: 1 });
  check('gust pushes the drop sight downwind',
    predictDrop(gusty).x > predictDrop(calm).x + 25,
    `${predictDrop(calm).x} vs ${predictDrop(gusty).x}`);
  // Sight stays honest across a gust transition mid-fall (wind frozen).
  for (const [phase, t] of [['warn', 0.5], ['blow', 0.5]]) {
    const a = newFlight(2);
    Object.assign(a, { dist: 800, x: 0, alt: 520, speed: 88, gustPhase: phase, gustDir: 1, gustT: t });
    a.targets.forEach(x => { x.done = true; });
    const pred = predictDrop(a);
    const c = releaseCrate(a);
    let guard = 0;
    while (c.alt > 0 && guard++ < 30 * 30) stepFlight(a, idle, 1 / 30);
    check(`sight honest across gust ${phase}->next`,
      Math.abs(c.x - pred.x) < 26 && Math.abs(c.dist - pred.dist) < 26,
      `pred ${pred.dist.toFixed(0)},${pred.x.toFixed(0)} got ${c.dist.toFixed(0)},${c.x.toFixed(0)}`);
  }
  check('splash recorded on crate landing', (() => {
    const a = newFlight(0);
    Object.assign(a, { dist: 1200, x: -60, alt: 300, speed: 80 });
    releaseCrate(a);
    let guard = 0;
    while (a.falling.length && guard++ < 30 * 30) stepFlight(a, idle, 1 / 30);
    return a.splashes.length >= 1;
  })());
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

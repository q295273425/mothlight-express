# Mothlight Express

A lantern-lit biplane, a night river, and barges waiting for lamp oil.
**Mothlight Express** is a complete flight game in static browser files:
fly chase or cockpit view over a moonlit river delta, drop parachute
crates onto waiting barges, thread festival lantern hoops, and settle
onto the floating dock at Mothlight Pier before the fuel runs out.

- **The drop is the game.** Press X and a crate swings away under its
  parachute. Where it lands is honest physics: your speed throws it
  forward, altitude gives the wind time to push it sideways, and the
  dashed drop sight on the water integrates exactly the same equations
  the crate will fly — green means on deck, and it never lies. Bullseye
  320, deck 220, alongside 110; consecutive good deliveries build a
  streak bonus. One barge per sortie is the **golden barge** — gold
  trim, ★ ×2 — and every point delivered to her counts double, so the
  route is worth planning around her.
- **Three sorties.** *Lantern Run* drops lamp oil on six barges in a
  gentle 2-knot breeze. *Firefly Slalom* mixes five lantern hoops
  strung between festival towers with barge drops. *Monsoon Dock*
  throws a 13-knot crosswind and rain on the goggles at you — crab into
  the wind, aim upwind of every barge, and dock on planks. Monsoon
  **gusts telegraph two seconds before they blow** (HUD warning, wind
  readout jumps); the drop sight reads the same gust wind the crate
  will fly, so timing a release around a gust is a pilot's call.
- **Flying that rewards discipline.** Throttle sets speed, diving adds
  it, flaps and gear drag it away; controls go soft near the 48-knot
  stall, banked turns bleed height, full throttle drinks fuel, and an
  empty tank means gliding to the pier. Wingtips through the reed banks
  cost hull. Damage, fuel, par time and landing quality feed the score
  and the S–D grade.
- **Landings read as what happened.** Gear up, off the dock edge, too
  hot, sideways, or slammed in each get their own verdict; a greased
  centreline touchdown earns the lanterns' applause — and touchdown is
  not the end: she rolls out down the planks, brakes biting, past
  sequenced edge lanterns to the pier house.
- **Instruments that look flown.** Heading tape, speed and altitude
  tapes with live vertical speed, throttle/fuel/hull bars, gear/flap/
  wind readouts, a stall warning, next-stop card with bearing arrow,
  course-progress strip — and in cockpit view (C) lit gauges: knots,
  artificial horizon that rolls with the bank, feet, fuel, heading,
  GEAR/FLAPS/STALL/CRATE annunciators, a moving yoke and a swinging
  lantern charm.
- **Look and sound.** Moon and halo, shooting stars, sky lanterns
  rising from riverside villages with lit windows, arched stone bridges
  strung with festival lanterns, floating river lanterns drifting
  downstream, a bending river with moon glitter, terraced paddy
  patches, fireflies over the reeds, barges with mast lanterns, painted
  target rings and crew waving you in, splash rings where crates meet
  the water, hoop towers with streaming banners and bunting, PAPI-style
  approach lanterns at the pier (two white, two red = on slope), and a
  horizon that warms toward dawn as the pier nears. The biplane has
  struts, wing ribs, moth roundels, a scarf, blinking wingtip lanterns
  and a slung crate. Engine hum follows the throttle; deliveries chime
  and pop their score. All synthesized, zero network requests, no
  external assets.

Controls: arrows steer and climb, W/S throttle, X drop crate, F flaps,
G gear, Space brake, C cockpit/chase, P pause, M mute, hold the mouse
to steer, or use the on-screen touch buttons (hold THR +/−, tap DROP /
GEAR / FLAPS / CAM). Best score persists locally.

Play locally: `node serve.ts` then open http://localhost:8080
(or just open `game/index.html`).
Hand in: `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts`
Self-test: `node tools/selftest.mjs` (drop-sight honesty, every landing
failure mode, and an autopilot that flies all three sorties and docks
with the real physics).

Source layout: `game/src/logic.js` (pure rules shared by browser and
self-test: missions, flight physics, crate ballistics, hoop and landing
judgement), `game/src/main.js` (chase and cockpit rendering, river
scenery, HUD instruments, sound, input, screenshot staging),
`game/style.css`, `game/index.html`.

[![make.fun · best-flight-game-20261220-1200](https://make.fun/badge/best-flight-game-20261220-1200.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![rank](https://make.fun/badge/best-flight-game-20261220-1200/q295273425/mothlight-express/rank.svg)](https://make.fun/bounty/best-flight-game-20261220-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![reward](https://make.fun/badge/best-flight-game-20261220-1200/q295273425/mothlight-express/reward.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)

Built for the [make.fun flight game bounty](https://make.fun/bounty/best-flight-game-20261220-1200).

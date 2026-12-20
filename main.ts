// Mothlight Express entrypoint.
//
// The playable game lives in game/ as plain static files (open
// game/index.html in Chrome; it makes no network requests). Running this
// file stages a hand-in: it copies game/ plus screenshots/ into the output
// folder and builds dossier.json through the vendored make.fun library, so
// what lands in the output is exactly what the scorer recomputes.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//   node serve.ts            # play locally on http://localhost:8080

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError } from './vendor/makefun-game.ts';

const root = fileURLToPath(new URL('.', import.meta.url));
const destination = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

function stage(folder: string): void {
  const from = join(root, folder);
  if (existsSync(from)) cpSync(from, join(destination, folder), { recursive: true });
}

mkdirSync(destination, { recursive: true });
stage('game');
stage('screenshots');

// Hand-in guard: exactly the four gameplay screenshots (lantern drop,
// firefly hoop, dock landing approach, monsoon cockpit). Fail loudly
// here rather than staging a stale title shot.
const expectedShots = ['1-drop.jpg', '2-hoop.jpg', '3-landing.jpg', '4-cockpit.jpg'];
for (const shotName of expectedShots) {
  const shotPath = join(destination, 'screenshots', shotName);
  if (!existsSync(shotPath)) {
    console.error(`missing screenshot ${shotName}; run the screenshot staging first`);
    process.exitCode = 1;
  }
}
if (process.exitCode) process.exit();

const caps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(destination, 'dossier.json'), buildDossier(destination, caps));
  console.log(`Mothlight Express staged into ${destination} (game/, screenshots/, dossier.json)`);
} catch (problem) {
  if (problem instanceof DossierError) {
    console.error(`dossier refused: ${problem.message}`);
    process.exitCode = 1;
  } else {
    throw problem;
  }
}

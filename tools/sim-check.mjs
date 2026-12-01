// WILD WEST HUNT — headless simulation check (no browser needed): import the
// real world + shots staging, play a full game with the autopilot, stage each
// screenshot scene, and print the numbers. Run: node tools/sim-check.mjs
import { createWorld } from '../game/src/world.js';
import { createRandom } from '../game/src/random.js';
import { stageShot } from '../game/src/shots.js';
import { STEP } from '../game/src/config.js';

const world = createWorld(createRandom(1));

for (const name of ['aim', 'stalk', 'camp', 'end']) {
  const t0 = Date.now();
  const scene = stageShot(name, world);
  const s = world.state;
  console.log(`shot ${name}: screen=${scene.screen} day=${s.day} time=${s.time.toFixed(0)} score=${s.score} deer=${s.deer.length} carcasses=${s.carcasses.length} fires=${s.fires.length} inv=${JSON.stringify(s.inv)} bow=${s.player.hasBow} arrows=${s.player.arrows} drawing=${s.player.drawing} hp=${Math.round(s.player.hp)} hunger=${Math.round(s.player.hunger)} (${Date.now() - t0}ms)`);
}

// Full autopilot game: 15 minutes of sim, report the outcome.
const world2 = createWorld(createRandom(7));
const { phaseOf } = await import('../game/src/world.js');
let events = 0;
let seconds = 0;
const autopilot = (state) => {
  // reuse the shots autopilot by importing it indirectly: duplicate the core
  // priorities here is wasteful; instead step with a simple gather/craft bot.
  const p = state.player;
  const input = { mx: 0, my: 0, gather: false, draw: false, release: false, craft: 0, eat: false, sneak: false };
  if (p.hunger < 80 && (p.meals > 0 || state.inv.meat > 0 || state.inv.fruit > 0)) input.eat = true;
  if (state.fires.length > 0 && state.inv.meat >= 1 && p.meals < 2) {
    const f = state.fires[0];
    if (Math.hypot(f.x - p.x, f.y - p.y) < 110) { input.craft = 6; return input; }
  }
  if (phaseOf(state.time).name === 'night' && state.fires.length > 0) {
    const f = state.fires[0];
    const d = Math.hypot(f.x - p.x, f.y - p.y);
    if (d > 70) { input.mx = (f.x - p.x) / d; input.my = (f.y - p.y) / d; }
    return input;
  }
  if (!p.hasBow && state.inv.wood >= 3 && state.inv.fiber >= 2) { input.craft = 2; return input; }
  if (p.hasBow && p.arrows < 3 && state.inv.wood >= 1 && state.inv.stone >= 1) { input.craft = 3; return input; }
  if (phaseOf(state.time).name === 'dusk' && state.fires.length === 0 && state.inv.wood >= 4 && state.inv.stone >= 2) { input.craft = 1; return input; }
  let best = null;
  let bestD = Infinity;
  for (const r of state.resources) {
    if (r.amount <= 0) continue;
    const d = Math.hypot(r.x - p.x, r.y - p.y);
    if (d < bestD) { bestD = d; best = r; }
  }
  if (best) {
    if (bestD < 40) input.gather = true;
    else { input.mx = (best.x - p.x) / bestD; input.my = (best.y - p.y) / bestD; }
  }
  return input;
};
for (let i = 0; i < 900 / STEP; i += 1) {
  events |= world2.step(STEP, autopilot(world2.state), false);
  seconds += STEP;
  if (world2.state.over || world2.state.won) break;
}
const s2 = world2.state;
console.log(`full game: ${seconds.toFixed(0)}s won=${s2.won} over=${s2.over} day=${s2.day} score=${s2.score} nights=${s2.stats.nights} deerDown=${s2.stats.deerDown} coyotesDown=${s2.stats.coyotesDown} gathered=${s2.stats.gathered} crafted=${s2.stats.crafted} hp=${Math.round(s2.player.hp)}`);

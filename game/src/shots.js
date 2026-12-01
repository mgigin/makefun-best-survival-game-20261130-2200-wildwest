// The screenshot scenes behind ?shot=aim|stalk|camp|end. Each one plays the
// real rules forward from a fresh world for a fixed number of steps, steered
// by a simple autopilot (gather, craft a bow and arrows, stalk a deer, draw
// and loose, harvest, cook at the fire, hold the night), so the frame is
// what a real game looks like and the same seed always gives the same frame.

import { DAY, FIRE, PLAYER, SCREEN_OVER, SCREEN_PLAY, SCREEN_TITLE, SCREEN_WIN, STEP } from './config.js';
import { EVENT_OVER, EVENT_WIN, KIND_MESQUITE, KIND_PRICKLY, KIND_ROCK, KIND_YUCCA, phaseOf } from './world.js';

const START_SECONDS = 6;
const END_LIMIT_SECONDS = 900;

/** The autopilot's brain: pick what to do this step from the world state.
 * With `hunt` false it only gathers and crafts — the deer are left alone
 * (used for the stalk scene, where the herd must still be grazing). */
function autopilot(state, hunt = true) {
  const p = state.player;
  const input = { mx: 0, my: 0, gather: false, draw: false, release: false, craft: 0, eat: false, sneak: false };
  const phase = phaseOf(state.time);

  // Eat when hungry and food is on hand.
  if (p.hunger < 80 && (p.meals > 0 || state.inv.meat > 0 || state.inv.fruit > 0)) input.eat = true;

  // Cook venison whenever we stand by a fire with meat to spare.
  if (state.fires.length > 0 && state.inv.meat >= 1 && p.meals < 2) {
    const f = state.fires[0];
    if (Math.hypot(f.x - p.x, f.y - p.y) < FIRE.cookRange) {
      input.craft = 6;
      return input;
    }
  }

  // Nearest deer and nearest coyote.
  let deer = null;
  let deerD = Infinity;
  for (const d of state.deer) {
    const dd = Math.hypot(d.x - p.x, d.y - p.y);
    if (dd < deerD) {
      deerD = dd;
      deer = d;
    }
  }
  let coyote = null;
  let coyoteD = Infinity;
  for (const w of state.coyotes) {
    const dd = Math.hypot(w.x - p.x, w.y - p.y);
    if (dd < coyoteD) {
      coyoteD = dd;
      coyote = w;
    }
  }

  // A coyote closing in: shoot it if we can.
  if (hunt && coyote !== null && coyoteD < 380 && p.hasBow && p.arrows > 0) {
    p.angle = Math.atan2(coyote.y - p.y, coyote.x - p.x);
    if (p.drawTimer >= PLAYER.drawTime * 0.85) {
      input.release = true;
      return input;
    }
    input.draw = true;
    return input;
  }

  // The hunt: stalk a deer, draw when in range, loose at full draw.
  if (hunt && deer !== null && p.hasBow && p.arrows > 0 && phase.name === 'day') {
    if (deer.mode === 'flee') {
      // Let it go; find another one later.
    } else if (deerD < 300) {
      p.angle = Math.atan2(deer.y - p.y, deer.x - p.x);
      if (p.drawTimer >= PLAYER.drawTime * 0.85) {
        input.release = true;
        return input;
      }
      input.draw = true;
      return input;
    } else {
      // Sneak closer, slow and quiet.
      input.sneak = true;
      input.mx = (deer.x - p.x) / deerD;
      input.my = (deer.y - p.y) / deerD;
      return input;
    }
  }

  // Harvest a carcass when standing on one.
  let carcass = null;
  let carcassD = Infinity;
  for (const c of state.carcasses) {
    if (c.meat <= 0 && c.hide <= 0) continue;
    const dd = Math.hypot(c.x - p.x, c.y - p.y);
    if (dd < carcassD) {
      carcassD = dd;
      carcass = c;
    }
  }
  if (carcass !== null && carcassD < 90) {
    if (carcassD < 40) {
      input.gather = true;
      return input;
    }
    input.mx = (carcass.x - p.x) / carcassD;
    input.my = (carcass.y - p.y) / carcassD;
    return input;
  }

  // Night: stay by the fire, keep it between you and the coyotes.
  if (phase.name === 'night' && state.fires.length > 0) {
    const f = state.fires[0];
    const d = Math.hypot(f.x - p.x, f.y - p.y);
    if (d > 70) {
      input.mx = (f.x - p.x) / d;
      input.my = (f.y - p.y) / d;
      return input;
    }
    input.mx = -((f.y - p.y) / Math.max(1, d)) * 0.3;
    input.my = ((f.x - p.x) / Math.max(1, d)) * 0.3;
    return input;
  }

  // Dusk with no fire yet: craft one if possible.
  if (phase.name === 'dusk' && state.fires.length === 0) {
    if (state.inv.wood >= 4 && state.inv.stone >= 2) {
      input.craft = 1;
      return input;
    }
  }

  // Craft the bow once we can afford it, arrows after that, torch before dusk.
  if (!p.hasBow && state.inv.wood >= 3 && state.inv.fiber >= 2) {
    input.craft = 2;
    return input;
  }
  if (p.hasBow && p.arrows < 3 && state.inv.wood >= 1 && state.inv.stone >= 1) {
    input.craft = 3;
    return input;
  }
  if (!p.hasTorch && state.inv.wood >= 2 && state.inv.fiber >= 1 && phase.name !== 'night') {
    input.craft = 4;
    return input;
  }

  // Walk to the nearest resource we still need and gather it.
  let best = null;
  let bestD = Infinity;
  for (const r of state.resources) {
    if (r.amount <= 0) continue;
    let want = 1;
    if (r.kind === KIND_MESQUITE) want = state.inv.wood < 8 ? 3 : 1;
    else if (r.kind === KIND_PRICKLY) want = state.inv.fruit < 9 ? 2.4 : (p.hunger < 75 ? 2 : 0.7);
    else if (r.kind === KIND_YUCCA) want = !p.hasBow ? (state.inv.fiber === 0 ? 3.5 : 2) : 0.6;
    else if (r.kind === KIND_ROCK) want = state.inv.stone < 6 ? (state.inv.stone === 0 ? 3.5 : 2) : 0.8;
    const d = Math.hypot(r.x - p.x, r.y - p.y) / want;
    if (d < bestD) {
      bestD = d;
      best = r;
    }
  }
  if (best !== null) {
    const d = Math.hypot(best.x - p.x, best.y - p.y);
    if (d < 40) {
      input.gather = true;
    } else {
      input.mx = (best.x - p.x) / d;
      input.my = (best.y - p.y) / d;
    }
  }
  return input;
}

/** Step the world with the autopilot for `seconds`, stopping early on win/over. */
function playFor(world, seconds, hunt = true) {
  let events = 0;
  for (let i = 0; i < seconds / STEP; i += 1) {
    events |= world.step(STEP, autopilot(world.state, hunt), false);
    if (events & (EVENT_OVER | EVENT_WIN)) break;
  }
  return events;
}

/** Nearest deer to the player, or null. */
function nearestDeer(state) {
  let best = null;
  let bestD = Infinity;
  for (const d of state.deer) {
    const dd = Math.hypot(d.x - state.player.x, d.y - state.player.y);
    if (dd < bestD) {
      bestD = dd;
      best = d;
    }
  }
  return { deer: best, dist: bestD };
}

/**
 * Set `world` to the named scene and return the screen to draw over it and the
 * best result to show. Names: aim (the cover — over-the-shoulder, bow drawn
 * on a buck), stalk (sneaking between the pines), camp (carcass + campfire
 * at night), end (victory dawn after the fifth night).
 */
export function stageShot(name, world) {
  world.reset();
  if (name !== 'aim' && name !== 'stalk' && name !== 'camp' && name !== 'end') {
    for (let i = 0; i < START_SECONDS / STEP; i += 1) world.step(STEP, { mx: 0, my: 0, gather: false, draw: false, release: false, craft: 0, eat: false, sneak: false }, true);
    return { screen: SCREEN_TITLE, best: { nights: 3, score: 1240 } };
  }
  if (name === 'aim') {
    // Play until the hunter owns a bow and arrows (the autopilot hunts too,
    // but the cover wants the moment just before the loose). Cap the play so
    // the scene stays in daylight — the cover is a sun-dappled forest
    // clearing, like the video.
    playFor(world, 85);
    const p = world.state.player;
    if (!p.hasBow) {
      world.state.inv.wood = Math.max(world.state.inv.wood, 3);
      world.state.inv.fiber = Math.max(world.state.inv.fiber, 2);
      world.step(STEP, { mx: 0, my: 0, gather: false, draw: false, release: false, craft: 2, eat: false, sneak: false }, false);
    }
    if (p.arrows < 3) {
      world.state.inv.wood = Math.max(world.state.inv.wood, 1);
      world.state.inv.stone = Math.max(world.state.inv.stone, 1);
      world.step(STEP, { mx: 0, my: 0, gather: false, draw: false, release: false, craft: 3, eat: false, sneak: false }, false);
    }
    // Sunny mid-morning, whatever the play reached.
    world.state.time = 40;
    // Place the hunter 190 from a calm buck, facing it, bow at full draw.
    // Try angles around the deer until the line of sight is clear of trees.
    let { deer } = nearestDeer(world.state);
    if (!deer) {
      world.state.deer.push({ x: world.state.player.x + 400, y: world.state.player.y - 200, angle: 0, mode: 'graze', timer: 5, headDown: 1, stepTimer: 0, trackTimer: 0 });
      ({ deer } = nearestDeer(world.state));
    }
    deer.mode = 'alert';
    deer.headDown = 0;
    deer.timer = 5;
    // Clear old kills: the cover is about the live buck in the sights.
    world.state.carcasses.length = 0;
    const blocked = (x0, y0, x1, y1) => {
      for (const r of world.state.resources) {
        if (r.kind !== KIND_MESQUITE) continue;
        const dx = x1 - x0;
        const dy = y1 - y0;
        const len2 = dx * dx + dy * dy || 1;
        let t = ((r.x - x0) * dx + (r.y - y0) * dy) / len2;
        t = Math.max(0, Math.min(1, t));
        const cx = x0 + t * dx;
        const cy = y0 + t * dy;
        if (Math.hypot(r.x - cx, r.y - cy) < 55) return true;
      }
      return false;
    };
    let placed = false;
    for (let k = 0; k < 12 && !placed; k += 1) {
      const a = (k / 12) * Math.PI * 2;
      const px = deer.x + Math.cos(a) * 150;
      const py = deer.y + Math.sin(a) * 150;
      if (px < 60 || px > 2340 || py < 60 || py > 1380) continue;
      if (blocked(px, py, deer.x, deer.y)) continue;
      p.x = px;
      p.y = py;
      placed = true;
    }
    if (!placed) {
      p.x = deer.x - 150;
      p.y = deer.y;
    }
    p.angle = Math.atan2(deer.y - p.y, deer.x - p.x);
    p.drawing = true;
    p.drawTimer = PLAYER.drawTime * 0.95;
    return { screen: SCREEN_PLAY, best: { nights: 3, score: 1240 } };
  }
  if (name === 'stalk') {
    // Gather only — the herd must still be grazing for the frame.
    playFor(world, 40, false);
    const p = world.state.player;
    world.state.time = 50;
    let { deer } = nearestDeer(world.state);
    if (!deer) {
      world.state.deer.push({ x: p.x + 500, y: p.y - 260, angle: 0, mode: 'graze', timer: 5, headDown: 1, stepTimer: 0, trackTimer: 0 });
      ({ deer } = nearestDeer(world.state));
    }
    deer.mode = 'graze';
    deer.headDown = 1;
    deer.timer = 5;
    // Keep the pair in a flat central clearing: the south half rises into
    // foggy hills, and the frame wants a clearing, not a hill crest.
    const inBox = deer.x > 400 && deer.x < 2000 && deer.y > 300 && deer.y < 750;
    if (!inBox) {
      const cx = 1200 - p.x;
      const cy = 520 - p.y;
      const cd = Math.hypot(cx, cy) || 1;
      deer.x = p.x + (cx / cd) * 200;
      deer.y = p.y + (cy / cd) * 200;
    }
    // Hunter south of the deer, looking north across flat grass; the deer
    // sits off-axis so it is not hidden behind the hunter's back.
    p.x = deer.x;
    p.y = deer.y + 200;
    p.angle = Math.atan2(deer.y - p.y, deer.x - p.x) + 0.4;
    p.sneak = true;
    // No tree between the camera and the pair. (Splice in place: reset()
    // refills this same array object, so it must never be replaced.)
    for (let i = world.state.resources.length - 1; i >= 0; i -= 1) {
      const r = world.state.resources[i];
      if (r.kind !== KIND_MESQUITE) continue;
      if (Math.hypot(r.x - p.x, r.y - p.y) <= 200 || Math.hypot(r.x - deer.x, r.y - deer.y) <= 200) {
        world.state.resources.splice(i, 1);
      }
    }
    return { screen: SCREEN_PLAY, best: { nights: 3, score: 1240 } };
  }
  if (name === 'camp') {
    // Hunt through the first day; the autopilot shoots, but a poor seed may
    // leave it empty-handed — grant the kill directly in that case.
    playFor(world, DAY.dayLength + DAY.duskLength + 8);
    const p = world.state.player;
    if (world.state.carcasses.length === 0) {
      let { deer } = nearestDeer(world.state);
      if (!deer) {
        world.state.deer.push({ x: p.x + 200, y: p.y - 100, angle: 0, mode: 'graze', timer: 5, headDown: 1, stepTimer: 0, trackTimer: 0 });
        ({ deer } = nearestDeer(world.state));
      }
      world.killDeer(deer);
      // Drag the carcass beside the hunter for the frame.
      const c = world.state.carcasses[world.state.carcasses.length - 1];
      c.x = p.x + 90;
      c.y = p.y + 60;
    }
    // Make sure a fire is lit for the shot.
    if (world.state.fires.length === 0) {
      world.state.inv.wood = Math.max(world.state.inv.wood, 4);
      world.state.inv.stone = Math.max(world.state.inv.stone, 2);
      world.step(STEP, { mx: 0, my: 0, gather: false, draw: false, release: false, craft: 1, eat: false, sneak: false }, false);
    }
    // One carcass only, beside the hunter: the rest would clutter the frame.
    if (world.state.carcasses.length > 1) {
      const keep = world.state.carcasses[world.state.carcasses.length - 1];
      world.state.carcasses.length = 0;
      world.state.carcasses.push(keep);
    }
    // Stand by the fire, facing the carcass, into the first night.
    const f = world.state.fires[0];
    const c = world.state.carcasses[0];
    if (f) {
      p.x = f.x - 70;
      p.y = f.y + 40;
      if (c) p.angle = Math.atan2(c.y - p.y, c.x - p.x);
    }
    playFor(world, 26);
    // Re-stage after the autopilot wandered: hunter by the fire, carcass in
    // the firelight between them, both in frame.
    const f2 = world.state.fires[0];
    const c2 = world.state.carcasses[0];
    if (f2) {
      p.x = f2.x - 130;
      p.y = f2.y + 85;
      const base = Math.atan2(f2.y - p.y, f2.x - p.x);
      if (c2) {
        // Beside the fire, not beyond it: on the camera axis the kill would
        // hide behind the hunter's back and the fire.
        const side = base - Math.PI / 2;
        c2.x = f2.x + Math.cos(side) * 50;
        c2.y = f2.y + Math.sin(side) * 50;
        // Head toward the camera: the lying deer's head sticks out on the
        // -x side of its group, so -PI/2 puts the antlers on the camera side.
        c2.angle = base - Math.PI / 2;
        // The autopilot harvests kills, which empties the carcass and hides
        // its mesh — put the meat back so the kill reads in the frame.
        c2.meat = 2;
        c2.hide = 1;
        // Face a touch off the carcass: on the camera axis the fire and the
        // kill would hide directly behind the hunter's back.
        p.angle = base + 0.35;
      }
      // No tree between the camera and the camp. (Splice in place: reset()
      // refills this same array object, so it must never be replaced.)
      for (let i = world.state.resources.length - 1; i >= 0; i -= 1) {
        const r = world.state.resources[i];
        if (r.kind !== KIND_MESQUITE) continue;
        if (Math.hypot(r.x - f2.x, r.y - f2.y) <= 260 || Math.hypot(r.x - p.x, r.y - p.y) <= 180) {
          world.state.resources.splice(i, 1);
        }
      }
    }
    // Sit by the fire for the frame: knees up, bow resting across the lap,
    // facing the fire — not standing with his back to the camera.
    p.sitting = true;
    p.drawing = false;
    p.sneak = false;
    p.moving = false;
    const over = world.state.over;
    return { screen: over ? SCREEN_OVER : SCREEN_PLAY, best: { nights: 3, score: 1240 } };
  }
  // end: play to the win (five nights), fast-forwarding the clock in chunks.
  const events = playFor(world, END_LIMIT_SECONDS);
  const won = (events & EVENT_WIN) !== 0 || world.state.won;
  return { screen: won ? SCREEN_WIN : SCREEN_OVER, best: { nights: 5, score: Math.max(2400, world.state.score) } };
}

export function shotNames() {
  return ['aim', 'stalk', 'camp', 'end'];
}

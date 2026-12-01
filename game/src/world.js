// WILD WEST HUNT's rules and state, with no drawing and no browser in it:
// the hunter, the scattered prairie resources, the deer herd, the bow and
// arrows, the campfires and lean-tos, the coyotes, the day/night clock,
// hunger, warmth and health, crafting, and the win/lose. step() advances one
// fixed step and returns what happened as bit flags, so the caller can react
// (sounds, announcements) without the world knowing about screens or audio.
// Nothing here allocates after createWorld returns.

import { COYOTE, CRAFT, DAY, DEER, FIRE, FOOD, NEEDS, PLAYER, SCORE, WORLD } from './config.js';

export const KIND_MESQUITE = 0;
export const KIND_ROCK = 1;
export const KIND_PRICKLY = 2;
export const KIND_YUCCA = 3;

export const EVENT_PICKUP = 1;
export const EVENT_CRAFT = 2;
export const EVENT_EAT = 4;
export const EVENT_HIT = 8;
export const EVENT_COYOTE_DOWN = 16;
export const EVENT_OVER = 32;
export const EVENT_WIN = 64;
export const EVENT_DUSK = 128;
export const EVENT_DAWN = 256;
export const EVENT_DEER_DOWN = 512;
export const EVENT_ARROW = 1024;

const RESOURCE_RADIUS = [26, 22, 20, 16];
const RESOURCE_YIELD = [2, 2, 3, 2];
const REGROW_SECONDS = 26;

function dist2(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

export function phaseOf(time) {
  if (time < DAY.dayLength) return { name: 'day', darkness: 0, t: time / DAY.dayLength };
  if (time < DAY.dayLength + DAY.duskLength) {
    const t = (time - DAY.dayLength) / DAY.duskLength;
    return { name: 'dusk', darkness: t * 0.55, t };
  }
  const t = (time - DAY.dayLength - DAY.duskLength) / DAY.nightLength;
  return { name: 'night', darkness: 0.55 + t * 0.45, t };
}

export function daySeconds() {
  return DAY.dayLength + DAY.duskLength + DAY.nightLength;
}

export function createWorld(random) {
  const stone = { x: WORLD.width / 2, y: 560 };
  const player = {
    x: WORLD.width / 2, y: 760, angle: -Math.PI / 2,
    hp: PLAYER.maxHealth, hunger: PLAYER.maxHunger, warmth: PLAYER.maxWarmth,
    invulnerable: 0, gatherTimer: 0, gatherTarget: null,
    hasBow: false, arrows: 0, hasTorch: false, meals: 0,
    drawing: false, drawTimer: 0, sneak: false, moving: false,
  };
  const inv = { wood: 0, stone: 0, fruit: 0, fiber: 0, meat: 0, hide: 0 };
  const resources = [];
  const fires = [];
  const shelters = [];
  const coyotes = [];
  const deer = [];
  const carcasses = [];
  const arrows = [];
  const tracks = [];
  const state = {
    player, inv, resources, fires, shelters, coyotes, deer, carcasses, arrows, tracks, stone,
    time: 6, day: 1, score: 0, over: false, won: false, endless: false,
    coyoteTimer: 8, seed: 0,
    stats: { gathered: 0, crafted: 0, coyotesDown: 0, deerDown: 0, nights: 0, meals: 0 },
  };

  function scatter(kind, count) {
    for (let n = 0; n < count; n += 1) {
      const x = 90 + random() * (WORLD.width - 180);
      const y = 90 + random() * (WORLD.height - 180);
      if (dist2(x, y, stone.x, stone.y) < 220 * 220) continue;
      if (dist2(x, y, player.x, player.y) < 150 * 150) continue;
      resources.push({ kind, x, y, amount: kind === KIND_MESQUITE ? 3 : kind === KIND_ROCK ? 3 : 2, regrow: 0, sway: random() * Math.PI * 2 });
    }
  }

  function scatterDeer() {
    for (let i = 0; i < DEER.count; i += 1) {
      const x = 300 + random() * (WORLD.width - 600);
      const y = 200 + random() * (WORLD.height - 400);
      if (dist2(x, y, player.x, player.y) < 420 * 420) continue;
      deer.push({ x, y, angle: random() * Math.PI * 2, mode: 'graze', timer: 2 + random() * 4, headDown: 1, stepTimer: 0, trackTimer: 0 });
    }
    // Never fewer than three bucks: the hunt is the game.
    while (deer.length < 3) {
      deer.push({ x: 500 + random() * 1200, y: 300 + random() * 700, angle: random() * Math.PI * 2, mode: 'graze', timer: 3, headDown: 1, stepTimer: 0, trackTimer: 0 });
    }
  }

  function reset() {
    player.x = WORLD.width / 2;
    player.y = 760;
    player.angle = -Math.PI / 2;
    player.hp = PLAYER.maxHealth;
    player.hunger = PLAYER.maxHunger;
    player.warmth = PLAYER.maxWarmth;
    player.invulnerable = 0;
    player.gatherTimer = 0;
    player.gatherTarget = null;
    player.hasBow = false;
    player.arrows = 0;
    player.hasTorch = false;
    player.meals = 0;
    player.drawing = false;
    player.drawTimer = 0;
    player.sneak = false;
    player.moving = false;
    inv.wood = 0;
    inv.stone = 0;
    inv.fruit = 0;
    inv.fiber = 0;
    inv.meat = 0;
    inv.hide = 0;
    resources.length = 0;
    fires.length = 0;
    shelters.length = 0;
    coyotes.length = 0;
    deer.length = 0;
    carcasses.length = 0;
    arrows.length = 0;
    tracks.length = 0;
    state.time = 6;
    state.day = 1;
    state.score = 0;
    state.over = false;
    state.won = false;
    state.endless = false;
    state.coyoteTimer = 8;
    state.stats.gathered = 0;
    state.stats.crafted = 0;
    state.stats.coyotesDown = 0;
    state.stats.deerDown = 0;
    state.stats.nights = 0;
    state.stats.meals = 0;
    scatter(KIND_MESQUITE, 26);
    scatter(KIND_ROCK, 28);
    scatter(KIND_PRICKLY, 26);
    scatter(KIND_YUCCA, 26);
    scatterDeer();
  }

  function nearestResource(x, y, range) {
    let best = null;
    let bestD = range * range;
    for (let i = 0; i < resources.length; i += 1) {
      const r = resources[i];
      if (r.amount <= 0) continue;
      const d = dist2(x, y, r.x, r.y);
      if (d < bestD) {
        bestD = d;
        best = r;
      }
    }
    return best;
  }

  function nearestCarcass(x, y, range) {
    let best = null;
    let bestD = range * range;
    for (let i = 0; i < carcasses.length; i += 1) {
      const c = carcasses[i];
      if (c.meat <= 0 && c.hide <= 0) continue;
      const d = dist2(x, y, c.x, c.y);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  function nearestFire(x, y) {
    let best = Infinity;
    for (let i = 0; i < fires.length; i += 1) {
      const d = Math.sqrt(dist2(x, y, fires[i].x, fires[i].y));
      if (d < best) best = d;
    }
    return best;
  }

  function nearShelter(x, y) {
    for (let i = 0; i < shelters.length; i += 1) {
      if (dist2(x, y, shelters[i].x, shelters[i].y) < FIRE.shelterRadius * FIRE.shelterRadius) return true;
    }
    return false;
  }

  function canAfford(cost) {
    return inv.wood >= (cost.wood ?? 0) && inv.stone >= (cost.stone ?? 0)
      && inv.fruit >= (cost.fruit ?? 0) && inv.fiber >= (cost.fiber ?? 0)
      && inv.meat >= (cost.meat ?? 0);
  }

  function pay(cost) {
    inv.wood -= cost.wood ?? 0;
    inv.stone -= cost.stone ?? 0;
    inv.fruit -= cost.fruit ?? 0;
    inv.fiber -= cost.fiber ?? 0;
    inv.meat -= cost.meat ?? 0;
  }

  function tryCraft(key) {
    if (key === 1) {
      if (!canAfford(CRAFT.campfire)) return 0;
      if (nearestFire(player.x, player.y) < 190) return 0;
      pay(CRAFT.campfire);
      fires.push({ x: player.x, y: player.y + 26, flicker: random() * 10 });
      state.stats.crafted += 1;
      state.score += SCORE.craft;
      return EVENT_CRAFT;
    }
    if (key === 2) {
      if (player.hasBow || !canAfford(CRAFT.bow)) return 0;
      pay(CRAFT.bow);
      player.hasBow = true;
      state.stats.crafted += 1;
      state.score += SCORE.craft;
      return EVENT_CRAFT;
    }
    if (key === 3) {
      if (!player.hasBow || !canAfford(CRAFT.arrows)) return 0;
      pay(CRAFT.arrows);
      player.arrows += 3;
      state.stats.crafted += 1;
      state.score += SCORE.craft;
      return EVENT_CRAFT;
    }
    if (key === 4) {
      if (player.hasTorch || !canAfford(CRAFT.torch)) return 0;
      pay(CRAFT.torch);
      player.hasTorch = true;
      state.stats.crafted += 1;
      state.score += SCORE.craft;
      return EVENT_CRAFT;
    }
    if (key === 5) {
      if (!canAfford(CRAFT.leanto)) return 0;
      if (nearShelter(player.x, player.y)) return 0;
      pay(CRAFT.leanto);
      shelters.push({ x: player.x, y: player.y + 30 });
      state.stats.crafted += 1;
      state.score += SCORE.craft;
      return EVENT_CRAFT;
    }
    if (key === 6) {
      if (!canAfford(CRAFT.cook)) return 0;
      if (nearestFire(player.x, player.y) > FIRE.cookRange) return 0;
      pay(CRAFT.cook);
      player.meals += 1;
      state.stats.meals += 1;
      state.stats.crafted += 1;
      state.score += SCORE.craft + SCORE.meal;
      return EVENT_CRAFT;
    }
    return 0;
  }

  function eat() {
    if (player.meals > 0) {
      player.meals -= 1;
      player.hunger = Math.min(PLAYER.maxHunger, player.hunger + FOOD.mealHunger);
      return EVENT_EAT;
    }
    if (inv.meat > 0) {
      inv.meat -= 1;
      player.hunger = Math.min(PLAYER.maxHunger, player.hunger + FOOD.venisonHunger);
      return EVENT_EAT;
    }
    if (inv.fruit > 0) {
      inv.fruit -= 1;
      player.hunger = Math.min(PLAYER.maxHunger, player.hunger + FOOD.fruitHunger);
      return EVENT_EAT;
    }
    return 0;
  }

  function spawnCoyote() {
    const night = state.day;
    const speed = Math.min(COYOTE.maxSpeed, COYOTE.speed + COYOTE.speedPerNight * (night - 1));
    let x = 0;
    let y = 0;
    for (let tries = 0; tries < 8; tries += 1) {
      const edge = Math.floor(random() * 4);
      if (edge === 0) { x = random() * WORLD.width; y = 60; }
      else if (edge === 1) { x = random() * WORLD.width; y = WORLD.height - 60; }
      else if (edge === 2) { x = 60; y = random() * WORLD.height; }
      else { x = WORLD.width - 60; y = random() * WORLD.height; }
      if (dist2(x, y, player.x, player.y) > 520 * 520) break;
    }
    coyotes.push({ x, y, hp: COYOTE.health, speed, attackCooldown: 0, angle: 0, hurt: 0 });
  }

  function fireArrow(power) {
    const a = player.angle;
    const sx = player.x + Math.cos(a) * 26;
    const sy = player.y + Math.sin(a) * 26;
    const speed = PLAYER.arrowSpeed * (0.55 + 0.45 * power);
    arrows.push({ x: sx, y: sy, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, power, life: PLAYER.arrowRange / speed });
    player.arrows -= 1;
    return EVENT_ARROW;
  }

  function killDeer(d) {
    const idx = deer.indexOf(d);
    if (idx >= 0) deer.splice(idx, 1);
    carcasses.push({ x: d.x, y: d.y, angle: d.angle, meat: 2, hide: 1 });
    state.stats.deerDown += 1;
    state.score += SCORE.deer;
    return EVENT_DEER_DOWN;
  }

  /**
   * One fixed step. `input` is {mx, my, gather, draw, release, craft, eat, sneak}.
   * With `harmless` set (the title screen's backdrop) the clock drifts through a
   * calm day, nothing hunts and nothing drains.
   */
  function step(dt, input, harmless) {
    let events = 0;
    const phase = phaseOf(state.time);

    if (!harmless) {
      const before = phase.name;
      state.time += dt;
      if (state.time >= daySeconds()) {
        state.time -= daySeconds();
        state.day += 1;
        state.stats.nights += 1;
        state.score += SCORE.night;
        events |= EVENT_DAWN;
        // Coyotes are creatures of the night: at first light they slink away.
        coyotes.length = 0;
        if (!state.won && state.day > DAY.winNights) {
          state.won = true;
          events |= EVENT_WIN;
        }
      } else {
        const after = phaseOf(state.time).name;
        if (before === 'day' && after === 'dusk') events |= EVENT_DUSK;
      }
    }

    const now = phaseOf(state.time);
    const isNight = now.name === 'night';

    // --- movement (sneak is slow and quiet) ---
    player.sneak = !!input.sneak;
    const speed = player.sneak ? PLAYER.sneakSpeed : PLAYER.speed;
    const len = Math.hypot(input.mx, input.my);
    player.moving = len > 0;
    if (len > 0) {
      const nx = input.mx / len;
      const ny = input.my / len;
      player.x += nx * speed * dt;
      player.y += ny * speed * dt;
      // Aiming overrides facing; otherwise face where you walk.
      if (!player.drawing) player.angle = Math.atan2(ny, nx);
    }
    player.x = Math.min(WORLD.width - PLAYER.radius, Math.max(PLAYER.radius, player.x));
    player.y = Math.min(WORLD.height - PLAYER.radius, Math.max(PLAYER.radius, player.y));
    // Push out of solid resources (mesquite trunks and rocks).
    for (let i = 0; i < resources.length; i += 1) {
      const r = resources[i];
      if (r.kind !== KIND_MESQUITE && r.kind !== KIND_ROCK) continue;
      const rr = RESOURCE_RADIUS[r.kind] * 0.7 + PLAYER.radius;
      const d2 = dist2(player.x, player.y, r.x, r.y);
      if (d2 < rr * rr && d2 > 0.01) {
        const d = Math.sqrt(d2);
        player.x = r.x + ((player.x - r.x) / d) * rr;
        player.y = r.y + ((player.y - r.y) / d) * rr;
      }
    }
    if (player.invulnerable > 0) player.invulnerable = Math.max(0, player.invulnerable - dt);

    // --- bow: hold to draw, release to loose ---
    if (!harmless) {
      if (input.draw && player.hasBow && player.arrows > 0) {
        player.drawing = true;
        player.drawTimer = Math.min(PLAYER.drawTime, player.drawTimer + dt);
      } else if (input.release && player.drawing && player.drawTimer > 0.18) {
        events |= fireArrow(player.drawTimer / PLAYER.drawTime);
        player.drawing = false;
        player.drawTimer = 0;
      } else if (!input.draw) {
        player.drawing = false;
        player.drawTimer = 0;
      }
    }

    // --- arrows in flight ---
    for (let i = arrows.length - 1; i >= 0; i -= 1) {
      const ar = arrows[i];
      ar.x += ar.vx * dt;
      ar.y += ar.vy * dt;
      ar.life -= dt;
      let dead = ar.life <= 0 || ar.x < 0 || ar.x > WORLD.width || ar.y < 0 || ar.y > WORLD.height;
      if (!dead) {
        for (let j = deer.length - 1; j >= 0; j -= 1) {
          const d = deer[j];
          if (dist2(ar.x, ar.y, d.x, d.y) < (DEER.radius + 8) * (DEER.radius + 8)) {
            events |= killDeer(d);
            dead = true;
            break;
          }
        }
      }
      if (!dead) {
        for (let j = coyotes.length - 1; j >= 0; j -= 1) {
          const c = coyotes[j];
          if (dist2(ar.x, ar.y, c.x, c.y) < (COYOTE.radius + 8) * (COYOTE.radius + 8)) {
            c.hp -= PLAYER.arrowDamage;
            c.hurt = 0.25;
            if (c.hp <= 0) {
              coyotes.splice(j, 1);
              state.stats.coyotesDown += 1;
              state.score += SCORE.coyote;
              events |= EVENT_COYOTE_DOWN;
            }
            dead = true;
            break;
          }
        }
      }
      if (dead) arrows.splice(i, 1);
    }

    // --- gathering / harvesting a carcass ---
    if (input.gather && !harmless) {
      const carcass = nearestCarcass(player.x, player.y, PLAYER.gatherRange);
      if (carcass !== null) {
        if (player.gatherTarget !== carcass) {
          player.gatherTarget = carcass;
          player.gatherTimer = 0;
        }
        player.gatherTimer += dt;
        if (player.gatherTimer >= PLAYER.gatherTime) {
          player.gatherTimer = 0;
          const meat = carcass.meat;
          const hide = carcass.hide;
          inv.meat += meat;
          inv.hide += hide;
          carcass.meat = 0;
          carcass.hide = 0;
          state.stats.gathered += meat + hide;
          state.score += SCORE.gather * (meat + hide);
          events |= EVENT_PICKUP;
        }
      } else {
        const target = nearestResource(player.x, player.y, PLAYER.gatherRange);
        if (target !== null) {
          if (player.gatherTarget !== target) {
            player.gatherTarget = target;
            player.gatherTimer = 0;
          }
          player.gatherTimer += dt;
          if (player.gatherTimer >= PLAYER.gatherTime) {
            player.gatherTimer = 0;
            const gain = RESOURCE_YIELD[target.kind];
            if (target.kind === KIND_MESQUITE) inv.wood += gain;
            else if (target.kind === KIND_ROCK) inv.stone += gain;
            else if (target.kind === KIND_PRICKLY) inv.fruit += gain;
            else inv.fiber += gain;
            target.amount -= 1;
            if (target.amount <= 0) target.regrow = REGROW_SECONDS;
            state.stats.gathered += gain;
            state.score += SCORE.gather;
            events |= EVENT_PICKUP;
          }
        } else {
          player.gatherTarget = null;
          player.gatherTimer = 0;
        }
      }
    } else {
      player.gatherTarget = null;
      player.gatherTimer = 0;
    }

    // --- actions ---
    if (!harmless) {
      if (input.craft) events |= tryCraft(input.craft);
      if (input.eat) events |= eat();
    }

    // --- regrow ---
    for (let i = 0; i < resources.length; i += 1) {
      const r = resources[i];
      if (r.amount <= 0 && r.regrow > 0) {
        r.regrow -= dt;
        if (r.regrow <= 0) r.amount = r.kind === KIND_MESQUITE || r.kind === KIND_ROCK ? 3 : 2;
      }
    }

    // --- deer: graze, alert, flee; they leave tracks ---
    // The herd replenishes: a new buck wanders in from the far prairie.
    state.deerTimer = (state.deerTimer ?? 0) - dt;
    if (state.deerTimer <= 0) {
      state.deerTimer = 25;
      if (deer.length < DEER.count) {
        let x = 0;
        let y = 0;
        for (let tries = 0; tries < 8; tries += 1) {
          x = 200 + random() * (WORLD.width - 400);
          y = 150 + random() * (WORLD.height - 300);
          if (dist2(x, y, player.x, player.y) > 600 * 600) break;
        }
        deer.push({ x, y, angle: random() * Math.PI * 2, mode: 'graze', timer: 3, headDown: 1, stepTimer: 0, trackTimer: 0 });
      }
    }
    for (let i = 0; i < deer.length; i += 1) {
      const d = deer[i];
      const pd = Math.hypot(player.x - d.x, player.y - d.y);
      const hear = player.moving && !player.sneak;
      const seen = pd < (player.sneak ? DEER.sneakRadius : DEER.alertRadius);
      if (d.mode === 'graze') {
        d.timer -= dt;
        d.headDown = 1;
        if (d.timer <= 0) {
          // A slow step to new grass, or just lift the head and look around.
          if (random() < 0.6) {
            d.angle = random() * Math.PI * 2;
            d.x += Math.cos(d.angle) * DEER.grazeSpeed * 1.5;
            d.y += Math.sin(d.angle) * DEER.grazeSpeed * 1.5;
          }
          d.timer = 2 + random() * 4;
        }
        if (seen || (hear && pd < DEER.alertRadius + 60)) {
          d.mode = 'alert';
          d.timer = 1.1;
          d.headDown = 0;
        }
      } else if (d.mode === 'alert') {
        d.timer -= dt;
        d.headDown = 0;
        d.angle = Math.atan2(player.y - d.y, player.x - d.x);
        if (d.timer <= 0 || pd < DEER.sneakRadius * 0.55) {
          d.mode = 'flee';
          d.timer = 2.5 + random() * 1.5;
        } else if (pd > DEER.alertRadius * 1.3) {
          d.mode = 'graze';
          d.timer = 2 + random() * 3;
        }
      } else {
        d.timer -= dt;
        d.headDown = 0;
        const away = Math.atan2(d.y - player.y, d.x - player.x);
        d.angle = away;
        d.x += Math.cos(away) * DEER.fleeSpeed * dt;
        d.y += Math.sin(away) * DEER.fleeSpeed * dt;
        d.x = Math.min(WORLD.width - 40, Math.max(40, d.x));
        d.y = Math.min(WORLD.height - 40, Math.max(40, d.y));
        d.trackTimer -= dt;
        if (d.trackTimer <= 0) {
          d.trackTimer = DEER.trackEvery;
          if (tracks.length < 240) tracks.push({ x: d.x, y: d.y, angle: d.angle, age: 0 });
        }
        if (d.timer <= 0) {
          d.mode = 'graze';
          d.timer = 3 + random() * 4;
        }
      }
      d.stepTimer += dt;
    }
    for (let i = tracks.length - 1; i >= 0; i -= 1) {
      tracks[i].age += dt;
      if (tracks[i].age > DEER.trackLife) tracks.splice(i, 1);
    }
    // Carcasses do not last: scavengers clean them up after a while.
    for (let i = carcasses.length - 1; i >= 0; i -= 1) {
      carcasses[i].age = (carcasses[i].age ?? 0) + dt;
      if (carcasses[i].age > 150) carcasses.splice(i, 1);
    }

    // --- coyotes ---
    if (isNight && !harmless) {
      state.coyoteTimer -= dt;
      const want = Math.min(COYOTE.spawnPerNight + state.day - 1, COYOTE.maxAlive);
      if (state.coyoteTimer <= 0 && coyotes.length < want) {
        spawnCoyote();
        state.coyoteTimer = 7 + random() * 6;
      }
    }
    for (let i = coyotes.length - 1; i >= 0; i -= 1) {
      const w = coyotes[i];
      if (w.hurt > 0) w.hurt = Math.max(0, w.hurt - dt);
      if (w.attackCooldown > 0) w.attackCooldown = Math.max(0, w.attackCooldown - dt);
      const d = Math.sqrt(dist2(w.x, w.y, player.x, player.y));
      const fireD = nearestFire(player.x, player.y);
      const inLight = fireD < FIRE.lightRadius;
      let tx = player.x;
      let ty = player.y;
      let speed = w.speed;
      if (inLight) {
        let nearest = fires[0];
        let nd = Infinity;
        for (let f = 0; f < fires.length; f += 1) {
          const dd = dist2(w.x, w.y, fires[f].x, fires[f].y);
          if (dd < nd) { nd = dd; nearest = fires[f]; }
        }
        const ang = Math.atan2(w.y - nearest.y, w.x - nearest.x) + 0.5 * dt;
        tx = nearest.x + Math.cos(ang) * (FIRE.lightRadius + 30);
        ty = nearest.y + Math.sin(ang) * (FIRE.lightRadius + 30);
        speed *= 0.55;
      } else if (player.hasTorch && d < COYOTE.torchFear + 60) {
        speed *= 0.25;
      }
      const dx = tx - w.x;
      const dy = ty - w.y;
      const dl = Math.hypot(dx, dy);
      if (dl > 1) {
        w.x += (dx / dl) * speed * dt;
        w.y += (dy / dl) * speed * dt;
        w.angle = Math.atan2(dy, dx);
      }
      const pd = Math.sqrt(dist2(w.x, w.y, player.x, player.y));
      if (pd < COYOTE.radius + PLAYER.radius + 4 && w.attackCooldown <= 0) {
        w.attackCooldown = COYOTE.attackCooldown;
        if (player.invulnerable <= 0 && !state.over) {
          player.hp -= COYOTE.damage;
          player.invulnerable = PLAYER.invulnerable;
          events |= EVENT_HIT;
          if (player.hp <= 0) {
            player.hp = 0;
            state.over = true;
            events |= EVENT_OVER;
          }
        }
      }
    }

    // --- needs ---
    if (!harmless && !state.over) {
      player.hunger -= (isNight ? NEEDS.hungerNightPerSecond : NEEDS.hungerPerSecond) * dt;
      if (player.hunger < 0) player.hunger = 0;
      const fireD = nearestFire(player.x, player.y);
      const warm = fireD < FIRE.lightRadius || nearShelter(player.x, player.y);
      if (isNight) {
        if (warm) player.warmth = Math.min(PLAYER.maxWarmth, player.warmth + NEEDS.fireWarmthGain * dt);
        else player.warmth = Math.max(0, player.warmth - NEEDS.warmthNightDrain * dt);
      } else {
        player.warmth = Math.min(PLAYER.maxWarmth, player.warmth + NEEDS.warmthDayGain * dt);
      }
      if (player.hunger <= 0) player.hp -= NEEDS.starveDamage * dt;
      if (player.warmth <= 0) player.hp -= NEEDS.freezeDamage * dt;
      if (player.hunger > 50 && player.warmth > 50 && (warm || nearShelter(player.x, player.y))) {
        player.hp = Math.min(PLAYER.maxHealth, player.hp + NEEDS.regenHealth * dt);
      }
      if (player.hp <= 0) {
        player.hp = 0;
        state.over = true;
        events |= EVENT_OVER;
      }
    }

    return events;
  }

  reset();
  return { state, reset, step, nearestFire, nearShelter, phaseOf, killDeer };
}

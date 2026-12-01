// Boot and the one loop for WILD WEST HUNT: input is read once per frame, the
// world advances in fixed 1/60 s steps, and the renderer paints what is there.
// The game moves between five screens: title, play, paused, game over and
// victory. After the fifth night the victory screen offers endless survival.
//
// ?seed=N fixes the world. ?shot=aim|stalk|camp|end (with &seed=N) stages
// that scene instead of running the loop, paints it twice and sets
// window.__shotReady for a screenshot.
import { BEST_KEY, DAY, SCREEN_OVER, SCREEN_PAUSED, SCREEN_PLAY, SCREEN_TITLE, SCREEN_WIN, STEP } from './config.js';
import { createRandom } from './random.js';
import { createWorld, EVENT_ARROW, EVENT_CRAFT, EVENT_DAWN, EVENT_DEER_DOWN, EVENT_DUSK, EVENT_EAT, EVENT_HIT, EVENT_COYOTE_DOWN, EVENT_OVER, EVENT_PICKUP, EVENT_WIN } from './world.js';
import { ACTION_CONFIRM, ACTION_EAT, ACTION_MUTE, ACTION_PAUSE, createInput } from './input.js';
import { createRenderer } from './render.js';
import { stageShot } from './shots.js';
import { createAudio } from './audio.js';

const MAX_FRAME = 0.25;

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : Math.floor(Math.random() * 4294967296);

const canvas = document.getElementById('game');
const hud = document.getElementById('hud');
const status = document.getElementById('status');
const world = createWorld(createRandom(seed));
const renderer = createRenderer(canvas, hud);
const audio = createAudio();

// Debug/test handle: the play-test tool reads the live state through this.
window.__wildwest = {
  get state() { return world.state; },
  get seed() { return seed; },
};

function readBest() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(BEST_KEY) ?? 'null');
    if (raw && typeof raw.nights === 'number' && typeof raw.score === 'number') return raw;
  } catch {
    // Storage can be off: the best result then lasts this visit only.
  }
  return { nights: 0, score: 0 };
}

function saveBest(value) {
  try {
    window.localStorage.setItem(BEST_KEY, JSON.stringify(value));
  } catch {
    // Storage can be off (private windows).
  }
}

function runShot(name) {
  const scene = stageShot(name, world);
  let painted = 0;
  function paint() {
    renderer.draw(world.state, scene.screen, scene.best, 0.016);
    painted += 1;
    if (painted < 3) requestAnimationFrame(paint);
    else window.__shotReady = true;
  }
  requestAnimationFrame(paint);
}

function runGame() {
  const input = createInput(canvas);
  let screen = SCREEN_TITLE;
  let best = readBest();
  let accumulator = 0;
  let last = performance.now();
  let winShown = false;
  // One-shot intents collected once per frame, consumed by the next step.
  const pending = { eat: false, craft: 0 };

  function announce(message) {
    status.textContent = message;
  }

  function startGame() {
    world.reset();
    winShown = false;
    accumulator = 0;
    screen = SCREEN_PLAY;
    announce('Playing. Day 1. Gather wood and stone, craft a bow, and hunt deer before dusk.');
  }

  function endGame() {
    screen = SCREEN_OVER;
    const nights = world.state.stats.nights;
    if (world.state.score > best.score || nights > best.nights) {
      best = { nights: Math.max(best.nights, nights), score: Math.max(best.score, world.state.score) };
      saveBest(best);
    }
    audio.over();
    announce(`The forest takes you. You survived ${nights} nights. Score ${world.state.score}.`);
  }

  function winGame() {
    screen = SCREEN_WIN;
    winShown = true;
    const nights = world.state.stats.nights;
    if (world.state.score > best.score || nights > best.nights) {
      best = { nights: Math.max(best.nights, nights), score: Math.max(best.score, world.state.score) };
      saveBest(best);
    }
    audio.win();
    announce(`Rescued! You survived all ${DAY.winNights} nights. Score ${world.state.score}.`);
  }

  function handleActions() {
    const actions = input.takeActions();
    const craft = input.takeCraft();
    if (actions & ACTION_MUTE) {
      announce(audio.toggleMute() ? 'Muted.' : 'Sound on.');
    }
    if (screen === SCREEN_TITLE || screen === SCREEN_OVER) {
      if (actions & ACTION_CONFIRM) startGame();
      return;
    }
    if (screen === SCREEN_WIN) {
      if (actions & ACTION_CONFIRM) {
        // Keep surviving: endless mode, nights keep coming.
        world.state.endless = true;
        screen = SCREEN_PLAY;
        announce('Endless mode. The nights keep coming.');
      }
      return;
    }
    if (actions & ACTION_PAUSE) {
      if (screen === SCREEN_PLAY) {
        screen = SCREEN_PAUSED;
        announce('Paused.');
      } else if (screen === SCREEN_PAUSED) {
        screen = SCREEN_PLAY;
        announce('Playing.');
      }
    }
    if (screen === SCREEN_PLAY) {
      if (actions & ACTION_EAT) pending.eat = true;
      if (craft) pending.craft = craft;
    }
  }

  function step() {
    if (screen === SCREEN_TITLE) {
      world.step(STEP, { mx: 0, my: 0, gather: false, draw: false, release: false, craft: 0, eat: false, sneak: false }, true);
      return;
    }
    if (screen !== SCREEN_PLAY) return;
    const move = input.move();
    const drawing = input.drawHeld();
    // While drawing, face the mouse aim point on the ground.
    if (drawing) {
      const pos = input.pointerPos();
      if (pos !== null) {
        const aim = renderer.aimAngle(world.state, pos.x, pos.y);
        if (aim !== null) world.state.player.angle = aim;
      }
    }
    const release = input.takeRelease();
    const events = world.step(STEP, {
      mx: move.x, my: move.y,
      gather: input.gatherHeld(),
      draw: drawing, release, craft: pending.craft, eat: pending.eat,
      sneak: input.sneakHeld(),
    }, false);
    pending.eat = false;
    pending.craft = 0;
    if (events & EVENT_PICKUP) audio.pickup();
    if (events & EVENT_CRAFT) audio.craft();
    if (events & EVENT_EAT) audio.eat();
    if (events & EVENT_ARROW) audio.release();
    if (events & EVENT_DEER_DOWN) {
      audio.deerDown();
      announce('Buck down! Harvest the carcass for venison and hide.');
    }
    if (events & EVENT_HIT) {
      audio.hit();
      announce(`A coyote bites! Health ${Math.ceil(world.state.player.hp)}.`);
    }
    if (events & EVENT_COYOTE_DOWN) {
      audio.coyoteDown();
      announce('Coyote driven off!');
    }
    if (events & EVENT_DUSK) {
      audio.dusk();
      announce('Dusk falls. Light your fire — the coyotes are coming.');
    }
    if (events & EVENT_DAWN) {
      audio.dawn();
      announce(`Dawn of day ${world.state.day}. You survived the night.`);
    }
    if (events & EVENT_WIN && !winShown) winGame();
    else if (events & EVENT_OVER) endGame();
  }

  function frame(now) {
    requestAnimationFrame(frame);
    accumulator += Math.min((now - last) / 1000, MAX_FRAME);
    last = now;
    handleActions();
    if (screen === SCREEN_TITLE || screen === SCREEN_PLAY) {
      while (accumulator >= STEP && (screen === SCREEN_TITLE || screen === SCREEN_PLAY)) {
        step();
        accumulator -= STEP;
      }
    } else {
      accumulator = 0;
    }
    renderer.draw(world.state, screen, best, 0.016);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === SCREEN_PLAY) {
      screen = SCREEN_PAUSED;
      announce('Paused.');
    }
  });

  announce('Wild West Hunt. Press Enter or click to start.');
  requestAnimationFrame(frame);
}

if (shot) renderer.ready.then(() => runShot(shot));
else renderer.ready.then(runGame);

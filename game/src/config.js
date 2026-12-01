// WILD WEST HUNT — every tuning number and colour in one place.
// The world is 2400x1440; the camera is third-person behind the hunter and
// shows a 1280x720 view of the prairie. The simulation stays on the flat
// (x, y) plane like FROSTHOLLOW's; the renderer lifts everything onto the
// terrain height for the picture, so no rule depends on screen size.

export const VIEW = { width: 1280, height: 720 };
export const WORLD = { width: 2400, height: 1440 };

/** The simulation's fixed step, in seconds: 60 updates a second whatever the display's rate. */
export const STEP = 1 / 60;

/** One full day: dawn/day, dusk, night, in seconds. Five nights to win. */
export const DAY = { dayLength: 78, duskLength: 14, nightLength: 62, winNights: 5 };

export const PLAYER = {
  radius: 15,
  speed: 235,
  sneakSpeed: 95,
  gatherTime: 0.85,
  gatherRange: 64,
  maxHealth: 100,
  maxHunger: 100,
  maxWarmth: 100,
  drawTime: 0.9,
  arrowSpeed: 950,
  arrowRange: 560,
  arrowDamage: 2,
  invulnerable: 1.0,
};

export const NEEDS = {
  hungerPerSecond: 0.36,
  hungerNightPerSecond: 0.55,
  warmthNightDrain: 1.35,
  warmthDayGain: 2.0,
  fireWarmthGain: 26,
  shelterHeal: 1.6,
  starveDamage: 2.0,
  freezeDamage: 2.0,
  regenHealth: 1.5,
};

export const COYOTE = {
  radius: 16,
  speed: 168,
  speedPerNight: 9,
  maxSpeed: 225,
  health: 3,
  damage: 9,
  attackCooldown: 1.1,
  lightFear: 265,
  torchFear: 78,
  spawnPerNight: 2,
  maxAlive: 7,
};

export const DEER = {
  radius: 20,
  fleeSpeed: 310,
  grazeSpeed: 22,
  alertRadius: 270,
  sneakRadius: 115,
  health: 1,
  count: 5,
  trackEvery: 0.45,
  trackLife: 30,
};

export const FIRE = {
  lightRadius: 270,
  torchRadius: 150,
  cookRange: 110,
  shelterRadius: 100,
};

export const CRAFT = {
  campfire: { wood: 4, stone: 2 },
  bow: { wood: 3, fiber: 2 },
  arrows: { wood: 1, stone: 1 },
  torch: { wood: 2, fiber: 1 },
  leanto: { wood: 6, fiber: 3 },
  cook: { meat: 1 },
};

export const FOOD = { fruitHunger: 16, mealHunger: 52, venisonHunger: 24 };

export const SCORE = { gather: 5, craft: 25, deer: 60, coyote: 40, night: 150, meal: 10 };

export const PALETTE = {
  backdrop: '#1a2a3a',
  skyDay: '#7fb2e0',
  skyDusk: '#e8a06a',
  skyNight: '#0e1626',
  sunDay: '#ffe6bf',
  grassDry: '#b9a75e',
  grassGreen: '#7d8f4a',
  dirt: '#a97e56',
  dirtDark: '#7d5c3e',
  sage: '#6f7d5e',
  mesquite: '#5d6b34',
  bark: '#4a3626',
  rock: '#8d8578',
  hunterShirt: '#5d7058',
  hunterPants: '#3a3f4a',
  hunterHat: '#6b4a2a',
  deerCoat: '#a97e4e',
  deerBelly: '#d9c39a',
  antler: '#7d6242',
  coyote: '#8a7a63',
  coyoteEye: '#ff5a4e',
  fire: '#ff9a3c',
  fireCore: '#ffd76a',
  ember: '#ff6a2a',
  hudPanel: 'rgba(12, 10, 6, 0.72)',
  hudBorder: 'rgba(255, 230, 180, 0.28)',
  text: '#f5ead2',
  muted: '#c9b896',
  gold: '#ffd76a',
  danger: '#ff5a4e',
  good: '#7be3a8',
};

export const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/** Screen names (shared by render, main and shots; kept here so the sim is testable in Node). */
export const SCREEN_TITLE = 'title';
export const SCREEN_PLAY = 'play';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_OVER = 'over';
export const SCREEN_WIN = 'win';

/** Where the best result is kept between visits (this browser only). */
export const BEST_KEY = 'wildwest.best';

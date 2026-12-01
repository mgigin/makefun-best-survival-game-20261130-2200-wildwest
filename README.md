[![make.fun](https://make.fun/badge/best-survival-game-20261130-2200.svg)](https://make.fun/bounty/best-survival-game-20261130-2200)
[![rank](https://make.fun/badge/best-survival-game-20261130-2200/mgigin/makefun-best-survival-game-20261130-2200-wildwest/rank.svg)](https://make.fun/bounty/best-survival-game-20261130-2200)
[![reward](https://make.fun/badge/best-survival-game-20261130-2200/mgigin/makefun-best-survival-game-20261130-2200-wildwest/reward.svg)](https://make.fun/bounty/best-survival-game-20261130-2200)

# Wild West Hunt — Survive the Prairie Night

A complete, original 3D survival hunt that plays offline in a desktop browser
from its own files (Three.js vendored beside it, no network). You are a hunter
on the open prairie: track deer through tall grass, draw your bow and take the
shot, cook the venison at your campfire, and survive five nights while coyotes
circle in the dark. Survive all five nights and the rescue rider comes at dawn
— then keep going, if you can.

Entry for the [make.fun bounty "Make the best survival game"](https://make.fun/bounty/best-survival-game-20261130-2200).

## Play

Open `game/index.html` in desktop Chrome (or serve the `game/` folder with any
static server — `node serve.ts`, then http://localhost:8080), and play with
keyboard and mouse:

- **Move** — WASD or arrow keys. The camera follows you across the prairie.
- **Sneak** — hold **Shift** (or C) to move slow and quiet; deer hear running
  from far away and only notice a sneaking hunter up close.
- **Gather** — hold **E** next to a mesquite (wood), a rock (stone), a prickly
  pear (fruit) or a yucca (fiber). Resources regrow. Hold **E** on a carcass
  to harvest venison and hide.
- **Hunt** — hold **Space** (or the mouse button) to draw your bow, aim with
  the mouse, and release to loose the arrow. Arrows drop over distance; a
  full draw flies furthest. Deer graze, go alert, then flee — follow their
  tracks.
- **Craft** — **1** campfire (wood + stone), **2** bow (wood + fiber),
  **3** arrows ×3 (wood + stone), **4** torch (wood + fiber),
  **5** lean-to (wood + fiber), **6** cook venison (1 venison, at a campfire).
- **Eat** — **Q** eats a cooked meal, raw venison, or fruit.
- **Pause** — **P** or Esc. **M** mutes.

## Survival

- **Health, hunger, warmth** — three bars at the top left. Hunger falls all
  day and faster at night; warmth falls at night unless you stand by a fire or
  in a lean-to. Starving or freezing drains health; being fed, warm and
  sheltered slowly restores it.
- **Day and night** — the clock at the top shows the day and the light. Days
  are for tracking deer and gathering; at dusk the coyotes come. Firelight is
  the only safe ground after dark.
- **Win or lose** — survive all five nights to win; the game then continues in
  endless mode with faster coyotes. Lose all your health and the prairie takes
  you.

## Screenshots

`shots.json` stages four scenes from the real game (`?shot=`): the cover
(over-the-shoulder, bow drawn on a buck), stalking through tall grass, the
camp at night (carcass by the campfire), and the victory dawn after the fifth
night. Capture them with `node tools/shoot.mjs` (see `tools/`).

## Layout

- `game/` — the game itself: `index.html` plus `src/` (one clear job per
  file: `config`, `world`, `render`, `input`, `shots`, `audio`, `random`,
  `main`) and `vendor/` (Three.js, pinned 0.160.0, offline).
- `main.ts` — the hand-in program: copies `game/` and `screenshots/` to the
  output and writes `dossier.json` with the vendored make.fun library.
- `vendor/makefun-game.ts` — the kit's vendored dossier library (unchanged).
- `screenshots/` — the four staged screenshots; the first by name is the cover.
- `tools/` — the headless-Chrome screenshot tool and the simulation check.

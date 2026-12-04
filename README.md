# Three at the Table

Three quick board games for three players round one tablet: **Chinese Checkers**, **Penguin Tile Grab** and **Hex Reversi**. Each player gets a colour and their own edge of the screen.

The rules run in WebAssembly (compiled from one C file) and the boards are drawn with WebGPU. The menu, score panels and dialogs are ordinary HTML. The whole game ships as a single `index.html` with the wasm module embedded, plus a manifest, a service worker and icons so it can be installed and played offline.

## Layout

| Path | What it is |
| --- | --- |
| `src/game.c` | Rules for all three games and the draw list the renderer consumes |
| `src/page.html` | Page markup: menu, play screen, dialogs |
| `src/style.css` | All styles, including the seat layouts |
| `src/app.js` | Wasm loading, WebGPU renderer, input, undo, saving, screen flow |
| `src/shader.wgsl` | The one shader: instanced quads shaped by signed distance functions |
| `src/pwa/head.html`, `src/pwa/install.js` | Install extras added to the site build only |
| `tools/embed.py` | Assembles the page from `src/` and the compiled wasm |
| `tools/icons.mjs` | Regenerates `icons/` from one SVG mark |
| `test/rules.mjs` | Plays full games against the wasm module and checks every move with a second implementation |
| `test/play.mjs`, `test/pwa.mjs` | Browser tests: play by tapping, then check install and offline behaviour |
| `index.html` | **Generated.** The installable site. Do not edit by hand |
| `manifest.webmanifest`, `sw.js`, `icons/`, `.nojekyll` | The rest of the site, edited directly |

The site is the repository root, so `index.html`, `manifest.webmanifest`, `sw.js` and `icons/` stay at the top level.

## Build

Needs clang with the wasm32 target and `wasm-ld` (the `lld` package on most systems), Node 18 or later, and Python 3.

```sh
./build.sh
```

This compiles `src/game.c` to `build/game.wasm`, runs the rule tests, and writes:

- `index.html`: the installable site. Commit it along with the source change that produced it.
- `build/three-at-the-table.html`: the same game as one plain file with no manifest or service worker, for hosting anywhere.

To try it locally:

```sh
npm run serve        # then open http://localhost:8080
```

## Test

```sh
npm test             # rules only, no browser needed
npm install          # once, for the browser tests
npm run test:browser
```

The browser tests run headless Chromium with software WebGPU. Use `npx playwright install chromium` to get a browser, or point `CHROME` at an installed one:

```sh
CHROME=/usr/bin/google-chrome npm run test:browser
```

`test/play.mjs` saves screenshots to `test/shots/`. Headless Chromium cannot composite a WebGPU canvas into a screenshot, so the test renders the same draw list into an offscreen texture and reads it back.

## How it fits together

### The wasm module

`src/game.c` is freestanding C with no imports. All game state lives in one `State` struct, which is what makes undo and saving cheap: JavaScript copies those bytes out before a move and back in to undo.

| Export | Purpose |
| --- | --- |
| `init(game, seed)` | Start game 0 (Chinese Checkers), 1 (Penguin Tile Grab) or 2 (Hex Reversi) |
| `pick(x, y)` | Board coordinates to cell index, or -1 |
| `tap(cell)` | The only input. Returns 0 (ignored), 1 (selection changed) or 2 (move made) |
| `build(t, pulse, intro)` | Fill the draw list; returns the instance count |
| `inst_ptr()` | Pointer to the draw list |
| `state_ptr()`, `state_size()`, `restored()` | Snapshot and restore for undo, resume and hot reload |
| `turn()`, `phase()`, `sel()`, `score(p)`, `aux(p)`, `alive(p)`, `placed(p)`, `winner_mask()`, `skipped()`, `move_no()`, `path_len()` | What the score panels read |
| `half_w()`, `half_h()` | Board extent, used to fit the board to the canvas |
| `cx_ptr()`, `cy_ptr()`, `owner_ptr()`, `value_ptr()`, `flag_ptr()`, `zone_ptr()` | Raw arrays, used by the tests |

`phase()` is 0 for the penguin placement round, 1 for play and 2 when the game is over.

### The draw list

`build()` writes 8 floats per instance: `x, y, size, shape, colour index, alpha, p1, p2`. Positions are in board units, where neighbouring cells are 1 apart. Instances are drawn in order with alpha blending.

Shapes: 0 disc, 1 ring (`p1` is the thickness), 2 hexagon, 3 hexagon outline, 4 playing piece, 5 hole, 6 tile. The fragment shader in `src/shader.wgsl` switches on the shape.

Colour indices map to the `PAL` array in `src/app.js`: 0 to 2 are the players, then hole, unused, bone, ice, ink, cell, cell line and water line.

The three animation inputs are the progress of the last move (0 to 1), a pulse for legal-move rings (0 to 1) and the deal-in at the start of a game (0 to 1). With reduced motion on, JavaScript passes 1 for all three.

### The page

`src/app.js` loads the wasm from an embedded base64 string, sets up one WebGPU pipeline, and on each frame uploads the draw list and issues one instanced draw call. A tap is converted to board coordinates, passed through `pick()` and `tap()`, and the score panels are refreshed from the getters.

Seating is CSS only (`.table.round` and `.table.row` in `src/style.css`). Side panels use `writing-mode: vertical-rl` so they read from their own edge.

## Rules as implemented

**Chinese Checkers.** 121 holes, 10 pegs each on alternate points of the star. Step to a neighbouring hole or chain hops over single pegs. A peg may hop through other players' points but cannot stop in them, so a goal cannot be blocked. First player with all 10 pegs in the opposite point wins.

**Penguin Tile Grab.** 60 tiles: 30 worth 1 point, 20 worth 2 and 10 worth 3, shuffled. Players place 3 penguins each on 1-point tiles, then slide in straight lines and keep the tile they left. A player with no slide left lifts their penguins and keeps the tiles under them. Most points wins, then most tiles.

**Hex Reversi.** 61 cells, six starting pieces round the centre. A placement must trap a straight line of other players' pieces against one of your own, in any of six directions. Players with no placement are skipped. Most pieces wins.

## Adding a game

1. In `src/game.c`, write `xx_setup` (cell positions, neighbour table, board extent), `xx_init`, `xx_tap` and `xx_build`, and add them to `init`, `tap` and `build`.
2. In `src/app.js`, add an entry to `GAMES` with its name and rules text, and extend `hud()` with its score unit and status lines.
3. In `src/page.html`, add a card to the game picker.
4. In `test/rules.mjs`, add an independent check of the rules that plays full games.

A board with more than 128 cells needs `MAXC` raised, and more than 1024 instances needs `MAXI` raised in `game.c` along with the instance buffer size in `app.js`.

## Releasing

Run `./build.sh` and commit `index.html` with the change. The service worker checks the network for the page on each launch, so a new `index.html` appears the next time the app opens online. If you change icons or the manifest, raise the cache version at the top of `sw.js`.

## Installing on a tablet

Installing and offline play need HTTPS (or localhost). Any static host works; all paths are relative.

- **Android, Chrome:** open the address and tap "Install app" on the menu screen, or use the browser menu.
- **iPad, Safari:** open the address, tap Share, then Add to Home Screen.

Installing is optional. The same address keeps working as a web page.

## Browser support

The boards need WebGPU. If the browser does not offer it, the menu says so and the Start button is disabled; there is no fallback renderer.

The two display fonts load from Google Fonts and are cached by the service worker on the first online visit. Until then the game uses the device's own fonts.

## Ideas

- Computer players, so one or two people can play.
- Draw the score panels and menu text in WebGPU too.
- Bundle the fonts so the first offline launch looks right.
- A build and test workflow in GitHub Actions.
- Sound and haptics on moves.

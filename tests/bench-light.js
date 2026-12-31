/* bench-light.js — measures computeLightMap under realistic conditions.
 * Loads the same game files the smoke test does, builds a real world,
 * and times the light map for a walking player. Usage:
 *   node tests/bench-light.js          → timing
 *   node tests/bench-light.js --phase  → per-phase breakdown (instrumented copy)
 */
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");

/* Minimal stubs — lighting.js is pure logic, no DOM needed. */
global.window = { addEventListener: () => {} };
global.document = { getElementById: () => null, createElement: () => ({}) };

const files = ["config.js", "blocks.js", "items.js", "worldgen.js", "world.js", "lighting.js"];
const src = files.map((f) => fs.readFileSync(path.join(root, "js", f), "utf8")).join("\n");

const driver = `
const world = new World(WORLD_W, WORLD_H);
world.generate(12345);

// Realistic view rect: 800x600 canvas, TILE=24 → ~33x25 tiles, plus LIGHT_RANGE 14.
const TILE = CONFIG.TILE;
const vw = 800 / TILE, vh = 600 / TILE;

function bench(n, label) {
  // Player walks along the surface; dayT drifts (throttled recomputes ~10/s
  // but the cache key changes while walking, so every call is a real recompute).
  let total = 0, tiles = 0;
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < n; i++) {
    const px = 20 + i * 3;                    // walk 3 tiles per recompute
    const py = surfaceY(world, px);
    const dayT = (i * 0.011) % 1;             // sun slowly changes
    const map = computeLightMap(world, px, py,
      px - vw / 2, py - vh / 2, px + vw / 2 + 2, py + vh / 2 + 2, dayT);
    tiles += map.size;
    total += map.size;
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log(label + ": " + ms.toFixed(1) + " ms for " + n + " recomputes (" +
    (ms / n).toFixed(2) + " ms each), avg " + Math.round(total / n) + " lit tiles");
  return ms / n;
}

function surfaceY(world, x) {
  for (let y = 0; y < world.h; y++) if (world.get(x, y) !== BLOCKS_IDS.AIR) return y - 1;
  return world.h - 1;
}

// Warm up (JIT) then measure.
bench(50, "warmup");
const per = bench(200, "measured");
console.log("Budget check: lighting runs ~10x/s → " + (per * 10).toFixed(1) + " ms/s of CPU");
`;

eval(src + driver);
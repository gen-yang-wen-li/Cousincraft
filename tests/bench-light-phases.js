/* phase-breakdown: copy of computeLightMap with per-phase timers.
 * Accumulates with performance.now(); reports averages honestly. */
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
global.window = { addEventListener: () => {} };
global.document = { getElementById: () => null, createElement: () => ({}) };
const files = ["config.js", "blocks.js", "items.js", "worldgen.js", "world.js", "lighting.js"];
const src = files.map((f) => fs.readFileSync(path.join(root, "js", f), "utf8")).join("\n");

const driver = `
const world = new World(WORLD_W, WORLD_H);
world.generate(12345);
const TILE = CONFIG.TILE, vw = 800 / TILE, vh = 600 / TILE;

function phased(world, centerX, centerY, minX, minY, maxX, maxY, dayT, acc) {
  const range = CONFIG.LIGHT_RANGE;
  const x0 = Math.max(0, Math.floor(Math.min(minX, centerX - range)));
  const x1 = Math.min(world.w - 1, Math.ceil(Math.max(maxX, centerX + range)));
  const y0 = Math.max(0, Math.floor(Math.min(minY, centerY - range)));
  const y1 = Math.min(world.h - 1, Math.ceil(Math.max(maxY, centerY + range)));
  const key = (x, y) => x + "," + y;
  const best = new Map();
  const buckets = [];
  for (let b = 0; b < LIGHT_BUCKETS; b++) buckets.push([]);
  const push = (x, y, l) => { buckets[Math.min(LIGHT_BUCKETS-1, Math.floor(l*LIGHT_BUCKETS))].push({x,y,l}); };
  const seed = (x, y, l) => {
    if (l > CONFIG.LIGHT_MIN && l > (best.get(key(x,y)) ?? 0)) { best.set(key(x,y), l); push(x,y,l); }
  };

  let t = performance.now();
  const sun = sunlightPower(dayT);
  for (let x = x0; x <= x1; x++) {
    const last = Math.min(y1, sunStopRow(world, x) + 1);
    for (let y = 0; y <= last; y++) seed(x, y, sun);
  }
  acc.sun += performance.now() - t;

  t = performance.now();
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++)
    if ((blockDef(world.get(x,y)).light || 0) > 0) seed(x, y, 1);
  acc.torch += performance.now() - t;

  t = performance.now();
  for (let b = LIGHT_BUCKETS - 1; b >= 0; b--) {
    while (buckets[b].length > 0) {
      const cur = buckets[b].pop();
      if ((best.get(key(cur.x,cur.y)) ?? 0) > cur.l) continue;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (dx===0&&dy===0) continue;
        const nx = cur.x+dx, ny = cur.y+dy;
        if (nx<x0||nx>x1||ny<y0||ny>y1) continue;
        seed(nx, ny, cur.l - lightStepCost(world.get(nx,ny)));
      }
    }
  }
  acc.flood += performance.now() - t;

  t = performance.now();
  const map = new Map();
  for (const [k, l] of best) {
    const parts = k.split(",");
    if (l < sun && hasLineOfSight(world, centerX, centerY, Number(parts[0]), Number(parts[1]))) {
      acc.losHits++; map.set(k, sun);
    } else map.set(k, l);
  }
  acc.los += performance.now() - t;
  acc.tiles += best.size;
  return map;
}

function surfaceY(world, x) {
  for (let y = 0; y < world.h; y++) if (world.get(x, y) !== BLOCKS_IDS.AIR) return y - 1;
  return world.h - 1;
}

const acc = { sun:0, torch:0, flood:0, los:0, losHits:0, tiles:0 };
const N = 200;
// warmup
for (let i = 0; i < 30; i++) {
  const px = 20 + i * 3, py = surfaceY(world, px);
  phased(world, px, py, px-vw/2, py-vh/2, px+vw/2+2, py+vh/2+2, (i*0.011)%1, {sun:0,torch:0,flood:0,los:0,losHits:0,tiles:0});
}
const t0 = performance.now();
for (let i = 0; i < N; i++) {
  const px = 20 + i * 3, py = surfaceY(world, px);
  phased(world, px, py, px-vw/2, py-vh/2, px+vw/2+2, py+vh/2+2, (i*0.011)%1, acc);
}
const total = performance.now() - t0;
console.log("per recompute (avg over " + N + "):  total " + (total/N).toFixed(2) + " ms");
console.log("  sun seed:   " + (acc.sun/N).toFixed(2) + " ms");
console.log("  torch scan: " + (acc.torch/N).toFixed(2) + " ms");
console.log("  flood fill: " + (acc.flood/N).toFixed(2) + " ms");
console.log("  LOS pass:   " + (acc.los/N).toFixed(2) + " ms  (" + Math.round(acc.losHits/N) + " tiles LOS-boosted)");
console.log("  tiles in best map: " + Math.round(acc.tiles/N));
`;
eval(src + driver);
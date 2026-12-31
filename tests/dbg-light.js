const fs = require("fs");
const path = require("path");
global.window = { addEventListener: () => {} };
global.document = { getElementById: () => null, createElement: () => ({}) };
const files = ["config.js", "blocks.js", "items.js", "worldgen.js", "world.js", "lighting.js"];
const src = files.map((f) => fs.readFileSync(path.join(__dirname, "..", "js", f), "utf8")).join("\n");

const driver = `
const world = new World(WORLD_W, WORLD_H);
world.generate(12345);
for (const x of [20, 23, 26, 29, 50]) {
  let surf = -1;
  for (let y = 0; y < world.h; y++) if (world.get(x, y) !== BLOCKS_IDS.AIR) { surf = y; break; }
  console.log("x=" + x + " surface y=" + surf + " block=" + world.get(x, surf));
}
function surfaceY(world, x) {
  for (let y = 0; y < world.h; y++) if (world.get(x, y) !== BLOCKS_IDS.AIR) return y - 1;
  return world.h - 1;
}
const px = 26, py = surfaceY(world, px);
console.log("player at", px, py, "block below:", world.get(px, py + 1));
const m = computeLightMap(world, px, py, px - 16, py - 12, px + 18, py + 14, 0.5);
console.log("map size", m.size);
let bright = 0;
for (const v of m.values()) if (v > 0.5) bright++;
console.log("tiles >0.5 bright:", bright);
// sample values around the player
for (let dy = -2; dy <= 3; dy++) {
  let row = "";
  for (let dx = -4; dx <= 4; dx++) row += " " + (m.get((px+dx)+","+(py+dy)) ?? "·").toFixed ? "" : "";
  console.log("row y=" + (py+dy));
}
`;
eval(src + driver);
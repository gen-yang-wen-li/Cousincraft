/* ---------------- lighting ----------------
 * The world is DARK until light reaches it. Three kinds of light:
 *   1. SUNLIGHT — every tile with open sky above it gets sun strength.
 *      At night the sun is weak (moonlight), so its reach shrinks and
 *      the surface goes dark. Torches and caves stay lit.
 *   2. LIGHT BLOCKS — anything with light: 1 in blocks.js (the TORCH)
 *      seeds full brightness around itself.
 *   3. YOU — light also starts at the player, and tiles with a clear
 *      line of sight to the player glow at FULL brightness again.
 * Light spreads tile by tile and every step dims it (solid blocks
 * swallow light much faster than air), so sealed floors and house
 * interiors stay hidden until you're close or holding a torch.
 *
 * Pure logic, no DOM — the smoke test hammers it directly. */

const LIGHT_BUCKETS = 64;   // brightness quantization for the flood fill

/* Sunlight column cache: "where does the sky stop in column x?".
 * Terrain barely changes, so we compute each column ONCE and only
 * throw the cache away when the world has new edits. Without this the
 * sun raycast alone costs ~10,000 tile reads per frame — lag! */
const _sunCache = { edits: -1, depth: new Map() };

function sunStopRow(world, x) {
  const editCount = world.edits ? world.edits.length : 0;
  if (_sunCache.edits !== editCount) {
    _sunCache.edits = editCount;
    _sunCache.depth.clear();
  }
  let row = _sunCache.depth.get(x);
  if (row === undefined) {
    row = -1;                            // -1 = last fully-open column
    for (let y = 0; y < world.h; y++) {
      if (world.get(x, y) !== BLOCKS_IDS.AIR) break;
      row = y;
    }
    _sunCache.depth.set(x, row);
  }
  return row;                            // last AIR row; solid starts at row+1
}

/* How much brightness one tile of travel costs. Air lets light flow
 * easily; solid blocks eat it. */
function lightStepCost(id) {
  return id === BLOCKS_IDS.AIR ? CONFIG.LIGHT_STEP_AIR : CONFIG.LIGHT_STEP_SOLID;
}

/* Sun strength for this moment of the day. Same sun curve the sky
 * uses (renderer.js): dayT 0.25 = noon (sun = 1), 0.75 = midnight
 * (sun = -1). Mapped to 0..1 with a floor of moonlight. */
function sunlightPower(dayT) {
  const sun = Math.cos(((dayT || 0) - 0.25) * Math.PI * 2);
  return Math.max(CONFIG.LIGHT_NIGHT_SUN, (sun + 1) / 2);
}

/* Straight line of sight from tile (x0,y0) to (x1,y1)? Every tile the
 * ray passes through must be AIR — the target itself may be solid,
 * because you can SEE the face of a wall. */
function hasLineOfSight(world, x0, y0, x1, y1) {
  const dx = x1 - x0, dy = y1 - y0;
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  if (steps === 0) return true;
  for (let i = 1; i < steps; i++) {
    const tx = Math.round(x0 + (dx * i) / steps);
    const ty = Math.round(y0 + (dy * i) / steps);
    if (tx === x0 && ty === y0) continue;
    if (world.get(tx, ty) !== BLOCKS_IDS.AIR) return false;
  }
  return true;
}

/* Flood light from ALL sources (sun, light blocks, the player) through
 * every tile inside CONFIG.LIGHT_RANGE, then give line-of-sight tiles
 * full brightness back. Only the visible rectangle (minX..maxX,
 * minY..maxY) is computed — that keeps it cheap enough per frame.
 * Returns Map("x,y" → brightness 0..1); tiles NOT in the map are
 * pitch black. */
function computeLightMap(world, centerX, centerY, minX, minY, maxX, maxY, dayT) {
  const range = CONFIG.LIGHT_RANGE;
  const x0 = Math.max(0, Math.floor(Math.min(minX, centerX - range)));
  const x1 = Math.min(world.w - 1, Math.ceil(Math.max(maxX, centerX + range)));
  const y0 = Math.max(0, Math.floor(Math.min(minY, centerY - range)));
  const y1 = Math.min(world.h - 1, Math.ceil(Math.max(maxY, centerY + range)));

  const key = (x, y) => x + "," + y;
  const best = new Map();          // "x,y" → brightest brightness found
  const buckets = [];              // brightness buckets, brightest first
  for (let b = 0; b < LIGHT_BUCKETS; b++) buckets.push([]);
  const push = (x, y, l) => {
    buckets[Math.min(LIGHT_BUCKETS - 1, Math.floor(l * LIGHT_BUCKETS))].push({ x, y, l });
  };
  const seed = (x, y, l) => {
    if (l > CONFIG.LIGHT_MIN && l > (best.get(key(x, y)) ?? 0)) {
      best.set(key(x, y), l);
      push(x, y, l);
    }
  };

  // --- 1) sunlight: every tile with open sky above it gets the sun's
  //        strength (weaker at night). The first solid tile catches the
  //        sun on its face too. Column depths are CACHED (see above). ---
  const sun = sunlightPower(dayT);
  for (let x = x0; x <= x1; x++) {
    // sunStopRow = last air row; +1 = the first solid tile, whose FACE
    // catches the sun too (that's why grass tops glow).
    const last = Math.min(y1, sunStopRow(world, x) + 1);
    for (let y = 0; y <= last; y++) seed(x, y, sun);
  }

  // --- 2) light blocks (torches!): each one seeds full brightness ---
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if ((blockDef(world.get(x, y)).light || 0) > 0) seed(x, y, 1);
    }
  }

  // --- 3) you: the player is a light source too ---
  seed(centerX, centerY, 1);

  // --- flood fill, always expanding from the brightest tile ---
  for (let b = LIGHT_BUCKETS - 1; b >= 0; b--) {
    while (buckets[b].length > 0) {
      const cur = buckets[b].pop();
      if ((best.get(key(cur.x, cur.y)) ?? 0) > cur.l) continue;  // stale entry
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cur.x + dx, ny = cur.y + dy;
          if (nx < x0 || nx > x1 || ny < y0 || ny > y1) continue;
          seed(nx, ny, cur.l - lightStepCost(world.get(nx, ny)));
        }
      }
    }
  }

  // --- line of sight brightens tiles up to the sunlight level ---
  // (At noon that's FULL brightness; at night the sun is weak, so your
  // seeing-reach shrinks with it — that's what makes night dark.)
  const map = new Map();
  for (const [k, l] of best) {
    const parts = k.split(",");
    if (l < sun && hasLineOfSight(world, centerX, centerY, Number(parts[0]), Number(parts[1]))) {
      map.set(k, sun);
    } else {
      map.set(k, l);
    }
  }
  return map;
}
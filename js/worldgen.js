/* ============================================================
 * worldgen.js — turns a number (the seed) into a whole world.
 *
 * The same seed ALWAYS makes the same world on every player's
 * machine. That's how multiplayer works without a server:
 * the host only shares the seed (+ any changes players made),
 * and everyone's computer builds an identical world.
 * ============================================================ */

/* Deterministic "random" number from integer coordinates.
 * Same inputs → same output, on any computer. Returns 0..1. */
function hash2i(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/* Smooth interpolation: 0 → 0, 1 → 1, gentle in the middle */
function smoothstep(t) { return t * t * (3 - 2 * t); }
function lerp(a, b, t) { return a + (b - a) * t; }

/* 1D noise along x (used for the landscape height) */
function noise1(x, seed) {
  const xi = Math.floor(x), f = x - xi;
  return lerp(hash2i(xi, 0, seed), hash2i(xi + 1, 0, seed), smoothstep(f));
}

/* 2D noise (used for caves) */
function noise2(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = smoothstep(x - xi), fy = smoothstep(y - yi);
  const a = hash2i(xi, yi, seed),     b = hash2i(xi + 1, yi, seed);
  const c = hash2i(xi, yi + 1, seed), d = hash2i(xi + 1, yi + 1, seed);
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
}

/* Fill world.data with terrain. Deterministic: same seed → same world. */
function worldGen(world, seed) {
  const { w, h, data } = world;
  const A = BLOCKS_IDS.AIR, G = BLOCKS_IDS.GRASS, D = BLOCKS_IDS.DIRT,
        S = BLOCKS_IDS.STONE, SAND = BLOCKS_IDS.SAND, WOOD = BLOCKS_IDS.WOOD,
        LEAVES = BLOCKS_IDS.LEAVES, COAL = BLOCKS_IDS.COAL, IRON = BLOCKS_IDS.IRON,
        BED = BLOCKS_IDS.BEDROCK;

  /* 1) Landscape height per column (two noise "octaves") */
  const heights = new Array(w);
  for (let x = 0; x < w; x++) {
    const base = h * 0.30;
    const n = (noise1(x * 0.015, seed) - 0.5) * 44
            + (noise1(x * 0.06, seed + 7) - 0.5) * 12;
    heights[x] = Math.max(10, Math.min(h - 40, Math.round(base + n)));
  }

  /* 2) Layer stack: grass on top, dirt below, then stone, bedrock floor */
  for (let x = 0; x < w; x++) {
    const top = heights[x];
    for (let y = 0; y < h; y++) {
      let id = A;
      if (y === top) id = G;
      else if (y > top && y <= top + 5) id = D;
      else if (y > top + 5) id = S;
      if (y >= h - 2) id = BED;                       // bottom 2 rows
      else if (y === h - 3 && hash2i(x, y, seed + 42) < 0.5) id = BED;
      data[y * w + x] = id;
    }
  }

  /* 3) Sand deserts (a few random surface patches) */
  for (let x = 0; x < w; x++) {
    if (hash2i(x, 999, seed + 777) < 0.06) {
      for (let d = 0; d < 4; d++) {
        const y = heights[x] + d;
        if (data[y * w + x] === G || data[y * w + x] === D) data[y * w + x] = SAND;
      }
    }
  }

  /* 4) Caves — carve air where the cave noise is high */
  for (let x = 0; x < w; x++) {
    for (let y = heights[x] + 4; y < h - 3; y++) {
      const n = (noise2(x * 0.07, y * 0.07, seed + 31)
               + noise2(x * 0.16, y * 0.16, seed + 97)) / 2;
      if (n > 0.62) data[y * w + x] = A;
    }
  }

  /* 5) Ore veins sprinkled inside stone */
  for (let x = 0; x < w; x++) {
    for (let y = heights[x] + 8; y < h - 3; y++) {
      if (data[y * w + x] !== S) continue;
      const r = hash2i(x, y, seed + 555);
      if (r < 0.018) data[y * w + x] = COAL;
      else if (r < 0.030 && y > heights[x] + 25) data[y * w + x] = IRON;
    }
  }

  /* 6) Trees on grass, kept a few tiles apart */
  let lastTree = -10;
  for (let x = 3; x < w - 3; x++) {
    const top = heights[x];
    if (data[top * w + x] !== G) continue;
    if (hash2i(x, 0, seed + 999) > 0.10) continue;
    if (x - lastTree < 4) continue;
    lastTree = x;

    const trunkH = 4 + Math.floor(hash2i(x, 1, seed + 123) * 3); // 4..6
    for (let i = 1; i <= trunkH; i++) data[(top - i) * w + x] = WOOD;

    /* leafy blob around the top */
    const cy = top - trunkH;
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 1; dy++) {
        const lx = x + dx, ly = cy + dy;
        if (lx < 0 || lx >= w || ly < 0) continue;
        if (Math.abs(dx) === 2 && Math.abs(dy) >= 1) continue;  // round the corners
        if (data[ly * w + lx] === A) data[ly * w + lx] = LEAVES;
      }
    }
  }
}

/* ============================================================
 * world.js — stores the tile map and remembers every change.
 *
 * The host keeps a list of "edits" (blocks broken/placed).
 * When a new player joins, the host sends the seed + the edit
 * list, so the newcomer's world matches the host's exactly.
 * ============================================================ */

class World {
  // No arguments = the big overworld. Domains pass their own size
  // (CONFIG.DOMAIN_W × CONFIG.DOMAIN_H) to make a little pocket world.
  constructor(w, h) {
    this.w = w || CONFIG.WORLD_W;
    this.h = h || CONFIG.WORLD_H;
    this.data = new Uint8Array(this.w * this.h);
    this.edits = [];   // [{x, y, id}, ...] — every change made in this session
    this.seed = 0;
  }

  /* Read a block id. Off-world: air above/left/right, bedrock below. */
  get(x, y) {
    if (y >= this.h) return BLOCKS_IDS.BEDROCK;
    if (x < 0 || x >= this.w || y < 0) return BLOCKS_IDS.AIR;
    return this.data[y * this.w + x];
  }

  /* Change a block. record=true appends it to the edit history (host only). */
  set(x, y, id, record) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.data[y * this.w + x] = id;
    if (record) this.edits.push({ x, y, id });
  }

  /* Build the terrain from a seed (optionally re-applying recorded edits). */
  generate(seed) {
    this.seed = seed;
    this.edits = [];
    worldGen(this, seed);
  }

  /* Apply one remote edit exactly like a local edit (without recording). */
  applyRemoteEdit(e) {
    this.set(e.x, e.y, e.id, false);
  }
}

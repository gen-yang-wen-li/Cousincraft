/* ============================================================
 * blocks.js — the block registry.
 *
 * WANT TO ADD A NEW BLOCK? Just add one line to BLOCKS below
 * (give it the next free id). It automatically becomes minable,
 * droppable and placeable — the hotbar starts empty and you
 * fill it by mining. (Items like tools & food live in items.js.)
 *
 * Fields:
 *   name      - display name
 *   color     - fill color drawn by the renderer (null = air)
 *   shade     - darker variant color for a cheap 2-tone texture
 *   solid     - can players stand on / walk through?
 *   hardness  - seconds to mine (Infinity = unbreakable)
 *   drop      - block id given to the player when mined (null = nothing)
 *   light     - (optional) 1 = this block GLOWS (see lighting.js)
 * ============================================================ */

const BLOCKS = [
  { id: 0,  key: "air",     name: "Air",      color: null,          shade: null,          solid: false, hardness: 0,        drop: null },
  { id: 1,  key: "grass",   name: "Grass",    color: "#4a9c2f",     shade: "#429029",     solid: true,  hardness: 0.35,     drop: 2 },
  { id: 2,  key: "dirt",    name: "Dirt",     color: "#7a5230",     shade: "#6f4a2b",     solid: true,  hardness: 0.3,      drop: 2 },
  { id: 3,  key: "stone",   name: "Stone",    color: "#7d7d7d",     shade: "#737373",     solid: true,  hardness: 0.9,      drop: 3 },
  { id: 4,  key: "wood",    name: "Wood",     color: "#8a5a2b",     shade: "#7f5327",     solid: true,  hardness: 0.5,      drop: 4 },
  { id: 5,  key: "leaves",  name: "Leaves",   color: "#2e7d32",     shade: "#2a742e",     solid: true,  hardness: 0.1,      drop: 5 },
  { id: 6,  key: "coal",    name: "Coal Ore", color: "#3a3a3a",     shade: "#2c2c2c",     solid: true,  hardness: 1.2,      drop: 6 },
  { id: 7,  key: "iron",    name: "Iron Ore", color: "#a0785a",     shade: "#947053",     solid: true,  hardness: 1.5,      drop: 7 },
  { id: 8,  key: "sand",    name: "Sand",     color: "#e0d29b",     shade: "#d6c891",     solid: true,  hardness: 0.3,      drop: 8 },
  { id: 9,  key: "bedrock", name: "Bedrock",  color: "#1a1a1a",     shade: "#141414",     solid: true,  hardness: Infinity, drop: null },
  // TORCH: a light source! solid=false (you walk through it) and
  // light=1 means lighting.js seeds full brightness around it.
  { id: 10, key: "torch",   name: "Torch",    color: "#ffb340",     shade: "#e09020",     solid: false, hardness: 0.1,      drop: 10,     light: 1 },
  { id: 11, key: "tnt",     name: "TNT",      color: "#c0392b",     shade: "#a93226",     solid: true,  hardness: 0.2,      drop: 11 },
  { id: 12, key: "chest",   name: "Chest",    color: "#8a5a2b",     shade: "#6f4518",     solid: true,  hardness: 0.4,      drop: 12 },
  // DOMAIN: a door to a pocket dimension! Stand close and tap "Enter
  // domain" to slip into your own little world to build in. Domain Blocks
  // placed INSIDE a domain open subdomains — up to 3 deep.
  { id: 13, key: "domain",  name: "Domain Block", color: "#8e44ad", shade: "#6c3483",     solid: true,  hardness: 0.3,      drop: 13 },
  // MIRROR: the way BACK out — generated inside every domain where you
  // arrive. Unbreakable (hardness Infinity, no drop) so you can never
  // get trapped without a way home!
  { id: 14, key: "mirror",  name: "Domain Mirror", color: "#48c9b0", shade: "#3ba691",    solid: true,  hardness: Infinity, drop: null },
];

/* Named id lookup so other files never hard-code numbers: BLOCKS_IDS.STONE === 3 */
const BLOCKS_IDS = {};
for (const b of BLOCKS) BLOCKS_IDS[b.key.toUpperCase()] = b.id;

/* Fast helpers */
function blockDef(id)      { return BLOCKS[id] || BLOCKS[0]; }
function blockIsSolid(id)  { return !!(BLOCKS[id] && BLOCKS[id].solid); }
function blockName(id)     { return blockDef(id).name; }

/* ---------------- Activatable blocks (MODULAR) ----------------
 * Some blocks DO things when you press their button — and the button
 * appears right below the block when you're close, so nobody has to
 * hunt for the right tile. Future contraptions (doors, furnaces, signs,
 * levers…) plug in with one entry here:
 *
 *   BLOCK_ACTIONS[blockId] = {
 *     label:  "Tap to open",        // text shown on the button
 *     range:  CONFIG.REACH,         // how close (tiles) for the button
 *     action: (tx, ty) => { ... },  // runs when the button is tapped
 *   }
 *
 * input.js computes the button rects (Input.blockButtons()) and
 * hit-tests taps; renderer.js draws the exact same rects. Adding a new
 * activatable block = adding one entry to this table. That's it! */
const BLOCK_ACTIONS = {};

BLOCK_ACTIONS[BLOCKS_IDS.CHEST] = {
  label: "Tap to open",
  range: CONFIG.REACH,                          // same reach as mining/placing
  action: (tx, ty) => UI.toggleChest(tx, ty),   // opens / closes the chest panel
};

BLOCK_ACTIONS[BLOCKS_IDS.DOMAIN] = {
  label: "Enter domain",
  range: CONFIG.REACH,
  // main.js swaps the whole scene into this block's pocket dimension.
  // (tx, ty) name the pocket: the same block position always opens the
  // same domain — build in it, break the block, place it again: same world!
  action: (tx, ty) => enterDomain(tx, ty),
};

BLOCK_ACTIONS[BLOCKS_IDS.MIRROR] = {
  label: "Exit domain",
  range: CONFIG.REACH,
  action: () => exitDomain(),                   // back to where you came from
};

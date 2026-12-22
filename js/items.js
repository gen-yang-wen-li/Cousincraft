/* ============================================================
 * items.js — everything that isn't a block: tools, food, loot.
 *
 * Blocks live in blocks.js with ids 0–10 (torch = 10). Items start
 * at id 20 so they can share ONE inventory system.
 *
 * WANT TO ADD A NEW ITEM? Add a line to ITEMS below and (maybe)
 * a recipe to RECIPES. That's it!
 *
 * Fields:
 *   name   - display name
 *   icon   - emoji shown in the hotbar / inventory
 *   kind   - 'tool' | 'sword' | 'food' | 'material'
 *   speed  - (tool) how much faster mining is, e.g. 3 = 3×
 *   dmg    - (tool/sword) damage when you hit a mob
 *   food   - {hunger, hp} restored when eaten
 *   gun    - (gun) {dmg, rate (s between shots), pellets, spread (radians),
 *             speed & life of the bullet (tiles & seconds), ammoKey}
 * ============================================================ */

const ITEMS = [
  { id: 20, key: "wood_pickaxe",  name: "Wooden Pickaxe", icon: "⛏️", kind: "tool", speed: 2, dmg: 8 },
  { id: 21, key: "stone_pickaxe", name: "Stone Pickaxe",  icon: "⛏️", kind: "tool", speed: 3, dmg: 8 },
  { id: 22, key: "iron_pickaxe",  name: "Iron Pickaxe",   icon: "⛏️", kind: "tool", speed: 5, dmg: 10 },
  { id: 23, key: "wood_sword",    name: "Wooden Sword",   icon: "🗡️", kind: "sword", dmg: 18 },
  { id: 24, key: "iron_sword",    name: "Iron Sword",     icon: "🗡️", kind: "sword", dmg: 28 },
  { id: 25, key: "apple",         name: "Apple",          icon: "🍎", kind: "food", food: { hunger: 25, hp: 10 } },
  { id: 26, key: "bandage",       name: "Bandage",        icon: "🩹", kind: "food", food: { hunger: 5,  hp: 40 } },
  { id: 27, key: "goo",           name: "Slime Goo",      icon: "🟢", kind: "material" },
  { id: 28, key: "rotten_flesh",  name: "Rotten Flesh",   icon: "🤢", kind: "food", food: { hunger: -10, hp: 5 } },
  { id: 29, key: "raw_chicken",   name: "Raw Chicken",    icon: "🍗", kind: "food", food: { hunger: 15, hp: 2 } },
  { id: 30, key: "beef",          name: "Beef",           icon: "🥩", kind: "food", food: { hunger: 30, hp: 5 } },
  { id: 31, key: "pistol",        name: "Pistol",         icon: "🔫", kind: "gun",
    gun: { dmg: 12, rate: 0.35, pellets: 1, spread: 0,    speed: 26, life: 1.1, ammoKey: "BULLETS" } },
  { id: 32, key: "shotgun",       name: "Shotgun",        icon: "💥", kind: "gun",
    gun: { dmg: 8,  rate: 0.9,  pellets: 3, spread: 0.24, speed: 22, life: 0.7, ammoKey: "BULLETS" } },
  { id: 33, key: "bullets",       name: "Bullets",        icon: "🟡", kind: "material" },
];

/* Named id lookup: ITEMS_IDS.IRON_SWORD === 14 */
const ITEMS_IDS = {};
for (const it of ITEMS) ITEMS_IDS[it.key.toUpperCase()] = it.id;

const ITEMS_BY_ID = {};
for (const it of ITEMS) ITEMS_BY_ID[it.id] = it;

/* Guns store their ammo by NAME (ammoKey) so the list stays readable —
 * resolve it to an id now that every item has one. */
for (const it of ITEMS) {
  if (it.gun && it.gun.ammoKey) it.gun.ammoId = ITEMS_IDS[it.gun.ammoKey];
}

function itemDef(id) { return ITEMS_BY_ID[id] || null; }

/* One helper for BOTH blocks and items — use this anywhere you need
 * to show "what is this thing?" (name, icon, color). */
function itemOf(id) {
  const it = itemDef(id);
  if (it) return { name: it.name, icon: it.icon, color: null, kind: it.kind };
  const b = blockDef(id);
  return { name: b.name, icon: null, color: b.color, kind: "block" };
}

const BARE_HAND_DAMAGE = 4;   // punching a slime with no weapon
const MAX_STACK = 99;         // max items in one slot

/* ---------------- crafting ---------------- */

const RECIPES = [
  { out: { id: ITEMS_IDS.WOOD_PICKAXE,  count: 1 },
    in:  [{ id: BLOCKS_IDS.WOOD, count: 4 }] },
  { out: { id: ITEMS_IDS.STONE_PICKAXE, count: 1 },
    in:  [{ id: BLOCKS_IDS.STONE, count: 3 }, { id: BLOCKS_IDS.WOOD, count: 2 }] },
  { out: { id: ITEMS_IDS.IRON_PICKAXE,  count: 1 },
    in:  [{ id: BLOCKS_IDS.IRON, count: 3 }, { id: BLOCKS_IDS.WOOD, count: 2 }] },
  { out: { id: ITEMS_IDS.WOOD_SWORD,    count: 1 },
    in:  [{ id: BLOCKS_IDS.WOOD, count: 3 }] },
  { out: { id: ITEMS_IDS.IRON_SWORD,    count: 1 },
    in:  [{ id: BLOCKS_IDS.IRON, count: 2 }, { id: BLOCKS_IDS.WOOD, count: 1 }] },
  { out: { id: ITEMS_IDS.BANDAGE,       count: 1 },
    in:  [{ id: ITEMS_IDS.GOO, count: 2 }] },
  { out: { id: BLOCKS_IDS.TORCH,        count: 2 },
    in:  [{ id: BLOCKS_IDS.COAL, count: 1 }, { id: BLOCKS_IDS.WOOD, count: 1 }] },
  { out: { id: BLOCKS_IDS.TNT,          count: 1 },
    in:  [{ id: BLOCKS_IDS.COAL, count: 2 }, { id: BLOCKS_IDS.WOOD, count: 2 }] },
  { out: { id: BLOCKS_IDS.CHEST,        count: 1 },
    in:  [{ id: BLOCKS_IDS.WOOD, count: 8 }] },
  { out: { id: BLOCKS_IDS.DOMAIN,       count: 1 },
    in:  [{ id: BLOCKS_IDS.IRON, count: 3 }, { id: BLOCKS_IDS.COAL, count: 2 }] },
  { out: { id: ITEMS_IDS.PISTOL,        count: 1 },
    in:  [{ id: BLOCKS_IDS.IRON, count: 3 }, { id: BLOCKS_IDS.WOOD, count: 2 }] },
  { out: { id: ITEMS_IDS.SHOTGUN,       count: 1 },
    in:  [{ id: BLOCKS_IDS.IRON, count: 5 }, { id: BLOCKS_IDS.WOOD, count: 3 }] },
  { out: { id: ITEMS_IDS.BULLETS,       count: 10 },
    in:  [{ id: BLOCKS_IDS.COAL, count: 1 }, { id: BLOCKS_IDS.IRON, count: 1 }] },
];

/* ---------------- inventory helpers ----------------
 * The inventory is an ARRAY of slots: null | {id, count}.
 * All slots start EMPTY — you fill them by mining, looting
 * and crafting, and you can rearrange them in the inventory
 * screen (that's the "put anything in any slot" part).          */

/* How many of `id` do we have across all slots? */
function invCount(inv, id) {
  let n = 0;
  for (const s of inv) if (s && s.id === id) n += s.count;
  return n;
}

/* Add items: top up matching stacks first, then use empty slots.
 * Returns how many DIDN'T fit (inventory full). */
function invAdd(inv, id, count) {
  for (const s of inv) {
    if (count <= 0) return 0;
    if (s && s.id === id && s.count < MAX_STACK) {
      const add = Math.min(count, MAX_STACK - s.count);
      s.count += add;
      count -= add;
    }
  }
  for (let i = 0; i < inv.length && count > 0; i++) {
    if (!inv[i]) {
      const add = Math.min(count, MAX_STACK);
      inv[i] = { id, count: add };
      count -= add;
    }
  }
  return count;
}

/* Take `count` of `id` out. Returns false if we don't have enough. */
function invRemove(inv, id, count) {
  if (invCount(inv, id) < count) return false;
  for (let i = inv.length - 1; i >= 0 && count > 0; i--) {
    const s = inv[i];
    if (s && s.id === id) {
      const take = Math.min(count, s.count);
      s.count -= take;
      count -= take;
      if (s.count <= 0) inv[i] = null;
    }
  }
  return true;
}
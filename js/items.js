/* ============================================================
 * items.js — everything that isn't a block: tools, food, loot.
 *
 * Blocks live in blocks.js with ids 0–9. Items start at id 10
 * so they can share ONE inventory system.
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
 * ============================================================ */

const ITEMS = [
  { id: 10, key: "wood_pickaxe",  name: "Wooden Pickaxe", icon: "⛏️", kind: "tool", speed: 2, dmg: 8 },
  { id: 11, key: "stone_pickaxe", name: "Stone Pickaxe",  icon: "⛏️", kind: "tool", speed: 3, dmg: 8 },
  { id: 12, key: "iron_pickaxe",  name: "Iron Pickaxe",   icon: "⛏️", kind: "tool", speed: 5, dmg: 10 },
  { id: 13, key: "wood_sword",    name: "Wooden Sword",   icon: "🗡️", kind: "sword", dmg: 18 },
  { id: 14, key: "iron_sword",    name: "Iron Sword",     icon: "🗡️", kind: "sword", dmg: 28 },
  { id: 15, key: "apple",         name: "Apple",          icon: "🍎", kind: "food", food: { hunger: 25, hp: 10 } },
  { id: 16, key: "bandage",       name: "Bandage",        icon: "🩹", kind: "food", food: { hunger: 5,  hp: 40 } },
  { id: 17, key: "goo",           name: "Slime Goo",      icon: "🟢", kind: "material" },
  { id: 18, key: "rotten_flesh",  name: "Rotten Flesh",   icon: "🤢", kind: "food", food: { hunger: -10, hp: 5 } },
  { id: 19, key: "raw_chicken",   name: "Raw Chicken",    icon: "🍗", kind: "food", food: { hunger: 15, hp: 2 } },
  { id: 20, key: "beef",          name: "Beef",           icon: "🥩", kind: "food", food: { hunger: 30, hp: 5 } },
];

/* Named id lookup: ITEMS_IDS.IRON_SWORD === 14 */
const ITEMS_IDS = {};
for (const it of ITEMS) ITEMS_IDS[it.key.toUpperCase()] = it.id;

const ITEMS_BY_ID = {};
for (const it of ITEMS) ITEMS_BY_ID[it.id] = it;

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
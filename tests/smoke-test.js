/* ============================================================
 * tests/smoke-test.js — runs the game headlessly in Node!
 *
 * Stubs just enough of the browser (DOM + canvas) to prove the
 * game logic works: world gen, physics, mining, placing, the
 * empty-slot inventory, crafting, food/hunger, mobs & combat.
 * Run it with:   node tests/smoke-test.js
 *
 * NOTE: the whole test (game scripts + driver) is eval'd as ONE
 * script, mimicking a browser page where every <script> tag shares
 * the same global scope.
 * ============================================================ */

const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");

/* ---------- tiny browser stubs ---------- */

function makeCtx() {
  return new Proxy({}, {
    get(t, prop) {
      if (prop === "createLinearGradient") return () => ({ addColorStop() {} });
      if (!(prop in t)) return () => {};
      return t[prop];
    },
    set(t, prop, v) { t[prop] = v; return true; },
  });
}

const elements = {};
function makeEl(id) {
  return {
    id, value: "", textContent: "", innerHTML: "",
    style: {}, children: [],
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {}, appendChild(c) { this.children.push(c); },
    remove() {},
    querySelector: () => makeEl(id + ":child"),
    querySelectorAll: () => [],
    clientWidth: 800, clientHeight: 600, width: 0, height: 0,
    getContext: () => makeCtx(),
  };
}

const loadListeners = [];
global.window = {
  addEventListener: (ev, fn) => { if (ev === "load") loadListeners.push(fn); },
  devicePixelRatio: 1, innerWidth: 800, innerHeight: 600,
};
global.document = {
  getElementById: (id) => elements[id] || (elements[id] = makeEl(id)),
  createElement: (tag) => makeEl("new:" + tag),
};
let rafCb = null;
global.requestAnimationFrame = (cb) => { rafCb = cb; };

/* ---------- game scripts, in index.html load order ---------- */

const files = ["config.js", "blocks.js", "items.js", "worldgen.js", "world.js",
               "player.js", "mobs.js", "lighting.js", "input.js", "renderer.js", "ui.js",
               "net.js", "main.js"];
const gameSrc = files
  .map((f) => fs.readFileSync(path.join(root, "js", f), "utf8"))
  .join("\n");

/* ---------- the test driver (runs inside the same eval scope) ---------- */

const driver = `
let failures = 0;
function check(name, cond) {
  console.log((cond ? "  PASS " : "  FAIL ") + name);
  if (!cond) failures++;
}
let now = 0;
function tick(ms) { now += ms; const cb = rafCb; rafCb = null; if (cb) cb(now); }
function ticks(n) { for (let i = 0; i < n; i++) tick(1000 / 60); }

// Safety shims: only kick in if a UI/Input API is missing (e.g. mid-refactor).
// With the current ui.js & input.js they all switch themselves off.
if (!UI.setHunger) UI.setHunger = () => {};
if (!UI.refreshInventory) UI.refreshInventory = () => {};
if (!UI.toggleInventoryPanel) UI.toggleInventoryPanel = () => {};
if (!UI.toggleCraftPanel) UI.toggleCraftPanel = () => {};
if (!Input.consumeInventory) Input.consumeInventory = () => false;
if (!Input.consumeCraft) Input.consumeCraft = () => false;
if (!Input.consumeEat) Input.consumeEat = () => false;
if (!Input.consumeAttack) Input.consumeAttack = () => false;

// fire window "load" and start a solo game.
// Pin Math.random so the world seed is deterministic → stable tests.
Math.random = () => 0.5;
loadListeners.forEach((fn) => fn());
UI.onSolo("Tester");
check("game started", Game.state === "playing");
check("world generated", Game.world && Game.world.w === CONFIG.WORLD_W);
check("inventory starts EMPTY (9 hotbar + 36 backpack)",
      Game.inventory.length === CONFIG.HOTBAR_SIZE + CONFIG.BACKPACK_SIZE &&
      Game.inventory.every((s) => s === null));
check("hunger is full", Game.hunger === CONFIG.HUNGER_MAX);

ticks(120);   // 2 seconds: fall, land, settle
check("player landed on ground", Game.player.onGround);
check("player inside world", Game.player.x >= 0 && Game.player.y < CONFIG.WORLD_H);

// --- mining: hold the pointer on a solid tile near the player ---
const p = Game.player;
const mtx = Math.floor(p.x) + 2, mty = Math.floor(p.y + p.h);
Input.pointer.sx = (mtx - Game.camera.x) * CONFIG.TILE + 8;
Input.pointer.sy = (mty - Game.camera.y) * CONFIG.TILE + 8;
Input.pointer.down = true;
const beforeId = Game.world.get(mtx, mty);
check("target tile is solid", beforeId !== BLOCKS_IDS.AIR);
ticks(Math.ceil(blockDef(beforeId).hardness * 60) + 5);
check("block was mined", Game.world.get(mtx, mty) === BLOCKS_IDS.AIR);
const drop = blockDef(beforeId).drop;
check("block dropped an item ENTITY (not instant inventory)",
      drop != null && Game.drops.length === 1 && Game.drops[0].itemId === drop &&
      invCount(Game.inventory, drop) === 0);

// --- picking the drop up by walking over it ---
ticks(20);   // let it settle on the ground
const dirtDrop = Game.drops[0];
Game.player.x = dirtDrop.x - 0.1;
Game.player.y = dirtDrop.y - 0.5;
Game.player.vy = 0;
ticks(3);
check("walking over a drop picks it up",
      invCount(Game.inventory, drop) === 1 && Game.drops.length === 0);
Game.player.x -= 2;   // step out of the hole so placing won't hit our own body
Game.player.y -= 1;

// --- placing: right-click an air tile with a slot selected ---
Input.pointer.down = false;
invAdd(Game.inventory, BLOCKS_IDS.DIRT, 2);
Game.selectedIdx = Game.inventory.findIndex((s) => s && s.id === BLOCKS_IDS.DIRT);
const dirtBefore = invCount(Game.inventory, BLOCKS_IDS.DIRT);
Input.pointer.sx = (mtx - Game.camera.x) * CONFIG.TILE + 8;   // refill the hole we mined
Input.pointer.sy = (mty - Game.camera.y) * CONFIG.TILE + 8;
Input._rightClick = true;
ticks(2);
check("block was placed", Game.world.get(mtx, mty) === BLOCKS_IDS.DIRT);
check("placing consumed one from the slot", invCount(Game.inventory, BLOCKS_IDS.DIRT) === dirtBefore - 1);

// --- personal platform blocks: place under yourself while airborne ---
// find a pocket of open air to hover in (search from the spawn column)
let hoverX = Math.floor(Game.spawn.x), hoverY = -1;
for (let y = 10; y < CONFIG.WORLD_H - 10 && hoverY < 0; y++) {
  let clear = true;
  for (let dx = -1; dx <= 1 && clear; dx++)
    for (let dy = -3; dy <= 1 && clear; dy++)
      if (Game.world.get(hoverX + dx, y + dy) !== BLOCKS_IDS.AIR) clear = false;
  if (clear) hoverY = y;
}
check("found open air to test climbing", hoverY > 0);
Game.player.x = hoverX + 0.1;
Game.player.y = hoverY;
Game.player.vy = 0;
Game.player.dead = false;
ticks(2);   // let the camera catch up
const stx = Math.floor(Game.player.x + Game.player.w / 2);
const sty = Math.floor(Game.player.y + Game.player.h * 0.8);  // lower half
invAdd(Game.inventory, BLOCKS_IDS.DIRT, 1);
Game.selectedIdx = Game.inventory.findIndex((s) => s && s.id === BLOCKS_IDS.DIRT);
Input.pointer.sx = (stx - Game.camera.x) * CONFIG.TILE + 8;
Input.pointer.sy = (sty - Game.camera.y) * CONFIG.TILE + 8;
Input._rightClick = true;
ticks(30);
check("platform block created", Game.selfBlocks.has(stx + "," + sty));
check("player lifted onto platform", Game.player.onGround &&
      Math.abs(Game.player.y - (sty - CONFIG.PLAYER_H)) < 0.05);
check("world tile itself unchanged", Game.world.get(stx, sty) === BLOCKS_IDS.AIR);

// --- movement: hold right in the open air pocket (no terrain interference) ---
Game.selfBlocks.clear();          // don't let our ghost platform block us
Game.player.x = hoverX - 1.0;
Game.player.y = hoverY;
Game.player.vy = 0;
const x0 = Game.player.x;
Input._keys.right = true;
ticks(8);
Input._keys.right = false;
check("player moved right", Game.player.x > x0 + 0.3);

// --- fall damage: full HP drop down the air column (no death) ---
Game.player.hp = CONFIG.MAX_HP;
Game.player.dead = false;
Game.player.x = hoverX + 0.1;
Game.player.y = Math.max(1, hoverY - 5);
Game.player.vy = 0;
ticks(250);
check("falling from height hurts", Game.player.hp < CONFIG.MAX_HP && !Game.player.dead);

// --- death + respawn: same fall, but only 1 HP left ---
Game.player.hp = 1;
Game.player.dead = false;
Game.player.x = hoverX + 0.1;
Game.player.y = Math.max(1, hoverY - 5);
Game.player.vy = 0;
ticks(250);
check("fatal fall kills the player", Game.player.dead);
ticks(Math.ceil(CONFIG.RESPAWN_DELAY * 60) + 10);
check("respawned alive", !Game.player.dead && Game.player.hp === CONFIG.MAX_HP);

// --- auto step-up: walk onto a 1-tile ledge without jumping ---
const sx2 = Math.floor(Game.spawn.x);
const gy = Math.floor(Game.player.y + Game.player.h);   // top ground row
// build a guaranteed flat floor + headroom, then add one 1-tile step
for (let x = sx2 - 3; x <= sx2 + 3; x++) {
  Game.world.set(x, gy, BLOCKS_IDS.DIRT, false);             // flat floor
  for (let y = gy - 3; y <= gy - 1; y++)
    Game.world.set(x, y, BLOCKS_IDS.AIR, false);             // headroom
}
Game.world.set(sx2, gy - 1, BLOCKS_IDS.DIRT, false);         // the step
Game.player.x = sx2 - 2.5;
Game.player.y = gy - CONFIG.PLAYER_H;
Game.player.vy = 0;
Game.player.dead = false;
ticks(2);
const gyBefore = Game.player.y;
Input._keys.right = true;
let minY = gyBefore;                                         // watch the climb
for (let i = 0; i < 45; i++) { tick(1000 / 60); minY = Math.min(minY, Game.player.y); }
Input._keys.right = false;
check("walked up the 1-tile step", Game.player.x > sx2 &&
      minY < gyBefore - 0.5);

// --- crafting: wood ×4 → wooden pickaxe, and pickaxes mine faster ---
invAdd(Game.inventory, BLOCKS_IDS.WOOD, 4);
craftRecipe(0);   // wooden pickaxe = 4 wood
check("crafted wooden pickaxe", invCount(Game.inventory, ITEMS_IDS.WOOD_PICKAXE) === 1);
check("crafting consumed the wood", invCount(Game.inventory, BLOCKS_IDS.WOOD) === 0);
Game.selectedIdx = Game.inventory.findIndex((s) => s && s.id === ITEMS_IDS.WOOD_PICKAXE);
check("pickaxe mines stone faster", miningSpeed(BLOCKS_IDS.STONE) === 2);
craftRecipe(2);   // iron pickaxe — we have no iron
check("crafting fails without materials", invCount(Game.inventory, ITEMS_IDS.IRON_PICKAXE) === 0);

// --- food & hunger ---
Game.hunger = 10;
Game.player.hp = 50;
Game.player.dead = false;
invAdd(Game.inventory, ITEMS_IDS.APPLE, 1);
Game.selectedIdx = Game.inventory.findIndex((s) => s && s.id === ITEMS_IDS.APPLE);
eatSelected();
check("eating restores hunger", Game.hunger > 30);
check("eating heals hp", Game.player.hp > 50);
check("the apple was eaten", invCount(Game.inventory, ITEMS_IDS.APPLE) === 0);

// --- mobs: spawn a slime, whack it, collect the goo ---
// (the real clock might be night — clear any slimes the AI spawned earlier)
Game.mobs = [];
Game.player.hp = CONFIG.MAX_HP;
Game.hunger = CONFIG.HUNGER_MAX;
Game.mobs.push(makeMob(9001, "slime", Game.player.x + 2, Game.player.y - 1));
const slime = Game.mobs[Game.mobs.length - 1];
check("slime exists", Game.mobs.length === 1 && slime.hp === CONFIG.MOB_MAX_HP);
const slimeHp0 = slime.hp;
// attackAt = tapping/holding on the mob (attackWith = F key, range-checked)
Game.attackCooldown = 0;
attackAt(slime.x + slime.w / 2, slime.y + slime.h / 2);
check("swinging hurts the slime", slime.hp === slimeHp0 - BARE_HAND_DAMAGE);
for (let i = 0; i < 12 && Game.mobs.includes(slime); i++) {
  Game.attackCooldown = 0;
  attackAt(slime.x + slime.w / 2, slime.y + slime.h / 2);
  ticks(1);
}
check("slime died", !Game.mobs.includes(slime));
const gooDrop = Game.drops.find((d) => d.itemId === ITEMS_IDS.GOO);
check("slime dropped a goo ENTITY", !!gooDrop);
Game.player.x = gooDrop.x - 0.1;
Game.player.y = gooDrop.y - 0.5;
Game.player.vy = 0;
ticks(3);
check("picked up the goo", invCount(Game.inventory, ITEMS_IDS.GOO) >= 1 &&
      !Game.drops.includes(gooDrop));

// --- regression: CLIENTS (joiners) can pick up drops and report it ---
// (the old bug: updatePickups ran only on the host, so clients could
//  never pick anything up, and drop grace never decayed client-side)
Game.net = { isHost: false, sent: [],
             sendToHost(msg) { this.sent.push(msg); },
             broadcast() {}, conns: new Map() };
Game.drops = [];
Game.pickedDrops = {};
Game.drops.push(makeDrop("j900", ITEMS_IDS.GOO, 2, p.x, p.y - 0.5));
const gooBefore = invCount(Game.inventory, ITEMS_IDS.GOO);
const appleBefore = invCount(Game.inventory, ITEMS_IDS.APPLE);
ticks(2);
check("client picks up a drop locally",
      invCount(Game.inventory, ITEMS_IDS.GOO) >= gooBefore + 2);
// trust-the-client: host sync only ADDS, and never resurrects what we grabbed
syncDropsFromHost([{ id: "j900", itemId: ITEMS_IDS.GOO, count: 2, x: p.x, y: p.y }]);
check("picked-up drops don't come back from host sync",
      !Game.drops.some((d) => d.id === "j900"));
// the client's own drops survive a sync that doesn't know about them
const localOnly = makeDrop("jmine", BLOCKS_IDS.DIRT, 1, p.x + 3, p.y);
Game.drops.push(localOnly);
syncDropsFromHost([{ id: 42, itemId: ITEMS_IDS.GOO, count: 1, x: p.x + 9, y: p.y }]);
check("host sync keeps the client's own drops",
      Game.drops.includes(localOnly) && Game.drops.some((d) => d.id === 42));
// 'gone' list: host tells clients about expired/culled drops (lists can't grow forever)
Game.drops.push(makeDrop("old", ITEMS_IDS.GOO, 1, p.x + 5, p.y));
syncDropsFromHost([], ["old"]);
check("gone list removes culled drops from clients",
      !Game.drops.some((d) => d.id === "old"));

// --- regression: GHOST MOBS — clients must DELETE dead mobs ---
// (the old bug: {t:'mobs'} had no gone list and syncEntities only ever
//  added/updated, so a mob killed on the host lingered forever on clients)
Game.net = { isHost: true, sent: [],
             broadcast(m) { this.sent.push(m); },
             conns: new Map([["ally", {}]]) };
Game.goneMobIds = ["m60"];
broadcastMobs();
const mobsMsg = Game.net.sent.find((m) => m.t === "mobs");
check("host broadcast carries gone mob ids (send-and-clear)",
      !!mobsMsg && mobsMsg.gone.includes("m60") && Game.goneMobIds.length === 0);
syncMobsFromHost([{ id: "m61", type: "zombie", x: p.x + 2, y: p.y,
                   dir: 1, hp: 40, maxHp: 40, hurt: 0 }], []);
check("client follows living mobs", Game.mobs.some((m) => m.id === "m61"));
syncMobsFromHost([], ["m61"]);
check("client deletes dead mobs (no ghosts)", !Game.mobs.some((m) => m.id === "m61"));
Game.net = null;
Game.mobs = [];

// --- generic entity sync (mobs.js) — the rules live in ONE place now ---
check("entity ids are prefixed strings", typeof makeEntityId("h") === "string" &&
      makeEntityId("h") !== makeEntityId("j"));
Game.net = null;   // back to solo so spawnDrop uses the "h" prefix
const soloDropId = spawnDrop(p.x + 1, p.y, ITEMS_IDS.GOO, 1).id;
check("solo/host drops get an 'h' prefix id", String(soloDropId).startsWith("h"));
Game.drops = [];
// syncEntities itself: gone removal + tombstone + follow + additive
const fakeList = [];
syncEntities(fakeList, [{ id: "a", v: 1 }], { make: (s) => ({ id: s.id, v: s.v, tx: 0 }),
                                             update: (e, s) => { e.tx = s.v; } });
syncEntities(fakeList, [{ id: "a", v: 5 }, { id: "b", v: 2 }],
             { make: (s) => ({ id: s.id, v: s.v, tx: 0 }), update: (e, s) => { e.tx = s.v; },
               tombstones: { c: 1 }, gone: [] });
check("syncEntities adds, follows, and never drops others",
      fakeList.length === 2 && fakeList[0].tx === 5);
syncEntities(fakeList, [], { gone: ["a"] });
check("syncEntities removes gone ids only",
      fakeList.length === 1 && fakeList[0].id === "b");
// client copies must FOLLOW the host's positions (they don't run drop
// physics — without tx/ty updates their drops FLOAT at the spawn point)
Game.drops = [];
syncDropsFromHost([{ id: 90, itemId: ITEMS_IDS.GOO, count: 1, x: 10, y: 10 }]);
syncDropsFromHost([{ id: 90, itemId: ITEMS_IDS.GOO, count: 1, x: 10, y: 14 }]);
check("existing client drops follow the host's new position",
      Game.drops.length === 1 && Game.drops[0].ty === 14);
Game.drops = [];
// thrown drops must become grabbable on clients too (grace decays there)
Game.drops.push(makeDrop("j901", ITEMS_IDS.APPLE, 1, p.x, p.y - 0.5));
Game.drops[Game.drops.length - 1].grace = CONFIG.DROP_PICKUP_DELAY;
ticks(Math.ceil(CONFIG.DROP_PICKUP_DELAY * 60) + 3);
check("client drop grace decays and it becomes grabbable",
      invCount(Game.inventory, ITEMS_IDS.APPLE) >= appleBefore + 1);
Game.net = null;
Game.drops = [];

// --- throwing an item onto the ground (how you give items away) ---
invAdd(Game.inventory, BLOCKS_IDS.STONE, 3);
Game.selectedIdx = Game.inventory.findIndex((s) => s && s.id === BLOCKS_IDS.STONE);
dropSelected();
check("throwing consumes one from the slot", invCount(Game.inventory, BLOCKS_IDS.STONE) === 2);
const thrown = Game.drops.find((d) => d.itemId === BLOCKS_IDS.STONE);
check("a stone entity landed on the ground", !!thrown);
ticks(10);   // still inside the pickup grace period
check("thrown item can't be insta-picked-up", Game.drops.includes(thrown));
Game.drops = [];

// --- notifications expire (the old bug: they stayed forever) ---
let lastTimerMs = null;
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms) => { lastTimerMs = ms; return 0; };
globalThis.clearTimeout = () => {};
UI.showMessage("Crafted test!", 1500);
check("messages get an expiry timer", lastTimerMs === 1500);
UI.showMessage("default timing");
check("default expiry is sensible", lastTimerMs > 0);
globalThis.setTimeout = realSetTimeout;

// --- regression: host syncs must not blink existing entities ---
// (the old bug: sync functions only kept NEWLY created drops/mobs,
//  so every heartbeat emptied the client's list and refilled it)
Game.drops = [];
syncDropsFromHost([{ id: 501, itemId: ITEMS_IDS.GOO, count: 2, x: 10, y: 10 }]);
syncDropsFromHost([{ id: 501, itemId: ITEMS_IDS.GOO, count: 2, x: 10, y: 10 }]);
check("drop sync doesn't blink existing drops",
      Game.drops.length === 1 && Game.drops[0].id === 501);
Game.mobs = [];
syncMobsFromHost([{ id: 502, type: "slime", x: 12, y: 12, dir: 1, hp: 20, maxHp: 30, hurt: 0 }]);
syncMobsFromHost([{ id: 502, type: "slime", x: 12, y: 12, dir: 1, hp: 20, maxHp: 30, hurt: 0 }]);
check("mob sync doesn't blink existing mobs",
      Game.mobs.length === 1 && Game.mobs[0].id === 502);
Game.drops = [];
Game.mobs = [];

// --- regression: rendering drops with STRING ids must not produce NaN ---
// (old bug: Math.sin(Date.now()/250 + "j5") → NaN → fillRect drew NOTHING,
//  so every drop a client spawned was invisible)
const drawCalls = [];
const recCtx = new Proxy({}, {
  get(t, prop) {
    if (prop === "createLinearGradient") return () => ({ addColorStop() {} });
    return (...args) => { drawCalls.push(args); };
  },
  set(t, prop, v) { t[prop] = v; return true; },
});
Renderer.viewW = 800;
Renderer.viewH = 600;
Game.drops = [makeDrop("j5", ITEMS_IDS.GOO, 1, 10, 10),
              makeDrop(7, ITEMS_IDS.APPLE, 1, 11, 10)];
Renderer._drawDrops(recCtx, Game, 0, 0);
check("string-id drops draw with finite coordinates",
      drawCalls.length > 0 &&
      drawCalls.every((args) => args.every((v) => typeof v !== "number" || Number.isFinite(v))));
Game.drops = [];

// --- slime touch damages the player ---
Game.player.hp = CONFIG.MAX_HP;
Game.hurtCooldown = 0;
Game.mobs.push(makeMob(9002, "slime", Game.player.x + 0.2, Game.player.y));
ticks(2);
check("slime touch hurts the player", Game.player.hp < CONFIG.MAX_HP);
Game.mobs = [];

// --- new mobs: zombie (hostile), chicken & cow (passive livestock) ---
check("zombie is tough and mean", MOB_TYPES.zombie.hp === 40 && MOB_TYPES.zombie.touchDmg > 0);
check("chickens and cows are passive", MOB_TYPES.chicken.touchDmg === 0 && MOB_TYPES.cow.touchDmg === 0);
Game.player.hp = CONFIG.MAX_HP; Game.player.dead = false; Game.hurtCooldown = 999;
Game.drops = [];
Game.mobs.push(makeMob(makeEntityId("m"), "zombie", Game.player.x + 3, Game.player.y));
const zomb = Game.mobs[Game.mobs.length - 1];
damageMob(zomb, 100, null);          // solo → host path, kills it
check("zombie drops rotten flesh", !Game.mobs.includes(zomb) &&
      Game.drops.some((d) => d.itemId === ITEMS_IDS.ROTTEN_FLESH));
Game.mobs.push(makeMob(makeEntityId("m"), "cow", 5, 5));
const cow = Game.mobs[Game.mobs.length - 1];
damageMob(cow, 100, null);
check("cow drops beef", !Game.mobs.includes(cow) &&
      Game.drops.some((d) => d.itemId === ITEMS_IDS.BEEF && d.count >= 2));
// passive mobs never hurt you even standing on one
Game.hurtCooldown = 0;
Game.drops = [];
Game.mobs.push(makeMob(makeEntityId("m"), "chicken", Game.player.x + 0.1, Game.player.y));
ticks(2);
check("standing on a chicken is safe", Game.player.hp > CONFIG.MAX_HP - 1);
Game.mobs = [];

// --- death spills the whole inventory into the world ---
Game.inventory = new Array(INV_SIZE).fill(null);
invAdd(Game.inventory, ITEMS_IDS.BEEF, 5);
invAdd(Game.inventory, ITEMS_IDS.APPLE, 2);
Game.player.hp = CONFIG.MAX_HP; Game.player.dead = false; Game.drops = [];
damagePlayer(999);
check("death spills the whole inventory into the world",
      Game.player.dead && Game.inventory.every((s) => !s) &&
      Game.drops.some((d) => d.itemId === ITEMS_IDS.BEEF && d.count === 5) &&
      Game.drops.some((d) => d.itemId === ITEMS_IDS.APPLE && d.count === 2));
Game.player.dead = false; Game.player.hp = CONFIG.MAX_HP;
Game.deathTimer = 0; Game.drops = [];

// --- respawn refills the hunger bar ---
Game.hunger = 12;
damagePlayer(999);
check("death starts the respawn countdown", Game.player.dead && Game.deathTimer > 0);
ticks(Math.ceil(CONFIG.RESPAWN_DELAY * 60) + 1);
check("respawn refills hunger to full",
      !Game.player.dead && Game.hunger > CONFIG.HUNGER_MAX - 1);
Game.player.dead = false; Game.player.hp = CONFIG.MAX_HP;
Game.deathTimer = 0; Game.drops = [];

// --- PVP: players hit players (trust-the-client) ---
Game.mobs = [];
const pvpSent = [];
Game.net = { isHost: false, sendToHost: (m) => pvpSent.push(m), conns: new Map() };
upsertRemote("ally1", "Bob");
const bob = Game.remoteById["ally1"];
bob.x = p.x + 1; bob.y = p.y; bob.tx = bob.x; bob.ty = bob.y;
Game.attackCooldown = 0;
attackWith(nearestTarget(CONFIG.ATTACK_RANGE));
check("PVP swing sends hitplayer to the host",
      pvpSent.some((m) => m.t === "hitplayer" && m.id === "ally1" && m.dmg > 0));
Game.player.hp = CONFIG.MAX_HP; Game.player.dead = false;
Game.net = { isHost: true, conns: new Map() };
handleNetMessage({ t: "hitplayer", id: "host", dmg: 15 }, null);
check("host takes PVP damage from a joiner", Game.player.hp === CONFIG.MAX_HP - 15);
Game.player.hp = CONFIG.MAX_HP; Game.player.dead = false;
Game.net = { isHost: false, conn: { connectionId: "me" } };
handleNetMessage({ t: "hitplayer", id: "me", dmg: 20 }, null);
check("victim applies its own PVP damage", Game.player.hp === CONFIG.MAX_HP - 20);
Game.net = null; deleteRemote("ally1");

// --- humanoid zombies auto step-up 1-tile ledges ---
Game.mobs = [];
const ax = Math.round(p.x);
const sgy = Math.round(p.y + p.h);           // first floor tile under our feet
for (let x = ax - 2; x <= ax + 7; x++) {
  for (let y = sgy - 4; y < sgy; y++) Game.world.set(x, y, BLOCKS_IDS.AIR, false);   // air above floor
  Game.world.set(x, sgy, BLOCKS_IDS.STONE, false);                             // flat floor
}
Game.world.set(ax + 1, sgy - 1, BLOCKS_IDS.STONE, false);                      // 1-tile step
// park the player BEYOND the step so the zombie keeps walking at it
p.x = ax + 6; p.y = sgy - p.h - 1; p.vx = 0; p.vy = 0;
const stepZ = makeMob(makeEntityId("m"), "zombie", ax - 1, sgy - MOB_TYPES.zombie.h);
stepZ.onGround = true;
Game.mobs.push(stepZ);
Game.hurtCooldown = 999;                     // ignore touch damage while testing
const stepZStartY = stepZ.y;
for (let i = 0; i < 120 && stepZ.x < ax + 1; i++) ticks(1);
check("zombie walks up a 1-tile step (auto step-up)",
      stepZ.x >= ax + 1 - 0.01 && stepZ.y <= stepZStartY - 1 + 0.01);
Game.mobs = [];
Game.hurtCooldown = 0;

// --- save / load (solo worlds, localStorage) ---
// tiny localStorage stub — browsers have the real one
const memStore = {};
globalThis.localStorage = {
  getItem: (k) => (k in memStore ? memStore[k] : null),
  setItem: (k, v) => { memStore[k] = String(v); },
  removeItem: (k) => { delete memStore[k]; },
};
Game.net = null;
const savedSeed = Game.world.seed;
const svx = Math.round(p.x) + 4, svy = Math.round(p.y) + 3;
Game.world.set(svx, svy, BLOCKS_IDS.STONE, true);        // a RECORDED edit
invAdd(Game.inventory, ITEMS_IDS.BEEF, 3);
Game.player.hp = 77;
Game.hunger = 42;
Game.selfBlocks.set("1,2", BLOCKS_IDS.STONE);            // a platform block
Game.mobs.push(makeMob(makeEntityId("m"), "slime", 5, 5)); // ghost to be cleared
saveWorld();
check("save written to storage", typeof memStore[SAVE_KEY] === "string");
// scramble everything, then load it back
Game.world.set(svx, svy, BLOCKS_IDS.AIR, true);
Game.inventory = new Array(INV_SIZE).fill(null);
Game.player.hp = CONFIG.MAX_HP;
Game.hunger = CONFIG.HUNGER_MAX;
Game.selfBlocks.clear();
loadWorld();
check("load restores seed, edits, hp, hunger, inventory & platform blocks",
      Game.world.seed === savedSeed &&
      Game.world.get(svx, svy) === BLOCKS_IDS.STONE &&
      Game.player.hp === 77 && Game.hunger === 42 &&
      invCount(Game.inventory, ITEMS_IDS.BEEF) === 3 &&
      Game.selfBlocks.get("1,2") === BLOCKS_IDS.STONE);
check("load clears leftover mobs & drops",
      Game.mobs.length === 0 && Game.drops.length === 0);
memStore[SAVE_KEY] = "{definitely not json!!";
check("corrupt save reads as 'no save', never crashes", readSave() === null);
// solo terrain changes MUST be recorded or saves lose every mined block
// (user-reported bug: sharedSet used Game.isHost which is false in solo)
Game.net = null;
const rex = Math.round(p.x) + 3, rey = Math.round(p.y) - 2;
sharedSet(rex, rey, BLOCKS_IDS.STONE);
check("solo play records terrain edits for saving",
      Game.world.edits.some((e) => e.x === rex && e.y === rey && e.id === BLOCKS_IDS.STONE));
Game.world.set(rex, rey, BLOCKS_IDS.AIR, false);   // clean up the block itself

// v2: multiplayer saves TOO — the file carries the world + your backpack
Game.net = { isHost: true, conns: new Map() };
delete memStore[SAVE_KEY];
saveWorld();
const mpSave = memStore[SAVE_KEY] ? JSON.parse(memStore[SAVE_KEY]) : null;
check("multiplayer saves too (mode field = host)", mpSave !== null && mpSave.mode === "host" && mpSave.v === 2);
Game.net = null;

// --- a LOADED world can be hosted (typed room code + 📂 = joinable) ---
globalThis.Peer = function () { this.on = () => {}; };   // no real PeerJS here
UI.els.room.value = "TEST";
loadWorldFromText(JSON.stringify({
  v: 2, date: new Date().toISOString(), seed: 4242,
  edits: [{ x: 5, y: 5, id: BLOCKS_IDS.STONE }],
  player: { x: 2.5, y: 2.5, hp: 90 }, hunger: 50, inventory: [], selfBlocks: [] }));
check("load file with room code → world becomes hostable",
      Game.mode === "host" && Game.isHost === true &&
      Game.net && Game.net.isHost === true &&
      Game.world.seed === 4242 && Game.world.get(5, 5) === BLOCKS_IDS.STONE);
// invalid room code → solo fallback, and the old net state is cleared
UI.els.room.value = "no!!";
loadWorldFromText(JSON.stringify({
  v: 2, date: new Date().toISOString(), seed: 4243,
  edits: [], player: { x: 2.5, y: 2.5, hp: 90 }, hunger: 50, inventory: [], selfBlocks: [] }));
check("invalid room code on load → solo, stale net cleared",
      Game.mode === "solo" && Game.isHost === false && Game.net === null);
UI.els.room.value = "";
delete globalThis.Peer;

// --- guns & bullets ---
check("pistol, shotgun & bullets exist as items",
      !!itemDef(ITEMS_IDS.PISTOL) && !!itemDef(ITEMS_IDS.SHOTGUN) && !!itemDef(ITEMS_IDS.BULLETS));
check("guns know their ammo by id", itemDef(ITEMS_IDS.PISTOL).gun.ammoId === ITEMS_IDS.BULLETS &&
      itemDef(ITEMS_IDS.SHOTGUN).gun.ammoId === ITEMS_IDS.BULLETS);

Game.net = null;
Game.inventory = new Array(INV_SIZE).fill(null);
invAdd(Game.inventory, ITEMS_IDS.PISTOL, 1);
invAdd(Game.inventory, ITEMS_IDS.SHOTGUN, 1);
invAdd(Game.inventory, ITEMS_IDS.BULLETS, 20);
Game.selectedIdx = 0; Game.gunCooldown = 0; Game.bullets = [];
Game.hunger = CONFIG.HUNGER_MAX; Game.player.hp = CONFIG.MAX_HP; Game.player.dead = false;
shootGun(Game.player.centerX() + 10, Game.player.centerY());
check("firing the pistol eats a bullet and spawns one shot",
      Game.bullets.length === 1 && invCount(Game.inventory, ITEMS_IDS.BULLETS) === 19);
shootGun(Game.player.centerX() + 10, Game.player.centerY());
check("fire rate blocks a second shot", Game.bullets.length === 1);
Game.gunCooldown = 0;
Game.selectedIdx = 1;
shootGun(Game.player.centerX() + 10, Game.player.centerY());
check("shotgun fires a spread of pellets", Game.bullets.length === 1 + itemDef(ITEMS_IDS.SHOTGUN).gun.pellets);
Game.bullets = [];

// bullets stop at solid rock (direct bullet — no world geometry needed)
const bgx = Math.round(Game.player.centerX()) + 3, bgy = Math.round(Game.player.centerY());
Game.world.set(bgx, bgy, BLOCKS_IDS.STONE, false);
Game.bullets = [{ x: bgx - 1.0, y: bgy + 0.5, vx: 26, vy: 0, dmg: 12, life: 1, from: null, mine: true }];
for (let i = 0; i < 3 && Game.bullets.length; i++) updateBullets(1 / 60);
check("bullets stop at solid rock", Game.bullets.length === 0);
Game.world.set(bgx, bgy, BLOCKS_IDS.AIR, false);

// bullets hurt mobs (solo: the host rules apply to damageMob)
const bt = makeMob("gt1", "zombie", Game.player.x + 6, Game.player.y);
Game.mobs.push(bt);
Game.bullets = [{ x: bt.x - 0.3, y: bt.y + bt.h / 2, vx: 26, vy: 0, dmg: 12, life: 1, from: null, mine: true }];
updateBullets(1 / 60);
check("bullets hurt mobs", bt.hp === bt.maxHp - 12 && Game.bullets.length === 0);
Game.mobs = [];

// PVP: a stranger's bullet hurts ME (my client decides my damage)
Game.net = { isHost: false, conn: { connectionId: "me" }, sent: [],
             sendToHost(m) { this.sent.push(m); }, broadcast() {} };
Game.player.hp = CONFIG.MAX_HP; Game.player.dead = false;
spawnNetBullet("ally9", { x: Game.player.centerX(), y: Game.player.centerY(),
                          vx: 0.01, vy: 0, dmg: 10, life: 1 });
ticks(1);
check("a stranger's bullet hurts me", Game.player.hp === CONFIG.MAX_HP - 10);

// echoes of my own shot are ignored; someone else's shot is simulated
const echoCount = Game.bullets.length;
handleNetMessage({ t: "shoot", from: "me", x: Game.player.centerX(), y: Game.player.centerY(),
                   vx: 0.01, vy: 0, dmg: 10, life: 1 }, null);
check("echoes of my own shots are ignored", Game.bullets.length === echoCount);
handleNetMessage({ t: "shoot", from: "ally9", x: Game.player.centerX() + 3, y: Game.player.centerY(),
                   vx: -0.01, vy: 0, dmg: 10, life: 5 }, null);
check("a stranger's shot simulates locally", Game.bullets.length === echoCount + 1);

// host broadcasting its own shots
Game.net = null;
const relayed = [];
Game.net = { isHost: true, conns: new Map([["ally", { send(m) { relayed.push(m); } }]]),
             broadcast(m) { relayed.push(m); } };
Game.gunCooldown = 0; Game.bullets = [];
shootGun(Game.player.centerX() + 10, Game.player.centerY());
check("host broadcasts shots with from=host",
      relayed.some((m) => m.t === "shoot" && m.from === "host"));
Game.net = null;
Game.player.hp = CONFIG.MAX_HP;

// ---- TNT ----
check("TNT block exists (solid, id 11)", BLOCKS_IDS.TNT === 11 && blockIsSolid(BLOCKS_IDS.TNT));
check("TNT recipe: coal×2 + wood×2 → 1 TNT",
      RECIPES.some((r) => r.out.id === BLOCKS_IDS.TNT && r.out.count === 1 &&
        r.in.some((i) => i.id === BLOCKS_IDS.COAL && i.count === 2) &&
        r.in.some((i) => i.id === BLOCKS_IDS.WOOD && i.count === 2)));

startSolo("Boomer");
const ex = Math.floor(Game.player.x) + 10, ey = Math.floor(Game.player.y) + 10;
Game.world.set(ex, ey, BLOCKS_IDS.TNT, true);
igniteTNT(ex, ey);
check("lighting TNT sets its fuse", Game.tntFuses.has(ex + "," + ey));
const editsBefore = Game.world.edits.length;
explodeTNT(ex, ey);
check("blast removes the TNT", Game.world.get(ex, ey) === 0);
check("blast edits are recorded for saving", Game.world.edits.length > editsBefore);
check("fuse is cleared after the boom", !Game.tntFuses.has(ex + "," + ey));

// chain reaction: neighbouring TNT gets a short fuse from the blast
Game.world.set(ex, ey, BLOCKS_IDS.TNT, true);
Game.world.set(ex + 1, ey, BLOCKS_IDS.TNT, true);
explodeTNT(ex, ey);
check("neighbouring TNT chain-lights (0.3s fuse)",
      Game.tntFuses.get((ex + 1) + "," + ey) <= 0.3);

// joiner ignite goes to the host; tntlit makes a joiner blink
const sent = [];
Game.net = { isHost: false, sendToHost(m) { sent.push(m); }, conns: new Map(), broadcast(m) { sent.push(m); } };
Game.world.set(ex + 5, ey, BLOCKS_IDS.TNT, true);
igniteTNT(ex + 5, ey);
check("joiner asks the host to ignite", sent.some((m) => m.t === "ignite" && m.x === ex + 5));
Game.tntFuses.clear();
handleNetMessage({ t: "tntlit", x: 5, y: 5, fuse: 2 }, null);
check("tntlit makes the joiner blink", Game.tntFuses.has("5,5"));
Game.net = null;

// ---- Chests ----
check("Chest block exists (solid, id 12)",
      BLOCKS_IDS.CHEST === 12 && blockIsSolid(BLOCKS_IDS.CHEST));
check("Chest recipe: wood×8 → 1",
      RECIPES.some((r) => r.out.id === BLOCKS_IDS.CHEST &&
        r.in.some((i) => i.id === BLOCKS_IDS.WOOD && i.count === 8)));

startSolo("Stasher");
const cx2 = Math.floor(Game.player.x) + 3, cy2 = Math.floor(Game.player.y) - 1;
UI.openChest(cx2, cy2);
check("opening a chest creates it + panel opens",
      Game.chests.has(chestKey(cx2, cy2)) && UI.isChestOpen());
Game.chests.get(chestKey(cx2, cy2))[0] = { id: ITEMS_IDS.APPLE, count: 5 };
UI._renderChest();
UI.chestTake(0);
check("take: chest stack → backpack",
      invCount(Game.inventory, ITEMS_IDS.APPLE) === 5 &&
      !Game.chests.get(chestKey(cx2, cy2))[0]);
UI.chestDeposit(0);
check("deposit: backpack stack → chest",
      invCount(Game.inventory, ITEMS_IDS.APPLE) === 0 &&
      Game.chests.get(chestKey(cx2, cy2))[0].count === 5);
UI.closeChest();
check("closing hides the panel", !UI.isChestOpen());

// breaking / blasting a chest spills its contents onto the ground
Game.chests.get(chestKey(cx2, cy2))[0] = { id: ITEMS_IDS.GOO, count: 3 };
const dropsBefore = Game.drops.length;
spillChest(cx2, cy2);
check("spill: contents become drops + chest is gone",
      Game.drops.length === dropsBefore + 1 && !Game.chests.has(chestKey(cx2, cy2)));

// save files carry chests; loading restores them
let savedJson = null;
localStorage.setItem = (k, v) => { savedJson = v; };
Game.chests.set(chestKey(10, 10), new Array(CONFIG.CHEST_SLOTS).fill(null));
saveWorld();
const saved = savedJson ? JSON.parse(savedJson) : null;
check("save file carries chests",
      saved && Array.isArray(saved.chests) && saved.chests.some((c) => c.x === 10 && c.y === 10));
Game.chests.delete(chestKey(10, 10));
loadWorld(JSON.parse(savedJson));
check("load restores chests", Game.chests.has(chestKey(10, 10)));

// chest messages: joiner→host (relayed) and host→joiner (applied)
const relayedChest = [];
Game.net = { isHost: true, conns: new Map(), broadcast(m) { relayedChest.push(m); } };
handleNetMessage({ t: "chest", x: 7, y: 7, slots: new Array(CONFIG.CHEST_SLOTS).fill(null) });
check("host stores joiner's chest change + relays it",
      Game.chests.has(chestKey(7, 7)) && relayedChest.some((m) => m.t === "chest" && m.x === 7));
Game.net = { isHost: false, conns: new Map(), sendToHost() {}, broadcast() {} };
handleNetMessage({ t: "chest", x: 8, y: 8, slots: null });   // chest removed
check("joiner applies chest removal", !Game.chests.has(chestKey(8, 8)));

// ---- "Tap to open" buttons (modular BLOCK_ACTIONS) ----
check("BLOCK_ACTIONS: chest has an activate button",
      typeof BLOCK_ACTIONS[BLOCKS_IDS.CHEST] === "object" &&
      BLOCK_ACTIONS[BLOCKS_IDS.CHEST].label === "Tap to open" &&
      typeof BLOCK_ACTIONS[BLOCKS_IDS.CHEST].action === "function");

startSolo("Buttonish");
Game.camera.x = Game.player.x - 16; Game.camera.y = Game.player.y - 12;
const btx = Math.floor(Game.player.x) + 2, bty = Math.floor(Game.player.y);
Game.world.set(btx, bty, BLOCKS_IDS.CHEST, true);
const bb = Input.blockButtons();
check("nearby chest shows one 'Tap to open' button",
      bb.length === 1 && bb[0].label === "Tap to open" &&
      bb[0].tx === btx && bb[0].ty === bty);
const box = Math.round(Game.camera.x * CONFIG.TILE), boy = Math.round(Game.camera.y * CONFIG.TILE);
check("button sits BELOW the block",
      bb.length === 1 && bb[0].y >= bty * CONFIG.TILE - boy + CONFIG.TILE);
bb[0].action(bb[0].tx, bb[0].ty);
check("tapping the button opens the chest",
      UI.isChestOpen() && UI.chestAt.x === btx && UI.chestAt.y === bty);
UI.closeChest();
Game.world.set(btx, bty, 0, true);
Game.world.set(Math.floor(Game.player.x) + 20, Math.floor(Game.player.y), BLOCKS_IDS.CHEST, true);
check("chest out of range shows no button", Input.blockButtons().length === 0);

// ---- DOMAINS: pocket dimensions ----
check("config: domain sizes exist",
      CONFIG.DOMAIN_W > 0 && CONFIG.DOMAIN_H > 0 && CONFIG.DOMAIN_MAX_DEPTH === 3);
check("blocks: domain + mirror ids",
      BLOCKS_IDS.DOMAIN === 13 && BLOCKS_IDS.MIRROR === 14 &&
      blockIsSolid(BLOCKS_IDS.DOMAIN) && blockDef(BLOCKS_IDS.MIRROR).hardness === Infinity &&
      blockDef(BLOCKS_IDS.MIRROR).drop === null);
check("BLOCK_ACTIONS: enter + exit buttons",
      typeof BLOCK_ACTIONS[BLOCKS_IDS.DOMAIN].action === "function" &&
      BLOCK_ACTIONS[BLOCKS_IDS.DOMAIN].label === "Enter domain" &&
      BLOCK_ACTIONS[BLOCKS_IDS.MIRROR].label === "Exit domain");

startSolo("Domainy");
Game.net = null;   // pure solo — the chest-relay test above left a net stub behind
Game.camera.x = Game.player.x - 16; Game.camera.y = Game.player.y - 12;
const dbx = Math.floor(Game.player.x) + 2, dby = Math.floor(Game.player.y);
Game.world.set(dbx, dby, BLOCKS_IDS.DOMAIN, true);
const entryPos = { x: Game.player.x, y: Game.player.y };
const dBtn = Input.blockButtons().find((b) => b.id === BLOCKS_IDS.DOMAIN);
check("domain block shows 'Enter domain' button", !!dBtn);
dBtn.action(dbx, dby);
check("entering swaps to a domain scene",
      Game.scene.type === "domain" && Game.scene.depth === 1 &&
      Game.world === Game.domains.get("m:" + dbx + "," + dby) &&
      Game.world !== Game.mainWorld);
const dom = Game.world;
check("player arrives beside the mirror on the floor",
      Math.abs(Game.player.x - (dom.mirror.x + 1)) < 0.01 &&
      Game.player.y === dom.floorY - CONFIG.PLAYER_H);
check("domain has bedrock walls + grass floor + mirror",
      dom.get(0, 10) === BLOCKS_IDS.BEDROCK &&
      dom.get(dom.mirror.x, dom.floorY) === BLOCKS_IDS.GRASS &&
      dom.get(dom.mirror.x, dom.mirror.y) === BLOCKS_IDS.MIRROR);
check("deterministic: same id gives the same terrain",
      JSON.stringify(makeDomain("m:1,1", 1, null).data) === JSON.stringify(makeDomain("m:1,1", 1, null).data));
// build inside the domain — the edit lands in the DOMAIN, tagged with its scene
sharedSet(dom.mirror.x + 3, dom.floorY - 1, BLOCKS_IDS.STONE);
check("building in a domain records domain edits",
      dom.edits.length === 1 &&
      dom.get(dom.mirror.x + 3, dom.floorY - 1) === BLOCKS_IDS.STONE &&
      worldForScene(dom.id) === dom && worldForScene("main") === Game.mainWorld);
// the mirror shows "Exit domain" and returns you to where you stood
const exitBtn = Input.blockButtons().find((b) => b.id === BLOCKS_IDS.MIRROR);
check("mirror shows 'Exit domain' button", !!exitBtn);
exitBtn.action(dom.mirror.x, dom.mirror.y);
check("exiting returns to the overworld at the entry point",
      Game.scene.type === "main" && Game.world === Game.mainWorld &&
      Math.abs(Game.player.x - entryPos.x) < 0.01 && Math.abs(Game.player.y - entryPos.y) < 0.01);
// depth limit: domains nest 3 deep, no further
enterDomain(dbx, dby);                                            // depth 1
const d1 = Game.world;
Game.world.set(d1.mirror.x + 2, d1.floorY - 1, BLOCKS_IDS.DOMAIN, true);
enterDomain(d1.mirror.x + 2, d1.floorY - 1);                      // depth 2
const d2 = Game.world;
Game.world.set(d2.mirror.x + 2, d2.floorY - 1, BLOCKS_IDS.DOMAIN, true);
enterDomain(d2.mirror.x + 2, d2.floorY - 1);                      // depth 3
const d3 = Game.world;
check("domains nest 3 deep",
      Game.scene.depth === 3 && Game.world === Game.domains.get(Game.scene.id) && d3.depth === 3);
Game.world.set(d3.mirror.x + 2, d3.floorY - 1, BLOCKS_IDS.DOMAIN, true);
enterDomain(d3.mirror.x + 2, d3.floorY - 1);                      // one too many!
check("4th level is refused", Game.scene.depth === 3);
// chest isolation: the same tile coords in a domain ≠ in the overworld
const deepId = Game.scene.id;
getChest(5, 6)[0] = { id: BLOCKS_IDS.DIRT, count: 9 };            // chest inside the pocket
exitDomain();                                                      // back up one level
getChest(5, 6)[0] = { id: BLOCKS_IDS.STONE, count: 3 };            // a DIFFERENT chest!
check("domain chests don't collide between scenes",
      getChest(5, 6)[0].count === 3 &&
      Game.chests.get(deepId + ":5,6")[0].count === 9);
// save while inside a domain → load restores the scene, pockets and edits
let savedJson2 = null;
const oldSet2 = localStorage.setItem;
localStorage.setItem = (k, v) => { savedJson2 = v; };
saveWorld();
localStorage.setItem = oldSet2;
const saved2 = JSON.parse(savedJson2);
check("save carries domains + scene",
      Array.isArray(saved2.domains) && saved2.domains.length >= 2 &&
      saved2.scene.type === "domain" && typeof saved2.scene.id === "string");
loadWorld(JSON.parse(savedJson2));
check("load restores the domain scene + pocket world",
      Game.scene.type === "domain" && Game.world === Game.domains.get(Game.scene.id) &&
      Game.world !== Game.mainWorld);
const reloadedD1 = Game.domains.get("m:" + dbx + "," + dby);
check("load replays domain edits",
      reloadedD1 && reloadedD1.get(reloadedD1.mirror.x + 3, reloadedD1.floorY - 1) === BLOCKS_IDS.STONE);
// ---------- chat ----------
// joiner types a message → it goes to the host tagged with our name
Game.net = { isHost: false, conn: { connectionId: "me" }, sent: [],
             sendToHost(m) { this.sent.push(m); } };
sendChat("  hello world  ");
const chatMsg = Game.net.sent.find((m) => m.t === "chat");
check("chat reaches the host (trimmed)",
      chatMsg && chatMsg.text === "hello world" && chatMsg.name === Game.player.name);
// host shows it AND relays it tagged with the sender's id
const chatRelay = [];
Game.net = { isHost: true, conns: new Map(), broadcast(m) { chatRelay.push(m); },
             send(m) { chatRelay.push(m); } };
handleNetMessage({ t: "chat", name: "Ally", text: "hi there" }, { connectionId: "ally" });
check("host relays chat with sender id",
      chatRelay.some((m) => m.t === "chat" && m.id === "ally" && m.text === "hi there"));
// a joiner displays a chat message from someone else, ignores its own echo
let chatShown = 0;
const oldAddChat = UI.addChat;
UI.addChat = (name, text) => { chatShown++; oldAddChat.call(UI, name, text); };
Game.net = { isHost: false, conn: { connectionId: "me" } };
handleNetMessage({ t: "chat", id: "ally", name: "Ally", text: "yo" }, null);
handleNetMessage({ t: "chat", id: "me", name: "Tester", text: "echo" }, null);  // my own echo
UI.addChat = oldAddChat;
check("joiner shows others' chat, ignores own echo", chatShown === 1);
// empty messages are ignored (never hit the wire)
Game.net = { isHost: false, conn: { connectionId: "me" }, sent: [],
             sendToHost(m) { this.sent.push(m); } };
sendChat("   ");
check("empty chat sends nothing",
      Game.net.sent.filter((m) => m.t === "chat").length === 0);
sendChat("x".repeat(500));
const longMsg = Game.net.sent.filter((m) => m.t === "chat").pop();
check("long chat is clamped", longMsg && longMsg.text.length === CONFIG.CHAT_MAX_LEN);
Game.net = null;

// remote edits aimed at a domain land in THAT domain, not the overworld
Game.scene = { type: "main" }; Game.world = Game.mainWorld; Game.sceneEntry = null;
const targetDom = Game.domains.get("m:" + dbx + "," + dby);
const tx5 = targetDom.mirror.x + 5, ty5 = targetDom.floorY - 1;
const mainBefore = Game.mainWorld.get(tx5, ty5);
Game.net = { isHost: true, conns: new Map(), broadcast: () => {} };
handleNetMessage({ t: "edit", x: tx5, y: ty5, id: BLOCKS_IDS.COAL, scene: targetDom.id });
Game.net = null;
check("remote edit lands in the right scene",
      targetDom.get(tx5, ty5) === BLOCKS_IDS.COAL &&
      Game.mainWorld.get(tx5, ty5) === mainBefore);

// ---- BACKPACK: 9 hotbar slots + 36 backpack slots ----
check("inventory = 9 hotbar + 36 backpack slots",
      Game.inventory.length === CONFIG.HOTBAR_SIZE + CONFIG.BACKPACK_SIZE);
const bigBag = new Array(INV_SIZE).fill(null);
const overflow = invAdd(bigBag, BLOCKS_IDS.DIRT, CONFIG.HOTBAR_SIZE * MAX_STACK + 5);
check("loot overflows from the hotbar into the backpack",
      overflow === 0 &&
      bigBag.slice(0, CONFIG.HOTBAR_SIZE).every((s) => s && s.count === MAX_STACK) &&
      invCount(bigBag, BLOCKS_IDS.DIRT) === CONFIG.HOTBAR_SIZE * MAX_STACK + 5);
// swapping works across the WHOLE inventory (hotbar ↔ backpack)
Game.inventory = new Array(INV_SIZE).fill(null);
Game.inventory[0] = { id: BLOCKS_IDS.DIRT, count: MAX_STACK };
Game.inventory[CONFIG.HOTBAR_SIZE] = { id: ITEMS_IDS.BEEF, count: 7 };
swapSlots(0, CONFIG.HOTBAR_SIZE);
check("slots swap between hotbar and backpack",
      Game.inventory[0].count === 7 &&
      Game.inventory[CONFIG.HOTBAR_SIZE].count === MAX_STACK);

// ---- the HOST remembers joiners' backpacks, keyed by NAME ----
const welcomes = [];
Game.net = { isHost: true, conns: new Map() };
handleNetMessage({ t: "hello", name: "Bob" }, { connectionId: "c1", send: (m) => welcomes.push(m) });
check("first-time joiner's welcome carries NO backpack",
      welcomes[0] && welcomes[0].inv === null);
handleNetMessage({ t: "pos", id: "me", name: "Bob", x: 1, y: 1, dir: 1, hp: 100,
                   inv: [null, { id: ITEMS_IDS.BEEF, count: 3 }] }, { connectionId: "c1" });
check("host records Bob's backpack from his heartbeat",
      invCount(Game.playerInvs["bob"], ITEMS_IDS.BEEF) === 3);
handleNetMessage({ t: "hello", name: "bob" }, { connectionId: "c2", send: (m) => welcomes.push(m) });
check("rejoining with the same name restores the old backpack",
      welcomes[1].inv && invCount(welcomes[1].inv, ITEMS_IDS.BEEF) === 3);

// the joiner side applies the restored backpack from 'welcome'
Game.net = { isHost: false, myName: "Bob", conn: null, sendToHost: () => {} };
handleNetMessage({ t: "welcome", seed: 999, edits: [], self: [], chests: [], domains: [],
                   inv: [null, { id: ITEMS_IDS.APPLE, count: 2 }, "junk"] }, null);
check("joiner receives the restored backpack on welcome",
      invCount(Game.inventory, ITEMS_IDS.APPLE) === 2 && Game.inventory.length === INV_SIZE);

// ---- the host's SAVE carries every joiner's backpack ----
Game.playerInvs["alice"] = validInv([{ id: ITEMS_IDS.BEEF, count: 4 }]);
let savedInvs = null;
const oldSetI = localStorage.setItem;
localStorage.setItem = (k, v) => { savedInvs = v; };
saveWorld();
localStorage.setItem = oldSetI;
const invSave = savedInvs ? JSON.parse(savedInvs) : null;
check("host save carries every joiner's backpack",
      invSave && invSave.playerInvs && invCount(invSave.playerInvs.alice, ITEMS_IDS.BEEF) === 4);
Game.playerInvs = {};
loadWorld(invSave);
check("load restores joiners' backpacks",
      invCount(Game.playerInvs["alice"], ITEMS_IDS.BEEF) === 4);
Game.net = null;

console.log(failures === 0 ? "\\nALL TESTS PASSED" : "\\n" + failures + " TEST(S) FAILED");
globalThis.__failures = failures;
`;

eval(gameSrc + "\n" + driver);

process.exitCode = globalThis.__failures ? 1 : 0;
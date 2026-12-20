/* ============================================================
 * mobs.js — creatures that hunt you at night!
 *
 * Right now there's one mob type: the SLIME. It hops toward
 * you when you're close, hurts you on touch, and drops goo
 * when you whack it enough.
 *
 * Only the HOST (and solo games) simulate mobs — joiners just
 * receive positions and draw them, so everyone sees the same
 * slimes without running the AI twice.
 *
 * WANT TO ADD A NEW MOB? Add an entry to MOB_TYPES and reuse
 * makeMob()/updateMobs() — or copy a slime and tweak it!
 * ============================================================ */

/* Every mob has:
 *   behavior "hopper"   — hops toward you (slime)
 *   behavior "walker"   — shambles toward you (zombie)
 *   behavior "wanderer" — ambles around randomly (chicken, cow)
 *   hp / touchDmg       — toughness & how much touching it hurts you
 *                          (touchDmg 0 = passive, it will NOT hurt you)
 *   drop                — {id, count} it leaks when killed
 * WANT TO ADD A MOB? Copy an entry, tweak the numbers! */
const MOB_TYPES = {
  slime:   { w: 1.2,  h: 0.9,  color: "#57c84d", shade: "#3fa83a",
             behavior: "hopper", hopVy: -7.5, hopVx: 2.6,
             hp: 30, touchDmg: CONFIG.MOB_TOUCH_DAMAGE, drop: { id: ITEMS_IDS.GOO, count: 1 } },
  zombie:  { w: 0.75, h: 1.75, color: "#5a7d4a", shade: "#3e5a33",
             behavior: "walker", speed: 1.7,
             hp: 40, touchDmg: 12, drop: { id: ITEMS_IDS.ROTTEN_FLESH, count: 1 } },
  chicken: { w: 0.6,  h: 0.6,  color: "#f2f2ec", shade: "#d8d4c8",
             behavior: "wanderer", speed: 1.4,
             hp: 10, touchDmg: 0, drop: { id: ITEMS_IDS.RAW_CHICKEN, count: 1 } },
  cow:     { w: 1.4,  h: 1.1,  color: "#7a5230", shade: "#5e3d22",
             behavior: "wanderer", speed: 1.0,
             hp: 20, touchDmg: 0, drop: { id: ITEMS_IDS.BEEF, count: 2 } },
};

/* Every entity id is a STRING like "h3" / "j7" / "m2" — prefix says who
 * made it, digits keep them unique. NEVER do math on ids (string + number
 * = string concat → NaN → invisible entities; that was a real bug). */
let nextEntityId = 1;
function makeEntityId(prefix) { return prefix + (nextEntityId++); }
let spawnTimer = 1;

/* A mob died or wandered off — remember it so the heartbeat can tell
 * the CLIENTS (their lists never shrink otherwise: ghost zombies!). */
function noteMobGone(id) {
  if (!Game.net || !Game.net.isHost || !Game.goneMobIds) return;
  Game.goneMobIds.push(id);
  if (Game.goneMobIds.length > 200)
    Game.goneMobIds.splice(0, Game.goneMobIds.length - 200);
}

function makeMob(id, type, x, y) {
  const t = MOB_TYPES[type] || MOB_TYPES.slime;
  return {
    id, type, x, y, w: t.w, h: t.h,
    vx: 0, vy: 0, dir: 1,
    hp: t.hp || CONFIG.MOB_MAX_HP, maxHp: t.hp || CONFIG.MOB_MAX_HP,
    hurt: 0,                                  // white hit-flash timer (0..1)
    hopTimer: 0.5 + Math.random() * 1.5,      // hoppers
    wanderTimer: Math.random() * 2,           // wanderers
    onGround: false,
    tx: x, ty: y,                             // target pos (joiners lerp toward it)
  };
}

/* Host & solo only. Spawns mobs near the player — ANIMALS by day,
 * MONSTERS by night — makes them hop toward the player, and culls
 * anything that wandered too far away. (Touch damage is handled in
 * main.js so it can hurt remote players too.) */
function updateMobs(dt) {
  const p = Game.player;

  // ---- spawn near but not on top of the player, day AND night ----
  // (the old "night only" gate made chickens/cows UN-spawnable: the
  // day branch of the type table could never run!)
  spawnTimer -= dt;
  if (spawnTimer <= 0) {
    spawnTimer = CONFIG.MOB_SPAWN_EVERY;
    if (Game.mobs.length < CONFIG.MOB_CAP) trySpawnMob();
  }

  // ---- despawn far-away mobs (tell the clients too, no ghosts!) ----
  for (const m of Game.mobs) {
    if (Math.abs(m.x - p.x) >= CONFIG.MOB_DESPAWN_DIST) noteMobGone(m.id);
  }
  Game.mobs = Game.mobs.filter((m) => Math.abs(m.x - p.x) < CONFIG.MOB_DESPAWN_DIST);

  // ---- hop around ----
  for (const m of Game.mobs) {
    const t = MOB_TYPES[m.type] || MOB_TYPES.slime;
    m.hurt = Math.max(0, m.hurt - dt * 3);

    const dx = p.centerX() - (m.x + m.w / 2);
    m.vy = Math.min(m.vy + CONFIG.GRAVITY * dt, CONFIG.MAX_FALL);

    if (t.behavior === "walker") {
      // ZOMBIE: shamble toward the player, steady and mean
      if (m.onGround && Math.abs(dx) < 20 && Math.abs(dx) > 0.4) {
        m.dir = dx > 0 ? 1 : -1;
        m.vx = m.dir * (t.speed || 1.6);
      } else if (m.onGround) {
        m.vx = 0;
      }
    } else if (t.behavior === "wanderer") {
      // CHICKEN / COW: amble around, sometimes just stop and chew
      m.wanderTimer -= dt;
      if (m.wanderTimer <= 0) {
        m.wanderTimer = 1 + Math.random() * 3;
        const roll = Math.random();
        if (roll < 0.4) m.vx = 0;                                // chill
        else { m.dir = roll < 0.7 ? 1 : -1; m.vx = m.dir * (t.speed || 1.2); }
      }
    } else {
      // HOPPER (slime): hops toward the player on a timer
      if (m.onGround && Math.abs(dx) < 16 && Math.abs(dx) > 0.4) {
        m.hopTimer -= dt;
        if (m.hopTimer <= 0) {
          m.hopTimer = 0.8 + Math.random() * 1.2;
          m.dir = dx > 0 ? 1 : -1;
          m.vy = t.hopVy;
          m.vx = m.dir * t.hopVx;
        }
      } else if (m.onGround) {
        m.vx = 0;   // idle slimes sit still
      }
    }

    // move X, then Y (same style as the player's physics)
    const nx = m.x + m.vx * dt;
    if (rectSolid(Game.world, nx, m.y, m.w, m.h)) {
      // Ground critters (zombie, cow, chicken) AUTO STEP-UP a 1-tile
      // ledge, same as the player. Hoppers keep the old wall-bounce —
      // slimes leap over obstacles instead of climbing them.
      if (t.behavior === "hopper") {
        m.vx = 0;
        if (m.onGround) m.vy = (t.hopVy || -9) * 0.8;   // bonked — bounce over it
      } else if (m.onGround &&
                 !rectSolid(Game.world, nx, m.y - 1, m.w, m.h)) {
        m.x = nx;
        m.y -= 1;                                        // step up!
      } else {
        m.vx = 0;
      }
    } else {
      m.x = nx;
    }

    const ny = m.y + m.vy * dt;
    m.onGround = false;
    if (rectSolid(Game.world, m.x, ny, m.w, m.h)) {
      if (m.vy > 0) m.onGround = true;
      m.vy = 0;
    } else {
      m.y = ny;
    }
  }
}

/* Try to place one mob on the surface 18–35 tiles from the player.
 * NIGHT brings monsters (slimes + zombies), DAY brings livestock
 * (chickens + cows) so the peaceful hours still have something to find. */
function trySpawnMob() {
  const p = Game.player;
  const side = Math.random() < 0.5 ? -1 : 1;
  const tx = Math.round(p.centerX() + side * (18 + Math.random() * 17));
  if (tx < 2 || tx >= Game.world.w - 2) return;

  const night = Game.dayT > 0.5;
  let type;
  if (night) type = Math.random() < 0.7 ? "slime" : "zombie";
  else       type = Math.random() < 0.5 ? "chicken" : "cow";
  const t = MOB_TYPES[type];

  for (let y = 1; y < Game.world.h - 2; y++) {
    if (blockIsSolid(Game.world.get(tx, y)) &&
        !blockIsSolid(Game.world.get(tx, y - 1)) &&
        !blockIsSolid(Game.world.get(tx, y - Math.ceil(t.h)) - 1)) {
      Game.mobs.push(makeMob(makeEntityId("m"), type, tx + 0.5 - t.w / 2, y - t.h));
      return;
    }
  }
}

/* Is the point (tile units) inside a mob? Used for tap/hold-to-attack. */
function mobAtPoint(px, py) {
  for (const m of Game.mobs) {
    if (px >= m.x && px < m.x + m.w && py >= m.y && py < m.y + m.h) return m;
  }
  return null;
}

/* Nearest mob to the player within `range` tiles (for the F key). */
function nearestMob(range) {
  const p = Game.player;
  let best = null, bestD = range * range;
  for (const m of Game.mobs) {
    const dx = (m.x + m.w / 2) - p.centerX();
    const dy = (m.y + m.h / 2) - p.centerY();
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = m; }
  }
  return best;
}

/* ============================================================
 * DROPPED ITEMS — little entities lying on the ground.
 *
 * Broken blocks and dead mobs spawn these instead of shoving
 * items straight into someone's inventory. Walk over one to
 * pick it up — that's also how you GIVE items to a friend:
 * toss it (R key / 📤 button) and they pick it up.
 * ============================================================ */

function makeDrop(id, itemId, count, x, y) {
  return {
    id, itemId, count, x, y,
    w: CONFIG.DROP_W, h: CONFIG.DROP_H,
    vx: 0, vy: 0,
    age: 0,                                  // seconds lying on the ground
    grace: 0,                                // pickup delay after being thrown
    onGround: false,
    tx: x, ty: y,                            // target pos (joiners lerp toward it)
  };
}

/* Host & solo only: gravity, landing, age-out. (Pickup is in main.js —
 * it needs to know about inventories and the network.) */
function updateDrops(dt) {
  for (const d of Game.drops) {
    d.age += dt;
    if (d.grace > 0) d.grace -= dt;

    d.vy = Math.min(d.vy + CONFIG.GRAVITY * dt, CONFIG.MAX_FALL);

    const nx = d.x + d.vx * dt;
    if (rectSolid(Game.world, nx, d.y, d.w, d.h)) d.vx = -d.vx * 0.4;  // bounce off walls
    else d.x = nx;

    const ny = d.y + d.vy * dt;
    d.onGround = false;
    if (rectSolid(Game.world, d.x, ny, d.w, d.h)) {
      if (d.vy > 0) d.onGround = true;
      d.vy = 0;
    } else {
      d.y = ny;
    }

    if (d.onGround) d.vx *= 0.8;             // friction — slides to a stop
  }

  // too old / fell out of the world → gone; too many → oldest vanish.
  // Remember WHO vanished so the heartbeat can tell clients (their lists
  // only ever grow otherwise — "items list grows forever" note from monsieur).
  const gone = [];
  Game.drops = Game.drops.filter((d) => {
    const keep = d.age < CONFIG.DROP_LIFETIME && d.y < Game.world.h;
    if (!keep) gone.push(d.id);
    return keep;
  });
  while (Game.drops.length > CONFIG.DROP_MAX) gone.push(Game.drops.shift().id);
  if (gone.length) {
    Game.goneDropIds.push(...gone);
    if (Game.goneDropIds.length > 500) Game.goneDropIds.splice(0, Game.goneDropIds.length - 500);
    // JOINERS: the host never hears about OUR culls — tell it, so the
    // drop dies for everyone instead of respawning from the next sync
    if (Game.net && !Game.net.isHost) {
      for (const id of gone) Game.net.sendToHost({ t: "dropgone", id });
    }
  }
}

function dropSnapshot(d) {
  return { id: d.id, itemId: d.itemId, count: d.count, x: d.x, y: d.y };
}

/* ============================================================
 * GENERIC ENTITY SYNC — ONE place with the rules, so bugs like
 * "keep-only-new-ones" (blink) can't be written twice per feature.
 *
 * Rules (see README → "Multiplayer sync rules"):
 *   - NEVER remove anything, except ids in `gone` (host says it
 *     expired) or ids in `tombstones` (WE decided locally, e.g.
 *     picked-up drops — the host must not resurrect them).
 *   - New id → create with make(). Existing id → update() follows
 *     the host's position/state (clients don't run physics!)
 *   - Trust the client: removals only happen locally or via `gone`.
 * ============================================================ */
function syncEntities(list, incoming, opts) {
  for (const id of (opts.gone || [])) {
    for (let i = list.length - 1; i >= 0; i--)
      if (list[i].id === id) list.splice(i, 1);
  }
  for (const s of incoming) {
    if (opts.tombstones && opts.tombstones[s.id]) continue;  // ours already
    let e = list.find((x) => x.id === s.id);
    if (e) opts.update(e, s);       // follow the host (positions, hp, count…)
    else list.push(opts.make(s));   // brand-new entity
  }
  if (opts.max && list.length > opts.max) list.splice(0, list.length - opts.max);
}

/* Joiners: follow the host's drop list. A drop disappears for a client
 * only when THAT client picks it up (tombstone) or the host says it
 * expired (gone). Trust-the-client: everything else stays. */
function syncDropsFromHost(arr, gone) {
  syncEntities(Game.drops, arr, {
    gone,
    tombstones: Game.pickedDrops,
    max: CONFIG.DROP_MAX,
    make: (s) => makeDrop(s.id, s.itemId, s.count, s.x, s.y),
    update: (d, s) => { d.tx = s.x; d.ty = s.y; d.count = s.count; },
  });
}
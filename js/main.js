/* ============================================================
 * main.js — the game conductor.
 *
 * Owns the game loop, the camera, mining/placing, fall damage,
 * hunger, food, crafting, mobs & combat, the inventory hotbar,
 * and wires the Network into the world.
 * Read this last — it ties together all the other files.
 * ============================================================ */

const Game = {
  state: "menu",          // 'menu' | 'playing'
  mode: "solo",           // 'solo' | 'host' | 'join'
  world: null,
  player: null,
  net: null,
  isHost: false,

  camera: { x: 0, y: 0 }, // viewport top-left, in tile units
  mining: null,           // {x, y, progress: 0..1} | null
  bullets: [],            // projectiles from guns ({x,y,vx,vy,dmg,life,from,mine})
  tntFuses: new Map(),    // lit TNT: "x,y" → seconds left before BOOM
  chests: new Map(),      // storage: "scene:x,y" → [27 slots] of {id,count}|null
  // DOMAINS: Game.world always points at the scene you're standing in —
  // the overworld (mainWorld) or one of these little pocket dimensions.
  mainWorld: null,        // the overworld World
  scene: { type: "main" },// {type:'main'} | {type:'domain', id, depth}
  sceneEntry: null,       // where you stood before entering — exit puts you back
  domains: new Map(),     // pocket dimensions: id → small World
  dayT: 0,                // 0..1 day/night phase

  remoteById: {},         // id → remote player (interpolated toward tx,ty)
  remotePlayers: [],      // array version for the renderer

  // Inventory: array of INV_SIZE slots (9 hotbar + 36 backpack),
  // null | {id, count}. They all start EMPTY — you fill them by
  // mining, looting slimes and crafting. Slots 0-8 are the hotbar.
  inventory: [],
  playerInvs: {},         // host only: lowercased name → a joiner's last
                          // backpack, so the SAME name gets it back
  selectedIdx: 0,         // index into the hotbar (0 .. CONFIG.HOTBAR_SIZE-1)
  spawn: { x: 0, y: 0 },
  deathTimer: 0,

  hunger: CONFIG.HUNGER_MAX,
  starveAccum: 0,
  mobs: [],               // slimes! (see mobs.js) — host/solo simulate
  drops: [],              // item entities on the ground (see mobs.js)
  pickedDrops: {},        // ids of drops WE picked up (so host sync can't resurrect them)
  goneDropIds: [],        // host only: ids culled since the last broadcast
  goneMobIds: [],         // host only: mobs that died / wandered off
  hurtCooldown: 0,        // seconds until a slime can hurt you again
  attackCooldown: 0,      // seconds until you can swing again
  remoteHurtAt: {},       // playerId → last second we sent them 'hurt'

  // Personal "platform" blocks: ghost blocks you place inside your own
  // lower body. They are solid for YOU only (everyone walks through them)
  // and lifting you onto one is how you climb. "x,y" string → block id.
  selfBlocks: new Map(),
  remoteSelf: {},         // playerId → Map("x,y" → block id), for rendering

  // Light: "x,y" → brightness 0..1, recomputed every frame (lighting.js).
  // The renderer dims everything by it; tiles missing from the map are
  // pitch black. Client-local — never sent over the network.
  lightMap: new Map(),
};

let canvas;
let lastTime = 0, accumulator = 0;
let netTimer = 0;
let hotbarCacheKey = "";
let lightTimer = 0;        // lighting recomputes ~10×/s, NOT every physics step
let lightCacheKey = "";    // what the last lightMap was computed for

const STEP = 1 / 60;   // fixed physics step


/* ---------------- startup ---------------- */

window.addEventListener("load", () => {
  canvas = document.getElementById("game");
  Renderer.init(canvas);
  Input.init();
  UI.init();

  UI.onHost = (name, room) => startHost(name, room);
  UI.onJoin = (name, room) => startJoin(name, room);
  UI.onSolo = (name)       => startSolo(name);
  UI.onJoinCurrent = (name) => startJoin(name, CURRENT_ROOM);   // 🚪 one-tap join

  UI.onHotbarSelect = (i)  => { Game.selectedIdx = i; };
  // BUG FIX: these were never wired — craft clicks / slot swaps / the 🍖
  // touch button silently did nothing (callback was null).
  UI.onCraft     = (idx)   => craftRecipe(idx);
  UI.onEat       = ()      => eatSelected();
  UI.onSlotSwap  = (a, b)  => swapSlots(a, b);
  UI.onAttack    = ()      => attackOrShoot();
  UI.onDrop      = ()      => dropSelected();   // 📤 toss item onto the ground
  UI.onSave      = ()      => saveWorld();               // 💾 download the world as a file
  UI.onLoadData  = (text)  => loadWorldFromText(text);   // 📂 a save file was picked
  UI.onChatSend  = (text)  => sendChat(text);            // 💬 chat bar submitted

  // ⏸ pause menu: fills its info line + picks End/Leave by our role.
  UI.onShowPause  = () => {
    const net = Game.net;
    UI.setPauseMode(net ? (net.isHost ? "host" : "join") : "solo");
    UI.setPauseInfo(pauseInfoText());
  };
  UI.onEndWorld   = () => endHostedWorld();   // host: close the room for good
  UI.onLeaveWorld = () => leaveWorld();       // joiner: drop the host connection
  UI.onTutorial   = () => Tutorial.start();   // 📖 replay the hint tour

  // Closing the tab must not leave the room id leased at PeerJS —
  // a quick re-host would otherwise hit "unavailable-id".
  window.addEventListener("beforeunload", () => { if (Game.net) Game.net.destroy(); });

  requestAnimationFrame(loop);
});

/* ---------------- game setup ---------------- */

function randomSeed() { return (Math.random() * 2 ** 31) | 0; }

function makeWorldAndPlayer(seed, name) {
  Game.world = new World();
  Game.world.generate(seed);
  Game.mainWorld = Game.world;          // the overworld — Game.world follows the scene
  Game.scene = { type: "main" };
  Game.sceneEntry = null;
  Game.domains = new Map();
  Game.inventory = new Array(INV_SIZE).fill(null); // 9 hotbar + 36 backpack, empty!
  Game.playerInvs = {};   // fresh host memory of joiners' backpacks
  Game.hunger = CONFIG.HUNGER_MAX;
  Game.starveAccum = 0;
  Game.mobs = [];
  Game.drops = [];
  Game.pickedDrops = {};
  Game.goneDropIds = [];
  Game.goneMobIds = [];
  Game.hurtCooldown = 0;
  Game.attackCooldown = 0;
  Game.gunCooldown = 0;
  Game.bullets = [];
  Game.tntFuses = new Map();
  Game.chests = new Map();
  if (typeof UI !== "undefined" && UI.isChestOpen && UI.isChestOpen()) UI.closeChest();
  Game.remoteHurtAt = {};
  Game.remoteById = {};
  Game.remotePlayers = [];
  Game.mining = null;
  Game.selfBlocks = new Map();
  Game.remoteSelf = {};

  // spawn: stand on the surface near the middle of the world
  const cx = Math.floor(Game.world.w / 2);
  let sy = 0;
  const groundIds = [BLOCKS_IDS.GRASS, BLOCKS_IDS.SAND, BLOCKS_IDS.DIRT, BLOCKS_IDS.STONE];
  for (let y = 0; y < Game.world.h; y++) {
    if (groundIds.includes(Game.world.get(cx, y))) { sy = y; break; }
  }
  Game.spawn = { x: cx + 0.5 - CONFIG.PLAYER_W / 2, y: sy - CONFIG.PLAYER_H };
  Game.player = new Player(Game.spawn.x, Game.spawn.y, name);
}

function startSolo(name) {
  Game.mode = "solo";
  makeWorldAndPlayer(randomSeed(), name);
  Game.state = "playing";
  UI.showGame();
}

/* ---------------- save / load ----------------
 * One save in the browser's localStorage (key SAVE_KEY) + a downloadable
 * file. Works in EVERY mode — even hosted worlds: the host's save ALSO
 * carries every joiner's backpack (Game.playerInvs), so a joiner with
 * the same name gets their old items back when they rejoin. */
const SAVE_KEY = "cousincraft-save";

/* Players are matched by NAME when backpacks are restored — trim +
 * lowercase so "Bob", "bob " and "BOB" all count as the same player. */
function normName(name) { return String(name || "Steve").trim().toLowerCase(); }

/* Sanitize ANY incoming inventory array into exactly INV_SIZE sane slots
 * (old 9-slot saves pad up; junk entries become null). */
function validInv(arr) {
  const out = new Array(INV_SIZE).fill(null);
  if (!Array.isArray(arr)) return out;
  for (let i = 0; i < INV_SIZE && i < arr.length; i++) {
    const s = arr[i];
    if (s && typeof s.id === "number" && s.id > 0 &&
        typeof s.count === "number" && s.count > 0)
      out[i] = { id: s.id, count: Math.min(s.count, MAX_STACK) };
  }
  return out;
}

function saveWorld() {
  const p = Game.player;
  const data = {
    v: 2,
    date: Date.now(),
    mode: Game.net ? (Game.net.isHost ? "host" : "join") : "solo",
    seed: Game.mainWorld.seed,          // ALWAYS the overworld — you may be
    edits: Game.mainWorld.edits,        // standing in a domain right now!
    player: { x: p.x, y: p.y, hp: p.hp },
    hunger: Game.hunger,
    inventory: Game.inventory,          // [{id, count} | null, ...] — even in multiplayer!
    playerInvs: Game.playerInvs,        // host: every joiner's backpack, keyed by name
    selfBlocks: selfBlockList(),        // your platform blocks too!
    chests: chestList(),                // every chest and what's inside!
    domains: domainList(),              // pocket dimensions (+ their edits)
    scene: Game.scene.type === "main" ? { type: "main" } : { type: "domain", id: Game.scene.id },
    sceneEntry: Game.sceneEntry,        // where you stood before entering a domain
  };
  const json = JSON.stringify(data);

  // 1) quiet backup in this browser's storage (handy on THIS device)
  try { localStorage.setItem(SAVE_KEY, json); } catch (err) { /* full — fine */ }

  // 2) THE save: download it as a file. Works on phones too — the file
  //    lands in your Downloads and can be moved to any device.
  try {
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "cousincraft-save-" + new Date(data.date).toISOString().slice(0, 10) + ".json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    UI.showMessage("💾 World saved — check your Downloads!", 2000);
  } catch (err) {
    // no Blob/download here (old browser or test harness) — the backup above still counts
    UI.showMessage("💾 World saved in this browser!", 2000);
  }
}

/* The menu's file picker hands us raw file text — parse + validate it,
 * then hand it to loadWorld. Old v1 saves still load fine. */
function loadWorldFromText(text) {
  let data = null;
  try { data = JSON.parse(text); } catch (err) { data = null; }
  if (!data || !(data.v === 1 || data.v === 2) || typeof data.seed !== "number") {
    UI.showMessage("That file isn't a Cousincraft save!", 2500);
    return;
  }
  // Typed a room code in the menu? Then the loaded world is HOSTED —
  // friends can Join that exact room and get the same terrain.
  // No room code = plain solo, like before.
  const room = UI.getRoom ? UI.getRoom() : "";
  loadWorld(data, room);
}

/* Read + validate the save slot. Returns null when empty or corrupt,
 * so a junk save never crashes the game — it just looks like "no save". */
function readSave() {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || !(data.v === 1 || data.v === 2) || typeof data.seed !== "number") return null;
    return data;
  } catch (err) { return null; }
}

function loadWorld(data, hostRoom) {
  if (!data) data = readSave();   // no argument = the browser's backup slot
  if (!data) {
    UI.showMessage("No saved world found yet!", 2000);
    return;
  }
  Game.mode = "solo";
  Game.net = null;          // loading always starts a FRESH session —
  Game.isHost = false;      // any old multiplayer state is dropped
  makeWorldAndPlayer(data.seed, UI.getName());

  // rebuild every terrain change from the save
  for (const e of (data.edits || [])) {
    if (typeof e.x === "number" && typeof e.y === "number") {
      Game.world.applyRemoteEdit(e);
    }
  }

  // put the player back where they stood (ground-checked below)
  const p = Game.player;
  if (data.player) {
    p.x = data.player.x;
    p.y = data.player.y;
    p.hp = Math.max(1, Math.min(CONFIG.MAX_HP, data.player.hp || CONFIG.MAX_HP));
  }
  Game.hunger = Math.max(0, Math.min(CONFIG.HUNGER_MAX, data.hunger || 0));

  // validate inventory slots — only sane {id, count} pairs survive
  Game.inventory = validInv(data.inventory);

  // the host's memory of joiners' backpacks (hosted-world saves carry it,
  // so the same name that rejoins gets their old items back)
  if (data.playerInvs && typeof data.playerInvs === "object") {
    for (const k of Object.keys(data.playerInvs))
      Game.playerInvs[normName(k)] = validInv(data.playerInvs[k]);
  }

  // restore platform blocks
  for (const s of (data.selfBlocks || [])) {
    if (Array.isArray(s) && s.length === 3) Game.selfBlocks.set(s[0] + "," + s[1], s[2]);
  }
  // fresh session: no mobs/drops/death ghosts left over from before the load
  Game.mobs = [];
  Game.drops = [];
  Game.pickedDrops = {};
  Game.goneDropIds = [];
  Game.goneMobIds = [];
  Game.deathTimer = 0;
  Game.hurtCooldown = 0;
  Game.attackCooldown = 0;
  Game.gunCooldown = 0;
  Game.bullets = [];
  Game.tntFuses = new Map();
  Game.chests = new Map();

  // chests (save v2 carries them; older saves simply had none)
  for (const c of (data.chests || [])) {
    if (c && Number.isFinite(c.x) && Number.isFinite(c.y) && Array.isArray(c.slots))
      Game.chests.set(chestKey(c.x, c.y, c.scene || "main"), c.slots);
  }

  // domains: rebuild each pocket from its id (the terrain is deterministic!)
  // and replay the edits players made inside it
  for (const d of (data.domains || [])) {
    if (!d || typeof d.id !== "string") continue;
    const dom = makeDomain(d.id, d.depth || 1, d.parentId || null);
    for (const e of (d.edits || []))
      if (Number.isFinite(e.x) && Number.isFinite(e.y) && Number.isFinite(e.id))
        dom.set(e.x, e.y, e.id, false);
    Game.domains.set(d.id, dom);
  }

  // where were you when you saved — the overworld or inside a domain?
  const s = data.scene;
  if (s && s.type === "domain" && Game.domains.has(s.id)) {
    const dom = Game.domains.get(s.id);
    Game.scene = { type: "domain", id: s.id, depth: dom.depth };
    Game.world = dom;                    // the save was made inside the pocket
    Game.sceneEntry = data.sceneEntry || null;
  } else {
    Game.scene = { type: "main" };
    Game.world = Game.mainWorld;
    Game.sceneEntry = null;
  }

  Game.state = "playing";
  UI.showGame();
  if (hostRoom) {
    if (Network.validRoom(hostRoom)) {
      startHosting(UI.getName(), hostRoom);   // same world, now joinable!
      UI.showMessage("📂 World loaded — hosting as " + hostRoom.toUpperCase() + "! Friends can Join it.", 3000);
      return;
    }
    UI.showMessage("That room code isn't valid — playing solo instead!", 2500);
  }
  UI.showMessage("📂 World loaded! Welcome back!", 2000);
}

function startHost(name, room) {
  if (!Network.validRoom(room)) {
    UI.setStatus("Room code must be 3–12 letters or numbers!");
    return;
  }
  makeWorldAndPlayer(randomSeed(), name);   // brand-new random world
  startHosting(name, room);
}

/* Opens the CURRENT world to friends — brand new OR freshly loaded
 * from a save file (that's how a loaded world becomes joinable:
 * joiners receive seed + edits in the 'welcome' message). */
function startHosting(name, room) {
  // Never leak a previous session (its peer/timers would keep running
  // and feed handleNetMessage with the wrong role).
  if (Game.net) { Game.net.destroy(); Game.net = null; }

  Game.mode = "host";
  Game.isHost = true;
  Game.state = "playing";
  UI.showGame();

  Game.net = new Network();
  Game.net.onStatus = (text, isError) => UI.setStatus(text, isError);
  Game.net.onMsg = handleNetMessage;
  Game.net.onPeerLeft = (id) => {
    deleteRemote(id);
    delete Game.remoteHurtAt[id];
  };
  // Fatal signaling errors are no longer a dead end: stop claiming the
  // room is live and say what actually happened. The world stays playable.
  Game.net.onHostNetError = (e) => {
    UI.setRoomInfo("⚠ Room not live");
    UI.showMessage(e && e.type === "unavailable-id"
      ? "That room code is taken — keep building locally, or restart with a new code."
      : "Multiplayer hit a snag — the world stays playable offline.", 4000);
  };
  Game.net.myName = name;
  Game.net.host(room);
  UI.setRoomInfo("Room " + room.toUpperCase() + " · 1 player");
}

function startJoin(name, room) {
  if (!Network.validRoom(room)) {
    UI.setStatus("Please type the room code (3–12 letters or numbers).", true);
    return;
  }
  // Never leak a previous session (old peer/timers would keep knocking
  // and feed handleNetMessage with the wrong role).
  if (Game.net) { Game.net.destroy(); Game.net = null; }

  Game.mode = "join";
  Game.isHost = false;

  Game.net = new Network();
  Game.net.onStatus = (text, isError) => UI.setStatus(text, isError);
  Game.net.onMsg = handleNetMessage;
  Game.net.onHostLost = () => {
    UI.showMessage("The host disconnected!", 4000);
    setTimeout(() => location.reload(), 4000);
  };
  Game.net.myName = name;
  Game.net.join(room);
  // world arrives with the 'welcome' message
}

/* ---------------- pause menu: End world / Leave world ----------------
 * Both shut the connection down RESPONSIBLY (Network.destroy sets
 * _closing, so the close handlers stay silent — a deliberate shutdown
 * never masquerades as "host disconnected!"), then return to the menu.
 * endHostedWorld() also releases the room id at PeerJS, so re-hosting
 * right away doesn't collide with our own leftover lease. */
function pauseInfoText() {
  const net = Game.net;
  if (!net) return "Solo world — no connection to manage.";
  if (net.isHost) {
    const n = net.conns.size + 1;
    return `Hosting room "${net._room}" · ${n} player${n === 1 ? "" : "s"}. `
         + "Ending the world closes the room for good.";
  }
  return `In room "${net._room}" as ${net.myName || "Steve"}. `
       + "Leaving drops your connection to the host.";
}

function endHostedWorld() {
  UI.hidePause();
  if (Game.net) { Game.net.destroy(); Game.net = null; }
  Game.mode = "solo"; Game.isHost = false;
  UI.showMessage("World ended — the room is closed.", 1500);
  setTimeout(() => location.reload(), 800);
}

function leaveWorld() {
  UI.hidePause();
  if (Game.net) { Game.net.destroy(); Game.net = null; }
  Game.mode = "solo"; Game.isHost = false;
  UI.showMessage("Left the world.", 1500);
  setTimeout(() => location.reload(), 800);
}

/* ---------------- "Join Current World" (the Roomko room) ----------------
 * The menu's 🚪 Join Current World button is always visible: one tap joins
 * the world hosted under the room code ROOMKO. If nobody is hosting it, the
 * join simply fails with an error (see Network.join / netErrorMessage). */
const CURRENT_ROOM = "ROOMKO";

/* ---------------- multiplayer messages ---------------- */

function handleNetMessage(msg, conn) {
  if (Game.net.isHost) {
    switch (msg.t) {
      case "hello":
        upsertRemote(conn.connectionId, msg.name);
        // send the world "recipe" so the newcomer matches our world
        // NOTE: always the OVERWORLD's seed/edits — the host may be
        // standing inside a domain right now (Game.world = the pocket!)
        // `inv`: a REJOINING name gets its old backpack back — the host
        // remembers every joiner's inventory by name (Game.playerInvs).
        conn.send({ t: "welcome", seed: Game.mainWorld.seed, edits: Game.mainWorld.edits,
                    self: hostSelfSummary(), chests: chestList(), domains: domainList(),
                    inv: Game.playerInvs[normName(msg.name)] || null });
        UI.setRoomInfo("Room · " + (Game.net.conns.size + 1) + " players");
        break;
      case "hitmob": {
        // a remote player is whacking a mob — the host owns mob damage
        const mob = Game.mobs.find((m) => m.id === msg.id);
        if (mob) damageMob(mob, msg.dmg, conn);
        break;
      }
      case "drop": {
        // a joiner broke a block, tossed an item, or died — adopt their drop
        if (!Game.drops.some((d) => d.id === msg.id)) {
          const d = makeDrop(msg.id, msg.itemId, msg.count, msg.x, msg.y);
          d.scene = msg.scene || "main";   // drops live in one scene
          Game.drops.push(d);
        }
        break;
      }
      case "dropgone": {
        // a joiner PICKED UP a drop (or it vanished on their screen) —
        // remove it here and mark it gone so NOBODY can grab it twice
        const i = Game.drops.findIndex((d) => d.id === msg.id);
        if (i >= 0) Game.drops.splice(i, 1);
        if (!Game.goneDropIds.includes(msg.id)) Game.goneDropIds.push(msg.id);
        break;
      }
      case "shoot": {
        // a joiner fired a gun — simulate it here, and relay to everyone
        // else (same numbers → everyone's bullets fly the same)
        const from = conn.connectionId;
        spawnNetBullet(from, msg);
        Game.net.broadcast({ t: "shoot", from, x: msg.x, y: msg.y,
                             vx: msg.vx, vy: msg.vy, dmg: msg.dmg,
                             life: msg.life, maxLife: msg.maxLife });
        break;
      }
      case "ignite": {
        // a joiner lit TNT — the host owns explosions, so it lights here
        if (Number.isFinite(msg.x) && Number.isFinite(msg.y))
          igniteTNT(Math.floor(msg.x), Math.floor(msg.y));
        break;
      }
      case "hitplayer": {
        // PVP: a joiner swung at someone. If it's ME, take the hit;
        // otherwise relay it straight to the victim's connection.
        if (msg.id === "host") damagePlayer(msg.dmg);
        else {
          const conn = Game.net.conns.get(msg.id);
          if (conn) conn.send(msg);
        }
        break;
      }
      case "self":
        setRemoteSelf(conn.connectionId, msg.blocks);
        Game.net.broadcast({ t: "self", id: conn.connectionId, blocks: msg.blocks });
        break;
      case "pos":
        upsertRemote(conn.connectionId, msg.name);
        // the joiner's heartbeat carries their backpack — remember it by
        // name so it survives disconnects, world-ends and saves
        if (Array.isArray(msg.inv))
          Game.playerInvs[normName(msg.name)] = validInv(msg.inv);
        Object.assign(Game.remoteById[conn.connectionId], { tx: msg.x, ty: msg.y, dir: msg.dir, hp: msg.hp, scene: msg.scene || "main" });
        break;
      case "edit": {
        // the edit may belong to a domain — apply it to THAT world
        const w = worldForScene(msg.scene);
        if (w) w.set(msg.x, msg.y, msg.id, true);    // record for late joiners
        Game.net.broadcast(msg);                     // relay to everyone else
        break;
      }
      case "chest":
        // a joiner stashed/looted a chest — store it and relay to everyone
        applyChestMsg(msg);
        Game.net.broadcast(msg);
        break;
      case "chat": {
        // a joiner said something — show it here, and relay to everyone.
        // Tag it with their connection id so THEY can ignore the echo.
        const name = String(msg.name || "Steve").slice(0, 16);
        const text = String(msg.text || "").slice(0, CONFIG.CHAT_MAX_LEN);
        if (text) {
          UI.addChat(name, text);
          Game.net.broadcast({ t: "chat", id: conn.connectionId, name, text });
        }
        break;
      }
      case "domain":
        // a joiner opened a brand-new domain — adopt it and tell everyone
        if (typeof msg.id === "string" && !Game.domains.has(msg.id)) {
          Game.domains.set(msg.id, makeDomain(msg.id, msg.depth || 1, msg.parentId || null));
          Game.net.broadcast(msg);
        }
        break;
    }
  } else {
    switch (msg.t) {
      case "welcome":
        makeWorldAndPlayer(msg.seed, Game.net.myName);
        // a REJOINING player gets their old backpack back (host remembers
        // every name it has seen — Game.playerInvs on the host side)
        if (msg.inv) Game.inventory = validInv(msg.inv);
        // recorded=true: joiners keep the full edit list too, so THEY can
        // export the whole world (save files work in every mode!)
        for (const e of msg.edits) Game.world.set(e.x, e.y, e.id, true);
        for (const s of msg.self || []) setRemoteSelf(s.id, s.blocks);
        for (const c of msg.chests || []) applyChestMsg(c);
        // rebuild the host's pocket dimensions — terrain is deterministic
        // from the id, so only the edits travel in the message
        for (const d of msg.domains || []) {
          if (!d || typeof d.id !== "string" || Game.domains.has(d.id)) continue;
          const dom = makeDomain(d.id, d.depth || 1, d.parentId || null);
          for (const e of (d.edits || []))
            if (Number.isFinite(e.x) && Number.isFinite(e.y) && Number.isFinite(e.id))
              dom.set(e.x, e.y, e.id, true);
          Game.domains.set(d.id, dom);
        }
        Game.state = "playing";
        UI.showGame();
        UI.setRoomInfo("Room · joined");
        break;
      case "players": {
        // The host sends EVERYONE's position — including ours. Our own
        // entry is keyed by our connection id (both sides share it), so
        // skip it or we'd draw a ghost copy of ourselves.
        const myId = Game.net.conn ? Game.net.conn.connectionId : null;
        const seen = {};
        for (const p of msg.arr) {
          seen[p.id] = true;
          if (myId && p.id === myId) { deleteRemote(p.id); continue; }  // that's me!
          upsertRemote(p.id, p.name);
          Object.assign(Game.remoteById[p.id], { tx: p.x, ty: p.y, dir: p.dir, hp: p.hp, color: p.color, scene: p.scene || "main" });
        }
        // drop anyone who disappeared
        for (const id of Object.keys(Game.remoteById)) if (!seen[id]) deleteRemote(id);
        break;
      }
      case "edit": {
        // recorded=true so a joiner's save file includes every change.
        // The edit may belong to a domain — apply it to THAT world.
        const w = worldForScene(msg.scene);
        if (w) w.set(msg.x, msg.y, msg.id, true);
        break;
      }
      case "chest":
        // someone's chest changed — keep our copy in sync (and our save)
        applyChestMsg(msg);
        if (typeof UI !== "undefined" && UI.isChestOpen && UI.isChestOpen())
          UI._renderChest();
        break;
      case "domain":
        // the host told us about a domain — build the empty pocket shell
        if (typeof msg.id === "string" && !Game.domains.has(msg.id))
          Game.domains.set(msg.id, makeDomain(msg.id, msg.depth || 1, msg.parentId || null));
        break;
      case "self":
        setRemoteSelf(msg.id, msg.blocks);
        break;
      case "mobs":
        syncMobsFromHost(msg.arr, msg.gone);
        break;
      case "hurt":
        damagePlayer(msg.amount);
        break;
      case "chat":
        // someone said something. Echoes of MY OWN message come back
        // through the host's relay — skip them (I already show my own).
        if (msg.id && msg.id !== myNetId())
          UI.addChat(String(msg.name || "Steve").slice(0, 16),
                     String(msg.text || "").slice(0, CONFIG.CHAT_MAX_LEN));
        break;
      case "tntlit":
        // someone lit TNT nearby — blink it locally; the host owns the boom
        Game.tntFuses.set(msg.x + "," + msg.y, msg.fuse);
        break;
      case "hitplayer":
        // PVP: the victim applies its OWN damage (trust-the-client,
        // same model as drops — the victim's client decides how it dies)
        damagePlayer(msg.dmg);
        break;
      case "shoot":
        // a shot from someone else — simulate locally. Echoes of MY OWN
        // shot (relayed back by the host) are ignored: I already have it.
        if (msg.from !== myNetId()) spawnNetBullet(msg.from, msg);
        break;
      case "drops": {
        syncDropsFromHost(msg.arr, msg.gone);
        // tag each drop with its scene (drops inside domains stay there)
        const sceneById = {};
        for (const s of msg.arr) if (s) sceneById[s.id] = s.scene || "main";
        for (const d of Game.drops) d.scene = sceneById[d.id] || "main";
        break;
      }
    }
  }
}

/* Everyone's platform blocks, for the welcome message: the host's own
 * plus every joiner's (keyed by the same ids the 'players' message uses). */
function hostSelfSummary() {
  const out = [{ id: "host", blocks: selfBlockList() }];
  for (const [id, m] of Object.entries(Game.remoteSelf)) {
    const blocks = [];
    for (const [key, blockId] of m) {
      const parts = key.split(",");
      blocks.push([Number(parts[0]), Number(parts[1]), blockId]);
    }
    out.push({ id, blocks });
  }
  return out;
}

function upsertRemote(id, name) {
  if (!Game.remoteById[id]) {
    Game.remoteById[id] = {
      id, name: name || "Steve", color: "#8e44ad",
      x: Game.spawn ? Game.spawn.x : 0, y: Game.spawn ? Game.spawn.y : 0,
      tx: 0, ty: 0, dir: 1, hp: CONFIG.MAX_HP,
    };
    Game.remoteById[id].tx = Game.remoteById[id].x;
    Game.remoteById[id].ty = Game.remoteById[id].y;
  }
  Game.remotePlayers = Object.values(Game.remoteById);
}

function deleteRemote(id) {
  delete Game.remoteById[id];
  delete Game.remoteSelf[id];
  Game.remotePlayers = Object.values(Game.remoteById);
  if (Game.net && Game.net.isHost) UI.setRoomInfo("Room · " + (Game.net.conns.size + 1) + " players");
}

/* Block change that must be shared with everyone */
function sharedSet(x, y, id) {
  // Record the edit whenever the WORLD lives on this machine: solo play
  // AND hosting. (Joiners record via the {t:'edit'} messages instead —
  // see the welcome/edit handlers.) Without this, solo saves would lose
  // every mined/placed block!
  Game.world.set(x, y, id, !Game.net || Game.net.isHost);
  if (!Game.net) return;
  const msg = { t: "edit", x, y, id, scene: sceneKey() };
  if (Game.net.isHost) Game.net.broadcast(msg);
  else Game.net.sendToHost(msg);
}

/* ---------------- DOMAINS (pocket dimensions) ----------------
 * A Domain Block is a door to its own little world (CONFIG.DOMAIN_W ×
 * CONFIG.DOMAIN_H). Game.world always points at the scene you're standing
 * in — the overworld (Game.mainWorld) or one of these pockets — so
 * physics, mining, lighting and rendering all "just work" inside one.
 *
 * Domain ids are built from the block's position and its parent:
 *   overworld block at (12,34)     → "m:12,34"      (depth 1)
 *   block at (5,6) inside that one → "m:12,34:5,6" (depth 2)
 * Nesting stops at CONFIG.DOMAIN_MAX_DEPTH (3).
 */

/* Which scene are we in, as a string? "main" or a domain id. */
function sceneKey() { return Game.scene.type === "main" ? "main" : Game.scene.id; }

/* The world object for a scene key (used when applying remote edits). */
function worldForScene(key) {
  if (!key || key === "main") return Game.mainWorld;
  return Game.domains.get(key) || null;
}

/* Tiny deterministic hash of a string → 0..1 (same id → same domain). */
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}

/* Fill a domain pocket: bedrock walls + floor, a grass/dirt ground, a few
 * trees, and the Domain Mirror (the way back out) standing in the middle. */
function genDomainTerrain(dom, id) {
  const { w, h, data } = dom;
  const AIR = BLOCKS_IDS.AIR, GRASS = BLOCKS_IDS.GRASS, DIRT = BLOCKS_IDS.DIRT,
        BED = BLOCKS_IDS.BEDROCK, WOOD = BLOCKS_IDS.WOOD, LEAVES = BLOCKS_IDS.LEAVES,
        MIRROR = BLOCKS_IDS.MIRROR;
  const floorY = h - 6;                 // the grass row everyone builds on
  dom.floorY = floorY;
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let b = AIR;
      if (x < 2 || x >= w - 2 || y >= h - 2) b = BED;  // walls + bottom
      else if (y === floorY) b = GRASS;
      else if (y > floorY) b = DIRT;
      data[y * w + x] = b;
    }
  }
  // the mirror stands on the ground, mid-pocket — unbreakable, so no traps
  const mx = Math.floor(w / 2);
  dom.mirror = { x: mx, y: floorY - 1 };
  data[dom.mirror.y * w + mx] = MIRROR;
  // two trees, placed by the domain's own hash (same id → same trees)
  for (let i = 0; i < 2; i++) {
    const tx = 6 + Math.floor(hashStr(id + ":tree" + i) * (w - 12));
    if (Math.abs(tx - mx) < 4) continue;               // keep the mirror clear
    const th = 3 + Math.floor(hashStr(id + ":h" + i) * 2);
    for (let k = 1; k <= th; k++) data[(floorY - k) * w + tx] = WOOD;
    const cy = floorY - th;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const lx = tx + dx, ly = cy + dy;
        if (lx >= 0 && lx < w && ly >= 0 && data[ly * w + lx] === AIR) data[ly * w + lx] = LEAVES;
      }
  }
}

/* Create a domain pocket World (terrain is deterministic from its id). */
function makeDomain(id, depth, parentId) {
  const dom = new World(CONFIG.DOMAIN_W, CONFIG.DOMAIN_H);
  dom.id = id; dom.depth = depth; dom.parentId = parentId;
  dom.mirror = { x: 0, y: 0 }; dom.floorY = CONFIG.DOMAIN_H - 6;  // genDomainTerrain fills these
  genDomainTerrain(dom, id);
  return dom;
}

/* All domains, for welcome messages and save files. Terrain is NOT saved —
 * it's rebuilt from the id; only the edits players made travel. */
function domainList() {
  const out = [];
  for (const dom of Game.domains.values())
    out.push({ id: dom.id, depth: dom.depth, parentId: dom.parentId, edits: dom.edits });
  return out;
}

/* Step through a Domain Block at (bx, by) — into a pocket dimension. */
function enterDomain(bx, by) {
  const scene = Game.scene;
  const parentId = scene.type === "main" ? null : scene.id;
  const depth = (scene.type === "main" ? 0 : scene.depth) + 1;
  if (depth > CONFIG.DOMAIN_MAX_DEPTH) {
    UI.showMessage("Domains only go " + CONFIG.DOMAIN_MAX_DEPTH + " deep!", 1800);
    return;
  }
  const id = parentId ? parentId + ":" + bx + "," + by : "m:" + bx + "," + by;
  let dom = Game.domains.get(id);
  if (!dom) {
    dom = makeDomain(id, depth, parentId);
    Game.domains.set(id, dom);
    if (Game.net) {
      const msg = { t: "domain", id, depth, parentId };
      if (Game.net.isHost) Game.net.broadcast(msg);
      else Game.net.sendToHost(msg);
    }
  }
  // remember where you stood — exiting the domain puts you back here
  Game.sceneEntry = { x: Game.player.x, y: Game.player.y };
  Game.scene = { type: "domain", id, depth };
  Game.world = dom;                       // THE scene swap — everything reads Game.world
  Game.mining = null;
  if (typeof UI !== "undefined" && UI.isChestOpen && UI.isChestOpen()) UI.closeChest();
  // step out beside the mirror, standing on the grass
  Game.player.x = dom.mirror.x + 1;
  Game.player.y = dom.floorY - CONFIG.PLAYER_H;
  Game.player.vx = 0; Game.player.vy = 0;
  updateCamera();
  UI.showMessage("Welcome to your domain — build anything!", 2000);
}

/* Step back out through the Domain Mirror — to the scene you came from. */
function exitDomain() {
  const scene = Game.scene;
  if (scene.type !== "domain") return;
  const dom = Game.domains.get(scene.id);
  if (!dom) {                            // safety: pocket vanished?? overworld it is
    Game.scene = { type: "main" }; Game.world = Game.mainWorld; Game.sceneEntry = null;
    return;
  }
  if (typeof UI !== "undefined" && UI.isChestOpen && UI.isChestOpen()) UI.closeChest();
  const parent = dom.parentId ? Game.domains.get(dom.parentId) : null;
  if (parent) {
    Game.world = parent;
    Game.scene = { type: "domain", id: dom.parentId, depth: dom.depth - 1 };
  } else {
    Game.world = Game.mainWorld;
    Game.scene = { type: "main" };
  }
  const e = Game.sceneEntry;             // back to where you stood before entering
  if (e) { Game.player.x = e.x; Game.player.y = e.y; Game.player.vx = 0; Game.player.vy = 0; }
  Game.sceneEntry = null;
  Game.mining = null;
  updateCamera();
  UI.showMessage(Game.scene.type === "main" ? "Back to the overworld!" : "Back to the domain above!", 1500);
}

/* ---------------- TNT ----------------
 * Place a TNT block, then LIGHT it: shoot it with a bullet, or tap it
 * with your hand. After a 3-second fuse (it blinks white!) it blows a
 * ~2.6-tile hole — bedrock survives! Neighbouring TNT chain-lights.
 * The HOST (or solo) runs the whole show; joiners just ask the host to
 * light it and watch the blinking + the edits fly in. */
function igniteTNT(tx, ty) {
  if (Game.world.get(tx, ty) !== BLOCKS_IDS.TNT) return;
  const key = tx + "," + ty;
  if (Game.tntFuses.has(key)) return;
  if (Game.net && !Game.net.isHost) {
    Game.net.sendToHost({ t: "ignite", x: tx, y: ty });   // host decides
    return;
  }
  Game.tntFuses.set(key, CONFIG.TNT_FUSE);
  if (Game.net) Game.net.broadcast({ t: "tntlit", x: tx, y: ty, fuse: CONFIG.TNT_FUSE });
}

function explodeTNT(tx, ty) {
  Game.tntFuses.delete(tx + "," + ty);
  const R = CONFIG.TNT_RADIUS;

  // 1) Blast a circle out of the world (bedrock survives!). Every hole
  //    goes through sharedSet, so it's recorded for saves + sent to all.
  for (let y = ty - 3; y <= ty + 3; y++) {
    for (let x = tx - 3; x <= tx + 3; x++) {
      if (Math.hypot(x - tx, y - ty) > R) continue;
      const id = Game.world.get(x, y);
      if (!id || id === BLOCKS_IDS.BEDROCK) continue;
      // Any OTHER TNT in the blast chain-lights (short fuse). The source
      // itself falls through below and is simply destroyed.
      if (id === BLOCKS_IDS.TNT && !(x === tx && y === ty)) {
        // chain reaction: the blast lights neighbouring TNT (short fuse)
        if (!Game.tntFuses.has(x + "," + y)) {
          Game.tntFuses.set(x + "," + y, 0.3);
          if (Game.net) Game.net.broadcast({ t: "tntlit", x, y, fuse: 0.3 });
        }
        continue;
      }
      if (id === BLOCKS_IDS.CHEST) spillChest(x, y);   // blasts spill chests too
      sharedSet(x, y, 0);
      const k = x + "," + y;
      if (Game.selfBlocks.has(k)) {
        Game.selfBlocks.delete(k);
        sendSelfBlocks();   // tell everyone the platform block is gone
      }
    }
  }

  // 2) Hurt mobs in the blast (host-owned — damageMob handles routing)
  for (const m of Game.mobs) {
    const d = Math.hypot((m.x + (m.w || 0) / 2) - (tx + 0.5),
                         (m.y + (m.h || 0) / 2) - (ty + 0.5));
    if (d <= R + 1) damageMob(m, CONFIG.TNT_DAMAGE, null);
  }

  // 3) Hurt players in the blast — me locally, everyone else via the
  //    'hurt' message (same trust model as everything else).
  const p = Game.player;
  const dSelf = Math.hypot(p.centerX() - (tx + 0.5), p.centerY() - (ty + 0.5));
  if (dSelf <= R + 1) damagePlayer(Math.round(CONFIG.TNT_DAMAGE * (1 - dSelf / (R + 1))));
  if (Game.net) {
    for (const r of Game.remotePlayers) {
      const d = Math.hypot((r.x + CONFIG.PLAYER_W / 2) - (tx + 0.5),
                           (r.y + CONFIG.PLAYER_H / 2) - (ty + 0.5));
      if (d > R + 1) continue;
      const amount = Math.round(CONFIG.TNT_DAMAGE * (1 - d / (R + 1)));
      if (r.id === "host") damagePlayer(amount);
      else {
        const conn = Game.net.conns.get(r.id);
        if (conn) conn.send({ t: "hurt", amount });
      }
    }
  }
}

/* ---------------- chests ----------------
 * Chests are storage boxes: 27 slots each. Tap one to open its panel,
 * tap a chest slot to TAKE that stack, tap one of YOUR slots to PUT a
 * stack in. Changes travel like terrain edits ({t:'chest'} messages,
 * host relays them) and save files carry every chest. Breaking or
 * blowing up a chest spills its contents onto the ground. */

/* The chest's slot array — created empty on first touch. */
/* Chest keys are scene-prefixed ("main:12,34" or "m:12,34:5,6") so a chest
 * inside a domain never collides with a chest at the same tile outside. */
function chestKey(x, y, scene) {
  return (scene || sceneKey()) + ":" + x + "," + y;
}

function getChest(x, y) {
  const key = chestKey(x, y);
  if (!Game.chests.has(key))
    Game.chests.set(key, new Array(CONFIG.CHEST_SLOTS).fill(null));
  return Game.chests.get(key);
}

/* Store chest contents locally AND send them to everyone.
 * slots = null means "this chest is gone". */
function pushChest(x, y, slots) {
  const key = chestKey(x, y);
  if (slots) Game.chests.set(key, slots);
  else Game.chests.delete(key);
  if (!Game.net) return;
  const msg = { t: "chest", x, y, slots: slots || null, scene: sceneKey() };
  if (Game.net.isHost) Game.net.broadcast(msg);
  else Game.net.sendToHost(msg);
}

/* Empty a chest onto the ground as item entities, then forget it. */
function spillChest(x, y) {
  const key = chestKey(x, y);
  const slots = Game.chests.get(key);
  Game.chests.delete(key);
  pushChest(x, y, null);
  if (!slots) return;
  for (const s of slots) if (s) spawnDrop(x + 0.5, y + 0.5, s.id, s.count);
}

/* Every chest, for welcome messages and save files. */
function chestList() {
  const out = [];
  for (const [key, slots] of Game.chests) {
    // key = "scene:x,y" — split at the LAST colon (domain ids contain colons)
    const ci = key.lastIndexOf(":");
    const parts = key.slice(ci + 1).split(",");
    out.push({ x: Number(parts[0]), y: Number(parts[1]), slots, scene: key.slice(0, ci) });
  }
  return out;
}

/* Apply a {t:'chest'} message (host relays, joiners receive). */
function applyChestMsg(msg) {
  if (!Number.isFinite(msg.x) || !Number.isFinite(msg.y)) return;
  const key = chestKey(msg.x, msg.y, msg.scene || "main");
  if (Array.isArray(msg.slots)) Game.chests.set(key, msg.slots);
  else Game.chests.delete(key);
}

/* ---------------- chat ----------------
 * Press T (or Enter) to open the chat bar; Enter sends, Esc cancels.
 * In multiplayer, messages go through the hub: joiners ask the host,
 * the host relays to everyone (tagged with the sender's id so the
 * sender ignores its own echo). In solo, chat simply stays local. */
function sendChat(text) {
  text = String(text || "").trim().slice(0, CONFIG.CHAT_MAX_LEN);
  if (!text) return;
  const name = Game.player ? Game.player.name : "Steve";
  UI.addChat(name, text);            // show my own message right away
  if (!Game.net) return;             // solo — chat lives on my screen only
  if (Game.net.isHost) Game.net.broadcast({ t: "chat", id: "host", name, text });
  else Game.net.sendToHost({ t: "chat", name, text });
}

/* ---------------- mining & placing ---------------- */

function screenToTile(sx, sy) {
  // The renderer snaps the camera to whole pixels, so we must use the
  // exact same offset here — otherwise clicks land on the wrong tile.
  const ox = Math.round(Game.camera.x * CONFIG.TILE);
  const oy = Math.round(Game.camera.y * CONFIG.TILE);
  return {
    tx: Math.floor((sx + ox) / CONFIG.TILE),
    ty: Math.floor((sy + oy) / CONFIG.TILE),
  };
}

function inReach(tx, ty) {
  const dx = tx + 0.5 - Game.player.centerX();
  const dy = ty + 0.5 - Game.player.centerY();
  return dx * dx + dy * dy <= CONFIG.REACH * CONFIG.REACH;
}

function updateInteraction(dt) {
  // ----- hotbar selection (number keys / mouse wheel) -----
  const sel = Input.consumeSelect();
  if (sel != null && sel >= 0 && sel < CONFIG.HOTBAR_SIZE) {
    Game.selectedIdx = sel;   // syncUI() will re-highlight the hotbar
  }

  // ----- panels & quick actions (keys: E/I bag, C craft, Q eat, F attack) -----
  if (Input.consumeInventory && Input.consumeInventory()) UI.toggleInventoryPanel();
  if (Input.consumeCraft && Input.consumeCraft()) UI.toggleCraftPanel();
  if (Input.consumeEat && Input.consumeEat()) eatSelected();
  if (Input.consumeAttack && Input.consumeAttack()) attackOrShoot();
  if (Input.consumeDrop && Input.consumeDrop()) dropSelected();
  if (Input.consumeSave && Input.consumeSave()) saveWorld();   // P = save game
  if (Input.consumeChat && Input.consumeChat()) UI.openChat(); // T / Enter = chat
  // Esc = pause menu (closes the chat bar first if it's open).
  if (Input.consumePause && Input.consumePause()) {
    if (UI.isChatOpen()) UI.closeChat();
    else UI.togglePause();
  }

  // ----- placing (right-click on desktop / tap in "place" mode on touch) -----
  const place = Input.consumePlace();
  if (place) {
    const { tx, ty } = screenToTile(place.sx, place.sy);
    const slot = Game.inventory[Game.selectedIdx];
    const id = slot ? slot.id : null;
    // A real BLOCK (listed in BLOCKS, not air) can be placed —
    // items (tools/food) can't. Torch (id 10) counts as a block!
    if (id != null && id !== BLOCKS_IDS.AIR && BLOCKS[id]
        && inReach(tx, ty)
        && Game.world.get(tx, ty) === BLOCKS_IDS.AIR) {

      // Aiming at the LOWER HALF of your own body? That places a
      // personal platform block (solid for you only) and lifts you up.
      const p = Game.player;
      const overlapsLowerHalf =
        tx < p.x + p.w && tx + 1 > p.x &&
        ty < p.y + p.h && ty + 1 > p.y + p.h / 2;

      if (overlapsLowerHalf && blockIsSolid(id)) {
        placeSelfBlock(tx, ty, id);   // only SOLID blocks lift you; a torch just gets placed
      } else if (!blockOverlapsPlayer(tx, ty)) {
        consumeSelected(1);
        sharedSet(tx, ty, id);
      }
    }
  }

  // ----- mining (hold pointer on a block) — or whack a mob under the cursor -----
  const p = Input.pointer;
  if (!p.down || Input.mode !== "mine") { Game.mining = null; return; }

  const { tx, ty } = screenToTile(p.sx, p.sy);

  // holding a GUN? FIRE toward the cursor instead of mining —
  // the fire-rate cooldown gates how fast the trigger works
  if (selectedGun()) {
    shootGun(tx + 0.5, ty + 0.5);
    Game.mining = null;
    return;
  }

  // holding the pointer ON a mob (or a player!) swings instead of mining
  if (inReach(tx, ty) && (mobAtPoint(tx + 0.5, ty + 0.5) || playerAtPoint(tx + 0.5, ty + 0.5))) {
    attackAt(tx + 0.5, ty + 0.5);
    Game.mining = null;
    return;
  }

  const id = Game.world.get(tx, ty);
  const def = blockDef(id);

  if (id === BLOCKS_IDS.AIR || !inReach(tx, ty) || def.hardness === Infinity
      || Game.miningCooldown > 0) {
    Game.mining = null;
    return;
  }

  if (!Game.mining || Game.mining.x !== tx || Game.mining.y !== ty) {
    Game.mining = { x: tx, y: ty, progress: 0 };
  }
  // pickaxes mine rock & wood faster (see miningSpeed below)
  Game.mining.progress += dt * miningSpeed(id) / def.hardness;

  if (Game.mining.progress >= 1) {
    sharedSet(tx, ty, BLOCKS_IDS.AIR);
    // the broken block drops as an ITEM ENTITY on the ground —
    // walk over it to pick it up (or let a friend grab it!)
    const dx = tx + 0.5 - CONFIG.DROP_W / 2;
    const dy = ty + 0.5 - CONFIG.DROP_H / 2;
    if (def.drop != null) spawnDrop(dx, dy, def.drop, 1);
    // leaves sometimes also drop an apple to eat
    if (id === BLOCKS_IDS.LEAVES && Math.random() < 0.25)
      spawnDrop(dx, dy, ITEMS_IDS.APPLE, 1);
    // Breaking a chest spills everything it was holding!
    if (id === BLOCKS_IDS.CHEST) spillChest(tx, ty);
    Game.mining = null;
    Game.miningCooldown = CONFIG.MINE_COOLDOWN;
  }
}

/* Take `count` out of the selected hotbar slot (slot empties at 0). */
function consumeSelected(count) {
  const slot = Game.inventory[Game.selectedIdx];
  if (!slot) return null;
  const id = slot.id;
  slot.count -= count;
  if (slot.count <= 0) Game.inventory[Game.selectedIdx] = null;
  return id;
}
Game.miningCooldown = 0;
Game.gunCooldown = 0;

function blockOverlapsPlayer(tx, ty) {
  const p = Game.player;
  return tx < p.x + p.w && tx + 1 > p.x && ty < p.y + p.h && ty + 1 > p.y;
}

/* ---------------- personal platform blocks ---------------- */

function placeSelfBlock(tx, ty, id) {
  const key = tx + "," + ty;
  if (Game.selfBlocks.has(key)) return;
  Game.selfBlocks.set(key, id);
  consumeSelected(1);
  liftOnto(tx, ty);          // pop the player up onto the new block
  sendSelfBlocks();
}

/* If the player is overlapping the fresh block, stand them on top of it.
 * This is the "going up" part — placing under your feet lifts you 1 tile. */
function liftOnto(tx, ty) {
  const p = Game.player;
  if (tx < p.x + p.w && tx + 1 > p.x && ty < p.y + p.h && ty + 1 > p.y) {
    p.y = ty - p.h;
    if (p.vy > 0) p.vy = 0;
    p.onGround = true;
  }
}

function selfBlockList() {
  const out = [];
  for (const [key, id] of Game.selfBlocks) {
    const parts = key.split(",");
    out.push([Number(parts[0]), Number(parts[1]), id]);
  }
  return out;
}

function sendSelfBlocks() {
  if (!Game.net) return;
  const blocks = selfBlockList();
  if (Game.net.isHost) Game.net.broadcast({ t: "self", id: "host", blocks });
  else Game.net.sendToHost({ t: "self", blocks });
}

function setRemoteSelf(id, blocks) {
  const m = new Map();
  for (const b of blocks) m.set(b[0] + "," + b[1], b[2]);
  Game.remoteSelf[id] = m;
}

/* ---------------- food, crafting & combat ---------------- */

/* Lose hp (falling, starvation, slime touches, hurt messages). */
function damagePlayer(amount) {
  const p = Game.player;
  if (p.dead) return;
  p.hp -= amount;
  if (p.hp <= 0) {
    p.hp = 0;
    p.dead = true;
    Game.deathTimer = CONFIG.RESPAWN_DELAY;
    spillInventory();
    UI.showMessage("You died! Your stuff spilled out — go pick it up!",
                   CONFIG.RESPAWN_DELAY * 1000);
  }
}

/* When you die, EVERYTHING you carry leaks out of your pockets as
 * item entities around your body. Race back before they expire (or
 * before a friend nicking them... it's PVP out here!). */
function spillInventory() {
  const p = Game.player;
  for (const slot of Game.inventory) {
    if (!slot) continue;
    spawnDrop(p.x + (Math.random() - 0.5) * 2,
              p.y - 0.5, slot.id, slot.count,
              (Math.random() - 0.5) * 3, -3);
  }
  Game.inventory = new Array(INV_SIZE).fill(null);
}

/* Eat whatever is in the selected hotbar slot (Q key / Eat button). */
function eatSelected() {
  const slot = Game.inventory[Game.selectedIdx];
  if (!slot) return;
  const def = itemDef(slot.id);
  if (!def || def.kind !== "food") {
    UI.showMessage("That's not food!", 1500);
    return;
  }
  Game.hunger = clamp(Game.hunger + def.food.hunger, 0, CONFIG.HUNGER_MAX);
  Game.player.hp = Math.min(CONFIG.MAX_HP, Game.player.hp + def.food.hp);
  slot.count--;
  if (slot.count <= 0) Game.inventory[Game.selectedIdx] = null;
  UI.showMessage("Yum! " + def.name, 1500);
}

/* Craft recipe #idx from the RECIPES list (see items.js). */
function craftRecipe(idx) {
  const r = RECIPES[idx];
  if (!r) return;
  for (const ing of r.in) {
    if (invCount(Game.inventory, ing.id) < ing.count) {
      UI.showMessage("Not enough materials!", 1500);
      return;
    }
  }
  for (const ing of r.in) invRemove(Game.inventory, ing.id, ing.count);
  invAdd(Game.inventory, r.out.id, r.out.count);
  UI.showMessage("Crafted " + itemDef(r.out.id).name + "!", 1500);
}

/* Swap two inventory slots (tap a slot, then tap another one). */
function swapSlots(a, b) {
  if (a === b) return;
  if (a < 0 || b < 0 || a >= INV_SIZE || b >= INV_SIZE) return;
  const t = Game.inventory[a];
  Game.inventory[a] = Game.inventory[b];
  Game.inventory[b] = t;
}

/* How fast do we mine `targetId` with the selected item?
 * Pickaxes speed up rock (stone/coal/iron) and wood; bare hands = 1×. */
function miningSpeed(targetId) {
  const slot = Game.inventory[Game.selectedIdx];
  if (!slot) return 1;
  const def = itemDef(slot.id);
  if (!def || def.kind !== "tool") return 1;
  const rocky = targetId === BLOCKS_IDS.STONE || targetId === BLOCKS_IDS.COAL || targetId === BLOCKS_IDS.IRON;
  const woody = targetId === BLOCKS_IDS.WOOD || targetId === BLOCKS_IDS.LEAVES;
  return (rocky || woody) ? def.speed : 1;
}

/* Damage of the selected item (bare hands = 4). */
function selectedDamage() {
  const slot = Game.inventory[Game.selectedIdx];
  const def = slot ? itemDef(slot.id) : null;
  return (def && def.dmg) || BARE_HAND_DAMAGE;
}

/* Swing at a mob or player at a point (tap / hold on it). */
function attackAt(px, py) {
  if (Game.attackCooldown > 0) return;
  // Tapping a TNT block lights its fuse — boom by hand if you must!
  const ttx = Math.floor(px), tty = Math.floor(py);
  if (Game.world.get(ttx, tty) === BLOCKS_IDS.TNT) { igniteTNT(ttx, tty); return; }
  const mob = mobAtPoint(px, py);
  if (mob) {
    Game.attackCooldown = CONFIG.ATTACK_COOLDOWN;
    damageMob(mob, selectedDamage(), null);
    return;
  }
  const target = playerAtPoint(px, py);
  if (target) {
    Game.attackCooldown = CONFIG.ATTACK_COOLDOWN;
    attackPlayer(target, selectedDamage());
  }
}

/* Swing at the nearest mob OR player (F key / Attack button).
 * CAREFUL: this hits OTHER PLAYERS too — PVP is friendly-fire on! */
function attackWith(target) {
  if (!target || Game.attackCooldown > 0) return;
  const p = Game.player;
  const w = target.w || CONFIG.PLAYER_W;
  const h = target.h || CONFIG.PLAYER_H;
  const dx = (target.x + w / 2) - p.centerX();
  const dy = (target.y + h / 2) - p.centerY();
  if (dx * dx + dy * dy > CONFIG.ATTACK_RANGE * CONFIG.ATTACK_RANGE) return;
  Game.attackCooldown = CONFIG.ATTACK_COOLDOWN;
  if (target.type) damageMob(target, selectedDamage(), null);   // a mob
  else attackPlayer(target, selectedDamage());                  // a player!
}

/* Hurt a mob; when it dies it leaks ITS drop (goo, rotten flesh,
 * chicken, beef…) as an item entity on the ground for anyone to grab. */
function damageMob(mob, dmg, killerConn) {
  // The HOST owns mob hp. Joiners must NOT apply damage locally —
  // the next 'mobs' broadcast would overwrite it ("can't hurt mobs" bug).
  // Just ask the host to do it; the flash & hp arrive via the broadcast.
  if (Game.net && !Game.net.isHost) {
    Game.net.sendToHost({ t: "hitmob", id: mob.id, dmg });
    return;
  }
  mob.hp -= dmg;
  mob.hurt = 1;
  if (mob.hp > 0) {
    broadcastMobs();
    return;
  }
  noteMobGone(mob.id);   // clients must delete this ghost too
  Game.mobs = Game.mobs.filter((m) => m !== mob);
  const drop = (MOB_TYPES[mob.type] || MOB_TYPES.slime).drop;
  if (drop) {
    // 50% chance of a bonus second drop — more loot, same vibe
    const count = drop.count + (Math.random() < 0.5 ? 1 : 0);
    spawnDrop(mob.x + mob.w / 2 - CONFIG.DROP_W / 2,
              mob.y + mob.h / 2 - CONFIG.DROP_H / 2, drop.id, count);
  }
  broadcastMobs();
}

/* ---------------- PVP: players can hit players too ----------------
 * Trust-the-client (same rule as drops): the ATTACKER claims the
 * damage; the victim's own client applies it and handles its own
 * death. A joiner asks the host to relay the hit to the victim. */
function attackPlayer(remote, dmg) {
  if (!Game.net) return;
  const msg = { t: "hitplayer", id: remote.id, dmg };
  if (Game.net.isHost) {
    const conn = Game.net.conns.get(remote.id);
    if (conn) conn.send(msg);
  } else {
    Game.net.sendToHost(msg);
  }
}

/* ---------------- guns & bullets ----------------
 * A gun is just an item with a `gun` stat block (items.js). Firing
 * spawns a projectile; EVERY client simulates bullets locally from the
 * same {t:'shoot'} message, so nobody needs positional sync — bullets
 * live ~1 second and die on the first thing they touch. Damage follows
 * the usual rules: mobs go through damageMob (host-owned), players are
 * hurt by their OWN client (trust-the-client, same as melee). */

/* The gun stats of the currently selected hotbar slot, or null. */
function selectedGun() {
  const slot = Game.inventory[Game.selectedIdx];
  if (!slot) return null;
  const def = itemDef(slot.id);
  return def && def.gun ? def.gun : null;
}

/* Who am I on the network? The host is "host" (same name melee PVP
 * uses); a joiner's own id is its shared connectionId. */
function myNetId() {
  if (!Game.net) return null;
  return Game.net.isHost ? "host"
                        : (Game.net.conn ? Game.net.conn.connectionId : null);
}

/* Attack button / F key: shoot if holding a gun, swing otherwise. */
function attackOrShoot() {
  if (selectedGun()) {
    const { tx, ty } = screenToTile(Input.pointer.sx, Input.pointer.sy);
    shootGun(tx + 0.5, ty + 0.5);
  } else {
    attackWith(nearestTarget(CONFIG.ATTACK_RANGE));
  }
}

function shootGun(aimX, aimY) {
  const gun = selectedGun();
  if (!gun || Game.gunCooldown > 0 || Game.player.dead) return;
  if (invCount(Game.inventory, gun.ammoId) < 1) {
    Game.gunCooldown = gun.rate;
    UI.showMessage("🔫 Out of bullets! Craft more (coal + iron).", 1500);
    return;
  }
  invRemove(Game.inventory, gun.ammoId, 1);
  Game.gunCooldown = gun.rate;

  const p = Game.player;
  const ox = p.centerX(), oy = p.centerY();
  const base = Math.atan2(aimY - oy, aimX - ox);
  for (let i = 0; i < gun.pellets; i++) {
    const ang = base + (i - (gun.pellets - 1) / 2) * gun.spread;
    const b = {
      x: ox, y: oy,
      vx: Math.cos(ang) * gun.speed,
      vy: Math.sin(ang) * gun.speed,
      dmg: gun.dmg, life: gun.life, maxLife: gun.life,
      from: myNetId(), mine: true,
    };
    Game.bullets.push(b);
    // tell everyone else — same numbers, so everyone simulates alike
    if (Game.net && Game.net.isHost)
      Game.net.broadcast({ t: "shoot", from: "host", x: ox, y: oy,
                           vx: b.vx, vy: b.vy, dmg: b.dmg,
                           life: b.life, maxLife: b.maxLife });
    else if (Game.net)
      Game.net.sendToHost({ t: "shoot", x: ox, y: oy,
                            vx: b.vx, vy: b.vy, dmg: b.dmg,
                            life: b.life, maxLife: b.maxLife });
  }
  p.dir = aimX >= ox ? 1 : -1;   // face the way you shot
}

/* A bullet someone else fired — simulate it locally. */
function spawnNetBullet(from, msg) {
  Game.bullets.push({ x: msg.x, y: msg.y, vx: msg.vx, vy: msg.vy,
                      dmg: msg.dmg, life: msg.life, maxLife: msg.maxLife,
                      from, mine: false });
}

/* Fly every bullet: sub-stepped so nothing tunnels through walls.
 * Hits: solid rock (stop), mob (damageMob — host rules apply), or ME
 * (my own client decides my damage — trust-the-client). My own bullets
 * (mine:true) never hurt me. Runs on EVERY client, host included. */
function updateBullets(dt) {
  if (!Game.bullets.length) return;
  const p = Game.player;
  const keep = [];
  for (const b of Game.bullets) {
    b.life -= dt;
    if (b.life <= 0) continue;
    let dead = false;
    const dist = Math.hypot(b.vx, b.vy) * dt;
    const steps = Math.max(1, Math.ceil(dist / 0.3));
    for (let s = 0; s < steps && !dead; s++) {
      b.x += (b.vx * dt) / steps;
      b.y += (b.vy * dt) / steps;
      const tx = Math.floor(b.x), ty = Math.floor(b.y);
      // Shooting TNT lights its fuse — bullets stop there, boom follows.
      if (Game.world.get(tx, ty) === BLOCKS_IDS.TNT) {
        igniteTNT(tx, ty); dead = true; break;
      }
      if (blockIsSolid(Game.world.get(tx, ty))) {
        dead = true; break;
      }
      const mob = mobAtPoint(b.x, b.y);
      if (mob) { damageMob(mob, b.dmg, null); dead = true; break; }
      if (!b.mine && !p.dead &&
          b.x >= p.x && b.x < p.x + p.w && b.y >= p.y && b.y < p.y + p.h) {
        damagePlayer(b.dmg);
        dead = true;
      }
    }
    if (!dead) keep.push(b);
  }
  Game.bullets = keep;
}

/* Is the point (tile units) inside another player? For tap-to-attack. */
function playerAtPoint(px, py) {
  for (const r of Game.remotePlayers) {
    if (px >= r.x && px < r.x + CONFIG.PLAYER_W &&
        py >= r.y && py < r.y + CONFIG.PLAYER_H) return r;
  }
  return null;
}

/* Nearest thing I can hit: a mob OR another player within range. */
function nearestTarget(range) {
  const p = Game.player;
  const best = nearestMob(range);
  let bestD = best ? (best.x - p.x) * (best.x - p.x) + (best.y - p.y) * (best.y - p.y) : range * range;
  let pick = best;
  for (const r of Game.remotePlayers) {
    const dx = (r.x + CONFIG.PLAYER_W / 2) - p.centerX();
    const dy = (r.y + CONFIG.PLAYER_H / 2) - p.centerY();
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; pick = r; }
  }
  return pick;
}

/* ---------------- dropped items (entities on the ground) ---------------- */

/* Drop an item as an entity that falls to the ground and can be
 * picked up by walking over it — that's how you SHARE items with
 * friends: toss it (R key / 📤 button) and they grab it. */
function spawnDrop(x, y, itemId, count, vx = 0, vy = 0, id = null) {
  // ids are strings with a who-made-it prefix: "h3" (host) or "j7" (joiner)
  if (id == null) id = makeEntityId(Game.net && !Game.net.isHost ? "j" : "h");
  const d = makeDrop(id, itemId, count, x, y);
  d.vx = vx; d.vy = vy;
  d.scene = sceneKey();          // drops belong to the scene they were dropped in
  Game.drops.push(d);
  // in multiplayer, tell the host so every client sees the new drop
  if (Game.net && !Game.net.isHost)
    Game.net.sendToHost({ t: "drop", id, x, y, itemId, count, scene: d.scene });
  return d;
}

/* Throw one item from the selected slot onto the ground. */
function dropSelected() {
  const slot = Game.inventory[Game.selectedIdx];
  if (!slot) return;
  const p = Game.player;
  const dir = p.dir || 1;
  const d = spawnDrop(p.centerX() + dir * 0.5 - CONFIG.DROP_W / 2,
                      p.centerY() - CONFIG.DROP_H / 2,
                      slot.id, 1, dir * CONFIG.DROP_THROW_VX, -2);
  d.grace = CONFIG.DROP_PICKUP_DELAY;   // don't insta-pickup your own toss
  slot.count--;
  if (slot.count <= 0) Game.inventory[Game.selectedIdx] = null;
}

/* Is there room in the bag for `count` of `id`? */
function invFits(inv, id, count) {
  let cap = 0;
  for (const s of inv) {
    if (!s) cap += MAX_STACK;
    else if (s.id === id) cap += MAX_STACK - s.count;
  }
  return cap >= count;
}

/* Removes a drop EVERYWHERE: locally, and — in multiplayer — announced
 * so no duplicate can appear. Host: mark it gone (the heartbeat tells
 * every client). Joiner: tell the host (it announces it to everyone).
 * Without this, two friends could pick up the SAME drop = item dupe! */
function removeDropGone(id) {
  const i = Game.drops.findIndex((d) => d.id === id);
  if (i >= 0) Game.drops.splice(i, 1);
  if (!Game.net) return;                    // solo: nothing to announce
  if (Game.net.isHost) {
    if (!Game.goneDropIds.includes(id)) Game.goneDropIds.push(id);
  } else {
    Game.net.sendToHost({ t: "dropgone", id });
  }
}

/* Pick up drops you're standing on. TRUST THE CLIENT: you just take it,
 * then broadcast the disappearance so the item can't be grabbed twice. */
function updatePickups() {
  const p = Game.player;
  if (p.dead) return;
  for (let i = Game.drops.length - 1; i >= 0; i--) {
    const d = Game.drops[i];
    if (d.grace > 0) continue;   // freshly thrown — give it a moment
    if ((d.scene || "main") !== sceneKey()) continue;  // lives in another dimension
    if (!rectsOverlap(p.x, p.y, p.w, p.h, d.x - 0.2, d.y - 0.2,
                      d.w + 0.4, d.h + 0.4)) continue;
    if (!invFits(Game.inventory, d.itemId, d.count)) continue;  // bag full — leave it
    invAdd(Game.inventory, d.itemId, d.count);
    Game.pickedDrops[d.id] = 1;   // remember: never let host sync re-add this one
    removeDropGone(d.id);         // announces the removal to everyone else
    const it = itemOf(d.itemId);
    UI.showMessage("Picked up " + d.count + "× " + it.name, 1500);
  }
}

function mobSnapshot(m) {
  return { id: m.id, type: m.type, x: m.x, y: m.y, w: m.w, h: m.h,
           dir: m.dir, hp: m.hp, maxHp: m.maxHp, hurt: m.hurt };
}

function broadcastMobs() {
  if (Game.net && Game.net.isHost && Game.net.conns.size > 0)
    Game.net.broadcast({ t: "mobs", arr: Game.mobs.map(mobSnapshot),
                         gone: Game.goneMobIds.splice(0) });
}

/* Joiners: follow the host's mob list (positions glide in update()).
 * Uses the generic syncEntities helper in mobs.js — the blink bug
 * ("keep only newly created ones") can't happen twice anymore. */
function syncMobsFromHost(arr, gone) {
  syncEntities(Game.mobs, arr, {
    gone,
    make: (s) => makeMob(s.id, s.type, s.x, s.y),
    update: (m, s) => Object.assign(m, { tx: s.x, ty: s.y, dir: s.dir,
                                         hp: s.hp, maxHp: s.maxHp, hurt: s.hurt }),
  });
}

function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

/* ---------------- the loop ---------------- */

function loop(now) {
  requestAnimationFrame(loop);

  if (!lastTime) lastTime = now;
  let frame = (now - lastTime) / 1000;
  lastTime = now;
  if (frame > 0.25) frame = 0.25;      // tab was inactive — don't teleport
  accumulator += frame;

  while (accumulator >= STEP) {
    update(STEP);
    accumulator -= STEP;
  }

  if (Game.world && Game.player) {
    updateCamera();
    Renderer.draw(Game);
    syncUI();
  }
}

function update(dt) {
  if (Game.state !== "playing") return;
  const p = Game.player;

  // First time in a world? Show the tutorial once (localStorage flag).
  if (typeof Tutorial !== "undefined") Tutorial.maybeAutoShow();

  // day/night (cosmetic, independent per client)
  Game.dayT = (Date.now() / 1000 / CONFIG.DAY_LENGTH) % 1;

  // Light floods from the sun, torches and the player (lighting.js).
  // It is NOT recomputed every physics step — only ~10×/s, and only
  // when something relevant changed (player tile, camera half-tile,
  // sun level, world edits). Recomputing at 60 Hz LAGS.
  lightTimer -= dt;
  if (lightTimer <= 0) {
    lightTimer = 0.1;
    const px = Math.round(p.centerX()), py = Math.round(p.centerY());
    const key = px + "," + py + ","
      + Math.round(Game.camera.x * 2) + "," + Math.round(Game.camera.y * 2) + ","
      + Math.round(sunlightPower(Game.dayT) * 32) + ","
      + Game.world.edits.length;
    if (key !== lightCacheKey) {
      lightCacheKey = key;
      Game.lightMap = computeLightMap(
        Game.world, px, py,
        Game.camera.x - 2, Game.camera.y - 2,
        Game.camera.x + canvas.clientWidth / CONFIG.TILE + 2,
        Game.camera.y + canvas.clientHeight / CONFIG.TILE + 2,
        Game.dayT);
    }
  }

  if (Game.miningCooldown > 0) Game.miningCooldown -= dt;

  // TNT fuses burn down. Host & solo run the show (explosions, damage);
  // joiners just count down so the block BLINKS — their world changes
  // arrive as 'edit' messages from the host.
  if (Game.tntFuses.size) {
    const boom = [];
    for (const [key, t] of Game.tntFuses) {
      const left = t - dt;
      if (left <= 0) {
        Game.tntFuses.delete(key);
        if (!Game.net || Game.net.isHost) boom.push(key);
      } else Game.tntFuses.set(key, left);
    }
    for (const key of boom) {
      const parts = key.split(",");
      explodeTNT(Number(parts[0]), Number(parts[1]));
    }
  }

  if (p.dead) {
    Game.deathTimer -= dt;
    if (Game.deathTimer <= 0) {
      p.x = Game.spawn.x; p.y = Game.spawn.y;
      p.vx = 0; p.vy = 0; p.hp = CONFIG.MAX_HP; p.dead = false;
      Game.hunger = CONFIG.HUNGER_MAX;   // a fresh body, a full stomach
      Game.starveAccum = 0;
      // died inside a domain? You respawn in the overworld — swap back
      if (Game.scene.type === "domain") {
        Game.scene = { type: "main" };
        Game.world = Game.mainWorld;
        Game.sceneEntry = null;
      }
      UI.hideMessage();
    }
  } else {
    const impact = p.update(Game.world, Input.moveDir(), Input.jumpHeld(), dt, Game.selfBlocks);

    // fall damage
    if (impact > CONFIG.FALL_SAFE_SPEED) {
      damagePlayer(Math.round((impact - CONFIG.FALL_SAFE_SPEED) * CONFIG.FALL_DAMAGE_MULT));
    }

    updateInteraction(dt);
  }

  // hunger drains slowly; at zero hunger you start starving
  Game.hunger = Math.max(0, Game.hunger - CONFIG.HUNGER_DRAIN * dt);
  if (Game.hunger <= 0 && !p.dead) {
    Game.starveAccum += CONFIG.STARVE_DPS * dt;
    if (Game.starveAccum >= 1) {
      const whole = Math.floor(Game.starveAccum);
      Game.starveAccum -= whole;
      damagePlayer(whole);
    }
  }

  // mobs: host & solo simulate them; joiners just glide toward updates
  if (Game.attackCooldown > 0) Game.attackCooldown -= dt;
  if (Game.gunCooldown > 0) Game.gunCooldown -= dt;
  if (Game.hurtCooldown > 0) Game.hurtCooldown -= dt;

  updateBullets(dt);   // EVERY client flies its own copy of every bullet

  if (!Game.net || Game.net.isHost) {
    // Mobs only live in the overworld — they PAUSE while you're inside a
    // domain (they'll resume exactly where they were when you return)
    if (Game.scene.type === "main") updateMobs(dt);
    updateDrops(dt);
    for (const m of Game.mobs) {
      // touch damage to ME (passive mobs like cows deal 0)
      // NOTE: use ?? not || — passive mobs deal touchDmg 0, which || would
      // swallow and replace with the slime's damage!
      const mt = MOB_TYPES[m.type] || MOB_TYPES.slime;
      const touch = mt.touchDmg ?? CONFIG.MOB_TOUCH_DAMAGE;
      if (touch > 0 && !p.dead && Game.hurtCooldown <= 0 &&
          rectsOverlap(p.x, p.y, p.w, p.h, m.x, m.y, m.w, m.h)) {
        damagePlayer(touch);
        Game.hurtCooldown = 1;
      }
      // slimes hurt remote players too (host sends them a 'hurt' message)
      if (Game.net && Game.net.isHost) {
        for (const r of Game.remotePlayers) {
          if (rectsOverlap(r.x, r.y, CONFIG.PLAYER_W, CONFIG.PLAYER_H,
                           m.x, m.y, m.w, m.h)) {
            const nowS = Date.now() / 1000;
            if (nowS - (Game.remoteHurtAt[r.id] || 0) > 1) {
              Game.remoteHurtAt[r.id] = nowS;
              const conn = Game.net.conns.get(r.id);
              if (conn) conn.send({ t: "hurt", amount: touch });
            }
          }
        }
      }
    }
  } else {
    const km = Math.min(1, dt * 10);
    for (const m of Game.mobs) {
      m.x += (m.tx - m.x) * km;
      m.y += (m.ty - m.y) * km;
      m.hurt = Math.max(0, m.hurt - dt * 3);
    }
    for (const d of Game.drops) {
      if (d.grace > 0) d.grace -= dt;   // thrown drops become grabbable here too
      d.x += (d.tx - d.x) * km;
      d.y += (d.ty - d.y) * km;
    }
  }

  // Pickup runs for EVERYONE — clients pick up locally and report the
  // pickup to the host, which removes it from the shared list.
  // (BUG FIX: this used to sit inside the host-only branch, so clients
  //  could never pick anything up or receive items from friends.)
  updatePickups();

  // smooth remote players toward their last known positions
  const k = Math.min(1, dt * 10);
  for (const r of Game.remotePlayers) {
    r.x += (r.tx - r.x) * k;
    r.y += (r.ty - r.y) * k;
  }

  // network heartbeat
  if (Game.net) {
    netTimer += dt;
    const interval = 1 / CONFIG.NET_SEND_HZ;
    if (netTimer >= interval) {
      netTimer = 0;
      if (Game.net.isHost) {
        if (Game.net.conns.size > 0) {
          const arr = [{
            id: "host", name: p.name, x: p.x, y: p.y,
            dir: p.dir, hp: p.hp, color: p.color, scene: sceneKey(),
          }];
          for (const r of Game.remotePlayers) arr.push({ id: r.id, name: r.name, x: r.x, y: r.y, dir: r.dir, hp: r.hp, color: r.color, scene: r.scene || "main" });
          Game.net.broadcast({ t: "players", arr });
          Game.net.broadcast({ t: "mobs", arr: Game.mobs.map(mobSnapshot),
                               gone: Game.goneMobIds.splice(0) });
          // `gone` = drops culled since last send (sent-and-cleared, so it stays tiny)
          Game.net.broadcast({ t: "drops", arr: Game.drops.map((d) => {
            const s = dropSnapshot(d); s.scene = d.scene || "main"; return s;  // drops know their scene
          }), gone: Game.goneDropIds.splice(0) });
        }
      } else {
        // `inv` rides along so the host always knows our backpack —
        // that's how it survives disconnects and gets restored on rejoin
        Game.net.sendToHost({ t: "pos", id: "me", name: p.name, x: p.x, y: p.y, dir: p.dir, hp: p.hp, scene: sceneKey(), inv: Game.inventory });
      }
    }
  }
}

function updateCamera() {
  const p = Game.player;
  const viewW = canvas.clientWidth / CONFIG.TILE;
  const viewH = canvas.clientHeight / CONFIG.TILE;
  Game.camera.x = clamp(p.centerX() - viewW / 2, 0, Math.max(0, Game.world.w - viewW));
  Game.camera.y = clamp(p.centerY() - viewH / 2, 0, Math.max(0, Game.world.h - viewH));
}

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

/* ---------------- UI sync ---------------- */

function syncUI() {
  UI.setHp(Game.player.hp, CONFIG.MAX_HP);
  UI.setHunger(Game.hunger, CONFIG.HUNGER_MAX);

  // only rebuild the hotbar DOM when something actually changed
  const key = Game.selectedIdx + "|" +
    Game.inventory.map((s) => (s ? s.id + "x" + s.count : "-")).join(",");
  if (key !== hotbarCacheKey) {
    hotbarCacheKey = key;
    UI.updateHotbar(Game.inventory, Game.selectedIdx);
    UI.refreshInventory(Game.inventory);
  }
}

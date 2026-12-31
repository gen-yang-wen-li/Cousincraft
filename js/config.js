/* ============================================================
 * config.js — ALL the game's tunable numbers live here.
 * Want to change jump height, world size, speed? Edit this file!
 * ============================================================ */

const CONFIG = {
  // ---- rendering ----
  TILE: 24,               // pixel size of one tile (was 16 — zoomed in!)

  // ---- world ----
  WORLD_W: 400,           // world width in tiles
  WORLD_H: 200,           // world height in tiles
  DAY_LENGTH: 240,        // seconds for a full day/night cycle

  // ---- player physics (units are tiles & seconds) ----
  MOVE_SPEED: 5.5,        // running speed (tiles/sec)
  JUMP_VELOCITY: 11.5,    // jump strength (tiles/sec upward)
  GRAVITY: 28,            // downward acceleration (tiles/sec^2)
  MAX_FALL: 20,           // terminal fall speed
  PLAYER_W: 0.75,         // player hitbox width in tiles
  PLAYER_H: 1.75,         // player hitbox height in tiles
  MAX_HP: 100,
  FALL_SAFE_SPEED: 13,    // land slower than this = no damage
  FALL_DAMAGE_MULT: 3,    // hp lost per (impact speed − safe speed) on landing
  RESPAWN_DELAY: 3,       // seconds after death

  // ---- hunger & food ----
  HUNGER_MAX: 100,
  HUNGER_DRAIN: 0.2,      // hunger lost per second (~8 min per full bar)
  STARVE_DPS: 2,          // hp lost per second while hunger is 0

  // ---- combat ----
  ATTACK_COOLDOWN: 0.4,   // seconds between swings
  ATTACK_RANGE: 2.5,      // how close a mob must be for the F key

  // ---- mobs (see mobs.js) ----
  MOB_CAP: 6,             // max mobs alive at once
  MOB_SPAWN_EVERY: 2.5,   // seconds between spawn attempts at night
  MOB_MAX_HP: 30,
  MOB_TOUCH_DAMAGE: 8,    // hp lost when a slime touches you
  MOB_DESPAWN_DIST: 60,   // mobs farther than this vanish

  // ---- interaction ----
  REACH: 5,               // how far (in tiles) you can mine/place
  MINE_COOLDOWN: 0.05,    // small pause between block breaks
  SELF_BLOCK_ALPHA: 0.55, // see-through-ness of personal platform blocks

  // ---- dropped items (entities on the ground) ----
  DROP_W: 0.5,            // drop hitbox width in tiles
  DROP_H: 0.5,            // drop hitbox height in tiles
  DROP_PICKUP_DELAY: 0.8, // seconds before a THROWN item can be picked up
  DROP_LIFETIME: 180,     // seconds until an untouched drop despawns
  DROP_MAX: 40,           // max drops in the world at once
  DROP_THROW_VX: 5,       // horizontal speed when you toss an item by hand

  // ---- light (see lighting.js) ----
  LIGHT_RANGE: 14,        // how far light travels from the player (tiles)
  LIGHT_STEP_AIR: 0.09,   // brightness lost per AIR tile travelled
  LIGHT_STEP_SOLID: 0.3,  // brightness lost per SOLID block (walls eat light!)
  LIGHT_MIN: 0.06,        // below this it's pitch black
  LIGHT_NIGHT_SUN: 0.15,  // leftover "moonlight" at midnight — the sun's reach shrinks at night

  // ---- multiplayer (PeerJS) ----
  // PeerJS connects to its FREE public matchmaking server for handshakes.
  // We never run a game server — all game data goes peer-to-peer.
  PEER_PREFIX: "cousincraft-v1-",   // all room ids start with this
  NET_SEND_HZ: 10,                  // how often positions are sent (per second)

  // ---- chat ----
  CHAT_MAX_LEN: 140,     // characters per message
  CHAT_SHOW_MS: 9000,    // how long a message floats on screen
  CHAT_SHOW_COUNT: 6,    // newest N messages stay visible at once
  CHAT_MAX_MSGS: 20,     // history kept in memory (rendered newest N)

  // Optional ICE servers for the WebRTC handshake. Left empty, PeerJS uses
  // its free cloud STUN/TURN — which is often broken and fails behind strict
  // NATs (symmetric NAT, CGNAT). For reliable internet play, run your own
  // TURN server (e.g. coturn on a cheap VPS) and paste it here:
  //   ICE_SERVERS: [{ urls: "turn:myserver.example.com:3478",
  //                  username: "user", credential: "pass" }],
  ICE_SERVERS: null,

  // ---- inventory ----
  HOTBAR_SIZE: 9,         // hotbar slots — they all start EMPTY,
                          // you fill them by mining/looting/crafting
  BACKPACK_SIZE: 36,      // backpack slots in the inventory menu
                          // (total = HOTBAR_SIZE + BACKPACK_SIZE = 45)

  // ---- TNT ----
  TNT_FUSE: 3,            // seconds from ignition to BOOM
  TNT_RADIUS: 2.6,        // blast radius in tiles (blocks, mobs & players)
  TNT_DAMAGE: 40,         // damage at the blast centre (falls off with distance)

  // ---- Chests ----
  CHEST_SLOTS: 27,        // storage slots per chest (3 rows of 9)
  // DOMAINS: pocket dimensions you can build inside. Each Domain Block
  // opens its own little world; subdomains nest up to DOMAIN_MAX_DEPTH deep.
  DOMAIN_W: 60,           // pocket width in tiles
  DOMAIN_H: 40,           // pocket height in tiles
  DOMAIN_MAX_DEPTH: 3,    // overworld → domain → subdomain → deeper subdomain
};

/* handy shortcuts used everywhere else */
const WORLD_W = CONFIG.WORLD_W;
const WORLD_H = CONFIG.WORLD_H;
const INV_SIZE = CONFIG.HOTBAR_SIZE + CONFIG.BACKPACK_SIZE;  // 9 hotbar + 36 backpack

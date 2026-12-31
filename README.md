# 🌍 Cousincraft

A tiny Terraria-like sandbox game that runs **entirely in your browser**.
Mine blocks, build stuff, survive the night — and play together with your
cousins over the internet. No installs, no game server, no accounts.

## ▶️ How to run it

The game is just a folder of HTML/CSS/JS files — but browsers won't let a
page load its own files from a plain `file://`, so you need to run a tiny
static web server. Any of these work:

**On a computer** (from the Cousincraft folder):

    python3 -m http.server 8000

Then open <http://localhost:8000> in your browser. (If you don't have
Python, `npx serve`, VS Code's "Live Server" extension, or any static
server app does the same job.)

**On an Android phone:** install any "HTTP Server" app from the Play Store
(e.g. "Simple HTTP Server"), point it at the unzipped folder, start it, and
open the address it shows. Playing online? Chrome on Android is the best bet.

## 👥 How multiplayer works

1. One player clicks **🌍 Host a world** and types a short **room code**
   (e.g. `CUZ1`). That player's browser *is* the game host.
2. Everyone else clicks **🔗 Join a world**, types the same room code,
   and connects directly to the host.
3. All game data (positions, block changes) goes **peer-to-peer** between
   browsers. PeerJS only uses its free public matchmaking server to help
   players find each other for the first handshake — there is **no game
   backend** anywhere. If the host closes the tab, the world ends.

Everyone needs internet, but only the host's machine simulates the world
state for newcomers; after joining, everyone sees the same blocks.

**Joiner stuck at "Knocking on room…"?** The handshake with the matchmaking
server worked, but the *direct* peer-to-peer path failed — almost always a
NAT/firewall issue (symmetric NAT or carrier CGNAT on phone networks are the
usual culprits; PeerJS's free TURN relay is unreliable). The game now retries
automatically and tells you when it's blocked instead of hanging silently.
If it never connects over the internet (but works on the same Wi-Fi), you
need a real TURN relay: run `coturn` on any cheap VPS and put it in
`CONFIG.ICE_SERVERS` in `js/config.js` — see the comment there.

## 🎮 Controls

**Desktop (keyboard + mouse):**

| Action        | Keys                                  |
|---------------|---------------------------------------|
| Move          | `A` / `D` or `←` / `→`                |
| Jump          | `Space`, `W` or `↑`                   |
| Mine a block  | **hold Left-click** on the block      |
| Place a block | **Right-click**                       |
| Pick a slot   | number keys `1`–`9` or mouse wheel    |
| Inventory     | `E` or `I`                            |
| Crafting      | `C`                                   |
| Eat           | `Q`                                   |
| Swing attack  | `F` (hits the nearest mob **or player**) |
| Drop an item  | `R`                                   |
| Save world    | `P`                                   |
| Chat          | `T` or `Enter` (Enter sends, Esc cancels) |

**Phone / tablet (touch):**

- The game goes **fullscreen** (and tries landscape) automatically when you
  press Solo/Host/Join. If your browser refuses, it just stays windowed.
- The on-screen buttons (◀ ▶ ⤒ ⛏ 🎒 ⚒ 🍖 📤 💾) are **drawn on the canvas**
  and **resize to fit your screen** — corners hug the edges, buttons shrink
  on small phones, and held buttons light up so you know your thumb landed.
- ◀ ▶ (bottom left) move, ⤒ jumps.
- Tap and hold the world to **mine**.
- Tap **⛏** to switch to **🧱 place mode**, then tap a block to place it.
  Tap the button again to go back to mining.
- Tap a hotbar slot to select it.
- 🎒 opens your inventory (tap two slots to swap them), ⚒ opens crafting,
  🍖 eats food from your inventory, 📤 drops the selected item, 💬 opens
  chat, 💾 saves.
- Tap and hold a mob (or a player!) to attack it — or press `F`.
- Bonus: you automatically step up 1-tile ledges while walking — no jump
  needed for small steps (see the step-up branch in `js/player.js`).

### 💬 Chat (multiplayer)

- Press **`T`** (or **`Enter`**) to open the chat bar, type, then **Enter**
  to send — **Esc** cancels. On phones, tap **💬**.
- Messages float above the world (bottom-left) for a few seconds, newest 6.
- In multiplayer they travel through the hub: joiners ask the host, the
  host relays to everyone (senders ignore their own echo). Solo chat just
  stays on your screen — it's cosmetic, never saved.

### 🎁 Dropped items & giving things to friends

- Broken blocks and dead slimes drop their loot as little **bobbing item
  entities** on the ground — walk over one to pick it up.
- Press `R` (or tap 📤) to throw **1 item** from your selected hotbar slot.
  Perfect for giving stuff to friends: drop a pile, let them walk over it!
- In multiplayer, drops sync through the host, so everyone sees (and can
  grab) the same items on the ground.

### 🍗 Food, mobs & crafting

- **Hunger**: the orange bar under your heart drains slowly. At zero you
  start losing health — eat apples (chop leaves!) or craft bandages.
- **Mobs**: slimes & zombies roam at **night**; chickens & cows wander by
  **day**. Everything flashes white when hit and drops loot as an entity.

| Mob | When | Behavior | Touch damage | Drops |
|---|---|---|---|---|
| 🟢 Slime | night | hops toward you | yes | goo |
| 🧟 Zombie | night | walks toward you, slower but tanky | yes | rotten flesh |
| 🐔 Chicken | day | wanders, never fights back | no | raw chicken |
| 🐮 Cow | day | wanders, mooo | no | beef ×2 |

Ground mobs (zombies, cows & chickens) **climb 1-tile steps** automatically —
just like you do — so a single step won't stop a chase. Slimes instead
**leap over walls**, which suits their hoppy style.

Swords hit harder than bare hands. Rotten flesh is gross (it costs you
hunger) but still food; chicken and beef fill you right up.

- **🕯️ Torches**: craft **coal ×1 + wood ×1 → 2 torches** (⚒ crafting menu).
  Place them in dark caves — they glow, light the walls around them, and
  flicker. At **night** the world itself is genuinely dark: sunlight reach
  shrinks, so a torch is your best friend until dawn.

### 🧨 TNT

- **Craft**: coal ×2 + wood ×2 → **1 TNT**, then place it like any block.
- **Light it**: shoot it with a bullet, or tap it with your hand.
- After a **3-second fuse** — watch it blink white! — it blows a ~2.6-tile
  hole: blocks vanish (**bedrock survives!**), mobs and players near the
  blast take heavy damage, and **neighbouring TNT chain-explodes**.
  In multiplayer the host runs every explosion, so nobody's screen disagrees.
  Use with caution. 💥

### 📦 Chests

- **Craft**: wood ×8 → **1 Chest**, then place it like any block.
- When you're close, a **Tap to open** button appears right below the chest —
  no need to hunt for the right tile. (This button system is modular: future
  activatable blocks like doors or furnaces will reuse it.)
- **Tap a chest** (or its button) to open it: 27 storage slots. Tap a chest
  slot to **take** that stack into your backpack; tap one of **your** slots to
  **put** a stack in (matching stacks merge automatically).
- Close it with the **✕ button**, or tap the chest tile again.
- **Break or blow up a chest** and everything inside spills onto the ground —
  don't stash your goods next to TNT! 😅
- Chests sync between players like terrain edits, and **save files carry
  every chest** with its contents.

### 🌀 Domains — your own pocket world!

- **Craft**: iron ×3 + coal ×2 → **1 Domain Block**, then place it anywhere.
- Stand close and an **Enter domain** button appears below the block — tap
  it to slip into your own little pocket dimension (60×40 tiles) and build
  whatever you like in it: houses, arenas, farms…
- Every domain has a **Domain Mirror** (the teal portal) standing in the
  middle. It is **unbreakable**, so you can never get stranded! Stand close
  and an **Exit domain** button appears — tap it to return to the exact spot
  you were standing on before you entered.
- **Subdomains**: place a Domain Block *inside* a domain and it opens a
  smaller world inside that world — up to **3 levels deep**. Every level has
  its own mirror leading back up one level.
- The same block position always opens the same domain: break the block,
  carry it with you, place it again — your builds are still waiting inside.
- Domains are **mobs-free**: nothing chases you in there (overworld mobs
  simply pause while you're away and resume where they were).
- In multiplayer, domains sync: a new pocket is adopted by the host and
  announced to everyone. Terrain is generated **deterministically from the
  domain's id**, so only the *edits* players make inside travel over the
  network — and every edit/drop/chest message is tagged with its scene.
- **Save files carry every domain** (id + edits), plus which scene you were
  standing in when you saved — save inside a domain and you load back into it.

### ⚔️ PVP — careful, friendly fire!

In multiplayer your swing (`F` / tap-and-hold) hits the nearest **mob OR
player** in range. If you swing at a friend, it HURTS them — so aim before
you swing! Death is not the end:

### 💀 When you die, your items spill

Everything in your backpack lands on the ground as drop entities around
your body. Run them down before someone else (or a zombie) gets there —
or before they time out and vanish. Then find a quiet spot and eat.
- **Crafting**: press `C`, tap a greyed-out row when you have the
  ingredients, and the result goes straight into your inventory.
- **Inventory**: press `E` — tap one slot, then another, to swap them.
  Everything starts **empty**: mine and craft to fill it up.

### 💾 Saving & loading (every mode, phones included)

- Press **`P`** (or tap the **💾** button) to save — the game **downloads a
  file** (`cousincraft-save-<date>.json`) holding the world seed, every
  terrain change, your position, health, hunger, your **whole backpack**,
  and your platform blocks. It also keeps a quiet backup in the browser.
- Works in **solo, host AND join** modes — and on phones/tablets, where
  there's no `P` key (the 💾 button is always in the HUD).
- To load: menu → **📂 Load world from file** → pick the save. It rebuilds
  the world exactly. **No room code typed?** You play **solo**. **Room code
  typed first?** The loaded world is **hosted in that room** — friends join
  with the same code and see your world.
- The file is plain JSON — copy it to another device, or to a friend.
- ⚠️ Saves from **before torches existed** may mix up tools, since item ids
  shifted by 10 when the torch took id 10. Re-craft your tools after loading
  an old world.

### 💡 Light & dark caves

- The world has a **light map**: sunlight and open air are bright, but deep
  underground light fades tile by tile — caves and sealed rooms go properly
  **dark**, and you can barely make out mobs as faint silhouettes.
- Light is computed **on your device only** (each player sees their own
  light) — no extra network traffic, same as everything visual.
- The knobs live in `js/config.js`: `LIGHT_RANGE`, `LIGHT_STEP_AIR`,
  `LIGHT_STEP_SOLID`, `LIGHT_MIN`. Want longer cave vision? Raise them.

### 🆙 Climbing with platform blocks

While in **🧱 place mode** (or with right-click on desktop), aim at the
**lower half of your own body**. Instead of a normal block you place a
see-through **platform block** with a dashed outline:

- It's solid **only for you** — other players walk right through it.
- It **lifts you up** one tile the moment you place it under your feet.
- Jump, place another one below you, repeat — instant vertical climbing!

It costs one block from your hotbar, and everyone sees your ghost blocks so
they know what you're standing on.

Watch out: falling more than a few tiles hurts, and at night it gets dark —
build a shelter before midnight! ☠️

## 🗺️ What's in the folder

| File            | Job                                                    |
|-----------------|--------------------------------------------------------|
| `index.html`    | the page skeleton: menu, HUD, canvas, buttons          |
| `css/style.css` | looks of the menu, HUD and touch buttons               |
| `peerjs.js`     | the library that connects players to each other        |
| `js/config.js`  | **all the tunable numbers** (speed, gravity, world…)   |
| `js/blocks.js`  | the block registry (colors, hardness, drops)           |
| `js/items.js`   | tools, swords, food + the crafting recipe list         |
| `js/worldgen.js`| turns a seed into terrain (hills, caves, ores, trees)  |
| `js/world.js`   | the tile map + "edit history" for multiplayer sync     |
| `js/player.js`  | player physics: gravity, jumping, collisions           |
| `js/mobs.js`    | mobs (slime/zombie/chicken/cow): spawn, AI, damage, loot |
| `js/input.js`   | keyboard, mouse and touch → game actions               |
| `js/renderer.js`| draws the world, sky, day/night, players and mobs      |
| `js/ui.js`      | menu, hp/hunger bars, hotbar, inventory, crafting      |
| `js/net.js`     | PeerJS multiplayer plumbing                            |
| `js/main.js`    | the game loop that ties everything together            |

## 🔧 How to mod it

### Add a new block

1. Open `js/blocks.js` and add one line to the `BLOCKS` list (use the next
   free id — the last one right now is `9`):

   ```js
   { id: 10, key: "copper", name: "Copper Ore", color: "#b87333", shade: "#a9682d",
     solid: true, hardness: 1.3, drop: 10 },
   ```

2. To make it placeable, add `BLOCKS_IDS.COPPER` to `CONFIG.HOTBAR` in
   `js/config.js` (the hotbar shows up to 7–9 slots; number keys `1`–`9`
   pick them automatically).

3. Reload the page. Done! 🎉

### Tweak the physics

Everything lives in `js/config.js`. Some fun experiments:

- `GRAVITY: 28` → try `10` for moon physics 🌙
- `JUMP_VELOCITY: 11.5` → make the player super-jumpy
- `MOVE_SPEED: 5.5` → superspeed runners
- `DAY_LENGTH: 240` → shorter nights, or eternal noon
- `REACH: 5` → mine from farther away (god-mode arms)

### Change how the world looks

- Block colors/textures: `color` and `shade` in `js/blocks.js` (the renderer
  draws a two-tone checkerboard from them).
- Sky colors and the night darkness: top of `js/renderer.js`
  (`_drawSky` and the `dark` value in `draw`).
- Terrain shape: `js/worldgen.js`.

### Rules for editing

- No build step, no modules — every file is a plain `<script>` that adds a
  global (`CONFIG`, `BLOCKS`, `Renderer`, …). Save and refresh to test.
- Load order matters (see `index.html`): a file can only use things from
  files **above** it.
- Broke something? Run the smoke test (needs Node.js): `node tests/smoke-test.js`
  It plays the game without a browser and checks physics, mining, placing…

Have fun breaking things — that's how you learn! 🛠️

## 🔌 Multiplayer sync rules (read before adding any new feature)

**Why features keep breaking in multiplayer:** in solo mode there is ONE copy
of the game. In multiplayer there are N copies (host + every client) stitched
together by network messages. Every feature that adds state (mobs, drops,
platforms, food…) secretly adds a second job: *making the copies agree.*
Solo testing proves the feature works — it proves nothing about agreement.

### Who decides what (authority table)

| State | Authority | What the other side does |
|---|---|---|
| World terrain edits | Host records + relays | Clients apply `{t:'edit'}` (tagged with `scene`) |
| Domains (pocket dimensions) | Host adopts + rebroadcasts `{t:'domain'}` | Clients build the pocket shell; terrain is deterministic from the id, only edits travel |
| Mobs (physics, damage, deaths) | **Host** | Clients only draw + glide; damage is REQUESTED via `{t:'hitmob'}` |
| Drop physics + cleanup | **Host** | Clients draw + glide; pickup is local, trusted |
| Your own player position | You | Host relays to everyone (`{t:'pos'}`) |
| Your platform blocks | You | Host relays a summary (`{t:'self'}`) |
| Your inventory | You | Never leaves your machine |

**Rule of thumb: exactly one side decides each fact.** If two sides both
mutate the same thing, the next heartbeat overwrites one of them — that was
the old "clients couldn't hurt mobs" bug.

### The merge rules (for every sync function)

1. **Never remove** shared entities on a heartbeat — merge additively by id,
   and update existing ones' positions (`tx`/`ty`). Removal happens only via
   local pickup (tombstoned in `Game.pickedDrops`) or the host's `gone` list.
   (Doing it wrong caused both the blink bug and the floating-drops bug.)
2. **Snapshots must include every field a client draws** — leave one out and
   clients invent it (grace, count, positions…).
3. **Ids are strings** (`"h3"` host, `"j7"` joiner) and NEVER enter
   arithmetic — `"j7" + 1` is string soup, and `Math.sin("…j7")` is NaN,
   which draws NOTHING (that bug hid every drop on clients for days).
4. **New feature checklist:** who owns it? → what message carries it? →
   does the host adopt it? → how do clients merge it? → is the renderer
   id-safe? → is there a joiner-mode test (`Game.net = {isHost:false, …}`)?
   Skipping any box is how every bug on this page was born.

Have fun breaking things — that's how you learn! 🛠️

---
Made with ❤ by **AI** *slaves*!.

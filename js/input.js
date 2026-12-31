/* ============================================================
 * input.js — keyboard, mouse and touch.
 *
 * Turns raw browser events into simple questions main.js can
 * ask every frame: "am I moving left?" (Input.moveDir()),
 * "did I just right-click?" (Input.consumePlace()), etc.
 * ============================================================ */

const Input = {
  isTouch: 'ontouchstart' in window,     // phone or tablet?
  mode: 'mine',                          // 'mine' | 'place' (⛏/🧱 button toggles)
  pointer: { sx: 0, sy: 0, down: false },// finger/mouse in screen px + held?
  selected: 0,                           // current hotbar slot (0-based)

  _keys:  { left: false, right: false, jump: false },
  _touch: { left: false, right: false, jump: false },
  _holds: {},             // pointerId -> held button ('left'/'right'/'jump')

  // ---------- "activate" buttons under nearby blocks ----------
  // Every block listed in BLOCK_ACTIONS (blocks.js) grows a little button
  // just BELOW it when the player is close. The renderer draws exactly the
  // rects returned here and pointerdown hit-tests the same ones — same
  // single-source-of-truth trick as touchLayout().
  blockButtons() {
    const out = [];
    if (typeof Game === "undefined" || !Game.world || Game.state !== "playing") return out;
    if (typeof BLOCK_ACTIONS === "undefined") return out;
    const TILE = CONFIG.TILE;
    const ox = Math.round(Game.camera.x * TILE);   // same transform as the renderer
    const oy = Math.round(Game.camera.y * TILE);
    const p = Game.player;
    const pcx = p.x + CONFIG.PLAYER_W / 2;         // player center (tile units)
    const pcy = p.y + CONFIG.PLAYER_H / 2;

    for (const key in BLOCK_ACTIONS) {
      const a = BLOCK_ACTIONS[key];
      const id = Number(key);
      const range = a.range || CONFIG.REACH || 5;
      const R = Math.ceil(range) + 1;              // scan window around the player
      const cx = Math.floor(pcx), cy = Math.floor(pcy);
      for (let ty = cy - R; ty <= cy + R; ty++) {
        for (let tx = cx - R; tx <= cx + R; tx++) {
          if (Game.world.get(tx, ty) !== id) continue;
          const dx = (tx + 0.5) - pcx, dy = (ty + 0.5) - pcy;
          if (dx * dx + dy * dy > range * range) continue;
          out.push({ tx, ty, id, label: a.label, action: a.action,
                     dist: Math.abs(dx) + Math.abs(dy) });
        }
      }
    }

    // World position → screen rect, sitting just under the block. The width
    // is estimated from the label length (NO measureText) so the rect input
    // hit-tests is pixel-identical to the rect the renderer draws.
    const btns = out.map((b) => {
      const w = Math.max(90, b.label.length * 8 + 24);
      const h = 30;
      return { x: b.tx * TILE - ox + TILE / 2 - w / 2,
               y: b.ty * TILE - oy + TILE + 4,
               w, h, tx: b.tx, ty: b.ty, id: b.id,
               label: b.label, action: b.action, dist: b.dist };
    });
    btns.sort((p, q) => p.dist - q.dist);          // nearest block's button first
    // Nudge overlapping buttons downward (two chests side by side stay readable).
    for (let i = 1; i < btns.length; i++) {
      for (let j = 0; j < i; j++) {
        const a = btns[j], b = btns[i];
        if (b.x < a.x + a.w && b.x + b.w > a.x &&
            b.y < a.y + a.h && b.y + b.h > a.y) b.y = a.y + a.h + 4;
      }
    }
    return btns;
  },

  /* Where the canvas-drawn touch buttons live, for the CURRENT screen
   * size. The renderer draws them, this file hit-tests them — one
   * layout function, so they can never drift apart. Sizes shrink on
   * small screens and everything hugs the corners with a margin. */
  touchLayout(w, h) {
    const B = Math.max(44, Math.min(64, Math.min(w, h) * 0.11));  // button size
    const M = 14;                                                  // screen margin
    const gap = Math.max(6, B * 0.15);
    const btns = [];
    const add = (id, label, x, y, kind) => btns.push({ id, label, x, y, size: B, kind });

    // bottom-left: walk
    add('left',  '◀', M, h - M - B, 'hold');
    add('right', '▶', M + B + gap, h - M - B, 'hold');

    // bottom-right: jump + mine/place toggle
    add('jump', '⤒', w - M - B, h - M - B, 'hold');
    add('mode', this.mode === 'place' ? '🧱' : '⛏', w - M - 2 * B - gap, h - M - B, 'mode');

    // item row above the right cluster (right-aligned): bag/craft/eat/drop/chat/save
    const row = [['bag', '🎒'], ['craft', '⚒'], ['eat', '🍖'], ['drop', '📤'], ['chat', '💬'], ['save', '💾']];
    let x = w - M - B;
    const y2 = h - M - 2 * B - gap;
    for (const [id, label] of row) {
      add(id, label, x, y2, 'tap');
      x -= B + gap;
    }
    return btns;
  },

  /* A finger landed on a canvas button — do its job instead of mining. */
  _pressButton(b, pointerId) {
    if (b.kind === 'hold') {
      this._touch[b.id] = true;
      this._holds[pointerId] = b.id;   // remember WHO is holding it
    } else if (b.kind === 'mode') {
      this.setMode(this.mode === 'mine' ? 'place' : 'mine');
    } else if (b.id === 'bag')   { UI.toggleInventoryPanel(); }
    else if (b.id === 'craft') { UI.toggleCraftPanel(); }
    else if (b.id === 'eat')   { UI.onEat && UI.onEat(); }
    else if (b.id === 'drop')  { UI.onDrop && UI.onDrop(); }
    else if (b.id === 'chat')  { UI.openChat(); }
    else if (b.id === 'save')  { UI.onSave && UI.onSave(); }
  },
  _rightClick: false,      // one right-click waiting to be consumed
  _tap: null,              // one touch tap waiting (used for placing)
  _selectPending: false,   // a hotbar pick waiting to be consumed
  _invPending: false,      // E / I pressed once, waiting for main.js
  _craftPending: false,    // C pressed once
  _eatPending: false,      // Q pressed once
  _attackPending: false,   // F pressed once
  _dropPending: false,     // R pressed once — throw an item
  _savePending: false,     // P pressed once — save the game
  _chatPending: false,     // T / Enter pressed once — open the chat bar
  _pausePending: false,    // Esc pressed once — toggle the pause menu

  // Called once by main.js at load.
  init() {
    const canvas = document.getElementById('game');
    this.canvas = canvas;
    this._wireKeyboard();
    this._wirePointer(canvas);
  },

  // ---------- keyboard ----------

  _wireKeyboard() {
    window.addEventListener('keydown', (e) => this._key(e, true));
    window.addEventListener('keyup',   (e) => this._key(e, false));
  },

  _key(e, down) {
    // Don't steal keys while typing your name in the menu!
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;

    switch (e.code) {
      case 'KeyA': case 'ArrowLeft':  this._keys.left  = down; break;
      case 'KeyD': case 'ArrowRight': this._keys.right = down; break;
      case 'Space': case 'KeyW': case 'ArrowUp': this._keys.jump = down; break;
      // One-shot "just pressed" keys — main.js consumes them:
      case 'KeyE': case 'KeyI':  if (down) this._invPending    = true; break;
      case 'KeyC':               if (down) this._craftPending  = true; break;
      case 'KeyQ':               if (down) this._eatPending    = true; break;
      case 'KeyR':               if (down) this._dropPending   = true; break;
      case 'KeyP':               if (down) this._savePending   = true; break;
      case 'KeyF':               if (down) this._attackPending = true; break;
      case 'KeyT': case 'Enter': case 'NumpadEnter':
        if (down) this._chatPending = true; break;
      case 'Escape':
        if (down) this._pausePending = true; break;
      default:
        // Digit1..Digit9 pick a hotbar slot
        if (down && e.code.startsWith('Digit')) {
          const n = Number(e.code.slice(5)) - 1;
          if (n >= 0 && n < (CONFIG.HOTBAR_SIZE || 9)) {
            this.setSelection(n);
            this._selectPending = true;
          }
        }
        return;
    }
    e.preventDefault();  // stop Space/arrows from scrolling the page
  },

  // ---------- mouse & touch on the canvas ----------

  _wirePointer(canvas) {
    canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.pointer.sx = e.clientX;
      this.pointer.sy = e.clientY;

      // Chat bar open? A tap anywhere else on the canvas just dismisses it —
      // no mining, no placing, no accidental swings while you're talking.
      if (typeof UI !== 'undefined' && UI.isChatOpen && UI.isChatOpen()) {
        UI.closeChat();
        return;
      }

      // Touch screens: first check the canvas-drawn buttons. If a finger
      // is on one, it does its job — it must NOT also start mining.
      if (e.pointerType !== 'mouse' && Input.isTouch) {
        const w = canvas.clientWidth || window.innerWidth;
        const h = canvas.clientHeight || window.innerHeight;
        for (const b of this.touchLayout(w, h)) {
          if (e.clientX >= b.x && e.clientX <= b.x + b.size &&
              e.clientY >= b.y && e.clientY <= b.y + b.size) {
            this._pressButton(b, e.pointerId);
            return;
          }
        }
        // Joiners reach the game without a tap-gesture, so browsers block
        // fullscreen there — retry on the first finger-down. Fails silently.
        try {
          if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
            document.documentElement.requestFullscreen().catch(() => {});
          }
        } catch (err) { /* not allowed — stay windowed */ }
      }

      // Buttons that appear under activatable blocks (BLOCK_ACTIONS in
      // blocks.js) — e.g. "Tap to open" below a chest. Tap = activate it,
      // never mine the tile underneath.
      if (e.button !== 2) {
        for (const b of this.blockButtons()) {
          if (e.clientX >= b.x && e.clientX <= b.x + b.w &&
              e.clientY >= b.y && e.clientY <= b.y + b.h) {
            b.action(b.tx, b.ty);
            return;
          }
        }
      }

      // Chests: tap/click one to open or close its storage panel — that
      // tap must NOT also start mining the tile.
      if (e.button !== 2 && typeof Game !== "undefined" && Game.state === "playing") {
        const t = screenToTile(e.clientX, e.clientY);
        if (Game.world.get(t.tx, t.ty) === BLOCKS_IDS.CHEST) {
          if (UI.isChestOpen() && UI.chestAt.x === t.tx && UI.chestAt.y === t.ty)
            UI.closeChest();
          else if (inReach(t.tx, t.ty)) UI.openChest(t.tx, t.ty);
          else UI.showMessage("Too far away — walk closer!", 1200);
          return;
        }
      }

      if (e.button === 2) {
        this._rightClick = true;                       // right-click = place
      } else {
        this.pointer.down = true;                      // left button / finger held
        if (e.pointerType !== 'mouse') {
          this._tap = { sx: e.clientX, sy: e.clientY }; // remember for placing
        }
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      this.pointer.sx = e.clientX;
      this.pointer.sy = e.clientY;
    });

    const up = (e) => {
      this.pointer.down = false;
      // release whichever canvas button THIS finger was holding
      if (e && e.pointerId !== undefined && this._holds[e.pointerId]) {
        this._touch[this._holds[e.pointerId]] = false;
        delete this._holds[e.pointerId];
      }
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);

    // No boring right-click menu on the canvas — right-click places blocks!
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    // Mouse wheel over the canvas = pick a hotbar slot
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.setSelection(this.selected + (e.deltaY > 0 ? 1 : -1));
      this._selectPending = true;
    }, { passive: false });
  },

  // (The old DOM touch buttons are gone — see touchLayout() above:
  //  the renderer draws them, this file hit-tests them.)

  setMode(m) {
    this.mode = m;   // the ⛏/🧱 label is drawn by the renderer from this.mode
  },

  // ---------- questions main.js asks ----------

  // -1 = left, 1 = right, 0 = standing still.
  moveDir() {
    const L = this._keys.left  || this._touch.left;
    const R = this._keys.right || this._touch.right;
    if (L && !R) return -1;
    if (R && !L) return  1;
    return 0;
  },

  jumpHeld() {
    return this._keys.jump || this._touch.jump;
  },

  // One place action per call: right-click on desktop, or a tap
  // while 🧱 (place) mode is active on touch. Returns {sx, sy} | null.
  consumePlace() {
    if (this._rightClick) {
      this._rightClick = false;
      return { sx: this.pointer.sx, sy: this.pointer.sy };
    }
    if (this.isTouch && this.mode === 'place' && this._tap) {
      const t = this._tap;
      this._tap = null;
      return { sx: t.sx, sy: t.sy };
    }
    return null;
  },

  // One hotbar pick per call: slot index or null.
  consumeSelect() {
    if (!this._selectPending) return null;
    this._selectPending = false;
    return this.selected;
  },

  // Let main.js (or a hotbar tap) move the selection to a slot.
  setSelection(i) {
    const max = (CONFIG.HOTBAR_SIZE || 9) - 1;
    this.selected = Math.max(0, Math.min(max, i));
  },

  // One-shot consumers: return true ONCE per press, then reset.
  consumeInventory() { const v = this._invPending;    this._invPending    = false; return v; },
  consumeCraft()     { const v = this._craftPending;  this._craftPending  = false; return v; },
  consumeEat()       { const v = this._eatPending;    this._eatPending    = false; return v; },
  consumeAttack()    { const v = this._attackPending; this._attackPending = false; return v; },
  consumeDrop()      { const v = this._dropPending;   this._dropPending   = false; return v; },
  consumeSave()      { const v = this._savePending;   this._savePending   = false; return v; },
  consumeChat()      { const v = this._chatPending;   this._chatPending   = false; return v; },
  consumePause()     { const v = this._pausePending;  this._pausePending  = false; return v; },
};

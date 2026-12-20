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
  _rightClick: false,      // one right-click waiting to be consumed
  _tap: null,              // one touch tap waiting (used for placing)
  _selectPending: false,   // a hotbar pick waiting to be consumed
  _invPending: false,      // E / I pressed once, waiting for main.js
  _craftPending: false,    // C pressed once
  _eatPending: false,      // Q pressed once
  _attackPending: false,   // F pressed once
  _dropPending: false,     // R pressed once — throw an item
  _savePending: false,     // P pressed once — save the game

  // Called once by main.js at load.
  init() {
    const canvas = document.getElementById('game');
    this._wireKeyboard();
    this._wirePointer(canvas);
    this._wireTouchButtons();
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

    const up = () => { this.pointer.down = false; };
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

  // ---------- on-screen touch buttons ----------

  _wireTouchButtons() {
    // Hold-to-press buttons: pressed while the finger is on them.
    const hold = (id, key) => {
      const el = document.getElementById(id);
      if (!el) return;
      const on  = (e) => { e.preventDefault(); this._touch[key] = true; };
      const off = (e) => { e.preventDefault(); this._touch[key] = false; };
      el.addEventListener('pointerdown', on);
      el.addEventListener('pointerup', off);
      el.addEventListener('pointercancel', off);
      el.addEventListener('pointerleave', off);  // finger slid off the button
    };
    hold('t-left',  'left');
    hold('t-right', 'right');
    hold('t-jump',  'jump');

    // ⛏ / 🧱 toggle button
    const mode = document.getElementById('t-mode');
    if (mode) {
      mode.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.setMode(this.mode === 'mine' ? 'place' : 'mine');
      });
    }
  },

  setMode(m) {
    this.mode = m;
    const btn = document.getElementById('t-mode');
    if (btn) btn.textContent = (m === 'place') ? '🧱' : '⛏';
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
};

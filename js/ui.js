/* ============================================================
 * ui.js — menus, HUD (health + hunger), hotbar, inventory and
 * crafting panels. ALL the DOM work lives here; game logic
 * stays in main.js.
 *
 * main.js plugs in by assigning callbacks:
 *   UI.onHost(name, room)      "Host a world" clicked
 *   UI.onJoin(name, room)      "Join a world" clicked
 *   UI.onSolo(name)            "Play alone" clicked
 *   UI.onHotbarSelect(idx)     hotbar slot tapped / key 1-9
 *   UI.onSlotSwap(a, b)        two inventory slots swapped
 *   UI.onCraft(recipeIndex)    a recipe's craft button clicked
 *   UI.onEat()                 eat button (Q key or 🍖 button)
 *   UI.onAttack()              attack button (reserved)
 *
 * main.js calls into UI:
 *   UI.setHp(hp, max)          UI.setHunger(hunger, max)
 *   UI.updateHotbar(slots, idx)         full hotbar refresh
 *   UI.refreshInventory(slots)          inventory contents changed
 *   UI.toggleInventoryPanel()  UI.toggleCraftPanel()
 *   UI.isInventoryOpen()       UI.isCraftOpen()
 *   UI.setStatus / setRoomInfo / showGame / showMessage / hideMessage
 * ============================================================ */

const UI = {
  // ---------- callbacks (main.js assigns these) ----------
  onHost: null, onJoin: null, onSolo: null,
  onJoinCurrent: null,    // "Join Current World" clicked (joins the ROOMKO room)
  onSave: null, onLoadData: null,
  onHotbarSelect: null, onSlotSwap: null,
  onCraft: null, onEat: null, onAttack: null, onDrop: null,
  onChatSend: null,        // (text) — the chat input was submitted
  onShowPause: null,       // pause menu opened — main.js fills info + role
  onEndWorld: null,        // "End world" (host) — close the room for good
  onLeaveWorld: null,      // "Leave world" (joiner) — drop the host connection
  onTutorial: null,        // 📖 Tutorial button — replay the hint tour

  _chatMsgs: [],           // recent chat: {name, text, at}
  _chatTimer: null,        // pending fade-out re-render

  els: {},
  hotbarSlots: [],   // the 9 slot <div>s in the bottom hotbar
  invHotSlots: [],   // the 9 hotbar slot <div>s inside the inventory panel
  invSlots: [],      // the BACKPACK slot <div>s in the inventory grid
  selectedIdx: 0,
  _invSel: null,     // first inventory slot tapped (waiting for a swap partner)

  // Called once by main.js. Only wires things up — no game logic here.
  init() {
    const $ = (id) => document.getElementById(id);
    this.els = {
      menu: $("menu"), hud: $("hud"), status: $("status"),
      name: $("name"), room: $("room"), roominfo: $("roominfo"),
      btnLoad: $("btn-load"), loadfile: $("loadfile"), btnSave: $("btn-save"),
      hotbar: $("hotbar"), hpfill: $("hpfill"), hptext: $("hptext"),
      hungerfill: $("hungerfill"), hugertext: $("hugertext"),
      invpanel: $("invpanel"), invgrid: $("invgrid"), invhotbar: $("invhotbar"),
      craftpanel: $("craftpanel"), craftlist: $("craftlist"),
      chestpanel: $("chestpanel"), chestgrid: $("chestgrid"), chestinv: $("chestinv"),
      msg: $("msg"),
      chatlog: $("chatlog"), chatbar: $("chatbar"), chatinput: $("chatinput"),
      pausemenu: $("pausemenu"), pauseinfo: $("pauseinfo"),
      btnEndWorld: $("btn-endworld"), btnLeave: $("btn-leave"),
    };

    $("btn-host").addEventListener("click", () => this.onHost && this.onHost(this.getName(), this.getRoom()));
    $("btn-join").addEventListener("click", () => this.onJoin && this.onJoin(this.getName(), this.getRoom()));
    $("btn-solo").addEventListener("click", () => this.onSolo && this.onSolo(this.getName()));
    // 🚪 Join Current World — always on the menu; one tap joins the ROOMKO
    // world (main.js). If nobody hosts it, the join raises an error.
    $("btn-joincurrent").addEventListener("click", () => this.onJoinCurrent && this.onJoinCurrent(this.getName()));
    // 📂 Load world from file: the pretty button clicks a hidden
    // <input type=file>, then we hand the raw text to main.js.
    $("btn-load").addEventListener("click", () => this.els.loadfile.click());
    // ⏸ pause menu + 📖 tutorial: the HUD buttons toggle them; Resume/End/
    // Leave act on the panel. Guarded: a stale cached index.html (without
    // these buttons) must degrade gracefully, not crash init().
    const wire = (id, fn) => { const el = $(id); if (el) el.addEventListener("click", fn); };
    wire("btn-pause",    () => this.togglePause());
    wire("btn-resume",   () => this.hidePause());
    wire("btn-endworld", () => this.onEndWorld && this.onEndWorld());
    wire("btn-leave",    () => this.onLeaveWorld && this.onLeaveWorld());
    wire("btn-tutorial", () => this.onTutorial && this.onTutorial());
    $("chestclose").addEventListener("click", () => this.closeChest());
    this.els.loadfile.addEventListener("change", () => {
      const f = this.els.loadfile.files && this.els.loadfile.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => this.onLoadData && this.onLoadData(String(reader.result));
      reader.readAsText(f);
      this.els.loadfile.value = "";   // same file can be picked twice
    });
    // 💾 in the HUD — saves on phones too (no P key there!)
    $("btn-save").addEventListener("click", () => this.onSave && this.onSave());

    // Chat bar: Enter sends, Esc cancels. (Typing never reaches the game
    // keys — Input's _key() ignores events from INPUT/TEXTAREA targets.)
    this.els.chatinput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const text = this.els.chatinput.value;
        this.els.chatinput.value = "";
        if (this.onChatSend) this.onChatSend(text);
        this.closeChat();
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.els.chatinput.value = "";
        this.closeChat();
      }
    });

    // Build the hotbar (9 slots, numbered 1-9)
    const n = CONFIG.HOTBAR_SIZE || 9;
    for (let i = 0; i < n; i++) {
      const s = this._buildSlot(i + 1);
      s.addEventListener("click", () => {
        if (this.onHotbarSelect) this.onHotbarSelect(i);
        // keep Input's keyboard selection in sync
        if (typeof Input !== "undefined" && Input.setSelection) Input.setSelection(i);
      });
      this.els.hotbar.appendChild(s);
      this.hotbarSlots.push(s);
    }

    // Inventory panel = a HOTBAR row (9 slots) + the BACKPACK grid
    // (CONFIG.BACKPACK_SIZE slots). Tap any two slots to swap them —
    // hotbar ↔ backpack included. Slots use ABSOLUTE inventory indices:
    // 0-8 = hotbar, 9+ = backpack.
    if (this.els.invhotbar) {
      for (let i = 0; i < n; i++) {
        const s = this._buildSlot(0);
        s.addEventListener("click", () => this._tapInvSlot(i));
        this.els.invhotbar.appendChild(s);
        this.invHotSlots.push(s);
      }
    }
    const bp = CONFIG.BACKPACK_SIZE || 36;
    for (let i = 0; i < bp; i++) {
      const s = this._buildSlot(0);
      s.addEventListener("click", () => this._tapInvSlot(n + i));
      this.els.invgrid.appendChild(s);
      this.invSlots.push(s);
    }

    // (The old DOM touch buttons are gone — Input's touchLayout() buttons
    //  are drawn on the canvas and call these same UI methods directly.)
  },

  // ---------- name & room ----------
  getName() { return (this.els.name.value || "").trim() || "Steve"; },
  getRoom() { return (this.els.room.value || "").trim().toUpperCase(); },

  // ---------- menu / screens ----------
  setStatus(text, isError) {
    this.els.status.textContent = text || "";
    this.els.status.style.color = isError ? "#ff7b72" : "#ffd23e";
  },
  setRoomInfo(text) { this.els.roominfo.textContent = text || ""; },

  showGame() {
    this.els.menu.classList.add("hidden");
    this.els.hud.classList.remove("hidden");
    this.hidePause();
    // Phones: go fullscreen (+ landscape) so the world fills the screen.
    // This runs inside the button tap, which browsers count as a gesture.
    if (typeof Input !== "undefined" && Input.isTouch) this._goFullscreen();
  },

  /* Fullscreen + landscape for touch devices. Every call is wrapped:
   * if the browser says no (iOS Safari, denied, already fullscreen),
   * the game just stays windowed — never a crash. */
  _goFullscreen() {
    try {
      const el = document.documentElement;
      if (!document.fullscreenElement && el.requestFullscreen) {
        el.requestFullscreen().catch(() => {});
      }
      if (window.screen && screen.orientation && screen.orientation.lock) {
        screen.orientation.lock('landscape').catch(() => {});
      }
    } catch (err) { /* stay windowed */ }
  },

  // BUG FIX: the old version ignored `ms`, so pop-up messages
  // ("Crafted X!" etc.) stayed on screen forever. Now they hide again.
  showMessage(text, ms) {
    this.els.msg.textContent = text;
    this.els.msg.classList.remove("hidden");
    clearTimeout(this._msgTimer);
    this._msgTimer = setTimeout(() => this.hideMessage(), ms || 2500);
  },
  hideMessage() {
    clearTimeout(this._msgTimer);
    this.els.msg.classList.add("hidden");
  },

  // ---------- chat ----------

  // ---------- pause menu ----------

  // All guarded: with a stale cached index.html (no pause panel), the
  // menu simply never opens instead of throwing.
  isPauseOpen() { return !!this.els.pausemenu && !this.els.pausemenu.classList.contains("hidden"); },
  togglePause() { if (this.isPauseOpen()) this.hidePause(); else this.showPause(); },
  showPause() {
    if (!this.els.pausemenu) return;
    this.els.pausemenu.classList.remove("hidden");
    if (this.onShowPause) this.onShowPause();   // main.js fills info + role
  },
  hidePause() { if (this.els.pausemenu) this.els.pausemenu.classList.add("hidden"); },
  // "host" shows End world, "join" shows Leave world, "solo" shows neither.
  setPauseMode(mode) {
    if (this.els.btnEndWorld) this.els.btnEndWorld.classList.toggle("hidden", mode !== "host");
    if (this.els.btnLeave) this.els.btnLeave.classList.toggle("hidden", mode !== "join");
  },
  setPauseInfo(text) { if (this.els.pauseinfo) this.els.pauseinfo.textContent = text || ""; },

  isChatOpen() { return !this.els.chatbar.classList.contains("hidden"); },

  openChat() {
    if (this.isChatOpen()) return;
    this.els.chatbar.classList.remove("hidden");
    // .focus may be missing on bare test stubs — guard it
    if (typeof this.els.chatinput.focus === "function") this.els.chatinput.focus();
  },

  closeChat() {
    this.els.chatbar.classList.add("hidden");
    this.els.chatinput.value = "";
    if (typeof this.els.chatinput.blur === "function") this.els.chatinput.blur();
  },

  /* Show one chat message (floats for CHAT_SHOW_MS, newest N visible).
   * Names are set via textContent — chat text is never parsed as HTML. */
  addChat(name, text) {
    text = String(text || "").slice(0, CONFIG.CHAT_MAX_LEN || 140);
    if (!text) return;
    this._chatMsgs.push({ name: String(name || "Steve").slice(0, 16), text, at: Date.now() });
    if (this._chatMsgs.length > (CONFIG.CHAT_MAX_MSGS || 20))
      this._chatMsgs = this._chatMsgs.slice(-(CONFIG.CHAT_MAX_MSGS || 20));
    this._renderChat();
  },

  _renderChat() {
    const log = this.els.chatlog;
    const now = Date.now();
    this._chatMsgs = this._chatMsgs.filter((m) => now - m.at < (CONFIG.CHAT_SHOW_MS || 9000));
    if (!log) return;
    log.innerHTML = "";
    for (const m of this._chatMsgs.slice(-(CONFIG.CHAT_SHOW_COUNT || 6))) {
      const line = document.createElement("div");
      line.className = "chatline";
      const who = document.createElement("span");
      who.className = "chatname";
      who.textContent = m.name;
      const txt = document.createElement("span");
      txt.textContent = m.text;
      line.appendChild(who);
      line.appendChild(txt);
      log.appendChild(line);
    }
    // re-render once the oldest live message expires (unref keeps Node tests fast)
    clearTimeout(this._chatTimer);
    if (this._chatMsgs.length) {
      const oldest = this._chatMsgs[0];
      const t = setTimeout(() => this._renderChat(),
                            (CONFIG.CHAT_SHOW_MS || 9000) - (now - oldest.at) + 60);
      if (t && typeof t.unref === "function") t.unref();
      this._chatTimer = t;
    }
  },

  // ---------- bars ----------
  setHp(hp, max) {
    const ratio = Math.max(0, Math.min(1, hp / (max || CONFIG.MAX_HP)));
    this.els.hpfill.style.width = (ratio * 100) + "%";
    this.els.hptext.textContent = "❤ " + Math.max(0, Math.ceil(hp));
  },
  setHunger(hunger, max) {
    const ratio = Math.max(0, Math.min(1, hunger / (max || CONFIG.HUNGER_MAX || 100)));
    this.els.hungerfill.style.width = (ratio * 100) + "%";
    this.els.hugertext.textContent = "🍗 " + Math.max(0, Math.ceil(hunger));
  },

  // ---------- hotbar & inventory ----------

  // slots = ARRAY of INV_SIZE entries (9 hotbar + backpack):
  // null | {id, count}. Called whenever the hotbar fully refreshes.
  updateHotbar(slots, selectedIdx) {
    this.selectedIdx = selectedIdx || 0;
    this.hotbarSlots.forEach((el, i) => {
      el.classList.toggle("selected", i === this.selectedIdx);
    });
    this.refreshInventory(slots);
  },

  // Called when inventory CONTENTS changed (loot, eating, crafting, swapping).
  // Keeps hotbar, the open inventory grid and the craft list in sync.
  refreshInventory(slots) {
    slots = slots || [];
    this.hotbarSlots.forEach((el, i) => this._renderSlot(el, slots[i] || null));
    if (this.isInventoryOpen()) {
      this.invHotSlots.forEach((el, i) => this._renderSlot(el, slots[i] || null));
      this.invSlots.forEach((el, i) => this._renderSlot(el, slots[(CONFIG.HOTBAR_SIZE || 9) + i] || null));
    }
    if (this.isCraftOpen()) this._renderCraft(slots);
    if (this.isChestOpen()) this._renderChest();
  },

  // One slot box: emoji icon for items, colored square for blocks.
  _renderSlot(el, entry) {
    // wipe icon/swatch/count but keep the little number label
    el.querySelectorAll(".icon,.swatch2,.count").forEach((n) => n.remove());
    if (!entry || !entry.count) {
      el.classList.add("empty");
      return;
    }
    el.classList.remove("empty");

    const it = this._itemOf(entry.id);
    if (it.icon) {
      const s = document.createElement("span");
      s.className = "icon";
      s.textContent = it.icon;
      el.appendChild(s);
    } else {
      const sw = document.createElement("div");
      sw.className = "swatch2";
      sw.style.background = it.color || "#999";
      el.appendChild(sw);
    }
    if (entry.count > 1) {
      const c = document.createElement("span");
      c.className = "count";
      c.textContent = entry.count;
      el.appendChild(c);
    }
  },

  _buildSlot(keyLabel) {
    const el = document.createElement("div");
    el.className = "slot";
    if (keyLabel) {
      const k = document.createElement("span");
      k.className = "key";
      k.textContent = String(keyLabel);
      el.appendChild(k);
    }
    return el;
  },

  // ---------- chest panel (tap chest slot = take, tap your slot = put in) ----------

  isChestOpen() { return !!this.chestAt; },

  openChest(x, y) {
    getChest(x, y);                       // make sure it exists (empty is fine)
    this.chestAt = { x, y };
    this.els.chestpanel.classList.remove("hidden");
    this._renderChest();
  },

  closeChest() {
    this.chestAt = null;
    this.els.chestpanel.classList.add("hidden");
  },

  toggleChest(x, y) {
    if (this.isChestOpen() && this.chestAt.x === x && this.chestAt.y === y)
      this.closeChest();
    else this.openChest(x, y);
  },

  // Build the 27 chest slots + 9 of YOUR slots once, lazily.
  _chestEls() {
    if (this._chestGridEls) return;
    this._chestGridEls = [];
    for (let i = 0; i < CONFIG.CHEST_SLOTS; i++) {
      const el = this._buildSlot();
      el.addEventListener("click", () => this.chestTake(i));
      this.els.chestgrid.appendChild(el);
      this._chestGridEls.push(el);
    }
    this._chestInvEls = [];
    for (let i = 0; i < CONFIG.HOTBAR_SIZE; i++) {
      const el = this._buildSlot(i + 1);
      el.addEventListener("click", () => this.chestDeposit(i));
      this.els.chestinv.appendChild(el);
      this._chestInvEls.push(el);
    }
  },

  _renderChest() {
    if (!this.chestAt) return;
    this._chestEls();
    const slots = Game.chests.get(this.chestAt.x + "," + this.chestAt.y) || [];
    this._chestGridEls.forEach((el, i) => this._renderSlot(el, slots[i] || null));
    this._chestInvEls.forEach((el, i) => this._renderSlot(el, Game.inventory[i] || null));
  },

  // Tap a chest slot: the whole stack hops into your backpack.
  chestTake(i) {
    if (!this.chestAt) return;
    const slots = getChest(this.chestAt.x, this.chestAt.y);
    const s = slots[i];
    if (!s) return;
    const left = invAdd(Game.inventory, s.id, s.count);
    if (left > 0) {
      this.showMessage("Backpack is full!", 1200);
      return;                              // nothing moved — try another slot
    }
    slots[i] = null;
    pushChest(this.chestAt.x, this.chestAt.y, slots);
    this.refreshInventory(Game.inventory);
    this._renderChest();
  },

  // Tap one of YOUR slots: that stack goes into the chest (topping up
  // matching stacks first, then any empty slot).
  chestDeposit(i) {
    if (!this.chestAt) return;
    const src = Game.inventory[i];
    if (!src) return;
    const slots = getChest(this.chestAt.x, this.chestAt.y);
    // How much fits? Count merge room + empty slots BEFORE moving anything,
    // so a half-filled chest can never duplicate items.
    let space = 0;
    for (const s of slots) {
      if (s && s.id === src.id && s.count < MAX_STACK) space += MAX_STACK - s.count;
      else if (!s) space += MAX_STACK;
    }
    const take = Math.min(src.count, space);
    if (take <= 0) { this.showMessage("Chest is full!", 1200); return; }
    let count = take;
    for (const s of slots) {
      if (count <= 0) break;
      if (s && s.id === src.id && s.count < MAX_STACK) {
        const add = Math.min(count, MAX_STACK - s.count);
        s.count += add;
        count -= add;
      }
    }
    for (let j = 0; j < slots.length && count > 0; j++) {
      if (!slots[j]) { slots[j] = { id: src.id, count }; count = 0; }
    }
    src.count -= take;
    if (src.count <= 0) Game.inventory[i] = null;
    pushChest(this.chestAt.x, this.chestAt.y, slots);
    this.refreshInventory(Game.inventory);
    this._renderChest();
  },

  // Unified icon lookup: items.js gives us {name, icon, color, kind}.
  // Fallback keeps old block-only worlds working.
  _itemOf(id) {
    if (typeof itemOf === "function") return itemOf(id);
    const def = blockDef(id);
    return { name: def.name || "?", icon: null, color: def.color || "#999", kind: "block" };
  },

  _countOf(slots, id) {
    if (typeof invCount === "function") return invCount(slots, id);
    let n = 0;
    for (const s of slots) if (s && s.id === id) n += s.count || 0;
    return n;
  },

  // ---------- inventory panel (tap two slots to swap) ----------

  toggleInventoryPanel() {
    const p = this.els.invpanel;
    const opening = p.classList.contains("hidden");
    p.classList.toggle("hidden");
    if (opening) {
      this._invSel = null;
      this._markInvSel();
      // Render from the CURRENT inventory. main.js only calls
      // refreshInventory() when the inventory contents change, and it skips
      // the panel DOM while the panel is closed — so without this, a panel
      // opened after any change shows stale (or never-rendered) slots.
      if (typeof Game !== "undefined" && Game.inventory)
        this.refreshInventory(Game.inventory);
    }
  },
  isInventoryOpen() { return !this.els.invpanel.classList.contains("hidden"); },

  _tapInvSlot(i) {
    if (this._invSel === null) {
      this._invSel = i;                    // first tap: highlight
    } else {
      const a = this._invSel;
      this._invSel = null;                 // second tap: swap!
      if (a !== i && this.onSlotSwap) this.onSlotSwap(a, i);
    }
    this._markInvSel();
  },
  _markInvSel() {
    const hb = CONFIG.HOTBAR_SIZE || 9;
    this.invHotSlots.forEach((el, i) => el.classList.toggle("selected", this._invSel === i));
    this.invSlots.forEach((el, i) => el.classList.toggle("selected", this._invSel === hb + i));
  },

  // ---------- crafting panel ----------

  toggleCraftPanel() {
    const p = this.els.craftpanel;
    const opening = p.classList.contains("hidden");
    p.classList.toggle("hidden");
    if (opening) this._renderCraft();
  },
  isCraftOpen() { return !this.els.craftpanel.classList.contains("hidden"); },

  // Reads the RECIPES global from items.js. Greyed-out rows = can't craft yet.
  _renderCraft(slots) {
    const list = this.els.craftlist;
    list.innerHTML = "";
    const recipes = (typeof RECIPES !== "undefined" && RECIPES) || [];
    slots = slots || (typeof Game !== "undefined" && Game.inventory) || [];

    if (!recipes.length) {
      const p = document.createElement("p");
      p.className = "panelhint";
      p.textContent = "No recipes yet.";
      list.appendChild(p);
      return;
    }

    recipes.forEach((recipe, idx) => {
      const out = recipe.out || {};
      const odef = this._itemOf(out.id);
      const can = (recipe.in || []).every((ing) => this._countOf(slots, ing.id) >= ing.count);

      const row = document.createElement("div");
      row.className = "recipe" + (can ? "" : " disabled");

      const icon = document.createElement("span");
      icon.className = "ricon";
      if (odef.icon) {
        icon.textContent = odef.icon;
      } else {
        icon.classList.add("rswatch");
        icon.style.background = odef.color || "#999";
      }

      const name = document.createElement("span");
      name.className = "rname";
      name.textContent = odef.name + (out.count > 1 ? " ×" + out.count : "");

      const needs = document.createElement("span");
      needs.className = "rin";
      needs.textContent = (recipe.in || [])
        .map((ing) => this._countOf(slots, ing.id) + "/" + ing.count + " " + this._itemOf(ing.id).name)
        .join("  ·  ");

      row.appendChild(icon);
      row.appendChild(name);
      row.appendChild(needs);
      row.addEventListener("click", () => { if (can && this.onCraft) this.onCraft(idx); });
      list.appendChild(row);
    });
  },
};

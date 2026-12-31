/* ============================================================
 * tutorial.js — in-game hint tour (desktop + phone variants).
 *
 * A short panel that walks the player through the basics: moving,
 * mining, placing, bags/crafting, food, chat, saving, the pause
 * menu and multiplayer. The text adapts to touch devices (the
 * on-canvas ◀ ▶ ⤒ ⛏ 🎒 buttons) vs desktop (keys).
 *
 * "Have they seen it before?" is remembered in localStorage
 * (browser-persistent, same idea as a cookie — but it never rides
 * along with network requests and survives browser restarts).
 * The 📖 Tutorial button in the HUD replays the tour any time.
 *
 * main.js calls Tutorial.maybeAutoShow() every frame; the panel
 * wires its own buttons when this script loads.
 * ============================================================ */

const Tutorial = {
  STORE_KEY: "cousincraft.tutorialDone",
  _step: 0,
  _active: false,
  _memDone: false,   // fallback when storage is blocked (private mode etc.)

  /* ---------- "already done?" flag ---------- */
  isDone() {
    if (this._memDone) return true;
    try { return localStorage.getItem(this.STORE_KEY) === "1"; }
    catch (e) { return false; }   // private mode / blocked storage — just show it
  },
  markDone() {
    this._memDone = true;
    try { localStorage.setItem(this.STORE_KEY, "1"); } catch (e) { /* fine */ }
  },

  /* Called every frame by main.js: the tour auto-starts once, the first
   * time a world begins, if the player hasn't completed it yet. */
  maybeAutoShow() {
    if (this._active || this.isDone()) return;
    if (typeof Game === "undefined" || Game.state !== "playing") return;
    this.start();
  },

  /* ---------- the steps ---------- */
  steps() {
    const touch = (typeof Input !== "undefined" && Input.isTouch);
    if (touch) {
      return [
        "👋 Welcome to Cousincraft! Quick tour of the basics — a few taps and you're off.",
        "🚶 Move with the ◀ ▶ buttons, jump with ⤒.",
        "⛏ Tap the world to mine a block (or whack a nearby mob). The ⛏/🧱 button switches between mining and placing.",
        "🧱 In 🧱 mode, tap to place your selected block. Aim at the LOWER half of your own body to place a see-through platform you can climb!",
        "🎒 Tap 🎒 for your backpack and ⚒ for crafting — tap a recipe to craft it (materials must be on your hotbar).",
        "🍖 Hunger drains as you play — tap 🍖 to eat the selected food. Empty belly = health drains!",
        "💬 Tap 💬 to chat with friends in your room. 💾 saves your whole world to a file. 📤 tosses an item on the ground.",
        "⏸ The ⏸ button opens the pause menu — resume, or End world / Leave world to close the connection cleanly.",
        "🌍 Multiplayer: one friend clicks Host and reads out the room code; everyone else types it under Join. 🚪 Join Current World one-taps into the ROOMKO world.",
        "✅ That's everything! Go build something amazing.",
      ];
    }
    return [
      "👋 Welcome to Cousincraft! Quick tour of the basics — a few seconds and you're off.",
      "🚶 Move with A/D or ←/→, jump with Space or W.",
      "⛏ Hold Left-click on a nearby block to mine it — slimes and zombies get whacked the same way. F swings at the nearest mob or player.",
      "🧱 Right-click places your selected block. Aim at the LOWER half of your own body for a see-through platform you can climb anywhere!",
      "🎒 E (or I) opens your backpack, C opens crafting — tap a recipe to craft it (materials must be on your hotbar).",
      "🍖 Hunger drains as you play — keep food on the hotbar and eat it with Q. Empty belly = health drains!",
      "💬 T (or Enter) chats with friends in your room. P (or 💾) saves your whole world to a file. R tosses an item on the ground.",
      "⏸ Esc (or the ⏸ button) opens the pause menu — resume, or End world / Leave world to close the connection cleanly.",
      "🌍 Multiplayer: one friend clicks Host and reads out the room code; everyone else types it under Join. 🚪 Join Current World one-taps into the ROOMKO world.",
      "✅ That's everything! Go build something amazing.",
    ];
  },

  /* ---------- panel control ---------- */
  start() {
    this._step = 0;
    this._active = true;
    this._render();
  },

  next() {
    const steps = this.steps();
    if (this._step >= steps.length - 1) { this.finish(); return; }
    this._step++;
    this._render();
  },

  skip() { this.finish(); },

  finish() {
    this._active = false;
    this.markDone();     // never auto-show again (📖 still replays it)
    const el = document.getElementById("tutorial");
    if (el) el.classList.add("hidden");
  },

  _render() {
    const steps = this.steps();
    const step = Math.min(this._step, steps.length - 1);
    const el = document.getElementById("tutorial");
    if (!el) return;
    el.classList.remove("hidden");
    const label = document.getElementById("tutstep");
    if (label) label.textContent = `Step ${step + 1} / ${steps.length}`;
    const text = document.getElementById("tuttext");
    if (text) text.textContent = steps[step];
    const nextBtn = document.getElementById("btn-tutnext");
    if (nextBtn) nextBtn.textContent = (step >= steps.length - 1) ? "Done ✅" : "Next ➡";
  },
};

/* Wire the panel buttons once (script loads at the end of <body>,
 * so the elements exist). main.js owns the HUD 📖 button instead. */
(function wireTutorial() {
  const next = document.getElementById("btn-tutnext");
  const skip = document.getElementById("btn-tutskip");
  if (next) next.addEventListener("click", () => Tutorial.next());
  if (skip) skip.addEventListener("click", () => Tutorial.skip());
})();
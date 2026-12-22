/* ============================================================
 * renderer.js — draws the whole game onto one <canvas>.
 *
 * Perf trick: we only draw the tiles you can actually SEE
 * ("viewport culling"). Drawing all 400x200 tiles every frame
 * would be way too slow — this way it stays smooth at 60fps.
 * ============================================================ */

const Renderer = {
  canvas: null,
  ctx: null,
  viewW: 0,   // viewport size in CSS pixels
  viewH: 0,

  // Crack patterns for mining, in tile coordinates (0..1).
  // More cracks appear as the mining progress grows.
  _cracks: [
    [[0.50, 0.08], [0.42, 0.42], [0.60, 0.55], [0.50, 0.92]],
    [[0.06, 0.30], [0.40, 0.45], [0.28, 0.82]],
    [[0.94, 0.22], [0.60, 0.48], [0.85, 0.80]],
    [[0.14, 0.88], [0.46, 0.56], [0.78, 0.30]],
  ],

  // Called once by main.js with the game canvas.
  init(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.resize();
    // Stay sharp when the window resizes or the phone rotates.
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => this.resize());
  },

  // Match the canvas' backing store to the screen. Multiplying by
  // devicePixelRatio keeps everything crisp on high-res phones.
  resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.canvas.width  = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.viewW = w;
    this.viewH = h;
  },

  // ---------- tiny color helpers ----------

  _hex(c) { // "#rrggbb" -> [r, g, b]
    return [
      parseInt(c.slice(1, 3), 16),
      parseInt(c.slice(3, 5), 16),
      parseInt(c.slice(5, 7), 16),
    ];
  },

  // Blend two "#rrggbb" colors. t=0 -> all "a", t=1 -> all "b".
  _lerpColor(a, b, t) {
    const ca = this._hex(a), cb = this._hex(b);
    const r = ca.map((v, i) => Math.round(v + (cb[i] - v) * t));
    return 'rgb(' + r[0] + ',' + r[1] + ',' + r[2] + ')';
  },

  // dayT: 0 = dawn, 0.25 = noon, 0.75 = midnight.
  // cos() makes a smooth "sun curve": 1 at noon, -1 at midnight.
  // Returns a light level from 0 (pitch dark) to 1 (bright noon).
  _lightFor(dayT) {
    const sun = Math.cos((dayT - 0.25) * Math.PI * 2);
    return Math.max(0, Math.min(1, sun * 0.5 + 0.5));
  },

  // ---------- the big one: draw a frame ----------

  draw(game) {
    // Safety net: if draw() somehow runs before init(), fix it ourselves.
    if (!this.ctx || (game.canvas && game.canvas !== this.canvas)) {
      this.init(game.canvas || this.canvas);
    }
    const ctx = this.ctx;

    // We draw in CSS pixels; the transform scales everything up for
    // hi-dpi screens so lines and text stay crisp.
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Snap the camera to whole pixels so tile edges never show seams.
    const ox = Math.round(game.camera.x * CONFIG.TILE);
    const oy = Math.round(game.camera.y * CONFIG.TILE);

    const light = this._lightFor(game.dayT || 0);

    this._drawSky(ctx, light);
    this._drawTiles(ctx, game, ox, oy);
    this._drawSelfBlocks(ctx, game, ox, oy);
    this._drawMining(ctx, game, ox, oy);
    this._drawDrops(ctx, game, ox, oy);
    this._drawMobs(ctx, game, ox, oy);
    this._drawBullets(ctx, game, ox, oy);
    this._drawPlayers(ctx, game, ox, oy);

    // Night: a blanket of darkness over everything.
    const dark = (1 - light) * 0.55;
    if (dark > 0.01) {
      ctx.fillStyle = 'rgba(6, 10, 24, ' + dark + ')';
      ctx.fillRect(0, 0, this.viewW, this.viewH);
    }

    // "Tap to open"-style buttons under nearby activatable blocks (drawn
    // above the night blanket so they stay readable). Input.blockButtons()
    // is the single source of truth — taps hit-test the very same rects.
    if (typeof Input !== 'undefined' && game.state === 'playing') {
      this._drawBlockButtons(ctx, game);
    }

    // Phones/tablets: the control buttons live ON the canvas now (they
    // used to be DOM elements). Input.touchLayout() is the single source
    // of truth — Input hit-tests the very same rects, so drawing and
    // tapping can never drift apart.
    if (typeof Input !== 'undefined' && Input.isTouch && game.state === 'playing') {
      this._drawTouchButtons(ctx, game);
    }
  },

  // ---------- "activate" buttons under nearby blocks ----------

  _drawBlockButtons(ctx, game) {
    if (typeof Input.blockButtons !== 'function') return;
    const btns = Input.blockButtons();
    if (!btns.length) return;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const b of btns) {
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(b.x, b.y, b.w, b.h, 8);
      else ctx.rect(b.x, b.y, b.w, b.h);
      ctx.fillStyle = 'rgba(18,22,30,.9)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255,255,255,.5)';
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = '13px sans-serif';
      ctx.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2 + 1);
    }
  },

  // ---------- canvas-drawn touch buttons ----------

  _drawTouchButtons(ctx, game) {
    const btns = Input.touchLayout(this.viewW, this.viewH);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const b of btns) {
      // held buttons glow so you can see your thumb is registered
      const held = (b.id === 'left' || b.id === 'right' || b.id === 'jump')
                   && Input._touch[b.id];
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(b.x, b.y, b.size, b.size, b.size * 0.25);
      else ctx.rect(b.x, b.y, b.size, b.size);
      ctx.fillStyle = held ? 'rgba(255,255,255,.30)' : 'rgba(0,0,0,.35)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255,255,255,.35)';
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = Math.round(b.size * 0.45) + 'px sans-serif';
      ctx.fillText(b.label, b.x + b.size / 2, b.y + b.size / 2 + 1);
    }
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
  },

  // ---------- sky ----------

  _drawSky(ctx, light) {
    const g = ctx.createLinearGradient(0, 0, 0, this.viewH);
    g.addColorStop(0, this._lerpColor('#04060f', '#4a9be5', light)); // top
    g.addColorStop(1, this._lerpColor('#0d1b2e', '#a8d8f0', light)); // horizon
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.viewW, this.viewH);
  },

  // ---------- lighting ----------

  /* Brightness (0..1) of one tile, from the LOCAL light map that main.js
   * keeps in Game.lightMap (computed by js/lighting.js — caves are dark,
   * sunlight areas are bright). If the map isn't there yet (old saves,
   * test harnesses) everything stays fully lit — the renderer must NEVER
   * black out the whole world just because the map is missing. */
  lightAt(game, tx, ty) {
    const lm = game.lightMap;
    if (!lm) return 1;
    const b = lm.get(tx + "," + ty);
    return b === undefined ? 0 : b;   // in the map but unlit = pitch black
  },

  // ---------- world tiles (viewport-culled) ----------

  _drawTiles(ctx, game, ox, oy) {
    const TILE = CONFIG.TILE;
    const cam = game.camera;

    // Only the tiles that fit on screen (+1 tile of margin).
    const x0 = Math.floor(cam.x);
    const x1 = Math.ceil(cam.x + this.viewW / TILE);
    const y0 = Math.floor(cam.y);
    const y1 = Math.ceil(cam.y + this.viewH / TILE);

    // Pre-baked dim strings (0/8 … 8/8 darkness) so the tile loop never
    // builds rgba(...) strings — quantizing also batches the GPU work.
    const DIMS = this._dimStrings ||
      (this._dimStrings = Array.from({ length: 9 }, (_, i) =>
        'rgba(0,0,0,' + (i / 8).toFixed(3) + ')'));

    for (let y = y0; y <= y1; y++) {
      const py = y * TILE - oy;
      for (let x = x0; x <= x1; x++) {
        const id = game.world.get(x, y);
        if (!id) continue;              // air — sky is already behind it
        const def = blockDef(id);
        if (!def.color) continue;       // nothing drawable
        const px = x * TILE - ox;

        if (typeof BLOCKS_IDS !== 'undefined' && id === BLOCKS_IDS.TNT) {
          // TNT: a red block with a white band and tiny letters — and it
          // BLINKS white while its fuse is burning (3 seconds to BOOM!).
          ctx.fillStyle = ((x + y) & 1) ? def.color : def.shade;
          ctx.fillRect(px, py, TILE, TILE);
          ctx.fillStyle = '#f5f0e6';
          ctx.fillRect(px, py + TILE * 0.36, TILE, TILE * 0.28);
          ctx.fillStyle = '#7b241c';
          ctx.font = 'bold ' + Math.max(5, Math.round(TILE * 0.22)) + 'px monospace';
          ctx.textAlign = 'center';
          ctx.fillText('TNT', px + TILE / 2, py + TILE * 0.57);
          ctx.textAlign = 'left';
          if (game.tntFuses && game.tntFuses.has(x + "," + y)) {
            const blink = (Math.sin(Date.now() / 90) + 1) / 2;
            ctx.fillStyle = 'rgba(255,255,255,' + (blink * 0.55).toFixed(2) + ')';
            ctx.fillRect(px, py, TILE, TILE);
          }
        } else if (typeof BLOCKS_IDS !== 'undefined' && id === BLOCKS_IDS.CHEST) {
          // Chest: a wooden box — lid line, two iron bands, golden latch.
          ctx.fillStyle = ((x + y) & 1) ? def.color : def.shade;
          ctx.fillRect(px, py, TILE, TILE);
          ctx.fillStyle = '#5d3a1a';
          ctx.fillRect(px, py + TILE * 0.45, TILE, Math.max(1, TILE * 0.07));
          ctx.fillRect(px + TILE * 0.12, py, Math.max(1, TILE * 0.07), TILE);
          ctx.fillRect(px + TILE * 0.81, py, Math.max(1, TILE * 0.07), TILE);
          ctx.fillStyle = '#f1c40f';
          ctx.fillRect(px + TILE * 0.42, py + TILE * 0.38, TILE * 0.16, TILE * 0.18);
        } else if (typeof BLOCKS_IDS !== 'undefined' && id === BLOCKS_IDS.DOMAIN) {
          // Domain Block: a purple portal — dark frame, glowing swirl inside.
          ctx.fillStyle = ((x + y) & 1) ? def.color : def.shade;
          ctx.fillRect(px, py, TILE, TILE);
          ctx.fillStyle = '#d2b4de';
          ctx.beginPath();
          ctx.arc(px + TILE / 2, py + TILE / 2, TILE * 0.3, 0, 6.283);
          ctx.fill();
          ctx.fillStyle = '#6c3483';
          ctx.beginPath();
          ctx.arc(px + TILE / 2, py + TILE / 2, TILE * 0.16, 0, 6.283);
          ctx.fill();
        } else if (typeof BLOCKS_IDS !== 'undefined' && id === BLOCKS_IDS.MIRROR) {
          // Domain Mirror: the way back out — teal portal, bright core.
          ctx.fillStyle = ((x + y) & 1) ? def.color : def.shade;
          ctx.fillRect(px, py, TILE, TILE);
          ctx.fillStyle = '#e8f6f3';
          ctx.beginPath();
          ctx.arc(px + TILE / 2, py + TILE / 2, TILE * 0.3, 0, 6.283);
          ctx.fill();
          ctx.fillStyle = '#48c9b0';
          ctx.beginPath();
          ctx.arc(px + TILE / 2, py + TILE / 2, TILE * 0.16, 0, 6.283);
          ctx.fill();
        } else if (typeof BLOCKS_IDS !== 'undefined' && id === BLOCKS_IDS.TORCH) {
          // Torch: a little stick with a flickering flame (no full-tile
          // square — you can see the wall behind it).
          ctx.fillStyle = '#7a4a22';
          ctx.fillRect(px + TILE * 0.44, py + TILE * 0.45, TILE * 0.12, TILE * 0.5);
          const flick = 1 + 0.15 * Math.sin(Date.now() / 120 + x * 3 + y * 7);
          ctx.fillStyle = def.color;               // orange outer flame
          ctx.beginPath();
          ctx.arc(px + TILE * 0.5, py + TILE * 0.35, TILE * 0.2 * flick, 0, 6.283);
          ctx.fill();
          ctx.fillStyle = '#ffe08a';               // yellow hot core
          ctx.beginPath();
          ctx.arc(px + TILE * 0.5, py + TILE * 0.35, TILE * 0.1 * flick, 0, 6.283);
          ctx.fill();
        } else {
          // Two-tone checkerboard = a cheap, retro "texture".
          ctx.fillStyle = ((x + y) & 1) ? def.color : def.shade;
          ctx.fillRect(px, py, TILE, TILE);
        }

        // Light map: dim the tile by how much light reaches it. Deep in
        // a cave this fades to near-black; in daylight it's a no-op.
        // (Torches seed their own tile at 1.0, so flames stay bright.)
        const q = Math.round((1 - this.lightAt(game, x, y)) * 8);
        if (q > 0) {
          ctx.fillStyle = DIMS[q];
          ctx.fillRect(px, py, TILE, TILE);
        }
      }
    }
  },

  // ---------- personal platform blocks (see-through ghosts) ----------

  _drawSelfBlocks(ctx, game, ox, oy) {
    const TILE = CONFIG.TILE;
    const alpha = CONFIG.SELF_BLOCK_ALPHA || 0.55;

    // cull to the viewport (+1 tile margin), same as normal tiles
    const x0 = Math.floor(game.camera.x) - 1;
    const x1 = Math.ceil(game.camera.x + this.viewW / TILE) + 1;
    const y0 = Math.floor(game.camera.y) - 1;
    const y1 = Math.ceil(game.camera.y + this.viewH / TILE) + 1;

    const groups = [];
    if (game.selfBlocks) groups.push(game.selfBlocks);            // Map "x,y" → id
    if (game.remoteSelf)
      for (const id in game.remoteSelf) groups.push(game.remoteSelf[id]);

    ctx.globalAlpha = alpha;
    for (const map of groups) {
      for (const [key, blockId] of map) {
        const parts = key.split(",");
        const tx = Number(parts[0]), ty = Number(parts[1]);
        if (tx < x0 || tx > x1 || ty < y0 || ty > y1) continue;
        const def = blockDef(blockId);
        const px = tx * TILE - ox, py = ty * TILE - oy;
        ctx.fillStyle = def.color || "#999";
        ctx.fillRect(px, py, TILE, TILE);
        // dashed white outline so it reads as a "ghost" block
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = "rgba(255,255,255,0.9)";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(px + 1, py + 1, TILE - 2, TILE - 2);
        ctx.setLineDash([]);
      }
    }
    ctx.globalAlpha = 1;
  },

  // ---------- mining crack overlay ----------

  _drawMining(ctx, game, ox, oy) {
    const m = game.mining;
    if (!m) return;
    const TILE = CONFIG.TILE;
    const px = m.x * TILE - ox;
    const py = m.y * TILE - oy;

    // Slight darkening that grows with progress.
    ctx.fillStyle = 'rgba(0,0,0,' + (0.30 * (m.progress || 0)) + ')';
    ctx.fillRect(px, py, TILE, TILE);

    // More cracks the further along you are (stages 0..3).
    const stage = Math.min(3, Math.floor((m.progress || 0) * 4));
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    for (let i = 0; i <= stage; i++) {
      const line = this._cracks[i];
      ctx.beginPath();
      ctx.moveTo(px + line[0][0] * TILE, py + line[0][1] * TILE);
      for (let j = 1; j < line.length; j++) {
        ctx.lineTo(px + line[j][0] * TILE, py + line[j][1] * TILE);
      }
      ctx.stroke();
    }
  },

  // ---------- dropped items (little bobbing presents you walk over) ----------

  _drawDrops(ctx, game, ox, oy) {
    const TILE = CONFIG.TILE;
    const drops = game.drops;
    if (!drops) return;               // drops array may not exist yet
    // Drops belong to one scene each — only draw the ones where WE are.
    const curScene = game.scene && game.scene.type === 'main' ? 'main'
                   : (game.scene ? game.scene.id : 'main');

    for (const d of drops) {
      if ((d.scene || 'main') !== curScene) continue;  // another dimension!
      // Dim drops in dark places too (faint silhouette, never invisible).
      ctx.globalAlpha = 0.25 + 0.75 * this.lightAt(game, Math.floor(d.x), Math.floor(d.y));
      const w = (d.w || 0.5) * TILE;
      const h = (d.h || 0.5) * TILE;
      // gentle bobbing so drops catch the eye
      // Careful: drops from friends have STRING ids like "j5". Adding a
      // string to a number makes a string, and Math.sin("...j5") is NaN —
      // a NaN position draws NOTHING. Grab just the digits for the bob phase.
      const phase = typeof d.id === "number" ? d.id
                  : (parseFloat(String(d.id).replace(/\D+/g, "")) || 0);
      const bob = Math.sin(Date.now() / 250 + phase) * 0.05 * TILE;
      const px = d.x * TILE - ox;
      const py = d.y * TILE - oy + bob;

      // viewport cull, same trick as everything else (+1 tile margin)
      if (px > this.viewW || px + w < 0) continue;
      if (py > this.viewH || py + h < 0) continue;

      // pick the color: item color first, else the block's color
      let color = '#aaa', icon = null;
      if (typeof itemDef === 'function') {
        const t = itemDef(d.itemId);
        if (t && t.color) color = t.color;
      }
      if (color === '#aaa' && typeof blockDef === 'function') {
        const b = blockDef(d.itemId);
        if (b && b.color) color = b.color;
      }
      if (typeof itemOf === 'function') {
        const it = itemOf(d.itemId);
        if (it && it.icon) icon = it.icon;   // tools/food get an emoji
      }

      // the square itself
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(px, py, w, h, 4);
      else ctx.rect(px, py, w, h);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.stroke();

      // emoji icon centered on the square (blocks just show their color)
      if (icon) {
        ctx.font = Math.round(w * 0.8) + 'px serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(icon, px + w / 2, py + h / 2 + 1);
      }

      // tiny count badge when a stack got dropped
      if (d.count > 1) {
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(px + w - 10, py + h - 8, 12, 10);
        ctx.fillStyle = '#fff';
        ctx.fillText(d.count, px + w - 4, py + h - 3);
      }
    }
    ctx.globalAlpha = 1;   // undo the per-drop dimming
  },

  // ---------- mobs (slimes) ----------

  /* Bullets: little glowing tracers (guns in main.js). Bright enough
   * to see at night — they're their own tiny light show. */
  _drawBullets(ctx, game, ox, oy) {
    const bullets = game.bullets;
    if (!bullets || !bullets.length) return;
    const TILE = CONFIG.TILE;
    ctx.lineCap = 'round';
    for (const b of bullets) {
      // Defensive: one weird snapshot (NaN/-undefined) must never crash
      // the renderer or draw garbage across the screen.
      if (!b || !isFinite(b.x) || !isFinite(b.y) ||
          !isFinite(b.vx) || !isFinite(b.vy) || !isFinite(b.life)) continue;

      // Head of the tracer + tail dragged BEHIND the direction of flight
      // (~0.06s of travel ≈ 1.5 tiles) so fast bullets look like streaks.
      const hx = b.x * TILE - ox;
      const hy = b.y * TILE - oy;
      const tx = (b.x - b.vx * 0.06) * TILE - ox;
      const ty = (b.y - b.vy * 0.06) * TILE - oy;

      // viewport cull: skip only when BOTH ends are off-screen
      if ((hx < 0 && tx < 0) || (hx > this.viewW && tx > this.viewW) ||
          (hy < 0 && ty < 0) || (hy > this.viewH && ty > this.viewH)) continue;

      // Exact fade: life / maxLife when the snapshot carries maxLife
      // (every new bullet does). Old snapshots/tests without it fall
      // back to clamped life — never NaN, never a divide-by-zero.
      const alpha = (isFinite(b.maxLife) && b.maxLife > 0)
        ? Math.max(0, Math.min(1, b.life / b.maxLife))
        : Math.max(0, Math.min(1, b.life));

      // Two passes: a soft warm glow, then the hot yellow core.
      ctx.strokeStyle = 'rgba(255,170,60,' + (alpha * 0.5).toFixed(2) + ')';
      ctx.lineWidth = Math.max(4, TILE * 0.22);
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,224,138,' + alpha.toFixed(2) + ')';
      ctx.lineWidth = Math.max(1.5, TILE * 0.08);
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(hx, hy);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
  },

  _drawMobs(ctx, game, ox, oy) {
    const TILE = CONFIG.TILE;
    const mobs = game.mobs;
    if (!mobs) return;
    // Mobs only exist in the overworld — while inside a domain there are
    // none to draw (their coordinates would be meaningless here).
    if (game.scene && game.scene.type !== 'main') return;

    for (const m of mobs) {
      if (m.hp <= 0) continue;                      // dead — main.js sweeps them
      const w = (m.w || 1.2) * TILE;
      const h = (m.h || 0.9) * TILE;
      const px = m.x * TILE - ox;
      const py = m.y * TILE - oy;

      // viewport cull, same trick as tiles (+1 tile margin)
      if (px > this.viewW || px + w < 0) continue;
      if (py > this.viewH || py + h < 0) continue;

      // Dim mobs in dark caves (faint silhouette, never invisible).
      ctx.globalAlpha = 0.25 + 0.75 * this.lightAt(game, Math.floor(m.x), Math.floor(m.y));

      // ---- body art: one style per mob type ----
      // Colors/sizes come from MOB_TYPES (js/mobs.js). Unknown types
      // fall back to the classic slime look so the renderer never crashes.
      const T = (typeof MOB_TYPES !== 'undefined' && MOB_TYPES[m.type]) || null;
      const base = (T && T.color) || '#3fa34d';
      const shade = (T && T.shade) || '#2f8f3f';
      const dir = m.dir === -1 ? -1 : 1;
      // "hurt" (0..1) flashes ANY type white — main.js sends the timer.
      const flash = (hex) => m.hurt > 0
        ? this._lerpColor(hex, '#ffffff', Math.min(1, m.hurt)) : hex;

      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';

      if (m.type === 'zombie') {
        // Tall dark-green humanoid, legs in a darker shade, arms reaching
        const body = flash(base);
        ctx.fillStyle = body;
        ctx.fillRect(px, py, w, h);
        ctx.strokeRect(px, py, w, h);
        ctx.fillStyle = flash(shade);
        ctx.fillRect(px, py + h * 0.7, w, h * 0.3);
        const armLen = w * 0.55, armY = py + h * 0.22;
        const armX = dir === 1 ? px + w : px - armLen;
        ctx.fillStyle = body;
        ctx.fillRect(armX, armY, armLen, h * 0.13);
        ctx.strokeRect(armX, armY, armLen, h * 0.13);
        ctx.fillStyle = '#7d1f1f';                    // angry red eyes
        ctx.fillRect(px + w * (dir === 1 ? 0.55 : 0.18), py + h * 0.1, 3, 3);
        ctx.fillRect(px + w * (dir === 1 ? 0.75 : 0.38), py + h * 0.1, 3, 3);
      } else if (m.type === 'chicken') {
        // Small white bird: red comb on top, orange beak, tiny black eye
        const r = Math.min(w, h) * 0.4;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(px, py + h * 0.15, w, h * 0.85, [r, r, r * 0.4, r * 0.4]);
        else ctx.rect(px, py + h * 0.15, w, h * 0.85);
        ctx.fillStyle = flash('#f4f4f4');
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#dd3333';                    // comb
        ctx.fillRect(px + w * 0.35, py, w * 0.3, h * 0.22);
        ctx.fillStyle = '#f5a623';                    // beak points where it looks
        ctx.fillRect(dir === 1 ? px + w : px - w * 0.3, py + h * 0.3, w * 0.3, h * 0.15);
        ctx.fillStyle = '#222222';
        ctx.fillRect(px + w * (dir === 1 ? 0.7 : 0.2), py + h * 0.32, 2, 2);
      } else if (m.type === 'cow') {
        // Big brown cow: white patches, pink muzzle, dark eyes
        const r = Math.min(h * 0.4, 9);
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(px, py, w, h, [r, r, r * 0.5, r * 0.5]);
        else ctx.rect(px, py, w, h);
        ctx.fillStyle = flash(base);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#f1ede4';                    // white patches
        ctx.fillRect(px + w * 0.15, py + h * 0.2, w * 0.3, h * 0.35);
        ctx.fillRect(px + w * 0.6, py + h * 0.55, w * 0.25, h * 0.3);
        ctx.fillStyle = '#e8a7a7';                    // muzzle
        ctx.fillRect(dir === 1 ? px + w * 0.78 : px + w * 0.05, py + h * 0.6, w * 0.17, h * 0.22);
        ctx.fillStyle = '#2b1c10';
        ctx.fillRect(px + w * (dir === 1 ? 0.6 : 0.3), py + h * 0.2, 3, 3);
        ctx.fillRect(px + w * (dir === 1 ? 0.8 : 0.1), py + h * 0.2, 3, 3);
      } else {
        // slime (and anything unknown): a squishy blob with darker base
        const body = flash(base);
        const r = Math.min(h * 0.45, 10);
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(px, py, w, h, [r, r, r * 0.5, r * 0.5]);
        else ctx.rect(px, py, w, h);
        ctx.fillStyle = body;
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = flash(shade);
        ctx.fillRect(px + 1, py + h * 0.75, w - 2, h * 0.25 - 1);
        ctx.fillStyle = '#123a1c';                    // eyes look where it faces
        const ey = py + h * 0.3;
        ctx.fillRect(px + w * (dir === -1 ? 0.22 : 0.42), ey, 3, 4);
        ctx.fillRect(px + w * (dir === -1 ? 0.39 : 0.59), ey, 3, 4);
      }

      // Tiny health bar above (only while damaged, keeps things clean)
      if (m.maxHp && m.hp < m.maxHp) {
        const ratio = Math.max(0, Math.min(1, m.hp / m.maxHp));
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(px, py - 6, w, 3);
        ctx.fillStyle = '#6ee76e';
        ctx.fillRect(px, py - 6, w * ratio, 3);
      }
    }
    ctx.globalAlpha = 1;   // undo the per-mob dimming
  },

  // ---------- players ----------

  _drawPlayers(ctx, game, ox, oy) {
    const TILE = CONFIG.TILE;
    const p = game.player;
    // Remote players in OTHER scenes (a domain, or the overworld while we're
    // in a pocket) are not drawn — their coordinates mean nothing here.
    const curScene = game.scene && game.scene.type === 'main' ? 'main'
                   : (game.scene ? game.scene.id : 'main');

    // Your own player (no floating name — the HUD already shows it).
    // You are ALWAYS fully visible: the light map floods from your tile.
    if (p && !p.dead) {
      this._drawOne(ctx, p.x * TILE - ox, p.y * TILE - oy,
                    p.w * TILE, p.h * TILE, p.color || '#4a90d9', p.dir, null, p.hp);
    }

    // Everyone else (positions already interpolated by main.js).
    // Remote players dim in the dark like everything else.
    if (game.remotePlayers) {
      for (const r of game.remotePlayers) {
        if (r.hp !== undefined && r.hp <= 0) continue; // dead — skip
        if ((r.scene || 'main') !== curScene) continue; // they're elsewhere
        ctx.globalAlpha = 0.25 + 0.75 * this.lightAt(game, Math.floor(r.x), Math.floor(r.y));
        this._drawOne(ctx, r.x * TILE - ox, r.y * TILE - oy,
                      CONFIG.PLAYER_W * TILE, CONFIG.PLAYER_H * TILE,
                      r.color || '#8e44ad', r.dir || 1, r.name, r.hp);
      }
      ctx.globalAlpha = 1;   // undo the dimming
    }
  },

  // Draws one player: rounded body, an eye, and (for remote players)
  // a name label + health bar floating above.
  _drawOne(ctx, px, py, w, h, color, dir, name, hp) {
    dir = (dir === -1) ? -1 : 1;

    // Body — a rounded rectangle.
    const r = Math.min(7, w / 2);
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(px, py, w, h, r);
    else ctx.rect(px, py, w, h);          // fallback for older browsers
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(0,0,0,0.4)';
    ctx.stroke();

    // One eye, pointing the way the player faces.
    const ex = (dir === 1) ? px + w - 6 : px + 2;
    ctx.fillStyle = '#fff';
    ctx.fillRect(ex, py + 5, 4, 4);

    if (!name) return;                    // local player: no floating labels

    // Name label (black outline so it reads on any background).
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.strokeText(name, px + w / 2, py - 14);
    ctx.fillStyle = '#fff';
    ctx.fillText(name, px + w / 2, py - 14);

    // Health bar above remote players.
    if (hp !== undefined) {
      const ratio = Math.max(0, Math.min(1, hp / CONFIG.MAX_HP));
      const bw = Math.max(26, w);
      const bx = px + (w - bw) / 2;
      const by = py - 10;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(bx, by, bw, 4);
      ctx.fillStyle = ratio > 0.5 ? '#4caf50' : (ratio > 0.25 ? '#ff9800' : '#e53935');
      ctx.fillRect(bx, by, bw * ratio, 4);
    }
  },
};

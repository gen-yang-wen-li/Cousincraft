/* ============================================================
 * player.js — physics + tile collision for a player.
 *
 * Positions are in TILE units (floats). x,y = top-left corner
 * of the hitbox. Gravity pulls down (+y).
 * ============================================================ */

const PLAYER_COLORS = ["#e74c3c", "#3498db", "#f1c40f", "#9b59b6",
                       "#1abc9c", "#e67e22", "#fd79a8", "#00cec9"];

class Player {
  constructor(x, y, name) {
    this.x = x;  this.y = y;
    this.w = CONFIG.PLAYER_W;  this.h = CONFIG.PLAYER_H;
    this.vx = 0; this.vy = 0;
    this.dir = 1;             // 1 = facing right, -1 = facing left
    this.onGround = false;
    this.hp = CONFIG.MAX_HP;
    this.dead = false;
    this.name = name || "Steve";
    this.color = PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)];
  }

  /* selfSet: optional Map/Set of "x,y" keys for personal platform
   * blocks — tiles that are solid for THIS player only.
   * Returns the landing speed when this frame ended on the ground
   * (used for fall damage), otherwise 0. */
  update(world, moveDir, jumpHeld, dt, selfSet) {
    if (this.dead) return 0;

    // horizontal
    this.vx = moveDir * CONFIG.MOVE_SPEED;
    if (moveDir !== 0) this.dir = moveDir;

    // jump
    if (jumpHeld && this.onGround) {
      this.vy = -CONFIG.JUMP_VELOCITY;
      this.onGround = false;
    }

    // gravity
    this.vy += CONFIG.GRAVITY * dt;
    if (this.vy > CONFIG.MAX_FALL) this.vy = CONFIG.MAX_FALL;

    let impact = 0;

    // move X, then Y, cancelling into solid tiles
    const nx = this.x + this.vx * dt;
    if (rectSolid(world, nx, this.y, this.w, this.h, selfSet)) {
      // Auto step-up: walking into a 1-tile ledge lifts you onto it
      // instead of stopping dead (only when standing on the ground).
      if (this.onGround &&
          !rectSolid(world, nx, this.y - 1, this.w, this.h, selfSet)) {
        this.x = nx;
        this.y -= 1;
      } else {
        this.vx = 0;
      }
    } else {
      this.x = nx;
    }

    const ny = this.y + this.vy * dt;
    if (rectSolid(world, this.x, ny, this.w, this.h, selfSet)) {
      if (this.vy > 0) {                    // landed
        this.y = Math.floor(ny + this.h) - this.h;   // snap on top of tile
        this.onGround = true;
        impact = this.vy;
      }
      this.vy = 0;
    } else {
      this.y = ny;
      this.onGround = false;
    }

    // stay inside the world horizontally
    if (this.x < 0) { this.x = 0; this.vx = 0; }
    if (this.x > world.w - this.w) { this.x = world.w - this.w; this.vx = 0; }

    return impact;
  }

  /* Center of the player, handy for reach checks */
  centerX() { return this.x + this.w / 2; }
  centerY() { return this.y + this.h / 2; }
}

/* Is any solid block overlapping the given rectangle (in tile units)?
 * selfSet (optional): personal platform blocks — solid for this owner only. */
function rectSolid(world, x, y, w, h, selfSet) {
  const x0 = Math.floor(x), x1 = Math.floor(x + w - 1e-9);
  const y0 = Math.floor(y), y1 = Math.floor(y + h - 1e-9);
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      if (blockIsSolid(world.get(tx, ty))) return true;
      if (selfSet && selfSet.has(tx + "," + ty)) return true;
    }
  }
  return false;
}

/* ============================================================
 * net.js — PeerJS multiplayer, star topology (hub & spoke).
 *
 *   [joiner] ⇄ [HOST] ⇄ [joiner] ...
 *
 * The host's browser is the "hub". Joiners connect ONLY to the
 * host; the host relays positions and block edits to everyone.
 * No game server anywhere — PeerJS's free public server is only
 * used for the initial handshake, then everything is direct.
 *
 * Message types (plain objects, PeerJS serializes them):
 *   joiner→host : {t:'hello', name}
 *   joiner→host : {t:'pos',  id, name, x, y, dir, hp}
 *   joiner→host : {t:'edit', x, y, id}
 *   host→joiner : {t:'welcome', seed, edits}
 *   host→joiner : {t:'players', arr}      (all players incl. host)
 *   host→joiner : {t:'edit', x, y, id}    (relayed from another joiner)
 * ============================================================ */

class Network {
  constructor() {
    this.peer = null;
    this.isHost = false;
    this.conns = new Map();   // host: conn.connectionId → conn
    this.conn = null;         // joiner: the one connection to the host
    this.onMsg = null;        // (msg, conn) => {}
    this.onStatus = null;     // (text, isError) => {}
    this.onPeerLeft = null;   // (connId) => {}  (host only)
    this.onHostLost = null;   // () => {}        (joiner only)
  }

  static validRoom(code) { return /^[A-Za-z0-9]{3,12}$/.test(code); }

  // Optional custom ICE servers (e.g. your own TURN relay). Empty/null =
  // PeerJS defaults (their free cloud STUN/TURN — often broken; see README).
  static peerOptions() {
    return (CONFIG.ICE_SERVERS && CONFIG.ICE_SERVERS.length)
      ? { config: { iceServers: CONFIG.ICE_SERVERS } } : {};
  }

  /* ---------- HOST ---------- */
  host(roomCode) {
    this.isHost = true;
    const id = CONFIG.PEER_PREFIX + roomCode.toUpperCase();
    this.peer = new Peer(id, Network.peerOptions());

    this.peer.on("open", () => {
      this.status(`Room "${roomCode.toUpperCase()}" is live — share the code!`);
    });

    this.peer.on("connection", (conn) => {
      conn.on("open", () => {
        // NOTE: in this PeerJS build DataConnections have NO .id —
        // the shared id is .connectionId (same value on both ends).
        this.conns.set(conn.connectionId, conn);
      });
      conn.on("data", (d) => {
        if (this.onMsg) this.onMsg(d, conn);
      });
      conn.on("close", () => {
        this.conns.delete(conn.connectionId);
        if (this.onPeerLeft) this.onPeerLeft(conn.connectionId);
      });
    });

    this.peer.on("error", (e) => {
      this.status(netErrorMessage(e), true);
    });
  }

  /* ---------- JOINER ----------
   * Knocking is NOT fire-and-forget: WebRTC can fail silently (ICE gets
   * stuck behind NAT/firewalls with no error at all). So we watchdog the
   * handshake, watch the ICE state, and RETRY until we're in. This also
   * covers "host started later" and "host re-hosted after a crash". */
  join(roomCode) {
    this.isHost = false;
    this._room = roomCode.toUpperCase();
    this._knockTries = 0;
    this._knockTimer = null;
    this._retryTimer = null;

    this.peer = new Peer(Network.peerOptions());   // random id for us

    this.peer.on("open", () => this.knock());

    this.peer.on("error", (e) => {
      if (netIsRetryable(e)) {
        // host not up yet (or matchmaking hiccup) — keep knocking
        this.status(netErrorMessage(e) + " Retrying…", true);
        this.scheduleRetry();
      } else {
        this.status(netErrorMessage(e), true);
      }
    });
  }

  knock() {
    const target = CONFIG.PEER_PREFIX + this._room;
    this._knockTries++;
    this.status(`Knocking on room "${this._room}"… (attempt ${this._knockTries})`);

    const conn = this.peer.connect(target, { reliable: true });
    this.conn = conn;

    conn.on("open", () => {
      clearTimeout(this._knockTimer);
      this._retryTimer = null;
      this.status("Connected!");
      // say hello so the host knows our name (send it over the wire!)
      conn.send({ t: "hello", name: this.myName });
    });

    // WebRTC gives us a real answer here: "failed" = NAT/firewall blocked
    // the direct path. Without this we'd sit on "Knocking…" forever.
    conn.on("iceStateChanged", (st) => {
      if (st === "failed") {
        this.status("Can't reach the host directly (blocked by NAT/firewall). Retrying…", true);
        this.scheduleRetry();
      }
    });

    conn.on("data", (d) => {
      if (this.onMsg) this.onMsg(d, conn);
    });
    conn.on("close", () => {
      if (this.onHostLost) this.onHostLost();
    });

    // Watchdog: PeerJS sometimes NEVER fires an error when ICE stalls.
    // If we're not connected after 15s, honestly say so and try again.
    clearTimeout(this._knockTimer);
    this._knockTimer = setTimeout(() => {
      if (!conn.open) {
        this.status("Host not answering after 15s — is it still online? Retrying…", true);
        this.scheduleRetry();
      }
    }, 15000);
  }

  scheduleRetry() {
    if (this._retryTimer) return;   // one retry at a time
    this._retryTimer = setTimeout(() => {
      this._retryTimer = null;
      if (this.conn) { try { this.conn.close(); } catch (e) { /* already dead */ } }
      this.knock();
    }, 4000);
  }

  /* Send helpers */
  sendToHost(msg)     { if (this.conn && this.conn.open) this.conn.send(msg); }
  broadcast(msg)      { for (const c of this.conns.values()) if (c.open) c.send(msg); }
  status(text)        { if (this.onStatus) this.onStatus(text, false); }

  destroy() {
    if (this.conns) for (const c of this.conns.values()) c.close();
    if (this.conn) this.conn.close();
    if (this.peer) this.peer.destroy();
  }
}

function netErrorMessage(e) {
  switch (e && e.type) {
    case "unavailable-id":    return "That room code is already taken — pick another!";
    case "peer-unavailable":  return "No world found with that room code.";
    case "network":
    case "server-error":      return "Can't reach the matchmaking server. Check your internet.";
    case "browser-incompatible": return "This browser can't do WebRTC multiplayer (try Chrome/Edge/Firefox).";
    default: return "Multiplayer error: " + (e ? e.type : "unknown");
  }
}

// Errors worth knocking again: the host might simply not be up yet,
// or the matchmaking server had a hiccup. Everything else is fatal.
function netIsRetryable(e) {
  return !!e && (e.type === "peer-unavailable" || e.type === "network" ||
                 e.type === "server-error" || e.type === "socket-closed");
}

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
 * Connection policy: ONE knock, honest verdicts, NO retry loop.
 * A failed knock (room gone, NAT block, 15s of silence) surfaces a
 * single error and stops. Both sides watchdog their own signaling
 * connection instead: the joiner has a one-shot 15s answer check,
 * the host watches for a dead matchmaking socket and reconnects it.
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
    this._room = null;        // room code (uppercased) — both roles
    this._closing = false;    // destroy() in progress — silence close handlers
    this._watchTimer = null;  // host: matchmaking-socket watchdog interval
    this._knockTimer = null;  // joiner: one-shot "still answering?" watchdog

    this.onMsg = null;          // (msg, conn) => {}
    this.onStatus = null;       // (text, isError) => {}
    this.onPeerLeft = null;     // (connId) => {}  (host only)
    this.onHostLost = null;     // () => {}        (joiner only)
    this.onHostNetError = null; // (e) => {}       (host only — fatal signaling error)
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
    this._room = String(roomCode).toUpperCase();
    const id = CONFIG.PEER_PREFIX + this._room;
    this.peer = new Peer(id, Network.peerOptions());

    this.peer.on("open", () => {
      this.status(`Room "${this._room}" is live — share the code!`);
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
        if (this._closing) return;   // WE are shutting down — stay silent
        this.conns.delete(conn.connectionId);
        if (this.onPeerLeft) this.onPeerLeft(conn.connectionId);
      });
    });

    // Watchdog: if the matchmaking socket dies silently, existing players
    // are fine (WebRTC is direct) but NEW joiners could never arrive.
    // PeerJS fires "disconnected" for exactly that; reconnect() re-dials.
    this.peer.on("disconnected", () => {
      if (this._closing || !this.peer || this.peer.destroyed) return;
      this.status("Lost the matchmaking server — reconnecting…", true);
      try { this.peer.reconnect(); } catch (e) { /* watchdog tick retries */ }
    });
    this._watchTimer = setInterval(() => {
      if (this._closing || !this.peer || this.peer.destroyed) return;
      if (this.peer.disconnected) {
        try { this.peer.reconnect(); } catch (e) { /* keep watching */ }
      }
    }, 10000);
    if (this._watchTimer && typeof this._watchTimer.unref === "function") {
      this._watchTimer.unref();
    }

    // Host errors used to be a dead end: the UI kept claiming the room was
    // live. Every error is now surfaced (in red), and fatal ones are handed
    // to main.js so it can mark the world local-only.
    this.peer.on("error", (e) => {
      this.status(netErrorMessage(e), true);
      if (this.onHostNetError) this.onHostNetError(e);
    });
  }

  /* ---------- JOINER ----------
   * One knock. WebRTC can fail silently, so the handshake is watched
   * (ICE state + a 15s answer timer) — but a failure is FINAL: it raises
   * an honest error instead of knocking forever. Re-click Join to try
   * again (startJoin destroys the old session first, so nothing leaks). */
  join(roomCode) {
    this.isHost = false;
    this._room = String(roomCode).toUpperCase();

    this.peer = new Peer(Network.peerOptions());   // random id for us

    this.peer.on("open", () => this.knock());
    this.peer.on("error", (e) => this.status(netErrorMessage(e), true));
  }

  knock() {
    const target = CONFIG.PEER_PREFIX + this._room;
    const conn = this.peer.connect(target, { reliable: true });
    this.conn = conn;

    conn.on("open", () => {
      clearTimeout(this._knockTimer);
      this.status("Connected!");
      // say hello so the host knows our name (send it over the wire!)
      conn.send({ t: "hello", name: this.myName });
    });

    // WebRTC gives us a real answer here: "failed" = NAT/firewall blocked
    // the direct path. Without this we'd sit on "Knocking…" forever.
    conn.on("iceStateChanged", (st) => {
      if (st === "failed") {
        this.status("Can't reach the host (blocked by NAT/firewall).", true);
      }
    });

    conn.on("data", (d) => {
      if (this.onMsg) this.onMsg(d, conn);
    });
    conn.on("close", () => {
      if (this._closing) return;   // WE are leaving — not "host lost!"
      if (this.onHostLost) this.onHostLost();
    });

    // One-shot watchdog: PeerJS sometimes NEVER fires an error when ICE
    // stalls. If nothing answers in 15s, say so honestly — and stop.
    clearTimeout(this._knockTimer);
    this._knockTimer = setTimeout(() => {
      if (!conn.open) {
        this.status("Host not answering after 15s — is it still online?", true);
      }
    }, 15000);
  }

  /* Send helpers */
  sendToHost(msg)     { if (this.conn && this.conn.open) this.conn.send(msg); }
  broadcast(msg)      { for (const c of this.conns.values()) if (c.open) c.send(msg); }
  status(text, isError) { if (this.onStatus) this.onStatus(text, !!isError); }

  // Shut everything down cleanly (tab close, End world, Leave world, or
  // replacing an old session). _closing silences the close handlers, so a
  // deliberate shutdown never masquerades as "the host disconnected!".
  destroy() {
    this._closing = true;
    clearTimeout(this._knockTimer);
    clearInterval(this._watchTimer);
    if (this.conns) for (const c of this.conns.values()) { try { c.close(); } catch (e) { /* already gone */ } }
    if (this.conn)  { try { this.conn.close(); }  catch (e) { /* already gone */ } }
    if (this.peer)  { try { this.peer.destroy(); } catch (e) { /* already gone */ } }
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
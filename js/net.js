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

  /* ---------- HOST ---------- */
  host(roomCode) {
    this.isHost = true;
    const id = CONFIG.PEER_PREFIX + roomCode.toUpperCase();
    this.peer = new Peer(id);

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

  /* ---------- JOINER ---------- */
  join(roomCode) {
    this.isHost = false;
    this.peer = new Peer();   // random id for us

    this.peer.on("open", () => {
      const target = CONFIG.PEER_PREFIX + roomCode.toUpperCase();
      this.status(`Knocking on room "${roomCode.toUpperCase()}"…`);
      const conn = this.peer.connect(target, { reliable: true });
      this.conn = conn;

      conn.on("open", () => {
        this.status("Connected!");
        // say hello so the host knows our name (send it over the wire!)
        conn.send({ t: "hello", name: this.myName });
      });
      conn.on("data", (d) => {
        if (this.onMsg) this.onMsg(d, conn);
      });
      conn.on("close", () => {
        if (this.onHostLost) this.onHostLost();
      });
    });

    this.peer.on("error", (e) => {
      this.status(netErrorMessage(e), true);
    });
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

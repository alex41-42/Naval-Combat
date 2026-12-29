/**
 * relay.js — Relais Cloudflare de Naval Combat (Worker + Durable Object « Room »).
 *
 * Un seul Durable Object (instance « global ») tient tous les salons en mémoire :
 *   GET  /room/CODE?role=host&id=...   WebSocket de l'hôte (un seul par salon)
 *   GET  /room/CODE?role=guest&id=...  WebSocket d'un invité (plusieurs par salon)
 *   GET  /rooms                        liste JSON des salons ouverts : { ok, rooms:[{ code, players, mode, started }] }
 *   WebSocket { "type":"list" }        même liste, renvoyée en { "type":"rooms", rooms:[...] }
 *
 * Protocole d'origine, conservé tel quel pour les clients déjà ouverts :
 *   hôte reçoit  { type:"__relay", event:"ready", code, guests:[ids] }
 *                { type:"__relay", event:"join", id, rejoin }
 *                { type:"__relay", event:"drop", id }
 *                { from:id, msg }                      message d'un invité
 *   hôte envoie  { to:id, msg }                       transmis à cet invité sous la forme `msg`
 *                { type:"__room", mode, started }      nouveau : fiche du salon pour la liste (hôte)
 *   invité reçoit les messages de l'hôte tels quels ; un refus est { type:"error", text }.
 *   Refus connus du client : "Code introuvable.", "Cette salle a déjà un hôte.",
 *   "Connexion avec l'hôte perdue.", "Paramètres invalides."
 *
 * Un salon sans personne disparaît : suppression immédiate s'il n'y a ni hôte ni invité,
 * ou 30 s après le départ de l'hôte (le temps qu'il se reconnecte, comme avant).
 */

const HOST_GRACE_MS = 30000; // un salon sans hôte survit 30 s (reconnexion de l'hôte)
const CODE_RE = /^[A-Z0-9]{3,16}$/;
const MAX_ID = 128;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...CORS },
  });
}

export default {
  async fetch(request, env) {
    const id = env.ROOMS.idFromName("global");
    return env.ROOMS.get(id).fetch(request);
  },
};

/** Durable Object : tous les salons et la liste des salons ouverts. */
export class Room {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.rooms = new Map(); // code → salon
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === "/rooms" || url.pathname === "/list") {
      if (request.method !== "GET") return json({ ok: false, error: "Méthode non autorisée." }, 405);
      return json({ ok: true, rooms: this.list() });
    }
    if (url.pathname.startsWith("/room/")) return this.handleRoom(request, url);
    return json({ ok: false, error: "Introuvable." }, 404);
  }

  /** Liste des salons ouverts : l'hôte est connecté. Joueurs = hôte + invités connectés. */
  list() {
    const out = [];
    for (const room of this.rooms.values()) {
      if (!room.hostWs) continue; // salon fermé ou hôte en train de se reconnecter : masqué
      out.push({
        code: room.code,
        players: 1 + room.guests.size,
        mode: room.mode,
        started: Boolean(room.started),
      });
    }
    out.sort((a, b) => a.code.localeCompare(b.code));
    return out;
  }

  send(ws, obj) {
    if (!ws) return;
    try {
      if (ws.readyState === 1) ws.send(JSON.stringify(obj));
    } catch { /* socket fermée */ }
  }

  fail(ws, text) {
    this.send(ws, { type: "error", text });
    try { ws.close(1000, "error"); } catch { /* déjà fermée */ }
  }

  handleRoom(request, url) {
    if ((request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") {
      return json({ ok: false, error: "WebSocket attendu." }, 426);
    }
    let code = "";
    try { code = decodeURIComponent(url.pathname.slice("/room/".length)).trim().toUpperCase(); } catch { code = ""; }
    const role = url.searchParams.get("role");
    const id = (url.searchParams.get("id") || "").trim();

    const pair = new WebSocketPair();
    const client = pair[0], server = pair[1];
    server.accept();

    if (!CODE_RE.test(code) || (role !== "host" && role !== "guest") || !id || id.length > MAX_ID) {
      this.fail(server, "Paramètres invalides.");
      return new Response(null, { status: 101, webSocket: client });
    }
    if (role === "host") this.hostJoin(server, code, id);
    else this.guestJoin(server, code, id);
    return new Response(null, { status: 101, webSocket: client });
  }

  // ----- hôte -----

  hostJoin(server, code, id) {
    let room = this.rooms.get(code);
    if (room && room.hostWs && room.hostId !== id) {
      this.fail(server, "Cette salle a déjà un hôte.");
      return;
    }
    if (!room) {
      room = {
        code, hostId: id, hostWs: null, guests: new Map(), seen: new Set(),
        mode: "Chacun pour soi", started: false, dropTimer: null,
      };
      this.rooms.set(code, room);
    }
    if (room.hostWs && room.hostWs !== server) { // même hôte qui revient : l'ancienne socket est remplacée
      const old = room.hostWs;
      room.hostWs = null;
      try { old.close(1000, "replaced"); } catch { /* déjà fermée */ }
    }
    if (room.dropTimer) { clearTimeout(room.dropTimer); room.dropTimer = null; }
    room.hostId = id;
    room.hostWs = server;

    this.send(server, { type: "__relay", event: "ready", code, guests: [...room.guests.keys()] });

    server.addEventListener("message", (ev) => this.hostMessage(room, ev.data));
    const gone = () => this.hostGone(room, server);
    server.addEventListener("close", gone);
    server.addEventListener("error", gone);
  }

  hostMessage(room, data) {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== "object") return;
    if (m.type === "list") { this.send(room.hostWs, { type: "rooms", rooms: this.list() }); return; }
    if (m.type === "__room") { // fiche du salon (nouveau, facultatif pour les anciens clients)
      if (typeof m.mode === "string" && m.mode.trim()) room.mode = m.mode.trim().slice(0, 40);
      if (typeof m.started === "boolean") room.started = m.started;
      return;
    }
    if (typeof m.to === "string" && m.msg !== undefined) {
      const guest = room.guests.get(m.to);
      if (guest) this.send(guest, m.msg); // le message de jeu part tel quel à l'invité
    }
  }

  hostGone(room, ws) {
    if (room.hostWs !== ws) return;
    room.hostWs = null;
    if (room.dropTimer) clearTimeout(room.dropTimer);
    if (room.guests.size === 0) { // plus personne : le salon disparaît tout de suite
      this.rooms.delete(room.code);
      return;
    }
    // Des invités attendent : le salon reste 30 s pour la reconnexion de l'hôte.
    room.dropTimer = setTimeout(() => {
      if (this.rooms.get(room.code) !== room || room.hostWs) return;
      for (const guest of room.guests.values()) {
        this.send(guest, { type: "error", text: "Connexion avec l'hôte perdue." });
        try { guest.close(1000, "host lost"); } catch { /* déjà fermée */ }
      }
      room.guests.clear();
      room.dropTimer = null;
      this.rooms.delete(room.code);
    }, HOST_GRACE_MS);
  }

  // ----- invité -----

  guestJoin(server, code, id) {
    const room = this.rooms.get(code);
    if (!room) { this.fail(server, "Code introuvable."); return; }
    if (!room.hostWs) { this.fail(server, "Connexion avec l'hôte perdue."); return; }

    const rejoin = room.seen.has(id);
    const old = room.guests.get(id);
    if (old && old !== server) { // même appareil qui revient : l'ancienne socket est remplacée
      room.guests.delete(id);
      try { old.close(1000, "replaced"); } catch { /* déjà fermée */ }
    }
    room.seen.add(id);
    room.guests.set(id, server);

    this.send(server, { type: "__relay", event: "joined", code });
    if (room.hostWs) this.send(room.hostWs, { type: "__relay", event: "join", id, rejoin });

    server.addEventListener("message", (ev) => this.guestMessage(room, server, id, ev.data));
    const gone = () => this.guestGone(room, server, id);
    server.addEventListener("close", gone);
    server.addEventListener("error", gone);
  }

  guestMessage(room, ws, id, data) {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== "object") return;
    if (m.type === "list") { this.send(ws, { type: "rooms", rooms: this.list() }); return; }
    if (room.hostWs) this.send(room.hostWs, { from: id, msg: m });
  }

  guestGone(room, ws, id) {
    if (room.guests.get(id) !== ws) return;
    room.guests.delete(id);
    if (room.hostWs) {
      this.send(room.hostWs, { type: "__relay", event: "drop", id });
    } else if (room.guests.size === 0) { // salon vide (hôte déjà parti) : suppression immédiate
      if (room.dropTimer) { clearTimeout(room.dropTimer); room.dropTimer = null; }
      this.rooms.delete(room.code);
    }
  }
}

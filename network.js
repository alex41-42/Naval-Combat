/**
 * network.js — Multijoueur par code de salle, via PeerJS (WebRTC + petit serveur
 * d'intermédiation public, utilisé uniquement pour mettre les deux navigateurs en relation).
 *
 *   hôte   : Network.host(...)  → reçoit un code de 5 caractères (ex. K7QM2)
 *   invité : Network.join(code, ...) → tape le code, c'est connecté
 *
 * Une fois la liaison établie, les messages circulent directement de navigateur à navigateur
 * (JSON). Marche à travers Internet (STUN de PeerJS) et en réseau local.
 * Réglage avancé : définir `window.PEER_OPTIONS = { host, port, path, secure }` avant le chargement
 * pour utiliser son propre serveur PeerJS au lieu du serveur public.
 *
 * Une « session » = une liaison : { send(msg), close(), onOpen, onMessage, onClose }.
 */
(function (BN) {
  "use strict";
  const PREFIX = "navalcombat-";
  const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // sans 0/O/1/I/L : pas de confusion à la dictée

  const options = () => Object.assign({ debug: 0 }, globalThis.PEER_OPTIONS || {});

  function newCode() {
    const r = crypto.getRandomValues(new Uint8Array(5));
    return Array.from(r, (v) => ALPHABET[v % ALPHABET.length]).join("");
  }

  /** Enveloppe une DataConnection PeerJS dans l'interface « session ». */
  function wrap(conn) {
    const s = {
      onOpen: null, onMessage: null, onClose: null, closed: false,
      send: (msg) => { if (conn.open) conn.send(msg); },
      close: () => { s.closed = true; try { conn.close(); } catch { /* déjà fermée */ } },
    };
    conn.on("open", () => s.onOpen?.());
    conn.on("data", (d) => s.onMessage?.(d));
    const end = () => { if (!s.closed) { s.closed = true; s.onClose?.(); } };
    conn.on("close", end);
    conn.on("error", end);
    return s;
  }

  /**
   * Ouvre une salle. onReady(code) quand le code est valide ; onGuest(session) à chaque arrivant
   * (l'appelant branche ses gestionnaires immédiatement) ; onError(texte).
   */
  function host({ onReady, onGuest, onError }) {
    let peer = null, tries = 0, stopped = false;
    const api = { code: null, close() { stopped = true; peer?.destroy(); } };
    function open() {
      const code = newCode();
      peer = new Peer(PREFIX + code, options());
      peer.on("open", () => { api.code = code; onReady(code); });
      peer.on("connection", (conn) => onGuest(wrap(conn)));
      peer.on("error", (e) => {
        if (stopped) return;
        if (e.type === "unavailable-id" && tries++ < 5) { peer.destroy(); return open(); } // code déjà pris
        onError(e.type === "network" || e.type === "server-error" || e.type === "socket-error"
          ? "Serveur de mise en relation injoignable." : "Erreur réseau : " + e.type);
      });
    }
    open();
    return api;
  }

  /** Rejoint la salle `code`. Retourne la session ; onError(texte) si introuvable / injoignable. */
  function join(code, { onError }) {
    const peer = new Peer(undefined, options());
    let session = null;
    const fail = (t) => { if (!session?.closed) onError(t); peer.destroy(); };
    const timer = setTimeout(() => { if (!session?.opened) fail("Pas de réponse de l'hôte."); }, 15000);
    const proxy = { onOpen: null, onMessage: null, onClose: null, closed: false, opened: false,
      send: (m) => session?.send(m), close: () => { proxy.closed = true; clearTimeout(timer); session?.close(); peer.destroy(); } };
    peer.on("open", () => {
      session = wrap(peer.connect(PREFIX + code.trim().toUpperCase(), { serialization: "json", reliable: true }));
      session.onOpen = () => { proxy.opened = true; clearTimeout(timer); proxy.onOpen?.(); };
      session.onMessage = (m) => proxy.onMessage?.(m);
      session.onClose = () => { clearTimeout(timer); if (!proxy.closed) { proxy.closed = true; proxy.onClose?.(); } };
    });
    peer.on("error", (e) => {
      clearTimeout(timer);
      fail(e.type === "peer-unavailable" ? "Code introuvable." : e.type === "network" || e.type === "server-error" || e.type === "socket-error" ? "Serveur de mise en relation injoignable." : "Erreur réseau : " + e.type);
    });
    return proxy;
  }

  // ===== Relais Cloudflare (Worker + Durable Object, WebSocket) — voir worker/ =====

  /**
   * Adresse du relais, réglable ICI (ou window.RELAY_URL, ou ?relay=wss://... dans l'URL de la page).
   *   - en local avec `wrangler dev` : "ws://localhost:8787"
   *   - après déploiement            : "wss://<ton-worker>.<ton-sous-domaine>.workers.dev"
   * Le relais ne fait que transmettre les messages : la simulation reste dans le navigateur de l'hôte.
   */
  const RELAY_URL = "wss://naval-combat-relay.alexandre-merle.workers.dev";
  const RELAY_RETRY_MS = 2000;      // délai entre deux tentatives de reconnexion
  const RELAY_RETRY_MAX = 60000;    // durée totale des tentatives (ms)
  const RELAY_OPEN_TIMEOUT = 8000;  // une tentative sans réponse est abandonnée
  // Messages d'erreur envoyés par le relais lui-même (et non par l'hôte) : refus définitif.
  const RELAY_REFUSALS = new Set(["Code introuvable.", "Cette salle a déjà un hôte.", "Connexion avec l'hôte perdue.", "Paramètres invalides."]);

  function relayUrl() {
    let u = RELAY_URL;
    try { if (globalThis.RELAY_URL) u = globalThis.RELAY_URL; } catch { /* ignore */ }
    try { const q = new URLSearchParams(location.search).get("relay"); if (q) u = q; } catch { /* hors navigateur */ }
    return String(u).replace(/\/+$/, "");
  }

  const roomUrl = (code, role, id) => `${relayUrl()}/room/${encodeURIComponent(code)}?role=${role}&id=${encodeURIComponent(id)}`;

  /** Adresse HTTP du relais (même origine que le WebSocket) pour la liste des salons. */
  const relayHttpUrl = (path) => relayUrl().replace(/^wss:/i, "https:").replace(/^ws:/i, "http:") + path;

  /**
   * Liste des salons Cloudflare ouverts : GET {relais}/rooms → { ok, rooms:[{ code, players, mode, started }] }.
   * Rejette si le relais ne répond pas ou renvoie autre chose que du JSON valide.
   */
  async function listRooms() {
    const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 5000) : null;
    try {
      const res = await fetch(relayHttpUrl("/rooms"), { cache: "no-store", signal: ctl ? ctl.signal : undefined });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      const raw = Array.isArray(data) ? data : Array.isArray(data?.rooms) ? data.rooms : [];
      return raw.filter((r) => r && typeof r.code === "string").map((r) => ({
        code: r.code.toUpperCase().slice(0, 16),
        players: Math.max(1, Number(r.players) || 1),
        mode: typeof r.mode === "string" && r.mode ? r.mode.slice(0, 40) : "Chacun pour soi",
        started: Boolean(r.started),
      }));
    } finally { if (timer) clearTimeout(timer); }
  }

  /** Identifiant persistant de l'appareil : permet de reprendre son siège après une coupure (même code, même id). */
  function clientId() {
    const key = "bn-client-id";
    try {
      let id = localStorage.getItem(key);
      if (!id || id.length < 8) {
        const r = crypto.getRandomValues(new Uint8Array(12));
        id = Array.from(r, (v) => v.toString(16).padStart(2, "0")).join("");
        localStorage.setItem(key, id);
      }
      return id;
    } catch {
      globalThis.__bnClientId ||= Math.random().toString(36).slice(2) + Date.now().toString(36);
      return globalThis.__bnClientId;
    }
  }

  /**
   * Hôte via le relais : un seul WebSocket vers le relais, qui identifie chaque invité par son id.
   * Reçu : { type:"__relay", event:"ready", code, guests:[ids] }  salle ouverte / hôte reconnecté
   *         { type:"__relay", event:"join", id, rejoin }          un invité arrive (ou revient)
   *         { type:"__relay", event:"drop", id }                    socket d'un invité fermée
   *         { from:id, msg }                                        message d'un invité
   * Envoyé : { to:id, msg } ; le relais transmet `msg` tel quel à cet invité.
   * L'hôte réessaie toutes les 2 s pendant 60 s si le relais tombe (la salle survit 30 s côté Cloudflare).
   */
  function cloudHost({ onReady, onGuest, onError, onSync = null, onDrop = null, onMessage = null } = {}) {
    const id = "h-" + clientId();
    let ws = null, timer = null, retryTimer = null, deadline = 0, stopped = false, opened = false, tries = 0;
    let lastMeta = null; // fiche du salon (mode, partie lancée) : renvoyée à chaque reconnexion
    const api = {
      code: newCode(), id, connected: false,
      onStatus: null, onSync, onDrop, onMessage,
      sendTo: (guestId, msg) => { if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify({ to: guestId, msg })); } catch { /* fermé */ } } },
      setMeta: (meta) => {
        if (meta) lastMeta = { mode: String(meta.mode || "Chacun pour soi").slice(0, 40), started: Boolean(meta.started) };
        if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify({ type: "__room", ...lastMeta })); } catch { /* fermé */ } }
      },
      close: () => { stopped = true; clearTimeout(timer); clearTimeout(retryTimer); const s = ws; ws = null; if (s) { try { s.close(); } catch { /* déjà fermé */ } } },
    };

    function attempt() {
      if (stopped) return;
      clearTimeout(timer); clearTimeout(retryTimer);
      const sock = new WebSocket(roomUrl(api.code, "host", id));
      ws = sock;
      let ready = false, refused = false;
      timer = setTimeout(() => { if (ws === sock && !ready) { try { sock.close(); } catch { /* déjà fermé */ } } }, RELAY_OPEN_TIMEOUT);
      sock.onmessage = (ev) => {
        if (ws !== sock) return;
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (!m || typeof m !== "object") return;
        if (m.type === "__relay" && m.event === "ready") {
          ready = true; clearTimeout(timer); deadline = 0;
          api.code = m.code || api.code;
          const first = !opened;
          opened = true; api.connected = true;
          if (first) onReady?.(api.code);
          api.onStatus?.(true);
          api.onSync?.(Array.isArray(m.guests) ? m.guests : []);
          if (lastMeta) { try { sock.send(JSON.stringify({ type: "__room", ...lastMeta })); } catch { /* fermé */ } }
          return;
        }
        if (m.type === "error") {
          if (!opened) { // refus à l'ouverture
            refused = true; clearTimeout(timer);
            if (/déjà un hôte/.test(m.text) && tries++ < 5) { api.code = newCode(); try { sock.close(); } catch { /* déjà fermé */ } setTimeout(attempt, 50); return; } // code déjà pris : on en essaie un autre
            stopped = true; onError?.(m.text);
          }
          return;
        }
        if (m.type === "__relay" && m.event === "join") { onGuest?.({ id: m.id, rejoin: Boolean(m.rejoin) }); return; }
        if (m.type === "__relay" && m.event === "drop") { api.onDrop?.(m.id); return; }
        if (typeof m.from === "string") { api.onMessage?.(m.from, m.msg); return; }
      };
      sock.onclose = () => {
        if (ws !== sock) return;
        ws = null; clearTimeout(timer);
        if (stopped || refused) return;
        if (ready) { api.connected = false; api.onStatus?.(false); }
        const now = performance.now();
        if (!deadline) deadline = now + RELAY_RETRY_MAX;
        if (now >= deadline) { stopped = true; api.connected = false; onError?.(opened ? "Connexion au relais perdue." : "Relais Cloudflare injoignable."); return; }
        retryTimer = setTimeout(attempt, RELAY_RETRY_MS);
      };
      sock.onerror = () => { /* onclose suit */ };
    }
    attempt();
    return api;
  }

  /**
   * Invité via le relais. Reconnexion automatique : même code, même id d'appareil, toutes les 2 s pendant 60 s.
   * Callbacks : onOpen (première connexion acceptée), onMessage(msg), onStatus("reconnecting"|"online"),
   * onLost(texte) (refus du relais : salle inconnue, hôte parti...), onClose (délai de reconnexion épuisé).
   */
  function cloudJoin(code) {
    const id = clientId();
    const target = String(code || "").trim().toUpperCase();
    let ws = null, timer = null, retryTimer = null, deadline = 0;
    const proxy = {
      onOpen: null, onMessage: null, onClose: null, onStatus: null, onLost: null, closed: false, opened: false, id,
      send: (m) => { if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify(m)); } catch { /* fermé */ } } },
      close: () => { proxy.closed = true; clearTimeout(timer); clearTimeout(retryTimer); const s = ws; ws = null; if (s) { try { s.close(); } catch { /* déjà fermé */ } } },
    };

    function lost(text) {
      if (proxy.closed) return;
      proxy.closed = true; clearTimeout(timer); clearTimeout(retryTimer);
      const s = ws; ws = null; if (s) { try { s.close(); } catch { /* déjà fermé */ } }
      proxy.onLost?.(text);
    }

    function schedule() {
      clearTimeout(retryTimer);
      const now = performance.now();
      if (!deadline) deadline = now + RELAY_RETRY_MAX;
      if (now >= deadline) {
        proxy.closed = true;
        if (proxy.opened) proxy.onClose?.(); else proxy.onLost?.("Relais Cloudflare injoignable.");
        return;
      }
      proxy.onStatus?.(proxy.opened ? "reconnecting" : "connecting");
      retryTimer = setTimeout(attempt, RELAY_RETRY_MS);
    }

    function attempt() {
      if (proxy.closed) return;
      clearTimeout(timer);
      const sock = new WebSocket(roomUrl(target, "guest", id));
      ws = sock;
      let acked = false;
      timer = setTimeout(() => { if (ws === sock && !acked) { try { sock.close(); } catch { /* déjà fermé */ } } }, RELAY_OPEN_TIMEOUT);
      sock.onmessage = (ev) => {
        if (ws !== sock) return;
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (!m || typeof m !== "object") return;
        if (m.type === "error" && RELAY_REFUSALS.has(m.text)) { lost(m.text); return; } // refus du relais, pas une erreur de l'hôte
        acked = true; clearTimeout(timer); deadline = 0;
        if (!proxy.opened) { proxy.opened = true; proxy.onOpen?.(); }
        else proxy.onStatus?.("online");
        proxy.onMessage?.(m);
      };
      sock.onclose = () => {
        if (ws !== sock) return;
        ws = null; clearTimeout(timer);
        if (!proxy.closed) schedule();
      };
      sock.onerror = () => { /* onclose suit */ };
    }
    attempt();
    return proxy;
  }

  BN.Network = { host, join, cloud: { host: cloudHost, join: cloudJoin }, newCode, relayUrl, rooms: listRooms };
})((globalThis.BN = globalThis.BN || {}));

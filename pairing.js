/**
 * pairing.js — Création / connexion à une salle.
 *   hôte   : le code de salle s'affiche dans le salon (setup.js) ; les invités le tapent.
 *   invité : petite fenêtre HTML pour saisir le code (un champ texte est plus simple en DOM).
 * Topologie en étoile : chaque invité n'a qu'UNE liaison, avec l'hôte.
 * Deux transports : PeerJS (WebRTC, pair à pair) et Cloudflare (relais WebSocket, voir worker/).
 */
const $ = (id) => document.getElementById(id);
let overlayOpen = false;
const links = new Set();     // hôte : liaisons d'invités ouvertes (PeerJS ou relais)
let room = null;             // hôte : salle PeerJS ouverte
let pingTimer = null;        // invité : signal de vie vers l'hôte
let watchTimer = null;       // hôte : surveille les signaux de vie
const ALIVE_EVERY = 2000, ALIVE_TIMEOUT = 7000; // un onglet fermé n'est pas toujours signalé par WebRTC : on mesure le silence
let pairToken = 0;           // change à chaque retour au menu : ignore les événements tardifs

// ----- relais Cloudflare (invité et hôte) -----
let joinRelay = false;       // la fenêtre « Rejoindre » utilise le relais Cloudflare
let relay = null;            // hôte : { api, guests: Map(id → { seat, link, grace }) }
let roomsTimer = null;       // invité Cloudflare : rafraîchit la liste des salons ouverts
let roomsSeq = 0;            // ignore les réponses de liste arrivées après la fermeture
let roomsSig = "";           // dernière liste affichée (évite de reconstruire les lignes pour rien)
let roomList = [];           // salons affichés : [{ code, players, mode, started }]
let roomsError = false;
let roomSelCode = "";        // ligne sélectionnée (barre dorée)
const ROOMS_EVERY = 2500;    // rafraîchissement de la liste (ms)
const GUEST_GRACE = 60000;   // hôte : avant le lancement, durée pendant laquelle le siège d'un invité absent reste réservé

/** Bandeau affiché en haut de l'écran (état du relais : « reconnexion... », etc.). */
function showBanner(text) {
    const el = $("relay-status");
    if (!el) return;
    el.textContent = text || "";
    el.style.display = text ? "block" : "none";
}

function showJoin(on) {
    overlayOpen = on;
    $("overlay").style.display = on ? "flex" : "none";
    if (on) {
        if (joinRelay) startRooms(); else stopRooms();
        $("room-code").focus();
    } else stopRooms();
}

function returnToMenu(message) {
    pairToken++;
    clearInterval(pingTimer); clearInterval(watchTimer);
    G.host?.close();
    room?.close(); room = null;
    links.forEach((l) => l.close());
    links.clear();
    if (relay) { relay.api.close(); relay = null; }
    showBanner("");
    G.uplink?.close();
    showJoin(false);
    resetClient();
    state = "Menu";
    if (message) notify(message);
}

/** Solo (online = false), hôte PeerJS (online = true) ou hôte Cloudflare (transport = "cloudflare"). */
function startHost(online, transport = "peerjs") {
    returnToMenu();
    G.host = BN.createHost();
    G.isHost = true;
    G.online = online;
    G.code = null;
    G.host.join((msg) => { clientReceive(msg); relayHostMessage(msg); }); // le siège arrive par le message « seat »
    state = "Setup";
    if (!online) return;
    const mine = pairToken;
    if (transport === "cloudflare") return startRelayHost(mine);
    room = BN.Network.host({
        onReady: (code) => { if (mine === pairToken) G.code = code; },
        onError: (text) => { if (mine === pairToken) { G.code = null; G.netError = text; } },
        onGuest(session) {
            let seat = -1;
            const drop = () => { if (seat >= 0 && links.delete(session)) { G.host?.leave(seat); notify("Un joueur est parti."); } };
            session.lastSeen = performance.now();
            session.onOpen = () => {
                seat = G.host.join(session.send);
                if (seat < 0) { session.send({ type: "error", text: "Partie complète ou déjà lancée." }); setTimeout(() => session.close(), 300); return; }
                links.add(session);
                notify("Joueur connecté.");
            };
            session.onMessage = (msg) => {
                session.lastSeen = performance.now();
                if (seat < 0) return;
                if (msg?.type !== "bye") return G.host?.receive(seat, msg);
                session.close(); links.delete(session); // l'invité annonce son départ : plus fiable que la fermeture WebRTC
                G.host?.leave(seat); notify("Un joueur est parti.");
            };
            session.onClose = drop;
            session.drop = drop;
        },
    });
    startWatch();
}

/** Surveille les signaux de vie : sans nouvelle pendant ALIVE_TIMEOUT, un invité est remplacé par un bot. */
function startWatch() {
    watchTimer = setInterval(() => {
        const now = performance.now();
        for (const l of [...links]) if (!l.dropped && now - l.lastSeen > ALIVE_TIMEOUT) { l.dropped = true; l.drop(); l.close(); }
    }, 1000);
}

/**
 * Hôte via le relais Cloudflare. Un seul WebSocket vers le relais, qui identifie chaque invité par son id.
 * Un invité qui revient avec le même id (après une coupure WiFi par exemple) reprend son siège :
 * en partie, G.host.reclaim lui rend son navire (repris au bot) ; au salon, il retrouve sa place.
 */
function startRelayHost(mine) {
    const guests = new Map(); // id → { seat, link, grace }
    const api = BN.Network.cloud.host({
        onReady: (code) => { if (mine === pairToken) { G.code = code; G.netError = ""; } },
        onError: (text) => { if (mine === pairToken) { G.code = null; G.netError = text; showBanner(""); } },

        onGuest({ id, rejoin }) {
            if (mine !== pairToken) return;
            let g = guests.get(id);
            if (g) { // invité déjà connu : il reprend son siège
                clearTimeout(g.grace); g.grace = null;
                g.link.lastSeen = performance.now(); g.link.dropped = false;
                if (G.host.reclaim(g.seat, (msg) => api.sendTo(id, msg))) { notify(rejoin ? "Un joueur s'est reconnecté." : "Joueur connecté."); return; }
                guests.delete(id); links.delete(g.link); g = null; // siège perdu (salon réinitialisé...) : on le réattribue
            }
            const rec = { seat: -1, link: null, grace: null };
            rec.link = {
                lastSeen: performance.now(), dropped: false,
                drop: () => { // trop de silence : en partie, un bot prend le navire ; le siège reste réservé à cet id pour son retour
                    if (G.host.world) { notify("Un joueur est parti."); G.host.leave(rec.seat); }
                },
                close: () => { /* le relais gère la socket de l'invité */ },
            };
            rec.seat = G.host.join((msg) => api.sendTo(id, msg));
            if (rec.seat < 0) { api.sendTo(id, { type: "error", text: "Partie complète ou déjà lancée." }); return; }
            guests.set(id, rec); links.add(rec.link);
            notify("Joueur connecté.");
        },

        onDrop(id) {
            const g = guests.get(id);
            if (!g || G.host.world) return; // en partie : le silence (ALIVE_TIMEOUT) déclenche le bot de relève, le siège reste réservé
            clearTimeout(g.grace); // au salon : le siège reste réservé GUEST_GRACE, puis il est libéré
            g.grace = setTimeout(() => {
                if (guests.get(id) !== g) return;
                guests.delete(id); links.delete(g.link);
                G.host.leave(g.seat);
            }, GUEST_GRACE);
        },

        onSync(ids) { // (re)connexion de l'hôte au relais : les invités encore branchés sont bien vivants
            const now = performance.now();
            for (const id of ids) { const g = guests.get(id); if (g) { clearTimeout(g.grace); g.grace = null; g.link.lastSeen = now; g.link.dropped = false; } }
        },

        onMessage(id, msg) {
            const g = guests.get(id);
            if (!g || !msg || typeof msg !== "object") return;
            g.link.lastSeen = performance.now(); g.link.dropped = false;
            if (msg.type === "bye") {
                clearTimeout(g.grace); guests.delete(id); links.delete(g.link);
                G.host.leave(g.seat); notify("Un joueur est parti.");
                return;
            }
            G.host.receive(g.seat, msg);
        },
    });
    api.onStatus = (up) => {
        if (mine !== pairToken) return;
        if (up) { showBanner(""); for (const g of guests.values()) g.link.lastSeen = performance.now(); }
        else showBanner("Relais perdu : reconnexion..."); // la salle reste ouverte 30 s côté Cloudflare
    };
    relay = { api, guests };
    // fiche du salon pour la liste des salons ouverts (mode choisi, partie lancée ou non)
    api.setMeta({ mode: hostModeLabel({ teams: G.teams, nTeams: G.nTeams, dm: G.dm, ctf: G.ctf, zones: G.zones, convoy: G.convoy }), started: false });
    startWatch();
}

/** Libellé du mode de jeu du salon (même vocabulaire que le salon et le HUD). */
function hostModeLabel(o) {
    if (o.dm) return "Deathmatch";
    if (o.ctf) return "Capture du drapeau";
    if (o.zones) return "Capture de zones";
    if (o.convoy) return "Convoi";
    const n = Number(o.teams) || 0;
    if (n <= 0) return "Chacun pour soi";
    const nt = Number(o.nTeams) >= 2 ? Math.min(4, Number(o.nTeams)) : n === 2 ? 3 : 2;
    return nt === 3 ? "2v2v2" : nt === 2 ? `${n}v${n}` : `${nt} équipes`;
}

/** Hôte Cloudflare : tient la liste des salons à jour (mode choisi, partie lancée ou non). */
function relayHostMessage(msg) {
    if (!relay || !msg || typeof msg !== "object") return;
    if (msg.type === "lobby") relay.api.setMeta({ mode: hostModeLabel(msg), started: false });
    else if (msg.type === "init") relay.api.setMeta({ mode: hostModeLabel(msg), started: true });
}

// ----- liste des salons Cloudflare ouverts (fenêtre « Rejoindre (Cloudflare) ») -----

function renderRoomsStatus() {
    const st = $("rooms-status");
    if (!st) return;
    if (roomsError) st.textContent = "Relais Cloudflare injoignable.";
    else if (!roomList.length) st.textContent = "Aucun salon ouvert pour l'instant.";
    else st.textContent = "";
}

function selectRoom(code) {
    roomSelCode = code || "";
    for (const row of $("room-list").querySelectorAll(".room-row")) row.classList.toggle("selected", row.dataset.code === roomSelCode);
}

/** Une ligne par salon : code, joueurs, mode (et « en cours » si la partie a commencé). */
function renderRooms() {
    const list = $("room-list");
    if (!list) return;
    const focused = document.activeElement?.closest?.(".room-row")?.dataset.code || "";
    list.textContent = "";
    for (const r of roomList) {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "room-row" + (r.code === roomSelCode ? " selected" : "");
        row.dataset.code = r.code;
        row.setAttribute("role", "option");
        const code = document.createElement("span");
        code.className = "room-code";
        code.textContent = r.code;
        const meta = document.createElement("span");
        meta.className = "room-meta";
        const mode = r.mode ? r.mode.charAt(0).toUpperCase() + r.mode.slice(1) : "Partie";
        meta.textContent = `${r.players} ${r.players > 1 ? "joueurs" : "joueur"} · ${mode}${r.started ? " · en cours" : ""}`;
        const arrow = document.createElement("span");
        arrow.className = "room-arrow";
        arrow.textContent = "›";
        row.append(code, meta, arrow);
        row.onclick = () => joinRoom(r.code);
        row.onmouseenter = () => selectRoom(r.code);
        row.onfocus = () => selectRoom(r.code);
        list.append(row);
    }
    if (focused && roomList.some((r) => r.code === focused)) {
        [...list.querySelectorAll(".room-row")].find((row) => row.dataset.code === focused)?.focus();
    }
    renderRoomsStatus();
}

async function refreshRooms() {
    if (!overlayOpen || !joinRelay) return;
    const mine = ++roomsSeq;
    try {
        const list = await BN.Network.rooms();
        if (mine !== roomsSeq || !overlayOpen || !joinRelay) return;
        roomsError = false;
        const sig = JSON.stringify(list);
        if (sig !== roomsSig) {
            roomsSig = sig;
            roomList = list;
            if (!roomList.some((r) => r.code === roomSelCode)) roomSelCode = "";
            renderRooms();
        } else renderRoomsStatus();
    } catch {
        if (mine !== roomsSeq || !overlayOpen || !joinRelay) return;
        roomsError = true;
        renderRoomsStatus();
    }
}

function startRooms() {
    stopRooms();
    $("pane-join").classList.add("relay");
    $("relay-rooms").hidden = false;
    roomsError = false; roomsSig = ""; roomSelCode = ""; roomList = [];
    $("room-list").textContent = "";
    $("rooms-status").textContent = "Chargement des salons...";
    refreshRooms();
    roomsTimer = setInterval(refreshRooms, ROOMS_EVERY);
}

function stopRooms() {
    clearInterval(roomsTimer); roomsTimer = null; roomsSeq++;
    $("pane-join").classList.remove("relay");
    $("relay-rooms").hidden = true;
}

/** Entrer dans un salon cliqué (ou validé au clavier) : même chemin que la saisie manuelle du code. */
function joinRoom(code) {
    if (!code) return;
    $("room-code").value = code;
    submitRelayCode(code);
}

// ----- invité -----
function joinMenu(relayMode = false) {
    returnToMenu();
    joinRelay = relayMode;
    $("pane-title").textContent = relayMode ? "Rejoindre une partie (Cloudflare)" : "Rejoindre une partie";
    $("join-status").textContent = relayMode ? "Clique un salon ouvert ci-dessous, ou saisis son code. Connexion par le relais Cloudflare." : "Saisis le code affiché chez l'hôte.";
    $("room-code").value = "";
    showJoin(true);
}

function submitCode() {
    const code = $("room-code").value.trim();
    if (code.length < 4) { $("join-status").textContent = "Code trop court."; return; }
    if (joinRelay) return submitRelayCode(code);
    G.uplink?.close();
    const mine = ++pairToken;
    $("join-status").textContent = "Connexion...";
    const session = BN.Network.join(code, {
        onError: (text) => { if (mine === pairToken) $("join-status").textContent = text; },
    });
    session.onOpen = () => { if (mine !== pairToken) return; clearInterval(pingTimer); pingTimer = setInterval(() => session.send({ type: "ping" }), ALIVE_EVERY); showJoin(false); state = "Setup"; notify("Connecté. Choisis ton navire."); };
    session.onMessage = (msg) => { // refus de l'hôte (salle pleine / partie lancée) avant d'avoir un siège
        if (msg?.type === "error" && G.seat < 0) return returnToMenu(msg.text);
        clientReceive(msg);
    };
    session.onClose = () => { if (mine === pairToken) returnToMenu("Connexion avec l'hôte perdue."); };
    G.uplink = session;
}

/** Invité via le relais Cloudflare : reconnexion automatique (même code, même id) toutes les 2 s pendant 60 s. */
function submitRelayCode(code) {
    G.uplink?.close();
    showBanner("");
    const mine = ++pairToken;
    $("join-status").textContent = "Connexion...";
    const session = BN.Network.cloud.join(code);
    const ping = () => { clearInterval(pingTimer); pingTimer = setInterval(() => session.send({ type: "ping" }), ALIVE_EVERY); };
    session.onOpen = () => {
        if (mine !== pairToken) return;
        ping(); showJoin(false); showBanner(""); state = "Setup"; notify("Connecté. Choisis ton navire.");
    };
    session.onStatus = (s) => {
        if (mine !== pairToken) return;
        if (s === "connecting") $("join-status").textContent = "Connexion...";
        else if (s === "reconnecting") { clearInterval(pingTimer); showBanner("reconnexion..."); }
        else if (s === "online") { ping(); showBanner(""); notify("Reconnecté."); }
    };
    session.onMessage = (msg) => { // refus de l'hôte (salle pleine / partie lancée) avant d'avoir un siège
        if (mine !== pairToken) return;
        if (msg?.type === "error" && G.seat < 0) return returnToMenu(msg.text);
        clientReceive(msg);
    };
    session.onLost = (text) => { // refus du relais : salle inconnue, hôte parti, deuxième hôte...
        if (mine !== pairToken) return;
        if (!session.opened && overlayOpen) { $("join-status").textContent = text; return; } // refus à l'entrée : on reste dans la fenêtre
        returnToMenu(text === "Code introuvable." ? "Connexion avec l'hôte perdue." : text);
    };
    session.onClose = () => { if (mine === pairToken) returnToMenu("Connexion avec l'hôte perdue."); }; // reconnexion abandonnée après 60 s
    G.uplink = session;
}

$("btn-join").onclick = submitCode;
$("room-code").addEventListener("keydown", (e) => { if (e.key === "Enter") submitCode(); });
$("btn-join-cancel").onclick = () => returnToMenu();

// Clavier dans la liste des salons : flèches pour choisir, Entrée pour entrer (souris : clic sur la ligne).
document.addEventListener("keydown", (e) => {
    if (!overlayOpen || !joinRelay) return;
    const rows = [...$("room-list").querySelectorAll(".room-row")];
    if (!rows.length) return;
    if (/INPUT|TEXTAREA/.test(e.target?.tagName || "")) { // champ de code : flèche bas = passer à la liste
        if (e.key === "ArrowDown") { selectRoom(rows[0].dataset.code); rows[0].focus(); e.preventDefault(); }
        return;
    }
    let i = rows.findIndex((r) => r.classList.contains("selected"));
    if (e.key === "ArrowDown") { i = (i + 1) % rows.length; selectRoom(rows[i].dataset.code); rows[i].scrollIntoView({ block: "nearest" }); e.preventDefault(); }
    else if (e.key === "ArrowUp") { i = (i <= 0 ? rows.length : i) - 1; selectRoom(rows[i].dataset.code); rows[i].scrollIntoView({ block: "nearest" }); e.preventDefault(); }
    else if (e.key === "Enter" && i >= 0) { e.preventDefault(); joinRoom(rows[i].dataset.code); }
});

// Onglet fermé ou rechargé : prévenir l'hôte tout de suite.
window.addEventListener("pagehide", () => {
    if (G.uplink) G.uplink.send({ type: "bye" }); // sans fermer ici : fermer tout de suite peut perdre le message
    else returnToMenu();
});

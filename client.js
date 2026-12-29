/**
 * client.js — État de session côté joueur (G) et traitement des messages du moteur.
 * Identique pour l'hôte et les invités : seul l'acheminement de `clientSend` change.
 *   hôte   : G.host.receive(siège, msg)   (appel direct, aucun réseau)
 *   invité : G.uplink.send(msg)           (liaison WebRTC vers l'hôte)
 */
const G = {
    seat: -1, cls: "croiseur", team: null, // team : équipe souhaitée (null = automatique)
    name: (() => { try { return localStorage.getItem("bn-name") || ""; } catch { return ""; } })(),
    sent: false,      // classe validée, en attente des autres
    lobby: [],        // sièges vus par le salon
    dm: false,       // deathmatch choisi par l'hôte
    ctf: false, zones: false, convoy: false, // capture du drapeau ; capture de zones ; convoi (choisis par l'hôte)
    map: "archipel", cap: 8, plan: { team: [], slot: [] }, // nombre de sièges ; équipes prévues par le salon
    teams: 0,         // taille d'équipe choisie par l'hôte (0 = chacun pour soi, 3 = 3v3, 2 = 2v2v2)
    nTeams: 1,        // nombre d'équipes choisies par l'hôte (1 = aucune)
    bots: 0,          // nombre de bots choisis par l'hôte
    botLevel: "normal", // difficulté des bots choisie par l'hôte (facile, normal, dur)
    host: null, uplink: null, isHost: false, online: false,
    code: null, netError: "", // code de salle (hôte en ligne)
    notice: "", noticeAt: 0,
};

function notify(text) { G.notice = text; G.noticeAt = performance.now(); }

/** Remet la session à zéro (retour au menu). */
function resetClient() {
    Chat.reset(); // chat : saisie fermée, journal vidé
    Object.assign(G, { seat: -1, sent: false, lobby: [], teams: 0, nTeams: 1, bots: 0, botLevel: "normal", dm: false, ctf: false, zones: false, convoy: false, team: null, plan: { team: [], slot: [] }, host: null, uplink: null, isHost: false, online: false, code: null, netError: "" });
    V.seat = -1;
    viewReset();
    camReset();
}

function clientSend(msg) {
    if (G.host) G.host.receive(G.seat, msg);
    else if (G.uplink) G.uplink.send(msg);
}

function clientReceive(msg) {
    if (msg.type === "seat") {
        G.seat = V.seat = msg.seat;
    } else if (msg.type === "lobby") {
        const modeKey = `${msg.teams}|${Number(msg.nTeams) || 1}|${Boolean(msg.dm)}|${Boolean(msg.ctf)}|${Boolean(msg.zones)}|${Boolean(msg.convoy)}`;
        if (G.modeKey !== modeKey) { G.modeKey = modeKey; G.team = null; if (G.sent && !V.init) G.sent = false; } // nouveau mode : choix d'équipe à refaire
        G.lobby = msg.seats; G.teams = Number(msg.teams) || 0; G.nTeams = Math.max(1, Number(msg.nTeams) || 1); G.bots = Number(msg.bots) || 0;
        G.botLevel = Cfg.BOT_LEVELS[msg.botLevel] ? msg.botLevel : "normal";
        G.dm = Boolean(msg.dm); G.ctf = Boolean(msg.ctf); G.zones = Boolean(msg.zones); G.convoy = Boolean(msg.convoy); G.map = msg.map || "archipel"; G.cap = msg.cap || 8;
        G.plan = lobbyPlan(G.lobby, G.teams, G.cap);
        if (V.init) { // l'hôte relance une partie : retour au salon
            viewReset(); camReset();
            G.sent = false;
            state = "Setup";
            notify("Nouvelle partie : choisis ton navire.");
        }
    } else if (msg.type === "init") {
        viewInit(msg);
        BATTLE.wpn = 0; BATTLE.dive = false;
        camReset();
        cam.x = V.me.x; cam.y = V.me.y;
        state = "Game";
    } else if (msg.type === "snap") {
        viewOnSnap(msg);
    } else if (msg.type === "chat") {
        if (Number.isInteger(msg.from) && typeof msg.text === "string") Chat.receive(msg.from, msg.text);
    } else if (msg.type === "error") {
        if (!V.init) { G.sent = false; notify(msg.text); }
    }
}

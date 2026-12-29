/**
 * host.js — Le « serveur » hébergé dans la page de l'hôte (sans DOM ni réseau).
 *
 * 6 sièges : 4 coins + milieu des bords haut et bas. Un siège humain n'est qu'une fonction send(msg) : le joueur local
 * et les invités WebRTC passent par le même chemin. Les sièges vides sont pris par des bots.
 *
 * Reçu  : { type:"setup", name, cls }
 *         { type:"input", u,d,l,r, aim:{x,y}|null, fire }     (≈30 Hz pendant le combat)
 *         { type:"chat", text }                              (texte nettoyé et diffusé à tous les humains)
 * Envoyé: { type:"seat", seat } | { type:"lobby", seats, teams, nTeams, bots, botLevel, dm, ctf, zones, map, cap }
 *         | { type:"chat", from, text }                       (from = siège réel, jamais un nom venu du réseau)
 *         | { type:"init", seed, size, islands, players, teams, nTeams, bots, botLevel, dm, ctf, zones, map } (début de partie)
 *         | { type:"snap", ... }                               (20 Hz, filtré par siège)
 *         | { type:"error", text }
 *
 * Boucle : pas fixe de 1/30 s (accumulateur). Le client ne reçoit JAMAIS l'état complet :
 * world.snapshot(siège) ne contient que ce que ce joueur voit ou a détecté.
 * Pour les tests, `auto:false` désactive le minuteur et on appelle update(dt) à la main.
 */
(function (BN) {
  "use strict";
  const { PLAYERS, CLASSES, SNAP_HZ } = BN.Config;
  const U = BN.Util;
  const DT = BN.World.DT;
  const BOT_NAMES = ["Nelson", "Surcouf", "Grace", "Jean Bart", "Duguay", "Drake", "Tourville", "Nimitz"];
  // Mode 3v3 : les sièges 0-2 (bord du haut) contre 3-5 (bord du bas).

  function createHost({ auto = true, random = Math.random, now = () => performance.now() } = {}) {
    const seats = Array(PLAYERS).fill(null); // { send, entry } ; send === null → bot
    // Réglages choisis par l'hôte : sièges (capacité et nombre total de navires), bots, nombre d'équipes.
    let world = null, mems = [], timer = null, dm = false, ctf = false, zones = false, convoy = false, map = "archipel";
    let seatsMax = PLAYERS, botCount = PLAYERS - 1, nTeams = 1, botLevel = "normal"; // défauts = comportement d'avant : 8 sièges, tous les sièges libres en bots, chacun pour soi, bots normaux
    let acc = 0, snapAcc = 0, last = 0, overSent = false;

    const humans = () => seats.filter((s) => s && s.send);
    const pickClass = () => { const ids = Object.keys(CLASSES); return ids[Math.floor(random() * ids.length)]; };

    /** Nombre de sièges du salon (choisi par l'hôte, 1 à 8). */
    const capacity = () => seatsMax;
    const teamCount = () => nTeams;
    /** Taille d'équipe affichée au salon : ceil(sièges / nombre d'équipes), 0 = chacun pour soi. */
    const teamSize = () => (nTeams > 1 ? Math.max(1, Math.ceil(capacity() / nTeams)) : 0);

    function broadcastLobby() {
      const list = seats.map((s, i) => (s && i < capacity() ? { name: s.entry?.name || "…", cls: s.entry?.cls || null, ready: Boolean(s.entry), team: s.entry?.team ?? null } : null));
      for (const s of humans()) s.send({ type: "lobby", seats: list, teams: teamSize(), nTeams, bots: botCount, botLevel, dm, ctf, zones, convoy, map, cap: capacity() });
    }

    function sendSnapshots() {
      seats.forEach((s, i) => s?.send && s.send(world.snapshot(i)));
    }

    /** Valide ce qui vient du réseau : un invité ne doit pouvoir envoyer que des ordres de pilotage. */
    function sanitizeInput(m) {
      const out = { u: m.u === true, d: m.d === true, l: m.l === true, r: m.r === true, fire: m.fire === true, aim: null,
        wpn: m.wpn === 1 || m.wpn === 2 || m.wpn === 3 || m.wpn === 4 ? m.wpn : 0, dive: m.dive === true };
      if (m.aim && Number.isFinite(m.aim.x) && Number.isFinite(m.aim.y))
        out.aim = { x: U.clamp(m.aim.x, -500, world.size + 500), y: U.clamp(m.aim.y, -500, world.size + 500) };
      return out;
    }

    /** Texte de chat : chaîne seulement, sans caractères de contrôle, espaces réduits, 120 caractères au plus. */
    function sanitizeChat(text) {
      if (typeof text !== "string") return "";
      return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120).trim();
    }

    function join(send) {
      let i = -1;
      if (!world) for (let k = 0; k < capacity(); k++) if (!seats[k]) { i = k; break; }
      if (i < 0) return -1;
      seats[i] = { send, entry: null };
      send({ type: "seat", seat: i });
      broadcastLobby();
      return i;
    }

    /** Départ d'un humain : un bot reprend son navire si la partie a commencé. */
    function leave(i) {
      if (!seats[i]) return;
      if (world) {
        seats[i].send = null;
        const ship = world.ships[i];
        ship.name += " (bot)";
        ship.bot = true;
        mems[i] = BN.Bot.createMemory(random, world.botLevel);
      } else { seats[i] = null; broadcastLobby(); }
    }

    /**
     * Un invité revient avec le même identifiant (relais Cloudflare) : il reprend son siège.
     * En partie, le navire piloté par le bot repasse sous contrôle humain ; au salon, le siège est réattaché.
     */
    function reclaim(i, send) {
      const s = seats[i];
      if (!s || (!world && i >= capacity())) return false;
      s.send = send;
      if (world) {
        const ship = world.ships[i];
        if (ship) { ship.bot = false; ship.name = ship.name.replace(/ \(bot\)$/, ""); mems[i] = BN.Bot.createMemory(random, world.botLevel); }
      } else broadcastLobby();
      return true;
    }

    function receive(i, msg) {
      const seat = seats[i];
      if (!seat || !seat.send || !msg || typeof msg !== "object") return;
      if (msg.type === "setup" && !world) {
        if (!Object.hasOwn(CLASSES, msg.cls)) return seat.send({ type: "error", text: "Classe invalide." });
        const name = String(msg.name || "").replace(/[^\p{L}\p{N} _.\-]/gu, "").trim().slice(0, 14) || "Joueur " + (i + 1);
        let team = null; // équipe choisie (modes par équipes) ; null = automatique
        if (nTeams > 1 && Number.isInteger(msg.team) && msg.team >= 0 && msg.team < teamCount()) {
          const full = seats.filter((s, k) => k !== i && s?.entry?.team === msg.team).length >= teamSize();
          if (full) return seat.send({ type: "error", text: "Cette équipe est déjà complète." });
          team = msg.team;
        }
        seat.entry = { name, cls: msg.cls, team };
        broadcastLobby();
      } else if (msg.type === "respawn" && world) { // deathmatch : choix du prochain navire pendant l'attente
        if (!world.setRespawnClass(i, msg.cls)) return;
      } else if (msg.type === "input" && world) {
        const ship = world.ships[i];
        if (ship && !ship.bot) {
          ship.input = sanitizeInput(msg);
          const seat = seats[i]; // dépôt d'équipement : un seul par numéro d'ordre reçu (les rafales de messages ne le répètent pas)
          if (Number.isInteger(msg.dseq) && msg.dseq !== seat.lastDseq) { seat.lastDseq = msg.dseq; if (msg.dk != null) world.deploy(ship, msg.dk); }
        }
      } else if (msg.type === "chat") {
        // Chat : l'expéditeur est le siège réel (jamais msg.from) ; seuls les humains branchés reçoivent une copie.
        if (world && world.ships[i]?.bot) return;
        const text = sanitizeChat(msg.text);
        if (!text) return;
        for (const s of humans()) s.send({ type: "chat", from: i, text });
      }
    }

    function start() {
      if (world) return null;
      if (humans().some((s) => !s.entry)) return "Tous les joueurs ne sont pas prêts.";
      // Sièges de la partie : les humains + les bots choisis, sans dépasser le nombre de sièges choisi.
      // Les bots comblent les sièges libres ; un siège libre sous le dernier humain est toujours comblé (continuité des sièges).
      const cap = capacity();
      const lastHuman = seats.reduce((m, s, i) => (s && i < cap ? Math.max(m, i) : m), -1);
      const humanCount = seats.filter((s, i) => s && i < cap).length;
      const nShips = Math.min(cap, Math.max(1, lastHuman + 1, humanCount + botCount));
      for (let i = 0; i < nShips; i++) seats[i] ||= { send: null, entry: { name: BOT_NAMES[i], cls: pickClass(), team: null } };
      const entries = seats.slice(0, nShips).map((s) => ({ name: s.entry.name, cls: s.entry.cls, bot: !s.send, team: s.entry.team }));
      const nt = Math.min(nTeams, nShips);
      const ts = nt > 1 ? Math.max(1, Math.ceil(nShips / nt)) : 0;
      if (nt > 1) { // équipes choisies d'abord, puis les indécis et les bots comblent l'équipe la moins remplie
        const count = Array(nt).fill(0);
        for (const e of entries) { if (e.team != null && e.team < nt) count[e.team]++; else e.team = null; }
        const order = [...entries.keys()].sort((a, b) => Number(entries[a].bot) - Number(entries[b].bot)); // humains avant les bots
        for (const k of order) if (entries[k].team == null) { const pref = Math.min(nt - 1, Math.floor(k / ts)), t = count[pref] < ts ? pref : count.indexOf(Math.min(...count)); entries[k].team = t; count[t]++; }
      } else for (const e of entries) e.team = null;
      const seed = Math.floor(random() * 2 ** 31);
      world = BN.createWorld(entries, seed, { teams: ts, nTeams: nt, dm, ctf, zones, convoy, map, botLevel });
      world.onRespawn = (i) => { mems[i] = BN.Bot.createMemory(random, world.botLevel); }; // un bot qui réapparaît repart de zéro
      mems = entries.map(() => BN.Bot.createMemory(random, world.botLevel));
      acc = snapAcc = 0; overSent = false; last = now();
      const init = { type: "init", teams: world.teamSize, nTeams: world.nTeams, bots: entries.filter((e) => e.bot).length, botLevel: world.botLevel, seats: nShips, dm, ctf, zones, convoy, map, seed, size: world.size, islands: world.islands, bases: world.ctf ? world.ctf.bases : null, zonePts: world.zones ? world.zones.points.map((p) => ({ x: p.x, y: p.y, r: p.r })) : null, players: world.ships.map((s) => ({ name: s.name, cls: s.clsId, team: s.team, slot: s.slot, x: s.home.x, y: s.home.y, h: s.home.h })) };
      for (const s of humans()) s.send(init);
      sendSnapshots();
      if (auto) timer = setInterval(() => { const t = now(); update(Math.min((t - last) / 1000, 0.25)); last = t; }, 1000 / 60);
      return null;
    }

    /** Avance la simulation de `dt` secondes réelles (pas fixes internes). */
    function update(dt) {
      if (!world) return;
      // Plus aucun humain à flot : on accélère la fin de partie.
      const watching = !world.respawns && !seats.some((s, i) => s?.send && world.ships[i]?.alive); // en deathmatch, tout le monde réapparaît
      acc += dt * (watching && !world.over ? 4 : 1);
      while (acc >= DT && !world.over) {
        world.ships.forEach((s, i) => { if (s.bot || !seats[i]?.send) BN.Bot.think(world, s, mems[i], DT); });
        world.step();
        acc -= DT;
      }
      snapAcc += dt;
      const period = 1 / SNAP_HZ;
      if (snapAcc >= period || (world.over && !overSent)) {
        snapAcc = Math.min(snapAcc - period, period); // garde le reliquat : cadence moyenne exacte
        if (snapAcc < 0) snapAcc = 0;
        sendSnapshots();
        if (world.over) overSent = true;
      }
    }

    function reset() {
      clearInterval(timer); timer = null; world = null; mems = [];
      seats.forEach((s, i) => { if (s && !s.send) seats[i] = null; else if (s) s.entry = null; });
      broadcastLobby();
    }

    /** Mode de jeu (hôte seulement, avant le lancement) : 0, 2 (2v2v2), 3 (3v3), 4 (4v4), "ctf", "dm", "zones", "convoy" ; true = 3v3. Renvoie false s'il est refusé. */
    function setTeams(mode) {
      if (world) return false;
      const nDm = mode === "dm", nCtf = mode === "ctf", nZones = mode === "zones", nConvoy = mode === "convoy";
      const t = nDm || nZones || nConvoy ? 0 : nCtf ? 4 : mode === true ? 3 : [2, 3, 4].includes(Number(mode)) ? Number(mode) : 0;
      const cap = t === 2 || t === 3 ? 6 : PLAYERS;
      if (seats.some((s, i) => s && i >= cap)) return false; // des joueurs occupent des sièges absents de ce mode
      dm = nDm; ctf = nCtf; zones = nZones; convoy = nConvoy; nTeams = nCtf || nZones || nConvoy ? 2 : t === 2 ? 3 : t > 0 ? 2 : 1; // 2v2v2 = 3 équipes ; 3v3, 4v4, drapeau, zones et convoi = 2 équipes ; sinon aucune
      seatsMax = cap; botCount = Math.min(botCount, cap);
      for (const s of seats) if (s?.entry) s.entry.team = null; // les équipes dépendent du mode : on repart d'un choix automatique
      broadcastLobby();
      return true;
    }

    /** Nombre de sièges (hôte seulement, avant le lancement) : 1 à 8. Refusé si un joueur occupe un siège supprimé. */
    function setSeats(n) {
      if (world) return false;
      n = Math.floor(Number(n));
      if (!(n >= 1 && n <= PLAYERS)) return false;
      if (seats.some((s, i) => s && i >= n)) return false;
      seatsMax = n;
      if (nTeams > n) nTeams = n; // au moins une équipe par siège
      if (botCount > n) botCount = n;
      broadcastLobby();
      return true;
    }

    /** Nombre de bots (hôte seulement, avant le lancement) : 0 à nombre de sièges. */
    function setBots(n) {
      if (world) return false;
      n = Math.floor(Number(n));
      if (!(n >= 0 && n <= capacity())) return false;
      botCount = n;
      broadcastLobby();
      return true;
    }

    /** Nombre d'équipes (hôte seulement, avant le lancement) : 1 = aucune (chacun pour soi), 2, 3 ou 4. */
    function setTeamCount(n) {
      if (world) return false;
      n = Math.floor(Number(n));
      if (!(n >= 1 && n <= 4) || n > capacity()) return false;
      if (n === 1) { ctf = false; zones = false; convoy = false; nTeams = 1; }
      else { dm = false; if ((ctf || zones || convoy) && n !== 2) { ctf = false; zones = false; convoy = false; } nTeams = n; }
      for (const s of seats) if (s?.entry) s.entry.team = null;
      broadcastLobby();
      return true;
    }

    /** Niveau de difficulté des bots (hôte seulement, avant le lancement) : facile, normal ou dur. */
    function setBotLevel(level) {
      if (world || !Object.hasOwn(BN.Config.BOT_LEVELS, level)) return false;
      botLevel = level; broadcastLobby(); return true;
    }

    function setMap(id) {
      if (world || !BN.Config.MAPS.some((m) => m.id === id)) return false;
      map = id; broadcastLobby(); return true;
    }

    return { join, leave, reclaim, receive, start, reset, update, setTeams, setSeats, setBots, setTeamCount, setBotLevel, setMap, get botLevel() { return botLevel; }, get map() { return map; }, get teams() { return teamSize(); }, get nTeams() { return nTeams; }, get bots() { return botCount; }, get seats() { return capacity(); }, get dm() { return dm; }, get ctf() { return ctf; }, get zones() { return zones; }, get convoy() { return convoy; }, get capacity() { return capacity(); }, close: () => clearInterval(timer), get world() { return world; } };
  }

  BN.createHost = createHost;
})((globalThis.BN = globalThis.BN || {}));

/**
 * world.js — La simulation : îles, navires, obus, dégâts, radar, visibilité.
 * Sans DOM ni réseau : tourne à pas fixe chez l'hôte (et dans les tests Node).
 *
 * Combat : un obus part de la tourelle, vole en ligne droite vers le point visé
 * (en tombant à cette distance, limitée par la portée) puis explose. Il touche si
 * un navire se trouve sur le point d'impact AU MOMENT de l'arrivée : il faut donc
 * anticiper le déplacement de la cible.
 *
 * Information : chaque joueur ne reçoit que ce qu'il peut voir (portée de vue,
 * navires qui viennent de tirer) ou a détecté au radar (voir updateRadar).
 */
(function (BN) {
  "use strict";
  const C = BN.Config;
  const U = BN.Util;
  const S = BN.Ship;
  const DT = 1 / C.TICK;
  const positiveAngle = (a) => ((a % U.TAU) + U.TAU) % U.TAU; // [0, 2π)

  /** Points à garder dégagés : tous les départs possibles (tous modes). */
  function spawnPoints() {
    const pts = [...C.SPAWNS, ...C.SPAWNS6];
    for (const [nt, size] of [[2, 4], [2, 3], [3, 2]]) for (let t = 0; t < nt; t++) for (let i = 0; i < size; i++) pts.push(C.teamSpawn(nt, size, t, i));
    return pts;
  }

  /**
   * Îles (cercles) selon le type de carte (graine partagée avec les clients, qui les redessinent).
   * @param {string} map  id dans Config.MAPS : archipel, detroit, canal, atoll, riviere, hautemer
   */
  function makeIslands(seed, ctf, map = "archipel", zonePts = null) {
    const rand = U.mulberry32(seed);
    const W = C.WORLD, out = [], spawns = spawnPoints();
    const okSpot = (x, y, r, clear) => x - r > 20 && y - r > 20 && x + r < W - 20 && y + r < W - 20
      && !spawns.some((p) => U.dist(x, y, p.x, p.y) < clear + r)
      && !(ctf && C.BASES.some((b) => U.dist(x, y, b.x, b.y) < b.r + 150 + r))
      && !(zonePts && zonePts.some((z) => U.dist(x, y, z.x, z.y) < C.ZONES.r + 200 + r)); // zones de capture dégagées
    /** ajoute une île si la place est libre (sans contrainte d'espacement : les masses de terre se chevauchent) */
    const add = (x, y, r) => { if (!okSpot(x, y, r, 170)) return false; out.push({ x, y, r, seed: Math.floor(rand() * 1e9) }); return true; };
    const mid = W / 2;
    if (map === "detroit") {
      // mur de terre est-ouest au milieu, percé d'un grand détroit central (les bords sont libres aussi)
      for (let x = 0; x <= W; x += 360) {
        if (Math.abs(x - mid) < 640) continue;
        add(x + (rand() - 0.5) * 60, mid + (rand() - 0.5) * 140, 250 + rand() * 90);
      }
      for (let i = 0; i < 8; i++) { const sg = i % 2 ? 1 : -1; add(mid + (rand() - 0.5) * 3400, mid + sg * (900 + rand() * 1300), 90 + rand() * 120); }
    } else if (map === "canal") {
      // grand bloc de terre traversé par un canal en croix : mêmes rangées et colonnes qu'avant, mais
      // les îles sont plus grandes (rayons 300..320 u) et presque sans décalage (jeu ±5 u) : à 400 u
      // d'écart, les cercles des îles voisines (et leurs contours visibles) se recouvrent tous.
      // Le bloc reste une masse pleine, sans passage ni lac ; le canal en croix ne bouge pas.
      const half = 400, jit = 5;
      const rowYs = [1500, 1900, 2300, 3780, 4180]; // haut ; bas (la rangée du bas laisse la place aux bouées de capture)
      const placed = [];
      for (let x = 1000; x <= 5000; x += 400) for (const y of rowYs) {
        const r = 300 + rand() * 20;
        if (Math.abs(x - mid) < half + r * 0.55 || Math.abs(y - mid) < half + r * 0.55) continue;
        if (add(x + (rand() - 0.5) * 2 * jit, y + (rand() - 0.5) * 2 * jit, r)) placed.push({ x, y });
      }
      // Îlots de remplissage au centre de chaque maille du bloc : bouchent les petits creux d'eau
      // entre les contours irréguliers des grandes îles (le bloc reste une terre pleine, sans lac).
      // Seulement quand les quatre grandes îles de la maille sont là (pas dans une baie de bouée).
      const has = (x, y) => placed.some((o) => Math.abs(o.x - x) < 5 && Math.abs(o.y - y) < 5);
      for (const x of [1200, 1600, 2000, 4000, 4400, 4800]) for (const j of [0, 1, 3]) {
        const y0 = rowYs[j], y1 = rowYs[j + 1], y = (y0 + y1) / 2;
        if (![[x - 200, y0], [x + 200, y0], [x - 200, y1], [x + 200, y1]].every(([px, py]) => has(px, py))) { rand(); rand(); rand(); continue; }
        const r = 90 + rand() * 20;
        add(x + (rand() - 0.5) * 20, y + (rand() - 0.5) * 20, r);
      }
    } else if (map === "atoll") {
      // anneau d'îles autour d'un lagon, avec quatre passes
      const R = 1500, n = 26;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * U.TAU;
        const toPass = Math.min(...[0, 1, 2, 3].map((k) => Math.abs(Math.atan2(Math.sin(a - k * Math.PI / 2), Math.cos(a - k * Math.PI / 2)))));
        if (toPass < 0.22) continue;
        add(mid + Math.cos(a) * R, mid + Math.sin(a) * R, 210 + rand() * 70);
      }
      for (let i = 0; i < 3; i++) add(mid + (rand() - 0.5) * 700, mid + (rand() - 0.5) * 700, 80 + rand() * 60);
      for (let i = 0; i < 6; i++) { const a = rand() * U.TAU, d = 2300 + rand() * 500; add(mid + Math.cos(a) * d, mid + Math.sin(a) * d, 90 + rand() * 90); }
    } else if (map === "riviere") {
      // deux berges sinueuses (deux rangées chacune) encadrant une rivière
      const yc = (x) => mid + 650 * Math.sin((x / W) * U.TAU * 1.5 + 0.6);
      for (let x = -100; x <= W + 100; x += 330) for (const sg of [-1, 1]) for (const row of [0, 1]) {
        const r = 220 + rand() * 80;
        if (row === 1 && rand() < 0.65) continue; // 2e rangée clairsemée
        if (row === 0 && (Math.floor(x / 330) % 5 === 2 || rand() < 0.12)) continue; // brèches dans les berges : on peut traverser
        add(x + (rand() - 0.5) * 60, yc(x) + sg * (560 + r * 0.5 + row * 360) + (rand() - 0.5) * 60, r);
      }
    } else if (map === "hautemer") {
      for (let attempt = 0; attempt < 300 && out.length < 6; attempt++) {
        const r = 90 + rand() * 120, x = 500 + rand() * (W - 1000), y = 500 + rand() * (W - 1000);
        if (!okSpot(x, y, r, 900) || out.some((o) => U.dist(x, y, o.x, o.y) < o.r + r + 700)) continue;
        out.push({ x, y, r, seed: Math.floor(rand() * 1e9) });
      }
    } else { // archipel
      for (let attempt = 0; attempt < 800 && out.length < C.ISLANDS; attempt++) {
        const r = 90 + rand() * 170;
        const x = 450 + rand() * (W - 900), y = 450 + rand() * (W - 900);
        if (!okSpot(x, y, r, 800)) continue;
        if (ctf && C.BASES.some((b) => U.dist(x, y, b.x, b.y) < b.r + 250 + r)) continue; // les bases restent dégagées
        if (out.some((o) => U.dist(x, y, o.x, o.y) < o.r + r + 260)) continue;
        out.push({ x, y, r, seed: Math.floor(rand() * 1e9) });
      }
    }
    return out;
  }

  /**
   * Écueils : ~30 mini-îles grises placées au hasard dans l'eau libre, à chaque partie.
   * Elles rejoignent w.islands (drapeau reef: true) : collision, bots, radar et obus les traitent comme des îles.
   * Contraintes : hors des îles et de leurs hauts-fonds, des zones de capture, des bases et de tous les départs ;
   * jamais collés entre eux (chacun garde sa propre zone de basse profondeur).
   */
  function makeReefs(seed, map, islands) {
    const R = C.REEFS, W = C.WORLD, rand = U.mulberry32((seed ^ 0x2f6b3c1d) + 1013);
    const out = [];
    const protect = [];
    for (const p of spawnPoints()) protect.push({ x: p.x, y: p.y, r: R.spawnClear });
    for (const z of C.ZONES.points) protect.push({ x: z.x, y: z.y, r: C.ZONES.r + R.zoneMargin });
    for (const b of C.BASES) protect.push({ x: b.x, y: b.y, r: b.r + R.baseMargin });
    const ok = (x, y, r, gap) => {
      const reach = C.islandReach(r, true);
      if (x - reach < R.margin || y - reach < R.margin || x + reach > W - R.margin || y + reach > W - R.margin) return false;
      if (protect.some((p) => U.dist(x, y, p.x, p.y) < p.r + reach)) return false;
      if (islands.some((o) => U.dist(x, y, o.x, o.y) < C.islandReach(o.r, false) + reach + R.islandGap)) return false;
      if (out.some((o) => U.dist(x, y, o.x, o.y) < C.islandReach(o.r, true) + reach + gap)) return false;
      return true;
    };
    // Plusieurs passes : sur une carte encombrée, on resserre seulement l'espace entre écueils (jamais le contact).
    for (const gap of [R.gap, R.gap * 0.65, R.gap * 0.35, 6]) {
      let attempts = 0;
      while (out.length < R.count && attempts < R.attempts) {
        attempts++;
        const r = R.rMin + rand() * (R.rMax - R.rMin);
        const reach = C.islandReach(r, true);
        const x = R.margin + reach + rand() * (W - 2 * (R.margin + reach));
        const y = R.margin + reach + rand() * (W - 2 * (R.margin + reach));
        if (ok(x, y, r, gap)) out.push({ x, y, r, seed: Math.floor(rand() * 1e9), reef: true });
      }
      if (out.length >= R.count) break;
    }
    // Phares : environ un écueil sur quatre, seulement sur les plus grands, au hasard de la carte.
    for (const o of out) if (o.r >= R.lighthouse.minR && rand() < R.lighthouse.chance) o.light = true;
    return out;
  }

  /** @param {{name, cls, bot}[]} entries  un par siège */
  /**
   * @param {{teams?: boolean|number, nTeams?: number, dm?: boolean, ctf?: boolean, zones?: boolean, convoy?: boolean, map?: string}} opts
   *   dm : deathmatch (chacun pour soi, réapparition) ; ctf : capture du drapeau (2 équipes) ;
   *   zones : capture de zones (2 équipes, 4 bouées à tenir, réapparition) ;
   *   convoy : mode Convoi (2 équipes, 3 cargos par équipe à faire traverser la carte, réapparition) ;
   *   nTeams : nombre d'équipes (1..4 ; 1 = chacun pour soi) ; la taille d'équipe est alors ceil(sièges / nTeams) ;
   *   teams : ancienne forme (taille d'équipe : 3 = 3v3, 2 = 2v2v2, 4 = 4v4 ; true = 3) utilisée si nTeams est absent.
   *   botLevel : niveau de difficulté des bots (facile, normal, dur) ; conservé dans w.botLevel.
   */
  function createWorld(entries, seed = 1, opts = {}) {
    const crand = U.mulberry32(seed + 7919); // hasard du combat, reproductible
    const wrand = U.mulberry32(seed + 31337); // hasard de la météo (indépendant du combat)
    const convoy = Boolean(opts.convoy) && !opts.dm && !opts.ctf && !opts.zones;
    const ctf = Boolean(opts.ctf) && !opts.dm && !opts.zones && !convoy;
    const zones = Boolean(opts.zones) && !opts.dm && !opts.ctf && !convoy;
    const wantTeams = opts.nTeams != null ? Math.floor(Number(opts.nTeams)) : null;
    let teamSize, nTeams;
    if (opts.dm) { teamSize = 0; nTeams = 1; }
    else if (ctf || zones || convoy) { nTeams = 2; teamSize = Math.max(1, Math.ceil(entries.length / 2)); }
    else if (wantTeams >= 1) { nTeams = Math.min(4, wantTeams); teamSize = nTeams > 1 ? Math.max(1, Math.ceil(entries.length / nTeams)) : 0; }
    else {
      teamSize = opts.teams === true ? 3 : [2, 3, 4].includes(Number(opts.teams)) ? Number(opts.teams) : 0;
      nTeams = teamSize === 2 ? 3 : 2;
    }
    // équipe de chaque siège : choisie (entry.team) ou, par défaut, siège / taille d'équipe ; rang = ordre dans l'équipe
    const teamOfSeat = entries.map((e, seat) => (teamSize ? (Number.isInteger(e.team) && e.team >= 0 && e.team < nTeams ? e.team : Math.floor(seat / teamSize)) : seat));
    const slots = teamOfSeat.map((t, i) => teamOfSeat.slice(0, i).filter((x) => x === t).length);
    const w = {
      seed, size: C.WORLD, t: 0, map: C.MAPS.some((m) => m.id === opts.map) ? opts.map : "archipel", islands: null, reefs: null,
      ships: entries.map((e, seat) => S.createShip(seat, e, teamSize ? C.teamSpawn(nTeams, teamSize, teamOfSeat[seat], slots[seat]) : C.SPAWNS[seat])),
      shells: [], proj: [], strikes: [], objs: [], nextObj: 1, weather: [], nextWeatherAt: C.WEATHER.first, nextWeatherId: 1, weatherOn: opts.weather !== false, events: [], nextEvent: 1, nextShell: 1, nextProj: 1,
      winner: null, winnerTeam: null, over: false, dm: Boolean(opts.dm), ctf: null, zones: null, convoy: null, cargos: [], respawns: Boolean(opts.dm) || ctf || zones || convoy,
      matchTime: opts.dm ? C.DM_TIME : ctf ? C.CTF.time : zones ? C.ZONES.time : convoy ? C.CONVOY.time : C.MATCH_TIME, timeLeft: opts.dm ? C.DM_TIME : ctf ? C.CTF.time : zones ? C.ZONES.time : convoy ? C.CONVOY.time : C.MATCH_TIME, onRespawn: null, teams: teamSize > 0, teamSize, nTeams,
      botLevel: C.BOT_LEVELS[opts.botLevel] ? opts.botLevel : "normal",
    };
    const landmasses = makeIslands(seed, ctf, w.map, zones ? C.ZONES.points : null);
    C.islandLights(landmasses); // phares des îles : mêmes emplacements que le décor (radars fixes)
    w.reefs = makeReefs(seed, w.map, landmasses);
    w.islands = landmasses.concat(w.reefs); // les écueils sont de vrais obstacles, traités comme des îles
    w.lighthouses = w.islands.filter((o) => o.light); // phares fixes (îles et écueils)
    w.ships.forEach((s, i) => { s.team = teamOfSeat[i]; s.slot = slots[i]; s.home = { x: s.x, y: s.y, h: s.h }; });
    if (ctf) w.ctf = { bases: C.BASES.map((b) => ({ ...b })), flags: [0, 1].map((t) => ({ team: t, state: "home", x: C.BASES[t].x, y: C.BASES[t].y, by: null, dropAt: 0 })), score: [0, 0], toWin: C.CTF.toWin };
    if (zones) w.zones = {
      points: C.ZONES.points.map((p) => ({ x: p.x, y: p.y, r: C.ZONES.r, owner: -1, cap: 0, capTeam: -1, hold: 0 })), // owner : équipe qui tient la zone ; cap : jauge de capture (0..1)
      score: [0, 0], toWin: C.ZONES.toWin,
    };
    const ally = (a, b) => a !== b && a.team === b.team;
    w.cursor = w.ships.map(() => 0); // dernier événement envoyé à chaque joueur
    if (convoy) { // mode Convoi : 3 cargos par équipe, chacun sur sa route (bord de départ)
      w.convoy = { score: [0, 0], toWin: C.CONVOY.toWin };
      for (let t = 0; t < 2; t++) for (let i = 0; i < C.CONVOY.waves; i++) {
        const c = makeCargo(100 + t * 10 + i, t, i);
        cargoStart(c);
        w.cargos.push(c);
      }
    }

    const emit = (e) => { e.id = w.nextEvent++; e.t = w.t; w.events.push(e); return e; };

    // ----- îles : abri, ligne de vue -----
    /** Paramètre t (0..1) où le segment A→B entre dans une île, ou null. */
    function islandEntry(ax, ay, bx, by) {
      let best = null;
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
      for (const o of w.islands) {
        const fx = ax - o.x, fy = ay - o.y;
        const b = (fx * dx + fy * dy) / len2, c = (fx * fx + fy * fy - o.r * o.r) / len2, disc = b * b - c;
        if (disc < 0) continue;
        const t = -b - Math.sqrt(disc);
        if (t > 0 && t < 1 && (best === null || t < best)) best = t;
      }
      return best;
    }
    /** Les îles arrêtent la vue, le radar, le sonar et les obus : on peut s'abriter derrière. */
    const blocked = (a, b) => islandEntry(a.x, a.y, b.x, b.y) !== null;
    const nearIsland = (s) => w.islands.some((o) => U.dist(s.x, s.y, o.x, o.y) - o.r < C.COVER_NEAR);
    /** À l'abri : près d'une île et aucun ennemi proche n'a de ligne de vue sur nous. */
    function sheltered(s) {
      if (!nearIsland(s)) return false;
      for (const e of w.ships)
        if (e.alive && e.team !== s.team && U.dist(s.x, s.y, e.x, e.y) < C.COVER_ENEMY_RANGE && !blocked(e, s)) return false;
      return true;
    }

    // ----- canons -----
    /**
     * Déviation d'un obus par les tempêtes qu'il traverse : accélération dans le sens du vent
     * (SHELL_STORM.accel × force) + un bruit aléatoire par obus (SHELL_STORM.noise).
     * Hors tempête, le point d'impact ne change pas et aucun tirage n'est consommé.
     */
    function shellDeflect(sx, sy, tx, ty, t0) {
      const L0 = U.dist(sx, sy, tx, ty);
      if (!w.weather.length || L0 < 1) return { x: tx, y: ty };
      const sp = C.SHELL_SPEED, flight = L0 / sp, ux = (tx - sx) / L0, uy = (ty - sy) / L0;
      const steps = Math.max(1, Math.ceil(flight * C.TICK)), h = flight / steps, D = C.SHELL_STORM;
      let dx = 0, dy = 0, vx = 0, vy = 0, gust = null;
      for (let i = 0; i < steps; i++) {
        const t = t0 + (i + 0.5) * h;
        const x = sx + ux * sp * (i + 0.5) * h + dx, y = sy + uy * sp * (i + 0.5) * h + dy;
        const env = S.envAt(w.weather, x, y, t);
        if (env.storm <= 0) continue;
        if (!gust) { const a = crand() * U.TAU, m = D.noise * (0.5 + crand()); gust = { x: Math.cos(a) * m, y: Math.sin(a) * m }; }
        const wl = Math.hypot(env.wx, env.wy) || 1, k = env.storm;
        const ax = (env.wx / wl) * D.accel * k + gust.x * k, ay = (env.wy / wl) * D.accel * k + gust.y * k;
        vx += ax * h; vy += ay * h; dx += vx * h; dy += vy * h;
      }
      return { x: tx + dx, y: ty + dy };
    }
    /** Tire une tourelle de navire : dispersion de la classe, déviation par la tempête, île sur la trajectoire. */
    function launchShell(ship, i, angle, d) {
      const c = ship.cfg, p = S.turretPos(ship, i);
      const a = angle + U.gauss(crand) * c.spread * (1 + C.WEATHER.stormSpread * envOf(ship).storm);
      const dd = d * (1 + U.gauss(crand) * 0.012);
      let tx = p.x + Math.cos(a) * dd, ty = p.y + Math.sin(a) * dd;
      const sx = p.x + Math.cos(angle) * 20, sy = p.y + Math.sin(angle) * 20; // bouche du canon
      const sf = shellDeflect(sx, sy, tx, ty, w.t); tx = sf.x; ty = sf.y; // tempête : l'obus est poussé par le vent
      const cut = islandEntry(sx, sy, tx, ty); // une île sur la trajectoire : l'obus s'y écrase (on s'abrite derrière)
      if (cut !== null) { const L = U.dist(sx, sy, tx, ty), k = Math.min(1, cut + 6 / L); tx = sx + (tx - sx) * k; ty = sy + (ty - sy) * k; }
      const flight = U.dist(sx, sy, tx, ty) / C.SHELL_SPEED;
      const shell = { id: w.nextShell++, owner: ship.id, sx, sy, tx, ty, t0: w.t, tLand: w.t + flight, dmg: c.dmg };
      w.shells.push(shell);
      ship.shots++;
      ship.rel[i] = c.reload;
      ship.revealUntil = w.t + C.REVEAL_TIME; // le tir trahit la position
      emit({ type: "shot", seat: ship.id, sx, sy, tx, ty, spd: C.SHELL_SPEED, sid: shell.id, tur: i });
    }
    function tryFire(ship) {
      const aim = ship.input.aim;
      if (!aim || !S.isSurfaced(ship)) return; // plongé : les canons sont inutilisables
      const c = ship.cfg;
      for (let i = 0; i < ship.tur.length; i++) {
        if (ship.rel[i] > 0) continue;
        const p = S.turretPos(ship, i);
        const want = Math.atan2(aim.y - p.y, aim.x - p.x);
        const angle = U.wrap(ship.h + ship.tur[i]);
        if (Math.abs(U.wrap(want - angle)) > C.TURRET_TOLERANCE) continue; // pas encore pointée
        const d = Math.min(U.dist(p.x, p.y, aim.x, aim.y), c.range);
        if (d < 50) continue;
        launchShell(ship, i, angle, d);
      }
    }

    // ----- tourelles automatiques (croiseur, cuirassé, porte-avions) -----
    /** Ennemi le plus proche à portée (~900 u), vu par le navire ; jamais un allié, un plongé ou un navire sous bouclier. */
    function autoTarget(ship) {
      if (!ship.cfg.autoTurret || !S.isSurfaced(ship)) return null;
      const range = Math.min(ship.cfg.range, C.AUTO_TURRET.range);
      const { visible } = perceive(ship);
      let best = null, bd = range;
      for (const o of visible) {
        if (!o.alive || o === ship || ally(ship, o) || S.isHidden(o) || o.shieldUntil > w.t) continue;
        const d = U.dist(ship.x, ship.y, o.x, o.y);
        if (d < bd) { best = o; bd = d; }
      }
      if (!best) return null;
      const flight = bd / C.SHELL_SPEED; // tir à l'avance sur la route de la cible
      return { target: best, aim: { x: best.x + best.vx * flight * 0.9, y: best.y + best.vy * flight * 0.9 } };
    }
    /** Tir automatique : mêmes tourelles et mêmes canons que le navire, sans commande du joueur. */
    function autoFire(ship, tg, aim) {
      if (!S.isSurfaced(ship) || !aim) return;
      const c = ship.cfg, range = Math.min(c.range, C.AUTO_TURRET.range);
      for (let i = 0; i < ship.tur.length; i++) {
        if (ship.rel[i] > 0) continue;
        const p = S.turretPos(ship, i);
        if (U.dist(p.x, p.y, tg.x, tg.y) > range) continue; // hors de portée
        if (islandEntry(p.x, p.y, tg.x, tg.y) !== null) continue; // jamais à travers une île
        const want = Math.atan2(aim.y - p.y, aim.x - p.x);
        const angle = U.wrap(ship.h + ship.tur[i]);
        if (Math.abs(U.wrap(want - angle)) > C.TURRET_TOLERANCE) continue; // pas encore pointée
        const d = Math.min(U.dist(p.x, p.y, aim.x, aim.y), c.range);
        if (d < 50) continue;
        launchShell(ship, i, angle, d);
      }
    }


    /** Objet combattant par identifiant : navire joueur ou cargo (les cargos ont des identifiants 100+). */
    const actorOf = (id) => w.ships[id] || w.cargos.find((c) => c.id === id) || null;
    /** Un cargo touché : dégâts puis, à 0 PV, naufrage (remplacement au départ après CONVOY.cargoRespawn s). */
    function hitCargo(c, dmg, owner, x, y) {
      if (!c.alive) return false;
      c.hp -= dmg; c.dmgAt = w.t;
      if (owner && owner !== c) { c.lastHit = { by: owner.id, t: w.t, x: owner.x, y: owner.y }; owner.damageDealt += dmg; }
      emit({ type: "hit", x: x ?? c.x, y: y ?? c.y, dmg, seat: c.id, by: owner ? owner.id : c.id });
      if (c.hp <= 0) {
        c.hp = 0; c.alive = false; c.vx = 0; c.vy = 0;
        if (owner && owner !== c && !owner.isCargo) owner.kills++;
        c.respawnAt = w.t + C.CONVOY.cargoRespawn;
        emit({ type: "cargo", what: "sink", team: c.team, idx: c.cargoIdx, id: c.id, by: owner && !owner.isCargo ? owner.id : null, x: c.x, y: c.y });
      }
      return true;
    }

    // ----- explosions de zone (missiles et torpilles) -----
    /** Dégâts de zone : pleins dans le noyau, décroissants jusqu'à MIN_FRAC au bord du rayon. Renvoie le nombre de navires touchés. */
    function areaDamage(x, y, radius, dmg, owner, surfaceOnly) {
      let touched = 0;
      for (const s of w.ships) {
        if (!s.alive || s.shieldUntil > w.t || (surfaceOnly === true && !S.isSurfaced(s)) || (surfaceOnly === "sub" && s.depth <= 0.3) || ally(s, owner)) continue; // pas de tir ami (le tireur lui-même reste exposé)
        let dEff = Infinity; // distance à la coque (et non à son centre)
        for (const c of S.hullCircles(s)) dEff = Math.min(dEff, Math.max(0, U.dist(x, y, c.x, c.y) - c.r));
        if (dEff > radius) continue;
        const core = radius * C.FULL_FRAC;
        const k = dEff <= core ? 1 : 1 - (1 - C.MIN_FRAC) * (dEff - core) / (radius - core);
        const d = Math.round(dmg * k * (0.9 + crand() * 0.2));
        touched++;
        s.hp -= d; s.dmgAt = w.t;
        if (s !== owner) { s.lastHit = { by: owner.id, t: w.t, x: owner.x, y: owner.y }; owner.damageDealt += d; }
        emit({ type: "hit", x: s.x, y: s.y, dmg: d, seat: s.id, by: owner.id });
        if (s.hp <= 0) {
          s.hp = 0; s.alive = false;
          if (s !== owner) owner.kills++;
          emit({ type: "sink", seat: s.id, by: owner.id, x: s.x, y: s.y, h: s.h });
        }
      }
      for (const c of w.cargos) { // cargos : toujours en surface, touchés par toutes les armes de zone ennemies
        if (!c.alive || !owner || c.team === owner.team || surfaceOnly === "sub") continue;
        let dEff = Infinity;
        for (const h of S.hullCircles(c)) dEff = Math.min(dEff, Math.max(0, U.dist(x, y, h.x, h.y) - h.r));
        if (dEff > radius) continue;
        const core = radius * C.FULL_FRAC;
        const k = dEff <= core ? 1 : 1 - (1 - C.MIN_FRAC) * (dEff - core) / (radius - core);
        touched++;
        hitCargo(c, Math.round(dmg * k * (0.9 + crand() * 0.2)), owner, c.x, c.y);
      }
      return touched;
    }

    function explode(p) {
      const owner = actorOf(p.owner);
      emit({ type: "boom", k: p.k, x: p.x, y: p.y, r: p.radius, seat: p.owner });
      hitObjs(p.x, p.y, p.radius, p.dmg, owner);
      const n = areaDamage(p.x, p.y, p.radius, p.dmg, owner, p.k === "m" || p.k === "g"); // un missile n'atteint pas un sous-marin plongé ; une torpille (même téléguidée) si
      if (n > 0 && owner) owner.hits++;
    }

    // ----- missiles -----
    /** Cible d'un missile : navire en surface proche du point visé que le tireur voit ou a identifié (écho ≥ 2). */
    function missileLock(ship, aim) {
      const { visible, contacts } = perceive(ship);
      const known = new Set(visible.map((o) => o.id));
      for (const c of contacts) if (c.lock >= 2) known.add(c.id);
      let best = null, bd = 260;
      for (const id of known) {
        const o = actorOf(id);
        if (!o) continue;
        const d = U.dist(o.x, o.y, aim.x, aim.y);
        if (o.alive && o !== ship && !ally(o, ship) && S.isSurfaced(o) && d < bd) { best = o; bd = d; }
      }
      return best;
    }

    function fireMissile(ship) {
      const M = C.MISSILE, aim = ship.input.aim;
      if (!aim || ship.ammo[0] <= 0 || ship.wrel[0] > 0 || !S.isSurfaced(ship)) return;
      if (U.dist(ship.x, ship.y, aim.x, aim.y) < 150) return;
      const h = Math.atan2(aim.y - ship.y, aim.x - ship.x);
      const lock = missileLock(ship, aim);
      const d = Math.min(U.dist(ship.x, ship.y, aim.x, aim.y), M.range);
      const p = { id: w.nextProj++, k: "m", owner: ship.id, x: ship.x + Math.cos(h) * 30, y: ship.y + Math.sin(h) * 30, h,
        speed: M.speed, vx: Math.cos(h) * M.speed, vy: Math.sin(h) * M.speed, t0: w.t, life: M.range / M.speed + 1,
        tx: ship.x + Math.cos(h) * d, ty: ship.y + Math.sin(h) * d, target: lock ? lock.id : null, dmg: M.dmg, radius: M.radius };
      w.proj.push(p);
      ship.shots++;
      ship.ammo[0]--; ship.wrel[0] = M.reload;
      ship.revealUntil = w.t + C.REVEAL_TIME; // le panache du missile trahit le tireur
      emit({ type: "launch", k: "m", seat: ship.id, x: p.x, y: p.y, h, lock: Boolean(lock) });
    }

    // ----- torpilles : salve en éventail, trajectoire droite, lentes -----
    function fireTorpedo(ship) {
      const T = C.TORPEDO, aim = ship.input.aim;
      if (!aim || ship.ammo[1] <= 0 || ship.wrel[1] > 0) return;
      if (U.dist(ship.x, ship.y, aim.x, aim.y) < 80) return;
      const h0 = Math.atan2(aim.y - ship.y, aim.x - ship.x);
      for (let i = 0; i < T.count; i++) {
        const a = h0 + (i - (T.count - 1) / 2) * T.fan;
        w.proj.push({ id: w.nextProj++, k: "t", owner: ship.id, h: a, speed: T.speed,
          x: ship.x + Math.cos(a) * (ship.cfg.length / 2 + 10), y: ship.y + Math.sin(a) * (ship.cfg.length / 2 + 10),
          vx: Math.cos(a) * T.speed, vy: Math.sin(a) * T.speed, t0: w.t, life: T.range / T.speed, dmg: T.dmg, radius: T.radius });
      }
      ship.shots += T.count;
      ship.ammo[1]--; ship.wrel[1] = T.reload;
      emit({ type: "launch", k: "t", seat: ship.id, x: ship.x, y: ship.y, h: h0 });
    }

    // ----- frappe aérienne (porte-avions) : zone n'importe où, impact après STRIKE.delay s -----
    function fireStrike(ship) {
      const K = C.STRIKE, aim = ship.input.aim;
      if (!ship.cfg.carrier || !aim || ship.ammo[0] <= 0 || ship.wrel[0] > 0) return;
      const x = U.clamp(aim.x, 0, w.size), y = U.clamp(aim.y, 0, w.size);
      w.strikes.push({ owner: ship.id, x, y, radius: K.radius, dmg: K.dmg, tHit: w.t + K.delay });
      ship.shots++;
      ship.ammo[0]--; ship.wrel[0] = K.reload;
      emit({ type: "strike", seat: ship.id, x, y, sx: ship.x, sy: ship.y, delay: K.delay, r: K.radius });
    }

    function updateStrikes() {
      for (let i = w.strikes.length - 1; i >= 0; i--) {
        const k = w.strikes[i];
        if (w.t < k.tHit) continue;
        w.strikes.splice(i, 1);
        emit({ type: "boom", k: "s", x: k.x, y: k.y, r: k.radius, seat: k.owner });
        const n = areaDamage(k.x, k.y, k.radius, k.dmg, w.ships[k.owner], true); // bombes : seulement les navires en surface
        if (n > 0 && w.ships[k.owner]) w.ships[k.owner].hits++;
      }
    }

    // ----- missile téléguidé : très rapide, dirigé en vol vers le point visé par son pilote -----
    function fireGuided(ship) {
      const sub = !ship.cfg.carrier, G = sub ? C.GUIDED_TORP : C.GUIDED, aim = ship.input.aim; // tous les navires : torpille téléguidée (tirable plongé pour le sous-marin) ; porte-avions : missile
      if (!aim || ship.ammo[2] <= 0 || ship.wrel[2] > 0) return;
      const h = Math.atan2(aim.y - ship.y, aim.x - ship.x);
      w.proj.push({ id: w.nextProj++, k: sub ? "u" : "g", owner: ship.id, x: ship.x + Math.cos(h) * (ship.cfg.length / 2 + 10), y: ship.y + Math.sin(h) * (ship.cfg.length / 2 + 10), h,
        speed: G.speed, vx: Math.cos(h) * G.speed, vy: Math.sin(h) * G.speed, t0: w.t, life: G.range / G.speed, dmg: G.dmg, radius: G.radius });
      ship.shots++;
      ship.ammo[2]--; ship.wrel[2] = G.reload;
      ship.revealUntil = w.t + C.REVEAL_TIME;
      emit({ type: "launch", k: sub ? "u" : "g", seat: ship.id, x: ship.x, y: ship.y, h });
    }

    // ----- torpille anti-sous-marine : tirée dans la direction visée, puis se dirige seule vers un sous-marin -----
    function fireAsw(ship) {
      const A = C.ASW, aim = ship.input.aim;
      if (!aim || ship.ammo[3] <= 0 || ship.wrel[3] > 0) return;
      const h = Math.atan2(aim.y - ship.y, aim.x - ship.x);
      w.proj.push({ id: w.nextProj++, k: "a", owner: ship.id, x: ship.x + Math.cos(h) * (ship.cfg.length / 2 + 10), y: ship.y + Math.sin(h) * (ship.cfg.length / 2 + 10), h,
        speed: A.speed, vx: Math.cos(h) * A.speed, vy: Math.sin(h) * A.speed, t0: w.t, life: A.range / A.speed, dmg: A.dmg, radius: A.radius, lockId: null });
      ship.shots++;
      ship.ammo[3]--; ship.wrel[3] = A.reload;
      emit({ type: "launch", k: "a", seat: ship.id, x: ship.x, y: ship.y, h });
    }

    /** Sous-marin ennemi le plus proche du projectile, dans la portée d'accrochage (réduite par brouillard / tempête). */
    function aswTarget(p) {
      const owner = w.ships[p.owner];
      let best = null, bd = Infinity;
      for (const s of w.ships) {
        if (!s.alive || !s.cfg.canDive || s === owner || ally(s, owner) || s.shieldUntil > w.t) continue;
        const d = U.dist(p.x, p.y, s.x, s.y);
        if (d < Math.min(bd, C.ASW.lock * wxMul(owner, s).sonar)) { best = s; bd = d; }
      }
      return best;
    }

    const fireSelected = (ship) => {
      const k = ship.input.wpn;
      if (k === 4) return fireAsw(ship);
      return k === 3 ? fireGuided(ship) : k === 1 ? (ship.cfg.carrier ? fireStrike(ship) : fireMissile(ship)) : k === 2 ? fireTorpedo(ship) : tryFire(ship);
    };

    /** Avance missiles et torpilles ; détonation au contact, sur une île ou en fin de course. */
    function updateProjectiles(dt) {
      for (let i = w.proj.length - 1; i >= 0; i--) {
        const p = w.proj[i], torp = p.k === "t" || p.k === "u" || p.k === "a", missile = !torp, guided = p.k === "g" || p.k === "u", GP = p.k === "u" ? C.GUIDED_TORP : C.GUIDED;
        if (guided) { // le pilote dirige : le missile tourne vers son curseur (tout droit si le pilote est coulé ou ne vise plus)
          const owner = actorOf(p.owner), aim = owner && owner.alive ? owner.input.aim : null;
          if (aim) p.h += U.clamp(U.wrap(Math.atan2(aim.y - p.y, aim.x - p.x) - p.h), -GP.turnRate * dt, GP.turnRate * dt);
          p.vx = Math.cos(p.h) * p.speed; p.vy = Math.sin(p.h) * p.speed;
        } else if (p.k === "a") { // anti-sous-marin : accroche et poursuit le sous-marin ennemi le plus proche, sinon va droit
          const tg = aswTarget(p);
          if (tg) { p.lockId = tg.id; p.h += U.clamp(U.wrap(Math.atan2(tg.y - p.y, tg.x - p.x) - p.h), -C.ASW.turnRate * dt, C.ASW.turnRate * dt); } else p.lockId = null;
          p.vx = Math.cos(p.h) * p.speed; p.vy = Math.sin(p.h) * p.speed;
        } else if (missile) {
          const tgt = p.target != null ? actorOf(p.target) : null;
          if (tgt && !(tgt.alive && S.isSurfaced(tgt))) p.target = null; // cible coulée ou plongée : le missile perd son verrouillage
          const gx = p.target != null ? tgt.x : p.tx, gy = p.target != null ? tgt.y : p.ty;
          if (p.target == null && U.dist(p.x, p.y, p.tx, p.ty) < 25) { explode(p); w.proj.splice(i, 1); continue; } // explosion en l'air au point visé
          p.h += U.clamp(U.wrap(Math.atan2(gy - p.y, gx - p.x) - p.h), -C.MISSILE.turnRate * dt, C.MISSILE.turnRate * dt);
          p.vx = Math.cos(p.h) * p.speed; p.vy = Math.sin(p.h) * p.speed;
        }
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (missile && w.weather.length) { // tempête : le missile est poussé par le vent (dérive + petit hasard par missile)
          const env = S.envAt(w.weather, p.x, p.y, w.t);
          if (env.storm > 0) {
            if (p.gust == null) p.gust = 0.5 + crand();
            p.x += env.wx * dt * C.SHELL_STORM.missileDrift * p.gust; p.y += env.wy * dt * C.SHELL_STORM.missileDrift * p.gust;
          }
        }
        let boom = w.islands.some((o) => U.dist(p.x, p.y, o.x, o.y) < o.r);
        if (!boom) for (const s of w.ships) {
          if (!s.alive || s.id === p.owner || ally(s, actorOf(p.owner))) continue; // ni soi-même (la zone, si) ni un allié
          if (missile && !S.isSurfaced(s)) continue;
          if (p.k === "a" && !s.cfg.canDive) continue; // ne touche que les sous-marins
          if (S.hullContains(s, p.x, p.y, p.k === "g" ? 32 : p.k === "u" ? 26 : p.k === "a" ? 24 : missile ? 22 : 6)) { boom = true; break; } // (pas de 30 u à 900 u/s : marge pour ne pas traverser une coque)
        }
        if (!boom && p.k !== "a") { // cargos ennemis : touchés par les obus, torpilles et missiles (jamais par l'anti-sous-marin)
          const own = actorOf(p.owner);
          for (const c of w.cargos) {
            if (!c.alive || !own || c.team === own.team) continue;
            if (S.hullContains(c, p.x, p.y, p.k === "g" ? 32 : p.k === "u" ? 26 : missile ? 22 : 8)) { boom = true; break; }
          }
        }
        if (boom) { explode(p); w.proj.splice(i, 1); }
        else if (w.t - p.t0 >= p.life) { if (missile) explode(p); else emit({ type: "splash", x: p.x, y: p.y, land: false }); w.proj.splice(i, 1); } // la torpille finit sa course sans exploser (simple gerbe d'écume)
      }
    }

    // ----- impact d'un obus -----
    function land(shell) {
      const owner = actorOf(shell.owner);
      const onIsland = w.islands.some((o) => U.dist(shell.tx, shell.ty, o.x, o.y) < o.r);
      let hit = null;
      if (!onIsland)
        for (const s of w.ships) if (s.alive && s.shieldUntil <= w.t && s !== owner && !ally(s, owner) && S.isSurfaced(s) && S.hullContains(s, shell.tx, shell.ty)) { hit = s; break; }
      if (!onIsland && !hit) { // cargos ennemis (y compris le cargo de l'autre camp) : touchés par les obus
        for (const c of w.cargos) if (c.alive && owner && c.team !== owner.team && S.hullContains(c, shell.tx, shell.ty)) { hit = c; break; }
      }
      if (!hit) return emit({ type: "splash", x: shell.tx, y: shell.ty, land: onIsland });
      const dmg = Math.round(shell.dmg * (0.85 + crand() * 0.3));
      if (hit.isCargo) {
        if (owner && !owner.isCargo) owner.hits++;
        hitCargo(hit, dmg, owner, shell.tx, shell.ty);
        return;
      }
      hit.hp -= dmg; hit.dmgAt = w.t;
      hit.lastHit = { by: owner.id, t: w.t, x: owner.x, y: owner.y };
      owner.damageDealt += dmg; owner.hits++;
      emit({ type: "hit", x: shell.tx, y: shell.ty, dmg, seat: hit.id, by: owner.id });
      if (hit.hp <= 0) {
        hit.hp = 0; hit.alive = false; owner.kills++;
        emit({ type: "sink", seat: hit.id, by: owner.id, x: hit.x, y: hit.y, h: hit.h });
      }
    }

    // ----- collisions entre navires : poussée douce, sans dégâts -----
    function shipCollisions() {
      const alive = w.ships.filter((s) => s.alive);
      for (let i = 0; i < alive.length; i++) for (let j = i + 1; j < alive.length; j++) {
        const a = alive[i], b = alive[j];
        if (U.dist(a.x, a.y, b.x, b.y) > (a.cfg.length + b.cfg.length) / 2) continue;
        for (const ca of S.hullCircles(a)) for (const cb of S.hullCircles(b)) {
          const dx = cb.x - ca.x, dy = cb.y - ca.y, d = Math.hypot(dx, dy), min = ca.r + cb.r;
          if (d >= min || d < 1e-6) continue;
          const push = (min - d) / 2 / d;
          a.x -= dx * push; a.y -= dy * push; b.x += dx * push; b.y += dy * push;
          a.vx *= 0.995; a.vy *= 0.995; b.vx *= 0.995; b.vy *= 0.995;
        }
      }
    }

    // ----- radar -----
    /** Portée à laquelle `ship` détecte `other` (la furtivité réduit la portée). */
    const envOf = (ship) => S.envAt(w.weather, ship.x, ship.y, w.t);
    /** Multiplicateurs météo entre un observateur et sa cible : la plus mauvaise des deux positions compte. */
    function wxMul(ship, other) {
      if (!w.weather.length) return { vis: 1, radar: 1, sonar: 1 };
      const a = envOf(ship), b = other ? envOf(other) : a;
      const fog = Math.max(a.fog, b.fog), storm = Math.max(a.storm, b.storm), W = C.WEATHER;
      return {
        vis: (1 - W.fogVisual * fog) * (1 - 0.3 * storm),
        radar: 1 - W.stormSensor * storm,
        sonar: (1 - W.stormSensor * storm) * (1 - W.fogSensor * fog),
      };
    }
    const radarRange = (ship, other) => ship.cfg.radar * other.cfg.stealthRadar * wxMul(ship, other).radar;
    const visualRange = (other, ship) => C.VISUAL_RANGE * other.cfg.stealthVisual * (ship ? wxMul(ship, other).vis : 1);

    /**
     * Balayage : le faisceau tourne ; chaque cible dans sa portée est « pingée » à
     * l'instant où il la croise. Les pings successifs affinent l'écho :
     *   lock 1 = écho brut (position seule), 2 = identifié (classe, cap, vitesse),
     *   3 = suivi fiable. Sans nouveau ping pendant CONTACT_LIFE s, l'écho s'efface.
     */
    function updateRadar(ship, dt) {
      const r = ship.radar;
      const prev = r.a;
      const step = (U.TAU / C.RADAR_PERIOD) * dt;
      r.a = U.wrap(r.a + step);
      for (const o of w.ships) {
        if (o === ship || !o.alive || ally(ship, o) || blocked(ship, o)) continue; // alliés vus autrement ; les îles font de l'ombre
        const d = U.dist(ship.x, ship.y, o.x, o.y);
        // Radar : coupé en plongée, aveugle aux navires plongés. Sonar : voit tout le monde, moins loin.
        const radarOk = !S.isHidden(ship) && !S.isHidden(o);
        if (d > Math.max(radarOk ? radarRange(ship, o) : 0, ship.cfg.sonar * o.cfg.stealthRadar * wxMul(ship, o).sonar)) continue;
        // Secteur balayé pendant ce pas, semi-ouvert (prev, a] : une cible exactement sur
        // la limite n'est comptée qu'une fois.
        const offset = positiveAngle(Math.atan2(o.y - ship.y, o.x - ship.x) - prev);
        if (offset === 0 || offset > step) continue;
        const old = r.contacts.get(o.id);
        const fresh = old && w.t - old.t < C.CONTACT_LIFE;
        const c = { id: o.id, x: o.x, y: o.y, t: w.t, lock: Math.min(3, (fresh ? old.lock : 0) + 1), vx: 0, vy: 0 };
        if (fresh && w.t - old.t > 0.2) { c.vx = (o.x - old.x) / (w.t - old.t); c.vy = (o.y - old.y) / (w.t - old.t); }
        r.contacts.set(o.id, c);
      }
      for (const [id, c] of r.contacts) if (w.t - c.t > C.CONTACT_LIFE || !w.ships[id].alive) r.contacts.delete(id);
    }

    /** Vue propre d'un navire : à l'œil (ligne de vue libre) + ses échos radar. */
    function perceiveSolo(ship) {
      const visible = [], contacts = [];
      for (const c of w.cargos) if (c.alive && c.team !== ship.team) visible.push(c); // cargos ennemis : objectifs toujours visibles (radar, mini-carte, bots)
      for (const o of w.ships) {
        if (o === ship || !o.alive || ally(ship, o)) continue;
        const d = U.dist(ship.x, ship.y, o.x, o.y), hidden = S.isHidden(o);
        if (w.ctf && o.flag != null) { visible.push(o); continue; } // le porteur du drapeau est visible de tous, partout
        if (ship.cfg.carrier && !hidden) { visible.push(o); continue; } // porte-avions : ses avions et satellites voient toute la carte (pas les plongés)
        if (d <= (hidden ? C.SUB_VISUAL * wxMul(ship, o).vis : visualRange(o, ship)) || (!hidden && o.revealUntil > w.t && d <= C.REVEAL_RANGE))
          if (!blocked(ship, o)) visible.push(o);
      }
      const have = new Set(visible.map((o) => o.id));
      for (const r of w.objs) { // radars portatifs : voient les navires de surface ennemis à portée
        if (r.k !== "rd" || r.owner !== ship.id) continue;
        for (const o of w.ships) if (o.alive && !have.has(o.id) && !ally(ship, o) && !S.isHidden(o) && U.dist(r.x, r.y, o.x, o.y) <= C.DEPLOY.radar.range * o.cfg.stealthRadar * wxMul(ship, o).radar) { visible.push(o); have.add(o.id); }
      }
      // Phares : radars fixes communs à TOUS les navires (tous camps, même en deathmatch) ; ils voient les navires
      // de surface ennemis dans LIGHTHOUSE.range, à travers les îles, et la tempête ne les coupe pas.
      for (const lh of w.lighthouses) {
        for (const o of w.ships) if (o.alive && !have.has(o.id) && o !== ship && !ally(ship, o) && !S.isHidden(o) && U.dist(lh.x, lh.y, o.x, o.y) <= C.LIGHTHOUSE.range) { visible.push(o); have.add(o.id); }
      }
      for (const c of ship.radar.contacts.values()) contacts.push({ ...c, age: w.t - c.t });
      return { visible, contacts };
    }

    /**
     * Ce que `ship` perçoit. En équipe, la vision est PARTAGÉE : les alliés sont toujours
     * visibles et chacun profite de la vue et des échos radar de l'autre (le plus récent gagne).
     */
    function perceive(ship) {
      const mine = perceiveSolo(ship);
      if (!w.teams) return mine;
      const visible = new Map(mine.visible.map((o) => [o.id, o])), contacts = new Map(mine.contacts.map((c) => [c.id, c]));
      for (const a of w.ships) {
        if (!ally(ship, a) || !a.alive) continue;
        visible.set(a.id, a);
        const theirs = perceiveSolo(a);
        for (const o of theirs.visible) visible.set(o.id, o);
        for (const c of theirs.contacts) if (!contacts.has(c.id) || contacts.get(c.id).age > c.age) contacts.set(c.id, c);
      }
      for (const id of visible.keys()) contacts.delete(id); // inutile d'afficher un écho d'un navire déjà visible
      return { visible: [...visible.values()], contacts: [...contacts.values()] };
    }

    // ----- deathmatch : réapparition et fin de partie -----
    /** Le départ le plus éloigné des navires à flot (un peu de hasard pour varier). */
    function spawnPoint(seat) {
      if (w.teams) return w.ships[seat].home; // en équipe : on réapparaît dans son camp
      const others = w.ships.filter((s) => s.alive && s.id !== seat);
      let best = C.SPAWNS[0], bs = -1;
      for (const p of C.SPAWNS) {
        const d = others.length ? Math.min(...others.map((o) => U.dist(p.x, p.y, o.x, o.y))) : 1e9;
        const score = d + crand() * 300;
        if (score > bs) { bs = score; best = p; }
      }
      return best;
    }

    /** Choix du prochain navire d'un joueur coulé (valable jusqu'à la réapparition). */
    function setRespawnClass(seat, cls) {
      const s = w.ships[seat];
      if (!w.respawns || !s || s.alive || !Object.hasOwn(C.CLASSES, cls)) return false;
      s.nextCls = cls; return true;
    }

    function respawn(seat) {
      const old = w.ships[seat], ids = Object.keys(C.CLASSES);
      const cls = old.bot ? ids[Math.floor(crand() * ids.length)] : Object.hasOwn(C.CLASSES, old.nextCls) ? old.nextCls : old.clsId;
      const s = S.createShip(seat, { name: old.name, cls, bot: old.bot }, spawnPoint(seat));
      Object.assign(s, { kills: old.kills, deaths: old.deaths, damageDealt: old.damageDealt, shots: old.shots || 0, hits: old.hits || 0, aliveTime: old.aliveTime || 0, pts: old.pts || 0, team: old.team, slot: old.slot, home: old.home, caps: old.caps || 0, shieldUntil: w.t + C.SPAWN_SHIELD });
      w.ships[seat] = s;
      emit({ type: "spawn", seat, x: s.x, y: s.y });
      if (w.onRespawn) w.onRespawn(seat);
    }

    function updateRespawns() {
      for (let i = 0; i < w.ships.length; i++) {
        const s = w.ships[i];
        if (s.alive) continue;
        if (s.respawnAt == null) { s.deaths++; s.respawnAt = w.t + C.DM_RESPAWN; if (s.nextCls == null) s.nextCls = s.clsId; }
        else if (w.t >= s.respawnAt) respawn(i);
      }
    }

    /** Fin : DM_KILLS victimes atteintes, ou temps écoulé (le plus de victimes, puis le moins de morts). */
    function checkDeathmatch() {
      const top = [...w.ships].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.damageDealt - a.damageDealt)[0];
      if (top.kills < C.DM_KILLS && w.timeLeft > 0) return;
      w.over = true; w.winner = top.kills > 0 ? top.id : null; w.winnerTeam = w.winner == null ? null : top.team;
    }

    // ----- capture du drapeau -----
    const flagOf = (team) => w.ctf.flags[team];
    const baseOf = (team) => w.ctf.bases[team];
    const inOwnBase = (s) => Boolean(w.ctf) && U.dist(s.x, s.y, baseOf(s.team).x, baseOf(s.team).y) < baseOf(s.team).r;
    function flagReturn(f, by) { f.state = "home"; f.by = null; f.x = baseOf(f.team).x; f.y = baseOf(f.team).y; emit({ type: "flag", what: "return", team: f.team, by, x: f.x, y: f.y }); }
    function updateCtf() {
      const F = C.CTF;
      for (const f of w.ctf.flags) {
        if (f.state === "carried") {
          const c = w.ships[f.by];
          if (c && c.alive && c.flag === f.team) { f.x = c.x; f.y = c.y; c.revealUntil = Math.max(c.revealUntil, w.t + 0.6); continue; } // le porteur est repérable
          if (c) { c.flag = null; f.x = c.x; f.y = c.y; }
          f.state = "dropped"; f.dropAt = w.t; emit({ type: "flag", what: "drop", team: f.team, by: f.by, x: f.x, y: f.y }); // porteur coulé : drapeau lâché sur place
          f.by = null;
        }
        for (const s of w.ships) {
          if (!s.alive || !S.isSurfaced(s) || U.dist(s.x, s.y, f.x, f.y) > F.pick) continue;
          if (s.team !== f.team) { // ennemi : prise du drapeau (un seul à la fois)
            if (s.flag != null) continue;
            f.state = "carried"; f.by = s.id; s.flag = f.team;
            emit({ type: "flag", what: "pickup", team: f.team, by: s.id, x: f.x, y: f.y });
            break;
          }
          if (f.state === "dropped") { flagReturn(f, s.id); break; } // un allié le touche : retour immédiat
        }
        if (f.state === "dropped" && w.t - f.dropAt > F.returnTime) flagReturn(f, null);
      }
      for (const s of w.ships) { // dépôt : porteur dans sa base, son propre drapeau au chaud
        if (!s.alive || s.flag == null) continue;
        const b = baseOf(s.team);
        if (U.dist(s.x, s.y, b.x, b.y) > F.capture || flagOf(s.team).state !== "home") continue;
        const f = flagOf(s.flag); s.flag = null; w.ctf.score[s.team]++; s.caps = (s.caps || 0) + 1;
        emit({ type: "flag", what: "capture", team: s.team, by: s.id, x: b.x, y: b.y });
        f.state = "home"; f.by = null; f.x = baseOf(f.team).x; f.y = baseOf(f.team).y; // le drapeau capturé retourne chez son équipe
      }
      const sc = w.ctf.score;
      if (sc[0] >= w.ctf.toWin || sc[1] >= w.ctf.toWin || w.timeLeft <= 0) {
        w.over = true;
        w.winnerTeam = sc[0] === sc[1] ? null : sc[0] > sc[1] ? 0 : 1;
        const mates = w.winnerTeam == null ? [] : w.ships.filter((s) => s.team === w.winnerTeam);
        w.winner = mates.length ? mates.reduce((a, b) => ((b.caps || 0) * 1000 + b.kills > (a.caps || 0) * 1000 + a.kills ? b : a)).id : null;
      }
    }

    // ----- capture de zones : bouées à tenir, jauge de capture et points marqués chaque seconde -----
    function updateZones(dt) {
      const Z = C.ZONES, F = w.zones;
      for (let i = 0; i < F.points.length; i++) {
        const p = F.points[i];
        const inside = [[], []];
        for (const s of w.ships) if (s.alive && U.dist(s.x, s.y, p.x, p.y) <= p.r) inside[s.team]?.push(s);
        const n0 = inside[0].length, n1 = inside[1].length;
        if ((n0 > 0) !== (n1 > 0)) { // une seule équipe (la sienne) dans la zone : elle capture
          const t = n0 > 0 ? 0 : 1, list = inside[t];
          if (p.owner !== t) {
            if (p.capTeam !== t) { p.capTeam = t; p.cap = 0; }
            p.cap += dt / Z.captureTime;
            if (p.cap >= 1) {
              p.owner = t; p.cap = 0; p.capTeam = -1;
              const by = list.reduce((a, b) => (b.slot < a.slot ? b : a));
              by.caps = (by.caps || 0) + 1;
              emit({ type: "zone", what: "capture", zone: i, team: t, by: by.id, x: p.x, y: p.y });
            }
          }
        } else if (p.cap > 0 || p.capTeam >= 0) { // contestée ou vide : la jauge retombe
          p.cap = Math.max(0, p.cap - dt / Z.captureTime * 0.5);
          if (p.cap <= 0) p.capTeam = -1;
        }
        if (p.owner >= 0) { // zone tenue : 1 point par seconde ; crédit aux navires de l'équipe présents dans la zone
          p.hold += dt * Z.rate;
          while (p.hold >= 1) {
            p.hold -= 1;
            F.score[p.owner]++;
            const list = inside[p.owner];
            if (list.length) { const by = list.reduce((a, b) => (b.slot < a.slot ? b : a)); by.pts = (by.pts || 0) + 1; }
          }
        } else p.hold = 0;
      }
      const sc = F.score;
      if (sc[0] >= F.toWin || sc[1] >= F.toWin || w.timeLeft <= 0) {
        w.over = true;
        w.winnerTeam = sc[0] === sc[1] ? null : sc[0] > sc[1] ? 0 : 1;
        const mates = w.winnerTeam == null ? [] : w.ships.filter((s) => s.team === w.winnerTeam);
        w.winner = mates.length ? mates.reduce((a, b) => ((b.pts || 0) * 1000 + (b.caps || 0) * 100 + b.kills > (a.pts || 0) * 1000 + (a.caps || 0) * 100 + a.kills ? b : a)).id : null;
      }
    }

    // ----- mode Convoi : cargos des deux équipes -----
    function makeCargo(id, team, idx) {
      const cfg = C.CONVOY.cargo;
      return {
        id, team, isCargo: true, cargoIdx: idx, lane: w.size * C.CONVOY.lanes[idx], clsId: "cargo", cfg, bot: false,
        name: "Cargo " + (team === 0 ? "bleu" : "rouge") + " " + (idx + 1),
        x: 0, y: 0, h: 0, vx: 0, vy: 0, w: 0, thr: 0, rud: 0,
        hp: cfg.hp, alive: false, kills: 0, deaths: 0, damageDealt: 0, shots: 0, hits: 0, aliveTime: 0, pts: 0,
        respawnAt: null, nextCls: null, shieldUntil: 0, tur: cfg.turrets.map(() => 0), rel: cfg.turrets.map(() => 1),
        revealUntil: 0, lastHit: null, dmgAt: -99, regen: 0, flag: null, slot: idx, depth: 0,
        ammo: [0, 0, 0, 0], wrel: [0, 0, 0, 0], dep: [0, 0, 0, 0], drel: 0, hurt: false,
        input: { u: false, d: false, l: false, r: false, aim: null, fire: false, wpn: 0, dive: false, thrTarget: 1, rud: 0 },
        radar: { a: 0, contacts: new Map() }, stuck: 0, stuckUntil: 0, stuckSide: 1,
      };
    }
    /** Replace un cargo au départ de sa route (bord de la carte), cap vers le bord opposé, sur un point dégagé. */
    function cargoStart(c) {
      const A = C.CONVOY, y = c.team === 0 ? A.startY : w.size - A.startY;
      let x = c.lane;
      for (const off of [0, -140, 140, -280, 280, -420, 420]) { // évite de naître dans une île ou un écueil
        const tx = U.clamp(c.lane + off, 200, w.size - 200);
        if (!w.islands.some((o) => U.dist(tx, y, o.x, o.y) < C.islandReach(o.r, Boolean(o.reef)) + 70)) { x = tx; break; }
      }
      c.x = x; c.y = y; c.h = c.team === 0 ? Math.PI / 2 : -Math.PI / 2; c.vx = c.vy = c.w = 0; c.thr = 0; c.rud = 0;
      c.tur = c.cfg.turrets.map(() => 0); c.rel = c.cfg.turrets.map(() => 1);
      c.hp = c.cfg.hp; c.alive = true; c.dmgAt = -99; c.lastHit = null; c.respawnAt = null; c.stuck = 0; c.stuckUntil = 0;
    }
    /** Secondes avant la prochaine arrivée d'un cargo de l'équipe (cargo en mer, sinon remplacement + traversée). */
    function convoyEta(team) {
      const A = C.CONVOY;
      let best = Infinity;
      for (const c of w.cargos) if (c.team === team) {
        if (c.alive) {
          const rem = team === 0 ? w.size - A.arriveY - c.y : c.y - A.arriveY;
          best = Math.min(best, Math.max(0, rem) / c.cfg.maxSpeed);
        } else if (c.respawnAt != null) {
          best = Math.min(best, Math.max(0, c.respawnAt - w.t) + (w.size - 2 * A.arriveY) / c.cfg.maxSpeed);
        }
      }
      return Number.isFinite(best) ? Math.round(best) : 0;
    }
    function updateConvoy(dt) {
      const A = C.CONVOY, F = w.convoy;
      for (const c of w.cargos) {
        if (!c.alive) {
          if (c.respawnAt != null && w.t >= c.respawnAt) { // nouveau cargo au départ
            cargoStart(c);
            emit({ type: "cargo", what: "spawn", team: c.team, idx: c.cargoIdx, id: c.id, x: c.x, y: c.y });
          }
          continue;
        }
        c.aliveTime += dt;
        // guidage simple : longer sa route (x = voie), contourner îles et écueils, jamais bloqué
        const dir = c.team === 0 ? 1 : -1;
        if (w.t < c.stuckUntil) { c.input.rud = c.stuckSide; c.input.thrTarget = -0.25; } // bloqué : recule en braquant
        else {
          const ahead = c.y + dir * 520;
          let desired = Math.atan2(ahead - c.y, c.lane - c.x);
          const look = 250, px = c.x + Math.cos(c.h) * look, py = c.y + Math.sin(c.h) * look;
          let ax = 0, ay = 0;
          for (const isl of w.islands) for (const [qx, qy] of [[px, py], [c.x, c.y]]) {
            const d = U.dist(qx, qy, isl.x, isl.y) - isl.r - c.cfg.width * 0.6, margin = 240;
            if (d < margin) { const k = 1 - Math.max(d, 0) / margin, n = Math.hypot(qx - isl.x, qy - isl.y) || 1; ax += ((qx - isl.x) / n) * k * 3; ay += ((qy - isl.y) / n) * k * 3; }
          }
          const vx = Math.cos(desired) + ax, vy = Math.sin(desired) + ay;
          if (Math.hypot(vx, vy) < 0.35) desired += (c.cargoIdx % 2 ? 1 : -1) * 1.1; // île pile devant : on choisit un côté
          else desired = Math.atan2(vy, vx);
          const err = U.wrap(desired - c.h);
          c.input.rud = U.clamp(err * 2.2 - 1.2 * (c.w / c.cfg.turn), -1, 1);
          c.input.thrTarget = 1;
          c.stuck = Math.hypot(c.vx, c.vy) < 2.5 ? c.stuck + dt : 0;
          if (c.stuck > 4) { c.stuck = 0; c.stuckUntil = w.t + 3; c.stuckSide = (c.stuckSide || 1) * -1; }
        }
        S.stepShip(c, c.input, dt, w, { list: w.weather, t: w.t });
        // tourelle automatique faible : le navire ennemi le plus proche à portée réduite (jamais un plongé, un allié, ni à travers une île)
        let best = null, bd = c.cfg.range;
        for (const s of w.ships) {
          if (!s.alive || s.team === c.team || S.isHidden(s) || s.shieldUntil > w.t) continue;
          const d = U.dist(c.x, c.y, s.x, s.y);
          if (d < bd && islandEntry(c.x, c.y, s.x, s.y) === null) { best = s; bd = d; }
        }
        if (best) {
          const flight = bd / C.SHELL_SPEED, aim = { x: best.x + best.vx * flight * 0.9, y: best.y + best.vy * flight * 0.9 };
          S.stepTurrets(c, aim, dt);
          if (c.rel[0] <= 0) {
            const p = S.turretPos(c, 0), want = Math.atan2(aim.y - p.y, aim.x - p.x), angle = U.wrap(c.h + c.tur[0]);
            if (Math.abs(U.wrap(want - angle)) <= C.TURRET_TOLERANCE && islandEntry(p.x, p.y, aim.x, aim.y) === null) {
              const d = Math.min(U.dist(p.x, p.y, aim.x, aim.y), c.cfg.range);
              if (d >= 50) launchShell(c, 0, angle, d);
            }
          }
        } else S.stepTurrets(c, null, dt);
        // arrivée au bord opposé : 1 point pour son équipe, puis remplacement au départ après le délai
        if ((c.team === 0 && c.y >= w.size - A.arriveY) || (c.team === 1 && c.y <= A.arriveY)) {
          c.alive = false; c.vx = 0; c.vy = 0; c.hp = 0;
          F.score[c.team]++;
          c.respawnAt = w.t + A.cargoRespawn;
          emit({ type: "cargo", what: "arrive", team: c.team, idx: c.cargoIdx, id: c.id, x: c.x, y: c.y });
        }
      }
      const sc = F.score;
      if (sc[0] >= F.toWin || sc[1] >= F.toWin || w.timeLeft <= 0) {
        w.over = true;
        w.winnerTeam = sc[0] === sc[1] ? null : sc[0] > sc[1] ? 0 : 1;
        const mates = w.winnerTeam == null ? [] : w.ships.filter((s) => s.team === w.winnerTeam);
        w.winner = mates.length ? mates.reduce((a, b) => (b.kills * 1000 + b.damageDealt > a.kills * 1000 + a.damageDealt ? b : a)).id : null;
      }
    }

    /** Coque à 100 % après avoir été touchée : munitions spéciales (missiles, torpilles, frappes, téléguidés) au maximum. */
    function resupply(s) {
      s.hurt = false;
      s.dep = s.cfg.deploy.slice();
      const full = [s.cfg.carrier ? s.cfg.strikes : s.cfg.missiles, s.cfg.torpedoes, s.cfg.guided, s.cfg.asw];
      if (s.ammo.every((n, i) => n >= full[i]) && !s.cfg.deploy.some((n) => n > 0)) return;
      s.ammo = full.slice();
      emit({ type: "resupply", seat: s.id });
    }

    // ----- équipements déposables : mines, radar portatif, tourelle -----
    const OBJ_KINDS = ["ms", "ma", "rd", "tu"]; // mine de surface, mine anti-sous-marine, radar, tourelle
    function deploy(ship, k) {
      const D = C.DEPLOY;
      if (!ship.alive || !Number.isInteger(k) || k < 0 || k > 3 || ship.dep[k] <= 0 || ship.drel > 0) return false; // les sous-marins peuvent aussi déposer en plongée
      const kind = OBJ_KINDS[k], P = [D.mineS, D.mineA, D.radar, D.turret][k];
      const mine = w.objs.filter((o) => o.owner === ship.id && o.k === kind);
      if (mine.length >= D.max) w.objs.splice(w.objs.indexOf(mine[0]), 1); // le plus ancien disparaît
      const off = ship.cfg.length / 2 + 14;
      w.objs.push({ id: w.nextObj++, k: kind, owner: ship.id, x: ship.x - Math.cos(ship.h) * off, y: ship.y - Math.sin(ship.h) * off, t0: w.t, life: P.life, hp: P.hp || 1, armAt: w.t + (P.arm || 0), rel: 0.5 });
      ship.dep[k]--; ship.drel = D.reload;
      emit({ type: "deploy", seat: ship.id, k: kind, x: ship.x, y: ship.y });
      return true;
    }
    /** Tout ce qui explose (obus, missiles, mines) abîme aussi les radars et tourelles ennemis dans le rayon. */
    function hitObjs(x, y, radius, dmg, owner) {
      for (const o of w.objs) {
        if ((o.k !== "rd" && o.k !== "tu") || ally(w.ships[o.owner], owner)) continue;
        if (U.dist(x, y, o.x, o.y) <= radius) o.hp -= dmg;
      }
    }
    const objEnemy = (o, s) => !ally(s, w.ships[o.owner]) && s.id !== o.owner;
    function updateObjs(dt) {
      const D = C.DEPLOY;
      for (let i = w.objs.length - 1; i >= 0; i--) {
        const o = w.objs[i], owner = w.ships[o.owner];
        if (w.t - o.t0 > o.life || o.hp <= 0) {
          if (o.hp <= 0) emit({ type: "boom", k: "mn", x: o.x, y: o.y, r: 60, seat: o.owner });
          w.objs.splice(i, 1); continue;
        }
        if (o.k === "ms" || o.k === "ma") {
          if (w.t < o.armAt) continue;
          const P = o.k === "ms" ? D.mineS : D.mineA;
          const hit = w.ships.find((s) => s.alive && s.shieldUntil <= w.t && objEnemy(o, s) && (o.k === "ms" ? S.isSurfaced(s) : s.depth > 0.3)
            && S.hullCircles(s).some((c) => U.dist(o.x, o.y, c.x, c.y) - c.r < P.trigger))
            || (o.k === "ms" ? w.cargos.find((c) => c.alive && owner && c.team !== owner.team && S.hullCircles(c).some((h) => U.dist(o.x, o.y, h.x, h.y) - h.r < P.trigger)) : null);
          if (hit) {
            w.objs.splice(i, 1);
            emit({ type: "boom", k: "mn", x: o.x, y: o.y, r: P.radius, seat: o.owner });
            const n = areaDamage(o.x, o.y, P.radius, P.dmg, owner, o.k === "ms" ? true : "sub");
            if (n > 0 && owner) owner.hits++;
            hitObjs(o.x, o.y, P.radius, P.dmg, owner);
          }
        } else if (o.k === "tu") {
          o.rel -= dt;
          if (o.rel > 0) continue;
          const P = D.turret; let best = null, bd = P.range;
          for (const s of w.ships) {
            if (!s.alive || !objEnemy(o, s) || S.isHidden(s) || s.shieldUntil > w.t) continue;
            const d = U.dist(o.x, o.y, s.x, s.y);
            if (d < bd) { best = s; bd = d; }
          }
          if (!best) for (const c of w.cargos) { // une tourelle posée tire aussi sur un cargo ennemi
            if (!c.alive || !owner || c.team === owner.team) continue;
            const d = U.dist(o.x, o.y, c.x, c.y);
            if (d < bd) { best = c; bd = d; }
          }
          if (!best) continue;
          const flight = bd / C.SHELL_SPEED, a0 = Math.atan2(best.y - o.y, best.x - o.x);
          const a = a0 + U.gauss(crand) * P.spread * (1 + C.WEATHER.stormSpread * envOf(owner).storm), dd = bd * (1 + U.gauss(crand) * 0.012);
          let tx = o.x + best.vx * flight * 0.9 + Math.cos(a) * dd, ty = o.y + best.vy * flight * 0.9 + Math.sin(a) * dd; // tir à l'avance sur la route de la cible
          const sx = o.x, sy = o.y, sf = shellDeflect(sx, sy, tx, ty, w.t); tx = sf.x; ty = sf.y; // tempête : obus dévié
          const fl = U.dist(sx, sy, tx, ty) / C.SHELL_SPEED;
          const shell = { id: w.nextShell++, owner: o.owner, sx, sy, tx, ty, t0: w.t, tLand: w.t + fl, dmg: P.dmg };
          w.shells.push(shell); o.rel = P.reload; if (owner) owner.shots++;
          emit({ type: "tshot", oid: o.id, seat: o.owner, sx, sy, tx, ty, spd: C.SHELL_SPEED, sid: shell.id });
        }
      }
    }

    // ----- météo : brouillards et tempêtes qui dérivent -----
    function updateWeather() {
      const W = C.WEATHER;
      w.weather = w.weather.filter((e) => w.t - e.t0 < e.life);
      if (!w.weatherOn || w.t < w.nextWeatherAt) return;
      w.nextWeatherAt = w.t + W.every + (wrand() * 2 - 1) * W.jitter;
      if (w.weather.length >= W.max) return;
      const storm = wrand() < 0.45, rr = storm ? W.stormR : W.fogR;
      const r = rr[0] + wrand() * (rr[1] - rr[0]);
      const a = wrand() * U.TAU, sp = W.drift[0] + wrand() * (W.drift[1] - W.drift[0]);
      const e = {
        id: w.nextWeatherId++, k: storm ? "storm" : "fog", r: Math.round(r),
        x: Math.round(600 + wrand() * (w.size - 1200)), y: Math.round(600 + wrand() * (w.size - 1200)),
        vx: Math.round(Math.cos(a) * sp * 10) / 10, vy: Math.round(Math.sin(a) * sp * 10) / 10,
        t0: Math.round(w.t * 100) / 100, life: Math.round(W.life[0] + wrand() * (W.life[1] - W.life[0])),
        wind: Math.round(wrand() * U.TAU * 100) / 100,
      };
      w.weather.push(e);
      emit({ type: "weather", k: e.k, x: e.x, y: e.y });
    }

    /** Choc contre une île : dégâts selon la vitesse d'impact (hôte seul), sans crédit de victoire. */
    function crashDamage(s) {
      const K = C.CRASH, v = s.impact || 0;
      if (v <= K.threshold || s.shieldUntil > w.t || w.t - (s.crashAt ?? -9) < K.cooldown) return;
      s.crashAt = w.t;
      const d = Math.round((v - K.threshold) * K.factor);
      s.hp -= d; s.dmgAt = w.t;
      emit({ type: "crash", seat: s.id, x: s.x, y: s.y, v: Math.round(v), dmg: d });
      if (s.hp <= 0) {
        s.hp = 0; s.alive = false;
        const lh = s.lastHit && w.t - s.lastHit.t < 10 ? w.ships[s.lastHit.by] : null; // achevé par un ennemi récent : il garde le crédit
        if (lh && lh !== s) lh.kills++;
        emit({ type: "sink", seat: s.id, by: lh ? lh.id : s.id, x: s.x, y: s.y, h: s.h });
      }
    }

    /** Frottement contre un écueil : dégâts modérés et réguliers (jamais instantanés), sans crédit de victoire. */
    function reefDamage(s) {
      const D = C.REEFS.damage;
      if (!s.alive || !s.reefHit || s.shieldUntil > w.t || w.t - (s.reefAt ?? -9) < D.cooldown) return;
      s.reefAt = w.t;
      const v = s.reefImpact || 0;
      const d = Math.min(D.max, Math.round(D.min + v * D.perSpeed));
      s.hp -= d; s.dmgAt = w.t;
      emit({ type: "crash", seat: s.id, x: s.x, y: s.y, v: Math.round(v), dmg: d, reef: true });
      if (s.hp <= 0) {
        s.hp = 0; s.alive = false;
        const lh = s.lastHit && w.t - s.lastHit.t < 10 ? w.ships[s.lastHit.by] : null; // achevé par un ennemi récent : il garde le crédit
        if (lh && lh !== s) lh.kills++;
        emit({ type: "sink", seat: s.id, by: lh ? lh.id : s.id, x: s.x, y: s.y, h: s.h });
      }
    }

    // ----- pas de simulation -----
    function step(dt = DT) {
      if (w.over) return;
      w.t += dt;
      updateWeather();
      for (const s of w.ships) {
        if (!s.alive) continue;
        s.aliveTime += dt; // temps de survie (statistiques de fin de partie)
        S.stepShip(s, s.input, dt, w, { list: w.weather, t: w.t });
        crashDamage(s);
        if (!s.alive) continue;
        reefDamage(s);
        if (!s.alive) continue;
        // Tourelles automatiques : le joueur (ou le bot) garde le tir manuel des canons ; sinon elles visent et tirent seules.
        const manualCannons = s.input.fire && s.input.wpn === 0 && s.input.aim;
        const auto = manualCannons ? null : autoTarget(s);
        S.stepTurrets(s, auto ? auto.aim : s.input.aim, dt);
        for (let j = 0; j < 4; j++) s.wrel[j] = Math.max(0, s.wrel[j] - dt);
        s.drel = Math.max(0, s.drel - dt);
        if (s.input.fire) fireSelected(s);
        if (auto) autoFire(s, auto.target, auto.aim);
      }
      shipCollisions();
      for (const s of w.ships) if (s.alive) updateRadar(s, dt);
      updateProjectiles(dt);
      updateStrikes();
      updateObjs(dt);
      for (const s of w.ships) { // réparation : après REGEN_DELAY sans dégâts, bien plus vite à l'abri d'une île
        s.regen = 0;
        if (s.alive && s.hp < s.cfg.hp) s.hurt = true;
        if (!s.alive || s.hp >= s.cfg.hp || w.t - s.dmgAt < C.REGEN_DELAY) continue;
        s.regen = sheltered(s) || inOwnBase(s) ? 2 : 1; // abri d'une île ou base amie
        s.hp = Math.min(s.cfg.hp, s.hp + s.cfg.hp * (s.regen === 2 ? C.REGEN_COVER : C.REGEN) * (S.isHidden(s) ? C.SUB_REGEN_MUL : 1) * dt); // en plongée : réparation bien plus lente
        if (s.hp >= s.cfg.hp && s.hurt) resupply(s); // coque entièrement réparée : les soutes sont remplies
      }
      for (let i = w.shells.length - 1; i >= 0; i--)
        if (w.t >= w.shells[i].tLand) land(w.shells.splice(i, 1)[0]);
      w.events = w.events.filter((e) => w.t - e.t < 8);
      w.timeLeft = Math.max(0, w.matchTime - w.t);

      if (w.dm) { updateRespawns(); checkDeathmatch(); return; }
      if (w.ctf) { updateRespawns(); updateCtf(); return; }
      if (w.zones) { updateRespawns(); updateZones(dt); return; }
      if (w.convoy) { updateRespawns(); updateConvoy(dt); return; }
      const alive = w.ships.filter((s) => s.alive);
      const teamsAlive = new Set(alive.map((s) => s.team));
      if (teamsAlive.size <= 1) { // une seule équipe (ou un seul joueur) à flot
        w.over = true; w.winnerTeam = alive.length ? alive[0].team : null; w.winner = alive.length ? alive[0].id : null;
      } else if (w.timeLeft <= 0) { // temps écoulé : l'équipe qui garde le plus de coque gagne
        const frac = (t) => w.ships.filter((s) => s.team === t).reduce((a, s) => a + s.hp, 0) / w.ships.filter((s) => s.team === t).reduce((a, s) => a + s.cfg.hp, 0);
        const best = [...teamsAlive].reduce((a, b) => (frac(b) > frac(a) ? b : a));
        w.over = true; w.winnerTeam = best;
        w.winner = alive.filter((s) => s.team === best).reduce((a, b) => (b.hp > a.hp ? b : a)).id;
      }
    }

    const round = (v) => Math.round(v * 10) / 10;
    const pack = (s, self) => {
      const o = {
        id: s.id, x: round(s.x), y: round(s.y), h: Math.round(s.h * 1000) / 1000,
        vx: round(s.vx), vy: round(s.vy), w: Math.round(s.w * 1000) / 1000,
        hp: Math.round(s.hp), alive: s.alive, sh: s.shieldUntil > w.t ? 1 : 0, tur: s.tur.map((a) => Math.round(a * 1000) / 1000), depth: Math.round(s.depth * 100) / 100,
      };
      if (self) { o.flag = s.flag; o.dep = s.dep; o.drel = Math.round(s.drel * 10) / 10; o.cls = s.clsId; o.respawn = s.alive || s.respawnAt == null ? 0 : Math.max(0, Math.round((s.respawnAt - w.t) * 10) / 10); o.next = s.nextCls; o.thr = Math.round(s.thr * 1000) / 1000; o.rud = Math.round(s.rud * 1000) / 1000; o.rel = s.rel.map((r) => Math.round(r * 100) / 100); o.regen = s.regen; o.ammo = s.ammo.slice(); o.wrel = s.wrel.map((r) => Math.round(r * 10) / 10); }
      return o;
    };

    /** Instantané pour un joueur : uniquement ce qu'il a le droit de voir. */
    function snapshot(seat) {
      const me = w.ships[seat];
      const { visible, contacts } = perceive(me);
      const near = (e) => {
        const x = e.x ?? e.tx, y = e.y ?? e.ty;
        return U.dist(me.x, me.y, x, y) < 2000 || U.dist(me.x, me.y, e.sx ?? x, e.sy ?? y) < 2000;
      };
      const events = w.events.filter((e) => e.id > w.cursor[seat] && (e.type === "sink" || e.type === "flag" || e.type === "zone" || e.type === "cargo" || e.seat === seat || near(e)));
      w.cursor[seat] = w.nextEvent - 1;
      return {
        type: "snap", t: Math.round(w.t * 1000) / 1000, you: seat,
        self: pack(me, true), ships: visible.filter((s) => !s.isCargo).map((s) => pack(s, false)),
        radar: { a: Math.round(me.radar.a * 1000) / 1000, contacts: contacts.map((c) => ({
          id: c.id, x: Math.round(c.x), y: Math.round(c.y), lock: c.lock, age: Math.round(c.age * 10) / 10,
          ...(c.lock >= 2 ? { vx: round(c.vx), vy: round(c.vy), cls: w.ships[c.id].clsId } : {}),
        })) },
        proj: w.proj.filter((p) => p.owner === seat || U.dist(me.x, me.y, p.x, p.y) < 1400)
          .map((p) => ({ id: p.id, k: p.k, own: p.owner === seat, x: round(p.x), y: round(p.y), vx: round(p.vx), vy: round(p.vy), h: Math.round(p.h * 100) / 100, lk: p.lockId != null ? 1 : 0 })),
        objs: w.objs.filter((o) => {
          const P = C.DEPLOY[{ ms: "mineS", ma: "mineA", rd: "radar", tu: "turret" }[o.k]];
          return ally(me, w.ships[o.owner]) || o.owner === seat || U.dist(me.x, me.y, o.x, o.y) < P.seen; // les ennemis ne les voient que de près
        }).map((o) => ({ id: o.id, k: o.k, own: o.owner === seat, team: w.ships[o.owner].team, x: Math.round(o.x), y: Math.round(o.y), arm: o.armAt <= w.t ? 1 : 0, hp: o.hp > 0 ? Math.round(o.hp) : 0, age: Math.round((w.t - o.t0) * 10) / 10 })),
        events, weather: w.weather,
        board: w.ships.map((s) => ({ name: s.name, cls: s.clsId, alive: s.alive, hp: Math.round(s.hp), kills: s.kills, deaths: s.deaths, team: s.team, caps: s.caps || 0, flag: s.flag,
          damageDealt: Math.round(s.damageDealt), shots: s.shots || 0, hits: s.hits || 0, surv: Math.round(s.aliveTime || 0), pts: s.pts || 0 })),
        winner: w.winner, winnerTeam: w.winnerTeam, over: w.over, timeLeft: Math.round(w.timeLeft), dm: w.dm,
        ctf: w.ctf ? { score: w.ctf.score, flags: w.ctf.flags.map((f) => ({ team: f.team, state: f.state, x: Math.round(f.x), y: Math.round(f.y), by: f.by })) } : null,
        zones: w.zones ? { score: w.zones.score.slice(), toWin: w.zones.toWin, points: w.zones.points.map((p) => ({ x: p.x, y: p.y, r: p.r, owner: p.owner, cap: Math.round(p.cap * 100) / 100, capTeam: p.capTeam })) } : null,
        convoy: w.convoy ? {
          score: w.convoy.score.slice(), toWin: w.convoy.toWin, respawn: C.CONVOY.cargoRespawn,
          alive: [w.cargos.filter((c) => c.team === 0 && c.alive).length, w.cargos.filter((c) => c.team === 1 && c.alive).length],
          eta: [convoyEta(0), convoyEta(1)],
        } : null,
        cargos: w.cargos.map((c) => ({ id: c.id, team: c.team, idx: c.cargoIdx, x: round(c.x), y: round(c.y), h: Math.round(c.h * 100) / 100, vx: round(c.vx), vy: round(c.vy), hp: Math.max(0, Math.round(c.hp)), max: c.cfg.hp, alive: c.alive, respawn: c.alive || c.respawnAt == null ? 0 : Math.max(0, Math.round((c.respawnAt - w.t) * 10) / 10) })),
      };
    }

    Object.assign(w, { deploy, step, fireStrike, setRespawnClass, areaDamage, snapshot, perceive, radarRange, visualRange, emit, zonesMode: zones });
    return w;
  }

  BN.createWorld = createWorld;
  BN.World = { makeIslands, makeReefs, DT };
})((globalThis.BN = globalThis.BN || {}));

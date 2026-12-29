/**
 * battle.js — Écran de combat : lit les commandes, avance la prédiction, dessine la scène.
 *
 * Commandes : Z/W/↑ gaz +   S/↓ gaz −   Q/A/← barre à gauche   D/→ barre à droite
 *             souris = visée ; clic gauche (maintenu) ou Espace = tirer l'arme choisie
 *             1/2/3/4 (ou E, ou clic sur une carte en bas) = armes (touches physiques : marche en AZERTY)
 *             R T F G = équipements déposables   X = plonger / remonter (sous-marin)
 *             molette = zoom   Entrée = chat   M = son
 * Les ordres sont envoyés à l'hôte ≈ 30 fois par seconde. Un tir très bref est « verrouillé »
 * 120 ms pour ne pas être perdu entre deux envois.
 */
const BATTLE = { lastSend: 0, lastKey: "", t: 0, wpn: 0, dive: false, pick: null }; // pick : navire choisi pour la réapparition (deathmatch)

/** Ordres courants du joueur (même objet pour la prédiction et pour l'envoi). */
function readInput() {
    const now = performance.now();
    const k = (...n) => n.some((x) => keys[x]);
    const kU = k("w", "z", "arrowup"), kD = k("s", "arrowdown"), kL = k("a", "q", "arrowleft"), kR = k("d", "arrowright");
    const w = screenToWorld(mouseX, mouseY);
    const overUI = HUD.overUI(mouseX, mouseY);
    const fire = (mouseDown && !overUI) || keys[" "] || now - Math.max(spacePressedAt, overUI ? -1e9 : mouseDownAt) < 120;
    // armes et plongée : touches « physiques » (Digit1... = rangée de chiffres, quel que soit le clavier)
    const slots = HUD.slotIds(V.me.cfg); // touches 1..n = armes de la classe (porte-avions : canons, frappe, téléguidé)
    for (let i = 0; i < slots.length; i++) if (pressed.has("Digit" + (i + 1)) || pressed.has("Numpad" + (i + 1))) BATTLE.wpn = slots[i];
    if (!slots.includes(BATTLE.wpn)) BATTLE.wpn = 0;
    if (pressed.has("e")) BATTLE.wpn = slots[(slots.indexOf(BATTLE.wpn) + 1) % slots.length];
    if (pressed.has("x") && V.me.cfg.canDive) { BATTLE.dive = !BATTLE.dive; if (BATTLE.dive) BATTLE.wpn = 2; } // en plongée : seules les torpilles tirent
    // porte-avions : un clic sur la carte lance une frappe à cet endroit (touche 2 choisie d'office)
    const onMap = HUD.mapPoint(mouseX, mouseY, V.me);
    let aim = { x: Math.round(w.x), y: Math.round(w.y) }, shoot = fire;
    if (onMap) { aim = onMap; shoot = mouseDown || now - mouseDownAt < 120; if (shoot) BATTLE.wpn = 1; }
    // équipements déposables : R mine de surface, T mine anti-sous-marine, F radar portatif, G tourelle
    const dk = ["r", "t", "f", "g"].findIndex((c) => pressed.has(c));
    if (dk >= 0 && V.me.cfg.deploy.some((n) => n > 0)) { BATTLE.dseq = (BATTLE.dseq || 0) + 1; BATTLE.dk = dk; }
    return {
        dseq: BATTLE.dseq || 0, dk: BATTLE.dk ?? null,
        wpn: BATTLE.wpn, dive: BATTLE.dive,
        u: kU, d: kD, l: kL, r: kR,
        aim, fire: shoot,
    };
}

function sendInput(inp) {
    const now = performance.now();
    const key = `${+inp.u}${+inp.d}${+inp.l}${+inp.r}${+inp.fire}${inp.wpn}${+inp.dive}${+inp.dseq}`;
    if (now - BATTLE.lastSend < 33 && key === BATTLE.lastKey) return;
    BATTLE.lastSend = now; BATTLE.lastKey = key;
    clientSend({ type: "input", ...inp });
}

function drawBattle(dt) {
    if (!V.init || !V.me) { fillRect(ctx, 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT, ThemeColors.font); drawText(ctx, "Chargement...", SCREEN_WIDTH / 2, SCREEN_HEIGHT / 2, 20, ThemeColors.text, 1, true); return; }
    dt = Math.min(dt, 0.1);
    BATTLE.t += dt;
    HUD.frame();
    const me = V.me;

    // --- commandes
    const input = me.alive && !V.over && !Chat.isOpen() ? readInput() : { u: false, d: false, l: false, r: false, aim: null, fire: false, wpn: 0, dive: false }; // chat ouvert : aucune commande lue
    if (me.alive && !V.over) sendInput(input);
    viewPredict(dt, input);

    // --- son : écouteur = mon navire ; moteur selon la vitesse ; bruits d'armes et de plongée
    Sound.setListener(me.x, me.y);
    Sound.engine(Math.min(1, Math.hypot(me.vx, me.vy) / me.cfg.maxSpeed), me.alive && !V.over);
    if (BATTLE.wpn !== BATTLE.lastWpn) { if (BATTLE.lastWpn != null) Sound.select(); BATTLE.lastWpn = BATTLE.wpn; }
    if (BATTLE.dive !== BATTLE.lastDive) { if (BATTLE.lastDive != null) (BATTLE.dive ? Sound.dive() : Sound.surface()); BATTLE.lastDive = BATTLE.dive; }
    const wx = Weather.here(me); // ambiance : houle, vent, pluie ; étouffement sous l'eau ; corne de brume ; alarme de coque
    Sound.ambient(wx.storm, wx.fog); Sound.depth(me.alive ? me.depth : 0);
    if (wx.fog > 0.5 && !BATTLE.inFog) Sound.foghorn();
    BATTLE.inFog = wx.fog > 0.5;
    if (me.alive && !V.over && me.hp < me.cfg.hp * 0.25) Sound.alarm();

    // --- caméra : le porte-avions peut dézoomer jusqu'à voir toute la carte
    cam.minZoom = me.cfg.carrier ? Math.min(0.4, Math.min(SCREEN_WIDTH, SCREEN_HEIGHT) / WORLD) : 0.4;
    cam.zoom = Math.max(cam.zoom, cam.minZoom);
    const gm = viewProjectiles().find((p) => p.own && (p.k === "g" || p.k === "u")); // missile / torpille téléguidé en vol : la caméra le suit
    const anchor = HUD.camAnchor(me); // centre de la zone libre entre les panneaux du HUD
    camUpdate(dt, gm ? gm.x : me.x, gm ? gm.y : me.y, mouseX, mouseY, false, anchor.x, anchor.y);

    // --- scène (monde)
    const ships = viewShips();
    Sea.drawWater(BATTLE.t);
    camApply(ctx);
    Sea.drawIslands(V.world.islands);
    Sea.drawBorder();
    ConvoyFx.drawWorld(ctx, BATTLE.t); // mode Convoi : routes et cargos
    const projs = viewProjectiles();
    for (const s of ships) if ((s.s.depth || 0) < Cfg.HIDDEN_DEPTH) FX.wake(s.id, s.s, Cfg.CLASSES[s.cls], dt); // plongé : pas de sillage
    for (const p of projs) FX.trail(p, dt);
    FX.update(dt);
    FX.drawLow(ctx);
    FX.drawProj(ctx, projs, true); // torpilles : sous les navires
    for (const s of ships) {
        if (!s.alive || !onScreen(s.s.x, s.s.y, 200)) continue;
        Sprites.draw(ctx, s.cls, seatColor(s.id), s.s, FX.recoilOf(s.id, Cfg.CLASSES[s.cls].turrets.length), s.alpha);
        if (s.s.sh || (s.self && me.shield)) { // protection de réapparition : bulle pulsante
            const p = 0.5 + 0.5 * Math.sin(BATTLE.t * 8), r = Cfg.CLASSES[s.cls].length * 0.62 + 6 * p;
            ctx.strokeStyle = `rgba(150,230,255,${0.5 + 0.3 * p})`; ctx.fillStyle = `rgba(120,200,255,${0.1 + 0.06 * p})`; ctx.lineWidth = 3 / cam.zoom;
            ctx.beginPath(); ctx.arc(s.s.x, s.s.y, r, 0, 6.3); ctx.fill(); ctx.stroke();
        }
    }
    FX.drawProj(ctx, projs, false); // missiles : au-dessus
    FX.drawHigh(ctx);
    Weather.drawWorld(ctx, BATTLE.t);
    CtfFx.drawWorld(ctx, BATTLE.t);
    ZonesFx.drawWorld(ctx, BATTLE.t);
    ObjFx.drawWorld(ctx, BATTLE.t);
    if (me.alive) HUD.worldOverlay(me, BATTLE.t);

    // --- interface (écran)
    screenSpace(ctx);
    Weather.drawScreen(ctx, me, dt);
    CtfFx.drawScreen(ctx, me);
    ZonesFx.drawScreen(ctx, me);
    ConvoyFx.drawScreen(ctx, me);
    const visible = new Set(ships.map((s) => s.id));
    for (const s of ships) { // nom + coque au-dessus des navires
        if (s.self || !s.alive) continue;
        const p = worldToScreen(s.s.x, s.s.y);
        const off = Cfg.CLASSES[s.cls].length * cam.zoom * 0.6 + 14;
        if (cam.zoom < 0.35) { ctx.strokeStyle = `rgba(${seatColor(s.id).join(",")},${s.alpha})`; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(p.x, p.y, 9, 0, 6.3); ctx.stroke(); } // très dézoomé : repère visible
        drawText(ctx, (isAlly(s.id) ? "♦ " : "") + (V.board[s.id]?.name ?? ""), p.x, p.y - off, 12, seatColor(s.id), s.alpha, true);
        ctx.globalAlpha = s.alpha; fillRect(ctx, p.x - 24, p.y - off + 5, 48, 5, [0, 0, 0], 0.6);
        fillRect(ctx, p.x - 24, p.y - off + 5, 48 * U.clamp(s.hp / Cfg.CLASSES[s.cls].hp, 0, 1), 5, [220, 80, 70]); ctx.globalAlpha = 1;
    }
    if (me.alive && me.cfg.carrier) HUD.worldMap(me, ships);
    if (me.alive) { HUD.contacts(me, visible); HUD.allies(me, ships); HUD.radar(me, ships); HUD.status(me); HUD.weapons(me); if (!V.over) HUD.crosshair(me, ships); }
    HUD.clock(); HUD.board(); HUD.feed(); HUD.chat();

    if (me.alive) BATTLE.pick = null;
    const btnY = menuButtonY();
    if (!me.alive && !V.over) {
        if (respawnOn()) drawRespawnPanel(me);
        else drawText(ctx, "Ton navire a coulé — la partie continue", SCREEN_WIDTH / 2, 164, 22, [255, 130, 110], 1, true);
        if (button("Quitter", SCREEN_WIDTH - 100, btnY, 88, 30)) returnToMenu();
    } else if (!V.over && button("Menu", SCREEN_WIDTH - 100, btnY, 88, 30)) returnToMenu();
    HUD.block(SCREEN_WIDTH - 100, btnY, 88, 30);
    drawSoundHint();
    if (V.over) { if (!V.endPlayed) { V.endPlayed = true; Sound.jingle(V.init?.teams ? V.winnerTeam === teamOf(V.seat) : V.winner === V.seat); } drawEnd(); }
    if (G.notice && performance.now() - G.noticeAt < 5000) drawText(ctx, G.notice, SCREEN_WIDTH / 2, HUD.modeTop() + 112, 16, [255, 200, 120], 1, true);
}

/** Deathmatch : après un naufrage, choix du prochain navire pendant le compte à rebours. */
function drawRespawnPanel(me) {
    const ids = Object.keys(Cfg.CLASSES), cur = BATTLE.pick ?? me.next ?? V.me.clsId;
    const bw = 150, bh = 34, gap = 8, w = bw * 3 + gap * 2 + 40, x0 = SCREEN_WIDTH / 2 - w / 2, y0 = 70;
    const rows = Math.ceil(ids.length / 3), H = 66 + rows * (bh + gap) + 28;
    drawPanel(x0, y0, w, H, { alpha: 0.86, border: [90, 110, 160], r: 12 });
    drawText(ctx, "Ton navire a coulé", SCREEN_WIDTH / 2, y0 + 28, 22, [255, 130, 110], 1, true);
    drawText(ctx, `Réapparition dans ${Math.ceil(me.respawn)} s — choisis ton prochain navire :`, SCREEN_WIDTH / 2, y0 + 52, 14, ThemeColors.title, 1, true);
    ids.forEach((id, i) => {
        const bx = x0 + 20 + (i % 3) * (bw + gap), by = y0 + 66 + Math.floor(i / 3) * (bh + gap);
        if (button(Cfg.CLASSES[id].label, bx, by, bw, bh, { active: id === cur })) { BATTLE.pick = id; clientSend({ type: "respawn", cls: id }); }
    });
    const c = Cfg.CLASSES[cur];
    drawText(ctx, c.carrier ? `${c.strikes} frappes aériennes · ${c.guided} téléguidés · voit toute la carte` : `${c.missiles} missiles · ${c.torpedoes} salves de torpilles${c.guided ? " · " + c.guided + (c.carrier ? " téléguidés" : " torpilles guidées") : ""}${c.canDive ? " · plonge" : ""}`, SCREEN_WIDTH / 2, y0 + H - 12, 12, ThemeColors.text, 1, true);
    HUD.block(x0, y0, w, H);
}

/**
 * Écran de fin de partie : titre, score des équipes, statistiques par joueur et petit classement.
 * Statistiques : tirs touchés / tirs, dégâts infligés, coulés, captures ou points selon le mode, temps de survie.
 * Le classement trie l'équipe gagnante en premier, puis les joueurs par score selon le mode.
 */
function drawEnd() {
    fillRect(ctx, 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT, [4, 8, 16], 0.82);
    const teams = Boolean(V.init?.teams), dm = dmOn(), ctf = ctfOn(), zones = zonesOn(), convoy = convoyOn(), won = teams ? V.winnerTeam === teamOf(V.seat) : V.winner === V.seat, draw = V.winner == null;
    const cx = SCREEN_WIDTH / 2;
    const teamWon = (b) => (teams && V.winnerTeam != null && b.team === V.winnerTeam ? 1 : 0);
    const baseScore = (b) => convoy ? (b.kills || 0) * 500 + (b.damageDealt || 0) * 0.2 + (b.hits || 0) * 20 + (b.surv || 0) * 5
        : zones ? (b.pts || 0) * 400 + (b.caps || 0) * 500 + (b.kills || 0) * 300 + (b.hits || 0) * 20 + (b.damageDealt || 0) * 0.05 + (b.surv || 0)
        : ctf ? (b.caps || 0) * 900 + (b.kills || 0) * 400 + (b.hits || 0) * 20 + (b.damageDealt || 0) * 0.05 + (b.surv || 0)
        : dm ? (b.kills || 0) * 1000 - (b.deaths || 0) * 150 + (b.hits || 0) * 10 + (b.damageDealt || 0) * 0.05 + (b.surv || 0)
        : (b.alive ? 1e5 + b.hp : 0) + (b.kills || 0) * 500 + (b.hits || 0) * 20 + (b.damageDealt || 0) * 0.1 + (b.surv || 0) * 5;
    const rows = V.board.map((b, i) => ({ b, i, s: baseScore(b) })).sort((a, b) => (teams ? teamWon(b.b) - teamWon(a.b) : (b.i === V.winner) - (a.i === V.winner)) || b.s - a.s);
    const y = Math.max(46, Math.min(SCREEN_HEIGHT * 0.12, 110));
    const titleSize = Math.min(44, SCREEN_WIDTH / 14), title = draw ? "Match nul" : won ? "VICTOIRE" : teams ? "DÉFAITE" : `Victoire de ${V.board[V.winner]?.name ?? "?"}`;
    ctx.font = `bold ${titleSize}px courier`;
    ctx.fillStyle = "rgba(0,0,0,0.55)"; ctx.fillText(title, cx - ctx.measureText(title).width / 2 + 3, y + 4);
    drawText(ctx, title, cx, y, titleSize, draw ? [200, 215, 235] : won ? [255, 215, 90] : ThemeColors.title, 1, true);
    let sub = null;
    if (convoy && V.convoy) sub = `Convoi  ·  Bleus ${V.convoy.score[0]} — ${V.convoy.score[1]} Rouges  ·  première à ${V.convoy.toWin} cargos`;
    else if (zones && V.zones) sub = `Bleus ${V.zones.score[0]} — ${V.zones.score[1]} Rouges  ·  première à ${V.zones.toWin} points`;
    else if (ctf && V.ctf) sub = `Bleus ${V.ctf.score[0]} — ${V.ctf.score[1]} Rouges  ·  première à ${V.ctf.toWin} captures`;
    else if (dm) sub = `Premier à ${Cfg.DM_KILLS} victimes`;
    let py = y + 26;
    if (sub) { drawText(ctx, sub, cx, py + 8, Math.min(18, SCREEN_WIDTH / 34), [255, 215, 90], 1, true); py += 24; }
    const pw = Math.min(940, SCREEN_WIDTH - 24), x0 = cx - pw / 2;
    const rowH = Math.max(16, Math.min(28, (SCREEN_HEIGHT - py - 130) / (rows.length + 1)));
    const fs = Math.max(9, Math.min(15, rowH * 0.58, pw / 62));
    const hfs = Math.max(8, fs - 2);
    const col = { name: x0 + 44, tirs: x0 + pw * 0.44, dmg: x0 + pw * 0.55, obj: x0 + pw * 0.65, kills: x0 + pw * 0.76, surv: x0 + pw * 0.87 };
    const objHead = zones ? "Pts/Cap" : ctf ? "Captures" : dm ? "Vic./Morts" : "Coque";
    const headerH = rowH + 4, panelH = headerH + rows.length * rowH + 10;
    drawPanel(x0 - 8, py - 6, pw + 16, panelH, { alpha: 0.86, border: [90, 110, 160], r: 10 });
    const hb = py + rowH * 0.65;
    drawText(ctx, "Rang", x0, hb, hfs, [160, 180, 210]);
    drawText(ctx, "Joueur", col.name, hb, hfs, [160, 180, 210]);
    drawText(ctx, "Tirs", col.tirs, hb, hfs, [160, 180, 210]);
    drawText(ctx, "Dégâts", col.dmg, hb, hfs, [160, 180, 210]);
    drawText(ctx, objHead, col.obj, hb, hfs, [160, 180, 210]);
    if (!dm) drawText(ctx, "Coulés", col.kills, hb, hfs, [160, 180, 210]);
    drawText(ctx, "Survie", col.surv, hb, hfs, [160, 180, 210]);
    const rowsTop = py + headerH;
    rows.forEach(({ b, i }, k) => {
        const ry = rowsTop + k * rowH, yy = ry + rowH * 0.68;
        if (k % 2 === 0) fillRect(ctx, x0 - 4, ry, pw + 8, rowH, [255, 255, 255], 0.03);
        fillRect(ctx, x0, ry + rowH * 0.2, 5, rowH * 0.6, seatColor(i));
        const surv = Math.max(0, Math.round(b.surv ?? 0)), mm = Math.floor(surv / 60), ss = String(surv % 60).padStart(2, "0");
        drawText(ctx, `${k + 1}${k === 0 ? "er" : "e"}`, x0, yy, fs, k === 0 ? [255, 215, 90] : ThemeColors.text);
        const shipLabel = Cfg.CLASSES[b.cls]?.label ?? "";
        drawText(ctx, `${b.name}${i === V.seat ? " ★" : ""}${teams ? " · " + (TEAM_NAMES[b.team] ?? "") : ""}${shipLabel ? " · " + shipLabel : ""}`, col.name, yy, fs, b.alive ? ThemeColors.title : [160, 160, 160]);
        drawText(ctx, `${b.hits ?? 0}/${b.shots ?? 0}`, col.tirs, yy, fs, ThemeColors.text);
        drawText(ctx, `${b.damageDealt ?? 0}`, col.dmg, yy, fs, ThemeColors.text);
        drawText(ctx, zones ? `${b.pts ?? 0}/${b.caps ?? 0}` : ctf ? `${b.caps ?? 0}` : dm ? `${b.kills ?? 0}/${b.deaths ?? 0}` : `${b.alive ? Math.round(b.hp) + " pv" : "coulé"}`, col.obj, yy, fs, ThemeColors.text);
        if (!dm) drawText(ctx, `${b.kills ?? 0}`, col.kills, yy, fs, ThemeColors.text);
        drawText(ctx, `${mm}:${ss}`, col.surv, yy, fs, ThemeColors.text);
    });
    const by = Math.min(SCREEN_HEIGHT - 48, rowsTop + rows.length * rowH + 16), bh = 38, bw = 180;
    if (G.isHost) {
        if (button("Nouvelle partie", cx - bw - 8, by, bw, bh, { primary: true })) G.host.reset();
        if (button("Retour au menu", cx + 8, by, bw, bh)) returnToMenu();
    } else if (button("Retour au menu", cx - bw / 2, by, bw, bh)) returnToMenu();
}

/** Ordonnée du bouton Menu : en bas à droite, au-dessus de la mini-carte du porte-avions. */
const menuButtonY = () => HUD.menuButtonY(V.me);

/** Rappel discret au-dessus du bouton Menu : M coupe / rétablit le son. */
function drawSoundHint() {
    ctx.font = "11px courier";
    const t = `M : son ${Sound.muted ? "coupé" : "activé"}`;
    drawText(ctx, t, SCREEN_WIDTH - 14 - ctx.measureText(t).width, menuButtonY() - 8, 11, ThemeColors.text, 0.75);
}

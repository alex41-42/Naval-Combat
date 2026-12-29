/**
 * setup.js — Salon : choix du navire (classe), liste des joueurs, lancement.
 * Plus de placement de flotte : le combat se joue en temps réel sur une carte continue.
 */
const STAT_BARS = [
    ["Vitesse", (c) => c.maxSpeed / 54, (c) => `${Math.round(c.maxSpeed * KNOTS)} nd`], ["Coque", (c) => c.hp / 1700, (c) => `${c.hp} PV`], ["Puissance", (c) => (c.dmg * c.turrets.length / c.reload) / 130, (c) => `${Math.round(c.dmg * c.turrets.length / c.reload)}`],
    ["Portée", (c) => c.range / 1600, (c) => `${c.range} u`], ["Radar", (c) => c.radar / 3300, (c) => `${c.radar} u`], ["Discrétion", (c) => 1 / (c.stealthRadar * 0.5 + c.stealthVisual * 0.5) / 1.8, (c) => `${Math.round(100 / (c.stealthRadar * 0.5 + c.stealthVisual * 0.5) / 1.8)} %`],
];

function drawSetup() {
    screenSpace(ctx);
    const bg = ctx.createLinearGradient(0, 0, 0, SCREEN_HEIGHT);
    bg.addColorStop(0, "#0b1b2e"); bg.addColorStop(1, "#081320");
    ctx.fillStyle = bg; ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    const fresh = G.notice && performance.now() - G.noticeAt < 8000;
    drawTopBar(G.seat < 0 ? "Connexion..." : fresh ? G.notice : teamsOn() ? "Choisis ton nom, ton équipe et ton navire, puis Prêt." : `Ton coin : ${CORNER_NAMES[G.seat]}. Choisis ton nom et ton navire, puis Prêt.`);
    if (button("Menu", SCREEN_WIDTH - 90, 4, 80, 28)) return returnToMenu();
    if (G.seat < 0) return;

    // Écran bas ou étroit (téléphone) : la fiche du navire est masquée et les colonnes sont resserrées pour que tout tienne.
    const compact = SCREEN_WIDTH < 700 || SCREEN_HEIGHT < 640;
    const pad = compact ? 10 : 20, colW = Math.min(compact ? 180 : 250, SCREEN_WIDTH * (compact ? 0.34 : 0.3)), top = compact ? 44 : 56;
    // --- liste des classes
    if (!G.sent && G.seat >= 0 && teamsOn()) G.plan = lobbyPlan(G.lobby.map((s, i) => (i === G.seat ? { ...(s || { name: "…" }), team: G.team } : s)), G.teams, G.cap); // aperçu immédiat de mon choix d'équipe
    // --- nom (clic pour écrire, Entrée pour valider)
    drawText(ctx, "Nom", pad, top + 14, 16, ThemeColors.title);
    const nb = { x: pad, y: top + 22, w: colW, h: compact ? 28 : 30 };
    const hov = mouseX >= nb.x && mouseX <= nb.x + nb.w && mouseY >= nb.y && mouseY <= nb.y + nb.h;
    if (click && !G.sent) nameEdit.on = hov;
    fillRect(ctx, nb.x, nb.y, nb.w, nb.h, nameEdit.on ? [34, 44, 70] : [20, 26, 40]); drawRect(ctx, nb.x + 0.5, nb.y + 0.5, nb.w - 1, nb.h - 1, nameEdit.on ? [255, 215, 90] : [90, 110, 160], 1);
    const caret = nameEdit.on && Math.floor(performance.now() / 500) % 2 === 0 ? "|" : "";
    drawText(ctx, G.name ? G.name + caret : nameEdit.on ? caret : `Joueur ${G.seat + 1}`, nb.x + 8, nb.y + (compact ? 19 : 21), 15, G.name || nameEdit.on ? ThemeColors.sel_text : ThemeColors.text, G.name || nameEdit.on ? 1 : 0.5);
    let y = nb.y + nb.h + (compact ? 6 : 10);
    // --- équipe souhaitée (modes par équipes) : « Auto » ou une équipe, tant qu'elle n'est pas complète
    if (teamsOn()) {
        drawText(ctx, "Équipe", pad, y + 12, 16, ThemeColors.title);
        const opts = [null, ...Array.from({ length: teamCountOf() }, (_, t) => t)], bw = (colW - 4 * (opts.length - 1)) / opts.length;
        opts.forEach((t, i) => {
            const taken = t == null ? 0 : G.lobby.filter((s, k) => s && k !== G.seat && s.team === t).length;
            const full = t != null && taken >= teamSize();
            if (button(t == null ? "Auto" : TEAM_NAMES[t], pad + i * (bw + 4), y + 18, bw, 28, { active: G.team === t, enabled: !G.sent && !full, size: 12 })) G.team = t;
        });
        y += compact ? 48 : 56;
    }
    drawText(ctx, "Navire", pad, y + (compact ? 8 : 10), 16, ThemeColors.title);
    y += compact ? 16 : 20;
    const c = Cfg.CLASSES[G.cls], cbh = compact ? 30 : 34, cgap = compact ? 32 : 38;
    for (const [id, cl] of Object.entries(Cfg.CLASSES)) {
        if (button(cl.label, pad, y, colW, cbh, { active: G.cls === id, enabled: !G.sent, size: compact ? 12 : 14 })) G.cls = id;
        y += cgap;
    }
    // --- fiche
    const fx = pad + colW + 24, fw = Math.min(380, SCREEN_WIDTH - fx - pad);
    if (!compact && fw > 150) {
        const bx = fx + fw / 2, by = top + 80;
        drawPanel(fx, top + 24, fw, 120, { alpha: 0.88, fill: [18, 26, 44], border: [86, 118, 176], r: 10 });
        ctx.save(); ctx.beginPath(); roundRectPath(ctx, fx + 1, top + 25, fw - 2, 118, 9); ctx.clip();
        ctx.translate(bx, by); ctx.scale(Math.min(1.7, (fw - 30) / c.length), Math.min(1.7, (fw - 30) / c.length));
        Sprites.draw(ctx, G.cls, seatColor(G.seat), { x: 0, y: 0, h: Math.sin(performance.now() / 2500) * 0.3, tur: c.turrets.map(() => Math.sin(performance.now() / 900) * 0.8) });
        ctx.restore();
        let yy = drawParagraph(ctx, c.desc, fx, top + 166, fw, 14, [206, 218, 234]) + 10;
        for (const [label, f, val] of STAT_BARS) {
            drawText(ctx, label, fx, yy + 10, 12, [176, 194, 218]);
            const bw = fw - 104, bx0 = fx + 86;
            fillRect(ctx, bx0, yy + 1, bw, 10, [30, 36, 52]);
            fillRect(ctx, bx0, yy + 1, bw * U.clamp(f(c), 0.05, 1), 10, seatColor(G.seat));
            const vs = val ? val(c) : "";
            ctx.font = "11px courier";
            drawText(ctx, vs, fx + fw - ctx.measureText(vs).width, yy + 10, 11, [255, 222, 130]);
            yy += 19;
        }
        // Textes de la fiche : coupés à la largeur de la colonne (sinon ils passent sous la liste des joueurs).
        yy = drawParagraph(ctx, `${c.turrets.length} tourelle(s) · ${c.dmg} dégâts · recharge ${c.reload}s`, fx, yy + 14, fw, 12, ThemeColors.text) + 4;
        drawParagraph(ctx, c.carrier ? `${c.strikes} frappes aériennes · ${c.guided} téléguidés · vision de toute la carte` : `${c.missiles} missiles · ${c.torpedoes} salve(s) de torpilles${c.guided ? " · " + c.guided + (c.carrier ? " téléguidés" : " torpilles guidées") : ""} · sonar ${c.sonar} u${c.canDive ? " · plonge" : ""}`, fx, yy, fw, 12, [255, 215, 90]);
    }
    // --- joueurs + actions
    const px = compact ? pad + colW + 16 : Math.max(fx + fw + 24, SCREEN_WIDTH - 260), pw = SCREEN_WIDTH - px - pad;
    if (pw > 150) {
        drawPanel(px - 10, top - 10, pw + 20, Math.max(120, SCREEN_HEIGHT - top - 2), { alpha: 0.5, r: 12, border: [64, 88, 130] });
        const bh = compact ? 26 : 28, bp = compact ? 28 : 34, fs = compact ? 12 : 13;
        drawText(ctx, "Joueurs", px, top + 14, 16, ThemeColors.title);
        let py = top + (compact ? 22 : 28);
        const label = modeLabel(G.teams, G.dm, G.ctf);
        if (G.isHost) {
            if (button("Mode : " + label, px, py, pw, bh, { size: fs })) {
                const order = [0, 3, 2, 4, "ctf", "dm", "zones", "convoy"], cur = G.dm ? "dm" : G.ctf ? "ctf" : G.zones ? "zones" : G.convoy ? "convoy" : G.teams;
                if (!G.host.setTeams(order[(order.indexOf(cur) + 1) % order.length])) notify("Mode refusé : des joueurs occupent des sièges absents de ce mode.");
            }
        } else drawText(ctx, "Mode : " + label, px, py + bh * 0.64, fs, ThemeColors.sel_text);
        py += bp;
        // --- réglages de la partie (hôte : clic pour changer ; invité : lecture seule)
        if (G.isHost) {
            if (button("Sièges : " + G.cap, px, py, pw, bh, { size: fs })) {
                if (!G.host.setSeats(G.cap >= 8 ? 2 : G.cap + 1)) notify("Sièges refusés : un joueur occupe un siège qui serait supprimé.");
            }
        } else drawText(ctx, "Sièges : " + G.cap, px, py + bh * 0.64, fs, ThemeColors.sel_text);
        py += bp;
        if (G.isHost) {
            if (button("Nombre de bots : " + G.bots, px, py, pw, bh, { size: fs })) G.host.setBots((G.bots + 1) % (G.cap + 1));
        } else drawText(ctx, "Nombre de bots : " + G.bots, px, py + bh * 0.64, fs, ThemeColors.sel_text);
        py += bp;
        const lvl = Cfg.BOT_LEVELS[G.botLevel] || Cfg.BOT_LEVELS.normal;
        if (G.isHost) {
            if (button("Bots : " + lvl.label, px, py, pw, bh, { size: fs })) {
                const ids = Object.keys(Cfg.BOT_LEVELS);
                if (!G.host.setBotLevel(ids[(ids.indexOf(G.botLevel) + 1) % ids.length])) notify("Difficulté refusée.");
            }
        } else drawText(ctx, "Bots : " + lvl.label, px, py + bh * 0.64, fs, ThemeColors.sel_text);
        py += bp;
        const teamLabel = G.nTeams > 1 ? String(G.nTeams) : "aucune";
        if (G.isHost) {
            if (button("Équipes : " + teamLabel, px, py, pw, bh, { size: fs })) {
                if (!G.host.setTeamCount(G.nTeams >= 4 ? 1 : G.nTeams + 1)) notify("Nombre d'équipes refusé : pas assez de sièges.");
            }
        } else drawText(ctx, "Équipes : " + teamLabel, px, py + bh * 0.64, fs, ThemeColors.sel_text);
        py += bp;
        const maps = Cfg.MAPS, mapDef = maps.find((m) => m.id === G.map) || maps[0];
        if (G.isHost) {
            if (button("Carte : " + mapDef.name, px, py, pw, bh, { size: fs })) G.host.setMap(maps[(maps.indexOf(mapDef) + 1) % maps.length].id);
        } else drawText(ctx, "Carte : " + mapDef.name, px, py + bh * 0.64, fs, ThemeColors.sel_text);
        py += bh + (compact ? 4 : 16);
        if (!compact) {
            py = drawParagraph(ctx, mapDef.desc, px, py, pw, 11, ThemeColors.text) - 2;
            py += 8;
        }
        const seatRow = (i) => {
            const s = G.lobby[i];
            const text = s ? `${s.name} ${s.ready ? "✓" : "…"}` : "libre (bot)";
            fillRect(ctx, px, py + 3, 4, 14, seatColor(i));
            drawText(ctx, text, px + 12, py + 15, 14, s ? ThemeColors.sel_text : ThemeColors.text, s ? 1 : 0.6);
            py += 22;
        };
        if (teamsOn()) {
            for (let t = 0; t < teamCountOf(); t++) {
                drawText(ctx, "Équipe " + TEAM_NAMES[t], px, py + 11, 11, TEAM_TEXT[t]); py += 16;
                for (let i = 0; i < G.cap; i++) if (G.plan.team[i] === t) seatRow(i);
            }
        } else if (compact) { // petit écran : sièges sur deux colonnes
            const half = Math.ceil(G.cap / 2), y0 = py, cw = pw / 2;
            for (let i = 0; i < G.cap; i++) {
                const s = G.lobby[i], x = px + (i < half ? 0 : cw), yy = y0 + (i % half) * 16;
                fillRect(ctx, x, yy + 2, 3, 12, seatColor(i));
                drawText(ctx, s ? `${s.name} ${s.ready ? "✓" : "…"}` : "libre (bot)", x + 8, yy + 13, 11, s ? ThemeColors.sel_text : ThemeColors.text, s ? 1 : 0.6);
            }
            py = y0 + half * 16;
        } else for (let i = 0; i < G.cap; i++) seatRow(i);
        if (G.ctf && !compact) py = drawParagraph(ctx, `Capture du drapeau : prends le drapeau ennemi et ramène-le à ta base (${Cfg.CTF.toWin} captures). Les morts réapparaissent.`, px, py + 6, pw, 12, ThemeColors.text) - 6;
        if (G.zones && !compact) py = drawParagraph(ctx, `Capture de zones : tiens les bouées avec tes navires pour les capturer (jauge de capture), puis marque 1 point par seconde et par zone tenue. Première équipe à ${Cfg.ZONES.toWin} points, sinon le score à la fin du temps (${Math.round(Cfg.ZONES.time / 60)} min). Les morts réapparaissent.`, px, py + 6, pw, 12, ThemeColors.text) - 6;
        if (G.convoy && !compact) py = drawParagraph(ctx, `Convoi : escorte tes ${Cfg.CONVOY.waves} cargos jusqu'au bord opposé (${Cfg.CONVOY.toWin} arrivées) et coule ceux de l'adversaire. Un cargo arrivé ou coulé repart après ${Cfg.CONVOY.cargoRespawn} s. Les morts réapparaissent après ${Cfg.CONVOY.respawn} s.`, px, py + 6, pw, 12, ThemeColors.text) - 6;
        py += compact ? 2 : 6;
        if (G.isHost && G.online) {
            if (compact) {
                drawText(ctx, "Code : " + (G.code || (G.netError ? "—" : "...")), px, py + 16, 16, G.code ? [255, 215, 90] : ThemeColors.text);
                if (G.netError) py = drawParagraph(ctx, G.netError, px, py + 32, pw, 11, [255, 140, 120]) - 18;
                py += 24;
            } else {
                drawText(ctx, "Code de la salle", px, py + 14, 13, ThemeColors.text);
                drawText(ctx, G.code || (G.netError ? "—" : "..."), px, py + 46, 34, G.code ? [255, 215, 90] : ThemeColors.text);
                if (G.netError) py = drawParagraph(ctx, G.netError, px, py + 66, pw, 12, [255, 140, 120]) - 20;
                py += 60;
            }
        }
        py += compact ? 4 : 8;
        const ready = () => {
            G.sent = true;
            nameEdit.on = false; G.name = G.name.trim();
            try { localStorage.setItem("bn-name", G.name); } catch { /* stockage indisponible : tant pis */ }
            clientSend({ type: "setup", name: G.name, cls: G.cls, team: teamsOn() ? G.team : null });
        };
        const launch = () => {
            const problem = G.host.start();
            if (problem) notify(problem);
        };
        if (compact) { // petit écran : « Prêt » et « Lancer » côte à côte (gain de hauteur)
            const bw = (pw - 8) / 2;
            if (button(G.sent ? "En attente..." : "Prêt", px, py, bw, 34, { enabled: !G.sent, primary: true, size: 13 })) ready();
            if (G.isHost) {
                if (button("Lancer", px + bw + 8, py, bw, 34, { enabled: G.sent, primary: true, size: 13 })) launch();
            } else if (G.sent) drawText(ctx, "L'hôte lancera la partie.", px + bw + 8, py + 21, 11, ThemeColors.text);
            py += 42;
        } else {
            if (button(G.sent ? "En attente des autres..." : "Prêt", px, py, pw, 38, { enabled: !G.sent, primary: true })) ready();
            py += 46;
            if (G.isHost) {
                if (button("Lancer", px, py, pw, 38, { enabled: G.sent, primary: true })) launch();
            } else if (G.sent) drawText(ctx, "L'hôte lancera la partie.", px, py + 20, 13, ThemeColors.text);
        }
    }
}

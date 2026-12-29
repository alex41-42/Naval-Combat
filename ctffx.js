/**
 * ctffx.js — Capture du drapeau côté client : bases, drapeaux, score, flèches vers les objectifs.
 * Les données viennent du dernier instantané (V.ctf) et de l'init (V.init.bases).
 */
const CtfFx = (() => {
    const col = (t, a = 1) => `rgba(${TEAM_COLORS[t][0].join(",")},${a})`;

    function flag(ctx, x, y, t, bt, scale = 1) {
        ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
        ctx.strokeStyle = "#ddd"; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -46); ctx.stroke();
        const w = Math.sin(bt * 5) * 3;
        ctx.fillStyle = col(t); ctx.beginPath(); ctx.moveTo(0, -46); ctx.quadraticCurveTo(14, -52 + w, 30, -44); ctx.quadraticCurveTo(14, -36 - w, 0, -30); ctx.fill();
        ctx.restore();
    }

    function drawWorld(ctx, bt) {
        if (!V.init?.bases) return;
        V.init.bases.forEach((b, t) => { // bases : disque teinté, anneau de capture
            const p = 0.5 + 0.5 * Math.sin(bt * 2 + t);
            ctx.fillStyle = col(t, 0.10); ctx.strokeStyle = col(t, 0.55 + 0.2 * p); ctx.lineWidth = 3 / cam.zoom;
            ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, 6.3); ctx.fill(); ctx.stroke();
            ctx.setLineDash([10, 12]); ctx.beginPath(); ctx.arc(b.x, b.y, Cfg.CTF.capture, 0, 6.3); ctx.stroke(); ctx.setLineDash([]);
        });
        for (const f of V.ctf?.flags || []) {
            if (f.state === "carried") { // porté : petit fanion au-dessus du porteur
                flag(ctx, f.x, f.y - 6, f.team, bt, 1.1);
                continue;
            }
            if (f.state === "dropped") { ctx.strokeStyle = col(f.team, 0.8); ctx.lineWidth = 2 / cam.zoom; ctx.beginPath(); ctx.arc(f.x, f.y, Cfg.CTF.pick * (0.8 + 0.2 * Math.sin(bt * 6)), 0, 6.3); ctx.stroke(); }
            flag(ctx, f.x, f.y, f.team, bt, 1.4);
        }
    }

    /** Bandeau de score, état des drapeaux et flèches vers les objectifs hors écran. */
    function drawScreen(ctx, me) {
        const F = V.ctf;
        if (!F) return;
        const cx = SCREEN_WIDTH / 2, top = HUD.modeTop(), pw = Math.min(240, SCREEN_WIDTH - 24);
        drawPanel(cx - pw / 2, top, pw, 36, { alpha: 0.66, r: 10 });
        drawText(ctx, `${F.score[0]}`, cx - 70, top + 26, 26, TEAM_TEXT[0], 1, true);
        drawText(ctx, `${F.score[1]}`, cx + 70, top + 26, 26, TEAM_TEXT[1], 1, true);
        drawText(ctx, `première à ${Cfg.CTF.toWin}`, cx, top + 20, 12, ThemeColors.text, 1, true);
        const mine = V.board[V.seat]?.team ?? teamOf(V.seat);
        const st = (f) => (f.state === "home" ? "à la base" : f.state === "dropped" ? "au sol" : "volé");
        drawText(ctx, `Ton drapeau : ${st(F.flags[mine])}  ·  drapeau ennemi : ${st(F.flags[1 - mine])}`, cx, top + 54, 12, [255, 215, 90], 1, true);
        if (me.flag != null) drawText(ctx, "TU PORTES LE DRAPEAU : ramène-le à ta base !", cx, top + 74, 15, [255, 235, 120], 1, true);
        for (const f of F.flags) { // flèche vers chaque drapeau hors écran
            const p = worldToScreen(f.x, f.y);
            if (p.x > 24 && p.x < SCREEN_WIDTH - 24 && p.y > 24 && p.y < SCREEN_HEIGHT - 24) continue;
            const dx = p.x - SCREEN_WIDTH / 2, dy = p.y - SCREEN_HEIGHT / 2, k = Math.min((SCREEN_WIDTH / 2 - 40) / Math.abs(dx || 1e-6), (SCREEN_HEIGHT / 2 - 40) / Math.abs(dy || 1e-6));
            const ex = SCREEN_WIDTH / 2 + dx * k, ey = SCREEN_HEIGHT / 2 + dy * k, a = Math.atan2(dy, dx);
            ctx.fillStyle = col(f.team);
            ctx.beginPath(); ctx.moveTo(ex + Math.cos(a) * 13, ey + Math.sin(a) * 13); ctx.lineTo(ex + Math.cos(a + 2.5) * 11, ey + Math.sin(a + 2.5) * 11); ctx.lineTo(ex + Math.cos(a - 2.5) * 11, ey + Math.sin(a - 2.5) * 11); ctx.fill();
            drawText(ctx, `⚑ ${Math.round(Math.hypot(f.x - me.x, f.y - me.y))}u`, ex - Math.cos(a) * 16, ey - Math.sin(a) * 16 + 4, 11, TEAM_TEXT[f.team], 1, true);
        }
    }

    /** Carte du porte-avions : bases et drapeaux. */
    function drawMap(ctx, X, Y, k) {
        if (!V.init?.bases) return;
        V.init.bases.forEach((b, t) => { ctx.strokeStyle = col(t, 0.9); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(X(b.x), Y(b.y), b.r * k, 0, 6.3); ctx.stroke(); });
        for (const f of V.ctf?.flags || []) { ctx.fillStyle = col(f.team); ctx.fillRect(X(f.x) - 3, Y(f.y) - 3, 6, 6); }
    }

    return { drawWorld, drawScreen, drawMap };
})();

/**
 * ZonesFx — Capture de zones côté client : bouées et disques de zone dans le monde,
 * jauge de capture, bandeau de score, flèches vers les zones à prendre, minicarte.
 * Les données viennent du dernier instantané (V.zones) : { score, toWin, points:[{x,y,r,owner,cap,capTeam}] }.
 */
const ZonesFx = (() => {
    const colOf = (t, a = 1) => (t >= 0 ? `rgba(${TEAM_COLORS[t][0].join(",")},${a})` : `rgba(215,228,240,${a})`);

    /** Disques de zone, jauges de capture et bouées (coordonnées monde). */
    function drawWorld(ctx, bt) {
        const Z = V.zones;
        if (!Z) return;
        Z.points.forEach((p, i) => {
            const owner = p.owner ?? -1, pulse = 0.5 + 0.5 * Math.sin(bt * 2 + i);
            ctx.fillStyle = colOf(owner, owner >= 0 ? 0.13 + 0.04 * pulse : 0.06);
            ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.3); ctx.fill();
            ctx.strokeStyle = colOf(owner, owner >= 0 ? 0.8 : 0.45 + 0.2 * pulse);
            ctx.lineWidth = 3 / cam.zoom;
            ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.3); ctx.stroke();
            ctx.setLineDash([10, 14]); ctx.strokeStyle = colOf(owner, 0.4);
            ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 0.62, 0, 6.3); ctx.stroke(); ctx.setLineDash([]);
            if (p.cap > 0 && p.capTeam >= 0) { // jauge de capture : arc qui se remplit autour de la bouée
                ctx.strokeStyle = colOf(p.capTeam, 0.95); ctx.lineWidth = 7 / cam.zoom;
                ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 0.86, -Math.PI / 2, -Math.PI / 2 + p.cap * 6.2832); ctx.stroke();
            }
            // bouée : flotteur blanc cerclé de la couleur du tenant, mât et fanion
            ctx.fillStyle = "#f2f4f6"; ctx.beginPath(); ctx.arc(p.x, p.y, 12, 0, 6.3); ctx.fill();
            ctx.fillStyle = colOf(owner, owner >= 0 ? 1 : 0.75); ctx.beginPath(); ctx.arc(p.x, p.y, 7, 0, 6.3); ctx.fill();
            ctx.strokeStyle = "#e6e6e6"; ctx.lineWidth = 3 / cam.zoom; ctx.beginPath(); ctx.moveTo(p.x, p.y - 10); ctx.lineTo(p.x, p.y - 36); ctx.stroke();
            const w = Math.sin(bt * 5 + i) * 3;
            ctx.fillStyle = colOf(owner, 0.95); ctx.beginPath(); ctx.moveTo(p.x, p.y - 36); ctx.quadraticCurveTo(p.x + 14, p.y - 42 + w, p.x + 28, p.y - 34); ctx.quadraticCurveTo(p.x + 14, p.y - 27 - w, p.x, p.y - 22); ctx.fill();
            drawText(ctx, owner >= 0 ? `ZONE ${i + 1}` : `ZONE ${i + 1} · libre`, p.x, p.y + p.r - 12, 13 / Math.max(0.5, cam.zoom), owner >= 0 ? TEAM_TEXT[owner] : [225, 232, 240], 0.9, true);
        });
    }

    /** Bandeau de score et flèches vers les zones à prendre hors écran. */
    function drawScreen(ctx, me) {
        const Z = V.zones;
        if (!Z) return;
        const cx = SCREEN_WIDTH / 2, top = HUD.modeTop(), pw = Math.min(280, SCREEN_WIDTH - 24);
        drawPanel(cx - pw / 2, top, pw, 42, { alpha: 0.66, r: 10 });
        drawText(ctx, `${Z.score[0]}`, cx - 95, top + 32, 26, TEAM_TEXT[0], 1, true);
        drawText(ctx, `${Z.score[1]}`, cx + 95, top + 32, 26, TEAM_TEXT[1], 1, true);
        drawText(ctx, "zones", cx, top + 15, 11, ThemeColors.text, 0.8, true);
        drawText(ctx, `première à ${Z.toWin}`, cx, top + 33, 12, ThemeColors.text, 1, true);
        const mine = V.board[V.seat]?.team ?? teamOf(V.seat);
        const held = Z.points.filter((p) => p.owner === mine).length;
        drawText(ctx, `Zones tenues : ${held}/${Z.points.length} · +${Cfg.ZONES.rate} pt/s par zone`, cx, top + 60, 12, [255, 215, 90], 1, true);
        Z.points.forEach((p, i) => { // flèche vers chaque zone non tenue hors écran
            if (p.owner === mine || !me) return;
            const q = worldToScreen(p.x, p.y);
            if (q.x > 24 && q.x < SCREEN_WIDTH - 24 && q.y > 24 && q.y < SCREEN_HEIGHT - 24) return;
            const dx = q.x - SCREEN_WIDTH / 2, dy = q.y - SCREEN_HEIGHT / 2, k = Math.min((SCREEN_WIDTH / 2 - 40) / Math.abs(dx || 1e-6), (SCREEN_HEIGHT / 2 - 40) / Math.abs(dy || 1e-6));
            const ex = SCREEN_WIDTH / 2 + dx * k, ey = SCREEN_HEIGHT / 2 + dy * k, a = Math.atan2(dy, dx), c = p.owner >= 0 ? TEAM_COLORS[p.owner][0] : [215, 228, 240];
            ctx.fillStyle = `rgb(${c.join(",")})`;
            ctx.beginPath(); ctx.moveTo(ex + Math.cos(a) * 13, ey + Math.sin(a) * 13); ctx.lineTo(ex + Math.cos(a + 2.5) * 11, ey + Math.sin(a + 2.5) * 11); ctx.lineTo(ex + Math.cos(a - 2.5) * 11, ey + Math.sin(a - 2.5) * 11); ctx.fill();
            drawText(ctx, `Z${i + 1} ${Math.round(Math.hypot(p.x - me.x, p.y - me.y))}u`, ex - Math.cos(a) * 16, ey - Math.sin(a) * 16 + 4, 11, p.owner >= 0 ? TEAM_TEXT[p.owner] : [225, 232, 240], 1, true);
        });
    }

    /** Minicarte du porte-avions : zones colorées selon leur tenant. */
    function drawMap(ctx, X, Y, k) {
        const Z = V.zones;
        if (!Z) return;
        Z.points.forEach((p) => {
            const c = p.owner >= 0 ? TEAM_COLORS[p.owner][0] : [215, 228, 240];
            ctx.fillStyle = `rgba(${c.join(",")},0.22)`; ctx.strokeStyle = `rgba(${c.join(",")},0.9)`; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), Math.max(3, p.r * k), 0, 6.3); ctx.fill(); ctx.stroke();
        });
    }

    return { drawWorld, drawScreen, drawMap };
})();

/**
 * ConvoyFx — Mode Convoi côté client : routes, cargos (coque + barre de vie + nom), bandeau de score
 * (cargos arrivés et en vie, prochaine arrivée), flèches vers son convoi hors écran, minicarte.
 * Les données viennent du dernier instantané : V.convoy = { score, toWin, alive, eta } et V.cargos = [...] .
 */
const ConvoyFx = (() => {
    const teamCol = (t, a = 1) => `rgba(${(TEAM_COLORS[t] || TEAM_COLORS[0])[0].join(",")},${a})`;
    const shipLabel = (c) => `Cargo ${TEAM_NAMES[c.team] ?? "?"} ${c.idx + 1}`;

    /** Routes (voies droites), bandes d'arrivée et cargos dans le monde. */
    function drawWorld(ctx, bt) {
        if (!V.convoy) return;
        const A = Cfg.CONVOY;
        ctx.lineWidth = 2 / cam.zoom; ctx.setLineDash([18 / cam.zoom, 16 / cam.zoom]);
        for (const f of A.lanes) {
            const x = WORLD * f;
            ctx.strokeStyle = "rgba(160,200,230,0.20)";
            ctx.beginPath(); ctx.moveTo(x, A.startY); ctx.lineTo(x, WORLD - A.arriveY); ctx.stroke();
        }
        ctx.setLineDash([14 / cam.zoom, 12 / cam.zoom]); ctx.lineWidth = 6 / cam.zoom;
        for (const t of [0, 1]) { // ligne d'arrivée de chaque équipe (bord opposé à son départ)
            const y = t === 0 ? WORLD - A.arriveY : A.arriveY;
            ctx.strokeStyle = teamCol(t, 0.3);
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(WORLD, y); ctx.stroke();
        }
        ctx.setLineDash([]);
        for (const c of V.cargos || []) {
            if (!c.alive) continue;
            Sprites.draw(ctx, "cargo", TEAM_COLORS[c.team][0], { x: c.x, y: c.y, h: c.h, tur: [0], depth: 0 });
        }
    }

    /** Bandeau de score, prochaine arrivée, barres de vie au-dessus des cargos et flèches vers son convoi. */
    function drawScreen(ctx, me) {
        const F = V.convoy;
        if (!F) return;
        const cx = SCREEN_WIDTH / 2, top = HUD.modeTop(), pw = Math.min(380, SCREEN_WIDTH - 24);
        drawPanel(cx - pw / 2, top, pw, 64, { alpha: 0.66, r: 10 });
        drawText(ctx, `${F.score[0]}`, cx - 160, top + 36, 28, TEAM_TEXT[0], 1, true);
        drawText(ctx, `${F.score[1]}`, cx + 160, top + 36, 28, TEAM_TEXT[1], 1, true);
        drawText(ctx, "CONVOI", cx, top + 16, 11, ThemeColors.text, 0.8, true);
        drawText(ctx, `premier à ${F.toWin} cargos`, cx, top + 32, 12, ThemeColors.text, 1, true);
        drawText(ctx, `en vie : ${F.alive[0]} bleus · ${F.alive[1]} rouges`, cx, top + 54, 11, [255, 215, 90], 1, true);
        const fmt = (s) => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
        drawText(ctx, `Prochaine arrivée : bleus ${fmt(F.eta[0])} · rouges ${fmt(F.eta[1])}`, cx, top + 82, 12, [255, 215, 90], 1, true);
        const mine = V.board[V.seat]?.team ?? teamOf(V.seat);
        for (const c of V.cargos || []) { // au-dessus des cargos : nom, équipe et barre de vie
            if (!c.alive) continue;
            const p = worldToScreen(c.x, c.y);
            if (p.x > -120 && p.x < SCREEN_WIDTH + 120 && p.y > -80 && p.y < SCREEN_HEIGHT + 80) {
                const off = (Cfg.CONVOY.cargo.length * 0.45) * cam.zoom + 18;
                drawText(ctx, (c.team === mine ? "♦ " : "") + shipLabel(c), p.x, p.y - off, 12, TEAM_TEXT[c.team], 1, true);
                fillRect(ctx, p.x - 34, p.y - off + 5, 68, 6, [0, 0, 0], 0.65);
                fillRect(ctx, p.x - 34, p.y - off + 5, 68 * U.clamp(c.hp / c.max, 0, 1), 6, c.team === mine ? [90, 200, 120] : [220, 90, 80]);
                continue;
            }
            if (c.team !== mine) continue; // flèche vers son propre convoi hors écran
            const dx = p.x - cx, dy = p.y - SCREEN_HEIGHT / 2, k = Math.min((SCREEN_WIDTH / 2 - 40) / Math.abs(dx || 1e-6), (SCREEN_HEIGHT / 2 - 40) / Math.abs(dy || 1e-6));
            const ex = cx + dx * k, ey = SCREEN_HEIGHT / 2 + dy * k, a = Math.atan2(dy, dx);
            ctx.fillStyle = teamCol(c.team);
            ctx.beginPath(); ctx.moveTo(ex + Math.cos(a) * 13, ey + Math.sin(a) * 13); ctx.lineTo(ex + Math.cos(a + 2.5) * 11, ey + Math.sin(a + 2.5) * 11); ctx.lineTo(ex + Math.cos(a - 2.5) * 11, ey + Math.sin(a - 2.5) * 11); ctx.fill();
            drawText(ctx, `${shipLabel(c)} ${Math.round(Math.hypot(c.x - me.x, c.y - me.y))}u`, ex - Math.cos(a) * 16, ey - Math.sin(a) * 16 + 4, 11, TEAM_TEXT[c.team], 1, true);
        }
    }

    /** Minicarte du porte-avions : routes et cargos (carrés colorés par équipe). */
    function drawMap(ctx, X, Y, k) {
        if (!V.convoy) return;
        const A = Cfg.CONVOY;
        ctx.strokeStyle = "rgba(160,200,230,0.35)"; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
        for (const f of A.lanes) { ctx.beginPath(); ctx.moveTo(X(WORLD * f), Y(A.startY)); ctx.lineTo(X(WORLD * f), Y(WORLD - A.arriveY)); ctx.stroke(); }
        ctx.setLineDash([]);
        for (const c of V.cargos || []) {
            if (!c.alive) continue;
            ctx.fillStyle = teamCol(c.team); ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.2;
            ctx.fillRect(X(c.x) - 4, Y(c.y) - 4, 8, 8); ctx.strokeRect(X(c.x) - 4, Y(c.y) - 4, 8, 8);
        }
    }

    return { drawWorld, drawScreen, drawMap };
})();

/**
 * hud.js — Interface de combat (coordonnées écran), organisation v7 avec le style v8 :
 *   • en haut à gauche : classement (nom, coque, victimes, ★, ⚑) et objectif du mode dessous ;
 *   • en haut au centre : chrono et nom du mode ;
 *   • en haut à droite : fil des événements (coulés, captures, cargos...) ;
 *   • en bas à gauche : radar circulaire, journal du chat juste au-dessus ;
 *   • en bas au centre : une colonne centrée de même largeur (coque + PV, barres des tourelles,
 *     vitesse en nœuds, gaz et barre, cartes d'armes, cartes d'équipements juste au-dessus,
 *     jauge de profondeur à gauche pour le sous-marin) ;
 *   • en bas à droite : mini-carte du porte-avions (clic = frappe), bouton Menu au-dessus.
 * Radar : nord en haut, portée = celle de la classe. Le balayage tourne à la même vitesse que celui
 * de l'hôte (V.radar.a). Un écho apparaît quand le balayage passe sur la cible, puis s'estompe jusqu'au
 * tour suivant (CONTACT_LIFE) : verrouillage 1 : point jaune « ? », 2 : classe + vecteur vitesse, 3 : fiable.
 */
const HUD = (() => {
    const blocks = []; // rectangles d'interface de l'image en cours
    let prev = [];     // ... et de l'image précédente : les commandes sont lues AVANT le dessin du HUD
    const block = (x, y, w, h) => blocks.push({ x, y, w, h });
    const overUI = (x, y) => prev.some((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
    const col = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

    function bar(x, y, w, h, frac, color, back = "rgba(0,0,0,0.5)") {
        ctx.fillStyle = back; ctx.fillRect(x, y, w, h);
        ctx.fillStyle = color; ctx.fillRect(x, y, Math.max(0, w * U.clamp(frac, 0, 1)), h);
        ctx.strokeStyle = "rgba(255,255,255,0.22)"; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    }
    /** Taille de police qui fait tenir `label` (police à chasse fixe) dans `w` pixels. */
    const fitSize = (label, w, max = 12, min = 8) => Math.max(min, Math.min(max, Math.floor((w - 8) / (label.length * 0.6))));
    /** Texte tronqué avec « … » pour tenir dans `w` pixels (police courante). */
    const clipText = (text, w) => {
        if (ctx.measureText(text).width <= w) return text;
        let out = text;
        while (out.length > 1 && ctx.measureText(out + "…").width > w) out = out.slice(0, -1);
        return out + "…";
    };
    /** Objectif du mode courant, ou null si le mode n'en affiche pas. */
    const goalText = () => (dmOn() ? `Objectif : ${Cfg.DM_KILLS} victimes` : zonesOn() ? `Objectif : ${Cfg.ZONES.toWin} points` : ctfOn() ? `Objectif : ${Cfg.CTF.toWin} captures` : convoyOn() ? `Objectif : ${Cfg.CONVOY.toWin} cargos arrivés` : null);

    // ------------------------------------------------------------ disposition
    /** Rectangles de toutes les zones de l'interface, adaptés à la taille de la fenêtre. */
    function layout(me) {
        const W = SCREEN_WIDTH, H = SCREEN_HEIGHT;
        const R = Math.round(Math.max(40, Math.min(105, H * 0.14, W * 0.09)));
        const radar = { R, cx: 14 + R, cy: H - 30 - R };
        const radarTop = radar.cy - R - 6; // haut du panneau du radar
        const timerW = Math.round(U.clamp(W * 0.22, 110, 210));
        const timer = { x: Math.round((W - timerW) / 2), y: 8, w: timerW, h: 44 };
        const rowH = 20, boardW = Math.round(U.clamp(W * 0.19, 156, 224));
        const boardH = 28 + (V.board || []).length * rowH + (goalText() ? 22 : 0);
        const stacked = 12 + boardW + 8 > timer.x; // fenêtre très étroite : classement sous le chrono
        const board = { x: 12, y: stacked ? timer.y + timer.h + 8 : 12, w: boardW, rowH };
        const modeTop = stacked ? board.y + boardH + 8 : timer.y + timer.h + 8;
        const feedY = stacked ? 16 : 12;
        const feedMaxW = Math.max(80, W - 14 - Math.max(12 + boardW + 12, timer.x + timer.w + 10));
        const mapS = Math.round(Math.min(170, H * 0.26, W * 0.16));
        const map = { x: W - mapS - 14, y: H - mapS - 14, s: mapS };
        const carrier = Boolean(me && me.cfg && me.cfg.carrier);
        const menu = { x: W - 100, y: carrier ? map.y - 40 : H - 42, w: 88, h: 30 };
        // colonne du bas : limitée par le radar à gauche et la mini-carte à droite
        const hasDep = Boolean(me && me.cfg && me.cfg.deploy.some((c) => c > 0));
        const cardH = 58, eqH = 34, gap = 6, statH = 82;
        const yW = H - 12 - cardH;
        const yE = hasDep ? yW - gap - eqH : yW - gap;
        const yStat = yE - gap - statH;
        const left = 14 + 2 * R + 22;
        const right = carrier ? mapS + 22 : 22;
        const m = Math.max(left, right);
        const colW = Math.round(Math.max(200, Math.min(600, W - 2 * m)));
        const column = { x: Math.round((W - colW) / 2), w: colW };
        return { R, radar, radarTop, stacked, timer, board, boardH, modeTop, feedY, feedMaxW, map, menu, carrier, hasDep, cardH, eqH, statH, yW, yE, yStat, column };
    }
    /** Ordonnée du haut des bandeaux de mode (score, équipes...) : sous le chrono. */
    const modeTop = () => layout(V.me).modeTop;
    /** Ordonnée du bouton Menu (bas à droite, au-dessus de la mini-carte pour le porte-avions). */
    const menuButtonY = (me) => layout(me || V.me).menu.y;

    // ------------------------------------------------------- zone libre (caméra)
    /**
     * Plus grand rectangle de l'écran qui ne recouvre aucun panneau du HUD (chrono + bandeau de mode,
     * classement, événements, radar + chat, colonne du bas + jauge de profondeur, mini-carte, Menu).
     * Parmi les grands rectangles libres, on garde celui dont le centre est le plus proche du centre
     * de l'écran (une pénalité douce évite de choisir une bande coincée dans un coin).
     */
    function freeRect(me) {
        const m = me || V.me;
        const W = SCREEN_WIDTH, H = SCREEN_HEIGHT;
        if (!m || !m.cfg) return { x: 0, y: 0, w: W, h: H };
        const L = layout(m), pad = 8, obs = [];
        const add = (x, y, w, h) => obs.push({ x: x - pad, y: y - pad, w: w + 2 * pad, h: h + 2 * pad });
        add(L.timer.x, L.timer.y, L.timer.w, L.timer.h);
        add(L.board.x, L.board.y, L.board.w, L.boardH);
        const mb = convoyOn() ? [380, 86] : zonesOn() ? [280, 64] : ctfOn() ? [240, 78] : null;
        if (mb) { const pw = Math.min(mb[0], W - 24); add(W / 2 - pw / 2, L.modeTop, pw, mb[1]); }
        add(L.radar.cx - L.R - 6, L.radar.cy - L.R - 6, L.R * 2 + 12, L.R * 2 + 30);
        const chat = Chat.entries();
        if (chat.length) {
            const n = chat.length, lineH = 16, yBot = L.radarTop - 14;
            add(8, yBot - (n - 1) * lineH - 14, Math.min(300, L.column.x - 36) + 16, (n - 1) * lineH + 20);
        }
        const depX = m.cfg.canDive ? 28 : 0, depY = m.cfg.canDive ? 10 : 0;
        add(L.column.x - depX, L.yStat - depY, L.column.w + depX, H - L.yStat + depY);
        if (L.carrier) add(L.map.x - 4, L.map.y - 4, L.map.s + 8, L.map.s + 8);
        add(Math.min(L.menu.x, W - 146), L.menu.y - 20, Math.max(L.menu.w, 132), L.menu.h + 20);
        const feed = (V.feed || []).filter((f) => performance.now() / 1000 - f.at < 8);
        if (feed.length) add(W - 14 - L.feedMaxW, L.feedY, L.feedMaxW, 12 + feed.length * 18);
        const rs = obs.map((o) => {
            const x0 = Math.max(0, o.x), y0 = Math.max(0, o.y), x1 = Math.min(W, o.x + o.w), y1 = Math.min(H, o.y + o.h);
            return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
        }).filter(Boolean);
        const xsSet = new Set([0, W]);
        for (const o of rs) { xsSet.add(o.x0); xsSet.add(o.x1); }
        const xs = [...xsSet].sort((a, b) => a - b);
        const sig = Math.min(W, H) * 0.25;
        const fitMin = (m.cfg.length || 100) * cam.zoom + 16; // place minimale pour que le navire tienne dans la zone libre
        let best = null;
        const tryRect = (x, y, w, h) => {
            if (w <= 0 || h <= 0) return;
            const cx = x + w / 2, cy = y + h / 2;
            const d2 = (cx - W / 2) ** 2 + (cy - H / 2) ** 2;
            const fit = Math.min(1, Math.min(w, h) / fitMin) ** 2;
            const score = w * h * Math.exp(-d2 / (2 * sig * sig)) * fit;
            if (!best || score > best.score) best = { x, y, w, h, score };
        };
        for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) {
            const x0 = xs[i], x1 = xs[j], x1x = x0 + 0.01, x1y = x1 - 0.01;
            const cuts = rs.filter((o) => o.x1 > x1x && o.x0 < x1y).map((o) => [o.y0, o.y1]).sort((a, b) => a[0] - b[0]);
            let y = 0;
            for (const [a, b] of cuts) {
                if (a > y + 0.01) tryRect(x0, y, x1 - x0, Math.min(a, H) - y);
                y = Math.max(y, b);
            }
            if (y < H - 0.01) tryRect(x0, y, x1 - x0, H - y);
        }
        return best || { x: 0, y: 0, w: W, h: H };
    }

    /** Point de l'écran où poser le navire : centre de la zone libre, décalage réduit si elle est trop petite. */
    function camAnchor(me) {
        const m = me || V.me;
        const W = SCREEN_WIDTH, H = SCREEN_HEIGHT;
        const f = freeRect(m);
        const shipR = ((m && m.cfg && m.cfg.length) || 100) * 0.5 * cam.zoom;
        const k = U.clamp(Math.min(f.w, f.h) / Math.max(1, 2 * shipR + 16), 0, 1);
        let dx = U.clamp((f.x + f.w / 2 - W / 2) * k, -W * 0.18, W * 0.18);
        let dy = U.clamp((f.y + f.h / 2 - H / 2) * k, -H * 0.18, H * 0.18);
        const ix = Math.min(shipR + 4, f.w / 2), iy = Math.min(shipR + 4, f.h / 2);
        return {
            x: U.clamp(W / 2 + dx, f.x + ix, f.x + f.w - ix),
            y: U.clamp(H / 2 + dy, f.y + iy, f.y + f.h - iy),
        };
    }

    // ------------------------------------------------------------------ radar
    function radar(me, ships = []) {
        const L0 = layout(me);
        const R = L0.R, cx = L0.radar.cx, cy = L0.radar.cy;
        const diving = me.depth > Cfg.HIDDEN_DEPTH;
        const range = diving ? me.cfg.sonar : me.cfg.radar, k = R / range; // plongé : radar coupé, il ne reste que le sonar
        drawPanel(cx - R - 6, cy - R - 6, R * 2 + 12, R * 2 + 30, { alpha: 0.5, r: 12, border: [80, 150, 120] });
        block(cx - R, cy - R, R * 2, R * 2);
        ctx.save();
        ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.3); ctx.clip();
        ctx.fillStyle = "rgba(4,24,16,0.82)"; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
        // relief connu : les îles se lisent comme des taches vertes, les écueils comme des points gris
        for (const isl of V.world.islands) {
            const dx = (isl.x - me.x) * k, dy = (isl.y - me.y) * k;
            if (Math.hypot(dx, dy) < R + isl.r * k) {
                ctx.fillStyle = isl.reef ? "rgba(175,180,185,0.7)" : "rgba(70,170,90,0.55)";
                ctx.beginPath(); ctx.arc(cx + dx, cy + dy, isl.reef ? Math.max(1.4, isl.r * k) : isl.r * k, 0, 6.3); ctx.fill();
            }
        }
        // phares : point jaune sur les îles et les écueils qui en portent un
        for (const isl of V.world.islands) {
            if (!isl.light) continue;
            const dx = (isl.x - me.x) * k, dy = (isl.y - me.y) * k;
            if (Math.hypot(dx, dy) > R) continue;
            ctx.fillStyle = "rgba(255,225,120,0.95)";
            ctx.beginPath(); ctx.arc(cx + dx, cy + dy, 2, 0, 6.3); ctx.fill();
        }
        // limites de la carte
        ctx.strokeStyle = "rgba(255,90,70,0.6)"; ctx.lineWidth = 1.5;
        ctx.strokeRect(cx + (0 - me.x) * k, cy + (0 - me.y) * k, WORLD * k, WORLD * k);
        // anneaux et réticule
        ctx.strokeStyle = "rgba(90,230,130,0.28)"; ctx.lineWidth = 1;
        for (const f of [1 / 3, 2 / 3]) { ctx.beginPath(); ctx.arc(cx, cy, R * f, 0, 6.3); ctx.stroke(); }
        ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
        // portée des canons
        const gun = me.cfg.range * k;
        if (gun < R && !diving) { ctx.strokeStyle = "rgba(255,200,90,0.35)"; ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.arc(cx, cy, gun, 0, 6.3); ctx.stroke(); ctx.setLineDash([]); }
        // balayage : secteur dégradé qui traîne derrière la ligne
        const a = V.radar.a;
        for (let i = 0; i < 36; i++) {
            const a0 = a - ((i + 1) / 36) * 1.1, a1 = a - (i / 36) * 1.1;
            ctx.fillStyle = `rgba(90,255,140,${0.26 * (1 - i / 36)})`;
            ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, a0, a1 + 0.01); ctx.closePath(); ctx.fill();
        }
        ctx.strokeStyle = "rgba(150,255,180,0.95)"; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); ctx.stroke();
        // drapeaux (au sol, à la base ou portés) : toujours sur le radar, collés au bord s'ils sont hors portée
        for (const f of V.ctf?.flags || []) {
            let dx = (f.x - me.x) * k, dy = (f.y - me.y) * k; const m = Math.hypot(dx, dy), lim = R - 7;
            if (m > lim) { dx *= lim / m; dy *= lim / m; }
            const c = TEAM_COLORS[f.team][0].join(",");
            ctx.fillStyle = `rgb(${c})`; ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(cx + dx - 4, cy + dy + 6); ctx.lineTo(cx + dx - 4, cy + dy - 6); ctx.lineTo(cx + dx + 6, cy + dy - 3); ctx.lineTo(cx + dx - 4, cy + dy); ctx.closePath(); ctx.fill();
            if (f.state === "carried") { ctx.beginPath(); ctx.arc(cx + dx, cy + dy, 9 + 2 * Math.sin(performance.now() / 150), 0, 6.3); ctx.stroke(); }
        }
        // zones de capture : pastilles colorées selon l'équipe qui les tient (collées au bord si hors portée)
        for (const z of V.zones?.points || []) {
            let dx = (z.x - me.x) * k, dy = (z.y - me.y) * k; const m = Math.hypot(dx, dy), lim = R - 8;
            if (m > lim) { dx *= lim / m; dy *= lim / m; }
            const c = (z.owner >= 0 ? TEAM_COLORS[z.owner][0] : [215, 228, 240]).join(",");
            ctx.fillStyle = `rgba(${c},0.35)`; ctx.strokeStyle = `rgb(${c})`; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.arc(cx + dx, cy + dy, 6, 0, 6.3); ctx.fill(); ctx.stroke();
            ctx.fillStyle = `rgb(${c})`; ctx.beginPath(); ctx.arc(cx + dx, cy + dy, 2.2, 0, 6.3); ctx.fill();
        }
        // cargos (mode Convoi) : carrés colorés par équipe, collés au bord s'ils sont hors portée
        for (const c of V.cargos || []) {
            if (!c.alive) continue;
            let dx = (c.x - me.x) * k, dy = (c.y - me.y) * k; const m = Math.hypot(dx, dy), lim = R - 8;
            if (m > lim) { dx *= lim / m; dy *= lim / m; }
            const tc = (TEAM_COLORS[c.team] || TEAM_COLORS[0])[0].join(",");
            ctx.fillStyle = `rgb(${tc})`; ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.2;
            ctx.fillRect(cx + dx - 4, cy + dy - 4, 8, 8); ctx.strokeRect(cx + dx - 4, cy + dy - 4, 8, 8);
        }
        // échos
        for (const c of V.radar.contacts) {
            const fade = U.clamp(1 - c.age / Cfg.CONTACT_LIFE, 0.12, 1);
            const ex = cx + (c.x + (c.lock >= 2 ? c.vx * c.age : 0) - me.x) * k, ey = cy + (c.y + (c.lock >= 2 ? c.vy * c.age : 0) - me.y) * k;
            const color = c.lock === 1 ? [255, 235, 90] : c.lock === 2 ? [255, 160, 60] : [255, 70, 70];
            const pulse = c.age < 0.6 ? 1 + (0.6 - c.age) * 6 : 1;   // « bip » au moment du ping
            ctx.fillStyle = col(color, fade); ctx.beginPath(); ctx.arc(ex, ey, (c.lock === 1 ? 3 : 4) * pulse, 0, 6.3); ctx.fill();
            if (c.lock >= 2) {
                ctx.strokeStyle = col(color, fade); ctx.lineWidth = 1.5;
                ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(ex + c.vx * 2.2 * k * 10, ey + c.vy * 2.2 * k * 10); ctx.stroke();
            }
            if (c.lock === 1) { ctx.fillStyle = col(color, fade); ctx.font = "bold 10px courier"; ctx.fillText("?", ex + 5, ey - 4); }
            else if (c.cls) { ctx.fillStyle = col(color, fade); ctx.font = "bold 10px courier"; ctx.fillText(Cfg.CLASSES[c.cls].label.slice(0, 4), ex + 6, ey - 4); }
        }
        // navires vus à l'œil ou alliés : points pleins (alliés en cyan, ennemis en rouge)
        for (const s of ships) {
            if (s.self || !s.alive) continue;
            const ex = cx + (s.s.x - me.x) * k, ey = cy + (s.s.y - me.y) * k, ally = isAlly(s.id);
            ctx.fillStyle = ally ? "#5fe6ff" : "#ff5a4a"; ctx.globalAlpha = s.alpha;
            ctx.beginPath(); ctx.arc(ex, ey, ally ? 4 : 3.5, 0, 6.3); ctx.fill();
            if (ally) { ctx.strokeStyle = "#5fe6ff"; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(ex, ey, 7, 0, 6.3); ctx.stroke(); }
            ctx.globalAlpha = 1;
        }
        // mon navire et son cap
        ctx.fillStyle = "#fff"; ctx.beginPath();
        ctx.moveTo(cx + Math.cos(me.h) * 7, cy + Math.sin(me.h) * 7);
        ctx.lineTo(cx + Math.cos(me.h + 2.5) * 5, cy + Math.sin(me.h + 2.5) * 5);
        ctx.lineTo(cx + Math.cos(me.h - 2.5) * 5, cy + Math.sin(me.h - 2.5) * 5); ctx.fill();
        // zone visible à l'écran (décalée par l'ancrage de la caméra)
        const w = SCREEN_WIDTH / cam.zoom * k, h = SCREEN_HEIGHT / cam.zoom * k;
        const vx0 = cam.x - cam.ax / cam.zoom, vy0 = cam.y - cam.ay / cam.zoom;
        ctx.strokeStyle = "rgba(255,255,255,0.35)"; ctx.lineWidth = 1; ctx.strokeRect(cx + (vx0 - me.x) * k, cy + (vy0 - me.y) * k, w, h);
        ctx.restore();
        ctx.strokeStyle = "rgba(120,255,160,0.9)"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.3); ctx.stroke();
        ctx.fillStyle = "rgba(150,255,180,0.9)"; ctx.font = "bold 11px courier"; ctx.textAlign = "center";
        ctx.fillText("N", cx, cy - R + 13); ctx.fillText(`${diving ? "SONAR" : "RADAR"} ${Math.round(range)} u`, cx, cy + R + 16); ctx.textAlign = "left";
    }

    // ------------------------------------------- bas au centre : coque, tourelles, vitesse, gaz, barre
    /** Colonne du bas : coque (barre + PV), barres des tourelles, vitesse en nœuds, gaz et barre côte à côte. */
    function status(me) {
        const L = layout(me), x = L.column.x, w = L.column.w, y = L.yStat, h = L.statH;
        drawPanel(x, y, w, h, { alpha: 0.64, r: 12 });
        const hpF = me.hp / me.cfg.hp, hpCol = hpF > 0.5 ? "#4cc46a" : hpF > 0.25 ? "#e0b13a" : "#d9483b";
        drawText(ctx, "COQUE", x + 12, y + 15, 10, [160, 182, 212], 0.9);
        if (me.regen) { // réparation en cours : liseré vert pulsé + texte à droite
            ctx.strokeStyle = `rgba(120,255,160,${0.45 + 0.35 * Math.sin(performance.now() / 200)})`; ctx.lineWidth = 1.6;
            roundRectPath(ctx, x + 9, y + 17, w - 18, 20, 4); ctx.stroke();
            ctx.font = "10px courier";
            const t = me.regen === 2 ? "à l'abri · réparation rapide" : "réparation";
            drawText(ctx, t, x + w - 12 - ctx.measureText(t).width, y + 15, 10, [120, 255, 160], 0.95);
        }
        bar(x + 12, y + 21, w - 24, 16, hpF, hpCol);
        drawText(ctx, `${Math.max(0, Math.round(me.hp))} / ${me.cfg.hp}`, x + w / 2, y + 34, 11, [255, 255, 255], 1, true);
        // canons : une barre par tourelle (pleine = prête)
        const n = me.cfg.turrets.length, bw = (w - 24 - (n - 1) * 4) / n;
        for (let i = 0; i < n; i++) bar(x + 12 + i * (bw + 4), y + 40, bw, 6, 1 - me.rel[i] / me.cfg.reload, me.rel[i] <= 0 ? "#ffd75a" : "#a77f2b");
        // vitesse en nœuds (1 u/s = 1,944 nd)
        const fwd = me.vx * Math.cos(me.h) + me.vy * Math.sin(me.h);
        const ns = `${Math.round(Math.abs(fwd) * KNOTS)} nds`;
        drawText(ctx, ns, x + 12, y + 70, w < 230 ? 14 : 17, ThemeColors.title);
        if (fwd < -1) { ctx.font = "10px courier"; drawText(ctx, "(arrière)", x + 18 + ctx.measureText(ns).width, y + 70, 10, [255, 170, 120], 0.95); }
        // gaz (manette −30 %..100 %) et barre, côte à côte à droite
        const gx = x + Math.round(w * 0.44), gr = x + w - 12, gw = (gr - gx - 12) / 2, by = y + 64;
        if (gw >= 16) {
            drawText(ctx, "gaz", gx, y + 58, 9, [160, 182, 212], 0.9);
            fillRect(ctx, gx, by, gw, 7, [0, 0, 0], 0.5);
            const zero = gx + gw * (0.3 / 1.3);
            ctx.fillStyle = me.thr >= 0 ? "#5b9cff" : "#ff8a5b";
            ctx.fillRect(me.thr >= 0 ? zero : zero + gw * (me.thr / 1.3), by, Math.abs(gw * (me.thr / 1.3)), 7);
            ctx.fillStyle = "#fff"; ctx.fillRect(zero - 1, by - 2, 2, 11);
            ctx.strokeStyle = "rgba(255,255,255,0.22)"; ctx.lineWidth = 1; ctx.strokeRect(gx + 0.5, by + 0.5, gw - 1, 6);
            const bx = gx + gw + 12;
            drawText(ctx, "barre", bx, y + 58, 9, [160, 182, 212], 0.9);
            fillRect(ctx, bx, by, gw, 7, [0, 0, 0], 0.5);
            fillRect(ctx, bx + gw / 2 - 1, by - 2, 2, 11, [190, 205, 230], 0.7);
            ctx.fillStyle = "#e8eef8"; ctx.fillRect(bx + gw / 2 + me.rud * gw / 2 - 2, by - 2, 4, 11);
            ctx.strokeStyle = "rgba(255,255,255,0.22)"; ctx.lineWidth = 1; ctx.strokeRect(bx + 0.5, by + 0.5, gw - 1, 6);
        }
        block(x, y, w, h);
    }

    // ------------------------------------------- haut au centre : chrono et mode
    /** Chrono et nom du mode, en haut au centre. */
    function clock() {
        const L = layout(V.me), r = L.timer;
        drawPanel(r.x, r.y, r.w, r.h, { alpha: 0.64, r: 12 });
        const name = dmOn() ? "Deathmatch" : ctfOn() ? "Capture du drapeau" : zonesOn() ? "Capture de zones" : convoyOn() ? "Convoi" : teamsOn() ? modeLabel() : "Chacun pour soi";
        drawText(ctx, name, r.x + r.w / 2, r.y + 17, fitSize(name, r.w - 14, 12), [165, 205, 245], 1, true);
        const left = Math.max(0, V.timeLeft), mm = Math.floor(left / 60), ss = String(left % 60).padStart(2, "0");
        drawText(ctx, `${mm}:${ss}`, r.x + r.w / 2, r.y + r.h - 8, 20, ThemeColors.title, 1, true);
        block(r.x, r.y, r.w, r.h);
    }

    // ------------------------------------------- bas au centre : armes et équipements
    /** Armes de la classe dans l'ordre des touches 1, 2, 3, 4 : 0 canons, 1 missiles (frappe pour le porte-avions), 2 torpilles, 3 téléguidé. */
    const slotIds = (cfg) => (cfg.carrier ? [0, 1, 3, 4] : cfg.guided > 0 ? [0, 1, 2, 3, 4] : [0, 1, 2, 4]);

    /** Carte cliquable (arme ou équipement) : touche, nom, valeur (munitions ou recharge), jauge de prêt. */
    function card(x, y, w, h, o) {
        const hover = o.enabled && mouseX >= x && mouseX <= x + w && mouseY >= y && mouseY <= y + h;
        const dy = hover && mouseDown ? 2 : 0;
        const r = Math.min(10, h * 0.24);
        if (o.active || hover) {
            roundRectPath(ctx, x - 2, y - 2 + dy, w + 4, h + 4, r + 2);
            ctx.fillStyle = RGBtoHEX(o.active ? [96, 146, 255] : [84, 116, 180], 0.22); ctx.fill();
        }
        roundRectPath(ctx, x, y + dy, w, h, r);
        ctx.fillStyle = RGBtoHEX(o.active ? [34, 58, 112] : [18, 24, 38], o.enabled ? 0.86 : 0.62); ctx.fill();
        ctx.strokeStyle = RGBtoHEX(o.active ? [150, 200, 255] : hover ? ThemeColors.sel_text : [70, 86, 120], o.enabled ? 1 : 0.55);
        ctx.lineWidth = o.active ? 2 : 1; ctx.stroke();
        // touche : petite pastille en haut à gauche
        const kr = Math.min(14, h * 0.3);
        roundRectPath(ctx, x + 5, y + dy + 5, Math.max(16, 9 + o.key.length * 7), kr, 4);
        ctx.fillStyle = RGBtoHEX(o.active ? [255, 215, 90] : [60, 74, 104], 0.95); ctx.fill();
        drawText(ctx, o.key, x + 5 + Math.max(16, 9 + o.key.length * 7) / 2, y + dy + 5 + kr * 0.72, Math.min(10, kr * 0.75), o.active ? [20, 26, 40] : [225, 235, 250], 1, true);
        if (o.narrow && w < 70) { // carte d'équipement très étroite : valeur en haut à droite, nom centré dessous
            const vs = `${o.value}`;
            ctx.font = "9px courier";
            drawText(ctx, vs, x + w - 5 - ctx.measureText(vs).width, y + dy + 16, 9, o.enabled ? [255, 222, 130] : [190, 150, 110], 1);
            drawText(ctx, o.name, x + w / 2, y + dy + h - 6, fitSize(o.name, w - 4, 9, 7), o.enabled ? ThemeColors.title : [150, 160, 178], o.enabled ? 1 : 0.7, true);
        } else if (o.narrow) { // carte d'équipement : tout tient sur une ligne
            const fs = fitSize(o.name, w - 52, 11);
            drawText(ctx, o.name, x + 28, y + dy + h * 0.5 + 4, fs, o.enabled ? ThemeColors.title : [150, 160, 178], o.enabled ? 1 : 0.7);
            const vs = `${o.value}`;
            ctx.font = `${fs}px courier`;
            drawText(ctx, vs, x + w - 7 - ctx.measureText(vs).width, y + dy + h * 0.5 + 4, fs, o.enabled ? [255, 222, 130] : [190, 150, 110], 1);
        } else {
            const nm = fitSize(o.name, w - 10, 12);
            drawText(ctx, o.name, x + w / 2, y + dy + 26, nm, o.enabled ? ThemeColors.title : [160, 170, 188], o.enabled ? 1 : 0.7, true);
            const vs = fitSize(o.value, w - 10, 13);
            drawText(ctx, o.value, x + w / 2, y + dy + h - 16, vs, o.color, 1, true);
        }
        // jauge : prête (pleine) ou recharge en cours
        bar(x + 6, y + dy + h - 7, w - 12, 4, o.frac, o.fracCol, "rgba(0,0,0,0.55)");
        if (hover && click) { click = null; Sound.click(); return true; }
        return false;
    }

    function weapons(me) {
        const L = layout(me), colX = L.column.x, Wc = L.column.w;
        const ids = slotIds(me.cfg), n = ids.length, gap = 6;
        const cardH = L.cardH, eqH = L.eqH;
        const yW = L.yW;
        const defs = {
            0: { name: "Canons", value: me.cfg.carrier || me.depth <= Cfg.SHALLOW ? "∞" : "surface", ready: me.cfg.carrier || me.depth <= Cfg.SHALLOW, rel: Math.min(...me.rel) / me.cfg.reload, reload: me.cfg.reload },
            1: me.cfg.carrier ? { name: "Frappe", value: me.ammo[0], ready: me.ammo[0] > 0, rel: me.wrel[0] / Cfg.STRIKE.reload, reload: Cfg.STRIKE.reload }
                : { name: "Missiles", value: me.ammo[0], ready: me.depth <= Cfg.SHALLOW && me.ammo[0] > 0, rel: me.wrel[0] / Cfg.MISSILE.reload, reload: Cfg.MISSILE.reload },
            2: { name: "Torpilles", value: me.ammo[1], ready: me.ammo[1] > 0, rel: me.wrel[1] / Cfg.TORPEDO.reload, reload: Cfg.TORPEDO.reload },
            3: !me.cfg.carrier ? { name: "Torp. guidée", value: me.ammo[2], ready: me.ammo[2] > 0, rel: me.wrel[2] / Cfg.GUIDED_TORP.reload, reload: Cfg.GUIDED_TORP.reload } : { name: "Guidé", value: me.ammo[2], ready: me.ammo[2] > 0, rel: me.wrel[2] / Cfg.GUIDED.reload, reload: Cfg.GUIDED.reload },
        };
        defs[4] = { name: "Anti-sm", value: me.ammo[3], ready: me.ammo[3] > 0, rel: me.wrel[3] / Cfg.ASW.reload, reload: Cfg.ASW.reload };
        // cartes d'armes : toute la largeur de la colonne, même largeur pour chacune
        const cw = (Wc - gap * (n - 1)) / n;
        const short = cw < 62; // fenêtre très étroite : noms abrégés pour que rien ne se chevauche
        const shortNames = { 0: "Canons", 1: me.cfg.carrier ? "Frappe" : "Missil.", 2: "Torp.", 3: me.cfg.carrier ? "Guidé" : "T.guid.", 4: "A-SM" };
        ids.forEach((id, i) => {
            const s = defs[id], x = colX + i * (cw + gap);
            if (short) s.name = shortNames[id];
            const reloading = s.rel > 0 && s.reload > 0;
            const value = reloading ? `${fmtDec(s.rel * s.reload, 1)} s` : `${s.value}`;
            const color = reloading ? [255, 180, 110] : s.ready ? [255, 222, 130] : [170, 150, 130];
            const active = BATTLE.wpn === id;
            if (card(x, yW, cw, cardH, { key: String(i + 1), name: s.name, value, enabled: true, active, frac: s.ready ? 1 - U.clamp(s.rel, 0, 1) : 0, fracCol: reloading ? "#e0a13a" : s.ready ? "#ffd75a" : "#8a7a5a", color })) BATTLE.wpn = id;
        });
        // équipements déposables : R mines de surface, T mines anti-sous-marines, F radar portatif, G tourelle
        const yE = L.yE;
        if (L.hasDep) {
            const names = ["Mine", "Mine A-SM", "Radar", "Tourelle"], keys = ["R", "T", "F", "G"], items = [0, 1, 2, 3].filter((k) => me.cfg.deploy[k] > 0);
            const items4 = items.length, ew = (Wc - gap * (items4 - 1)) / items4, ex0 = colX, can = me.drel <= 0;
            items.forEach((k, i) => {
                const x = ex0 + i * (ew + gap), okD = me.dep[k] > 0 && can;
                const value = can ? `${me.dep[k]}` : `${fmtDec(me.drel, 1)} s`;
                if (card(x, yE, ew, eqH, { key: keys[k], name: names[k], value, enabled: okD, narrow: true, active: false, frac: me.dep[k] > 0 ? (can ? 1 : 1 - U.clamp(me.drel / Cfg.DEPLOY.reload, 0, 1)) : 0, fracCol: okD ? "#7fd0ff" : "#8a7a5a", color: [255, 222, 130] })) { BATTLE.dseq = (BATTLE.dseq || 0) + 1; BATTLE.dk = k; }
            });
            block(colX, yE, Wc, eqH);
        }
        // jauge de profondeur à gauche de la colonne : X plonge / remonte
        if (me.cfg.canDive) {
            const dx = colX - 18, shallow = Cfg.inShallow(me.x, me.y, V.world && V.world.islands); // haut-fond : plongée impossible
            bar(dx, yW + 6, 8, cardH - 12, me.depth, shallow ? "#d98a3b" : "#3b7fd9");
            drawText(ctx, "X", dx - 1, yW - 6, 10, [255, 215, 90], 0.95);
            // message centré au-dessus du bloc coque
            drawText(ctx, shallow ? "haut-fond : pas de plongée" : me.depth > 0.95 ? "plongé" : me.depth < 0.05 ? "surface" : "...", colX + Wc / 2, L.yStat - 7, 11, shallow ? [255, 200, 120] : ThemeColors.text, 1, shallow);
        }
        block(colX - (me.cfg.canDive ? 26 : 0), yW, Wc + (me.cfg.canDive ? 26 : 0), cardH);
    }

    // ------------------------------------------------------------ carte du porte-avions
    /** Rectangle de la carte : en bas à droite. */
    const mapRect = () => { const m = layout(V.me).map; return { x: m.x, y: m.y, s: m.s }; };
    /** Point du monde sous la souris si elle est sur la carte du porte-avions, sinon null. */
    function mapPoint(px, py, me) {
        if (!me.cfg.carrier || !me.alive) return null;
        const r = mapRect();
        if (px < r.x || px > r.x + r.s || py < r.y || py > r.y + r.s) return null;
        return { x: Math.round((px - r.x) / r.s * WORLD), y: Math.round((py - r.y) / r.s * WORLD) };
    }
    /** Toute la carte : îles, tous les navires vus, frappes annoncées, champ de la caméra. Cliquer = frappe à cet endroit. */
    function worldMap(me, ships) {
        const r = mapRect(), k = r.s / WORLD, X = (x) => r.x + x * k, Y = (y) => r.y + y * k;
        drawPanel(r.x - 4, r.y - 4, r.s + 8, r.s + 8, { alpha: 0.82, fill: [6, 22, 34], border: [90, 150, 200], r: 8 });
        for (const o of V.world.islands) {
            ctx.fillStyle = o.reef ? "rgba(175,180,185,0.9)" : "rgba(110,150,110,0.85)";
            ctx.beginPath(); ctx.arc(X(o.x), Y(o.y), Math.max(o.reef ? 2.5 : 2, o.r * k), 0, 6.3); ctx.fill();
        }
        for (const o of V.world.islands) { // phares : point jaune (îles et écueils)
            if (!o.light) continue;
            ctx.fillStyle = "rgba(255,225,120,0.95)";
            ctx.beginPath(); ctx.arc(X(o.x), Y(o.y), 2, 0, 6.3); ctx.fill();
        }
        Weather.drawMap(ctx, X, Y, k); CtfFx.drawMap(ctx, X, Y, k); ZonesFx.drawMap(ctx, X, Y, k); ConvoyFx.drawMap(ctx, X, Y, k);
        for (const kk of FX.pendingStrikes()) { // frappes annoncées
            ctx.strokeStyle = "rgba(255,110,70,0.95)"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(X(kk.x), Y(kk.y), Math.max(4, kk.r * k) * (0.6 + 0.4 * (1 - kk.age / kk.life)), 0, 6.3); ctx.stroke();
        }
        for (const s of ships) {
            if (s.self || !s.alive) continue;
            ctx.fillStyle = col(seatColor(s.id)); ctx.fillRect(X(s.s.x) - 2.5, Y(s.s.y) - 2.5, 5, 5);
        }
        const vx0 = cam.x - cam.ax / cam.zoom, vy0 = cam.y - cam.ay / cam.zoom;
        ctx.save(); ctx.beginPath(); ctx.rect(r.x, r.y, r.s, r.s); ctx.clip(); // le champ de la caméra peut dépasser la carte
        ctx.strokeStyle = "rgba(255,255,255,0.35)"; ctx.lineWidth = 1; ctx.strokeRect(X(vx0), Y(vy0), SCREEN_WIDTH / cam.zoom * k, SCREEN_HEIGHT / cam.zoom * k);
        ctx.restore();
        ctx.fillStyle = "#fff"; ctx.save(); ctx.translate(X(me.x), Y(me.y)); ctx.rotate(me.h); ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(-4, -4); ctx.lineTo(-4, 4); ctx.fill(); ctx.restore();
        drawText(ctx, r.s >= 140 ? "CARTE · clic = frappe" : "CARTE", r.x + (r.s >= 140 ? 6 : 4), r.y + (r.s >= 140 ? 14 : 12), r.s >= 140 ? 11 : 9, [160, 220, 255]);
        const m = mapPoint(mouseX, mouseY, me);
        if (m) { ctx.strokeStyle = "rgba(255,140,90,0.95)"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(X(m.x), Y(m.y), Math.max(4, Cfg.STRIKE.radius * k), 0, 6.3); ctx.stroke(); }
        block(r.x, r.y, r.s, r.s);
    }

    // ------------------------------------------------------------ viseur
    function crosshair(me, ships = []) {
        const mx = mouseX, my = mouseY;
        if (mx < 0 || my < 0 || overUI(mx, my)) return; // souris sur l'interface ou hors écran : pas de viseur ni d'aide au tir
        const w = screenToWorld(mx, my);
        const d = Math.hypot(w.x - me.x, w.y - me.y), inRange = d <= me.cfg.range;
        const c = inRange ? "255,235,140" : "255,110,90";
        ctx.strokeStyle = `rgba(${c},0.95)`; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(mx, my, 13, 0, 6.3); ctx.moveTo(mx - 20, my); ctx.lineTo(mx - 6, my);
        ctx.moveTo(mx + 6, my); ctx.lineTo(mx + 20, my); ctx.moveTo(mx, my - 20); ctx.lineTo(mx, my - 6);
        ctx.moveTo(mx, my + 6); ctx.lineTo(mx, my + 20); ctx.stroke();
        const wpn = BATTLE.wpn;
        if (wpn === 4) { // anti-sous-marin : tir dans la direction visée, puis autoguidage
            drawText(ctx, V.proj.list.some((p) => p.own && p.k === "a" && p.lk) ? "ANTI-SM · sous-marin accroché" : "ANTI-SM · s'autoguide vers un sous-marin (≤ " + Cfg.ASW.lock + " u)", Math.min(mx + 20, SCREEN_WIDTH - 300), my + 32, 12, [170, 255, 190]);
            return;
        }
        if (wpn === 3) { // missile téléguidé : il tourne vers ton curseur ; zone d'explosion autour du curseur
            const GW = me.cfg.carrier ? Cfg.GUIDED : Cfg.GUIDED_TORP, rr = Math.max(GW.radius * cam.zoom, 6);
            ctx.strokeStyle = "rgba(120,210,255,0.9)"; ctx.fillStyle = "rgba(120,210,255,0.12)"; ctx.setLineDash([5, 5]); ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(mx, my, rr, 0, 6.3); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
            drawText(ctx, V.proj.list.some((p) => p.own && (p.k === "g" || p.k === "u")) ? "TÉLÉGUIDÉ · dirige-le avec le curseur" : `${me.cfg.carrier ? "missile" : "torpille"} téléguidé${me.cfg.canDive ? " (tirable en plongée)" : ""} · ${GW.speed} u/s`, Math.min(mx + 22, SCREEN_WIDTH - 300), my + 36, 11, [160, 225, 255]);
            return;
        }
        if (me.cfg.carrier && wpn === 1) { // frappe aérienne : zone au sol, aucune limite de portée
            const rr = Cfg.STRIKE.radius * cam.zoom;
            ctx.fillStyle = "rgba(255,90,60,0.14)"; ctx.strokeStyle = "rgba(255,110,70,0.9)"; ctx.setLineDash([6, 5]); ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(mx, my, Math.max(rr, 6), 0, 6.3); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
            drawText(ctx, `frappe · zone ${Cfg.STRIKE.radius} u · impact ${Cfg.STRIKE.delay} s après`, Math.min(mx + 22, SCREEN_WIDTH - 300), my + 36, 11, [255, 200, 140]);
            return;
        }
        if (wpn === 0) {
            const flight = Math.min(d, me.cfg.range) / Cfg.SHELL_SPEED;
            drawText(ctx, `${Math.round(d)} u · ${flight.toFixed(1)} s${inRange ? "" : " (hors portée)"}`, mx + 20, my + 28, 11, inRange ? [255, 235, 140] : [255, 110, 90]);
            return;
        }
        // Missile / torpille : on dessine la ZONE DE DÉGÂTS (noyau plein, décroissance jusqu'au bord).
        const W = wpn === 1 ? Cfg.MISSILE : Cfg.TORPEDO, rr = W.radius * cam.zoom, col2 = wpn === 1 ? "255,150,70" : "120,220,255";
        const g = ctx.createRadialGradient(mx, my, rr * Cfg.FULL_FRAC, mx, my, rr);
        g.addColorStop(0, `rgba(${col2},0.28)`); g.addColorStop(1, `rgba(${col2},0.04)`);
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(mx, my, rr, 0, 6.3); ctx.fill();
        ctx.strokeStyle = `rgba(${col2},0.8)`; ctx.setLineDash([5, 5]); ctx.beginPath(); ctx.arc(mx, my, rr, 0, 6.3); ctx.stroke(); ctx.setLineDash([]);
        let note = `zone ${W.radius} u`;
        if (wpn === 1) {
            const near = [...ships.filter((s) => !s.self).map((s) => ({ x: s.s.x, y: s.s.y })), ...V.radar.contacts.filter((c) => c.lock >= 2)]
                .some((o) => Math.hypot(o.x - w.x, o.y - w.y) < 260);
            note += near ? " · VERROUILLÉ" : " · sans verrou (tir au point)";
            if (near) { ctx.strokeStyle = "#ff5a4a"; ctx.lineWidth = 2; ctx.strokeRect(mx - 22, my - 22, 44, 44); }
        } else note += ` · ${(Math.min(d, W.range) / W.speed).toFixed(0)} s`;
        drawText(ctx, note, mx + 22, my + 36, 11, [255, 235, 140]);
    }

    /** Dans le monde : portée des canons, balayage radar, flèches des échos hors écran. */
    function worldOverlay(me, t) {
        camApply(ctx);
        ctx.strokeStyle = "rgba(255,225,130,0.22)"; ctx.lineWidth = 1.5 / cam.zoom; ctx.setLineDash([10 / cam.zoom, 10 / cam.zoom]);
        if (me.depth <= Cfg.SHALLOW && BATTLE.wpn === 0) { ctx.beginPath(); ctx.arc(me.x, me.y, me.cfg.range, 0, 6.3); ctx.stroke(); }
        ctx.setLineDash([]);
        const rr = me.depth > Cfg.HIDDEN_DEPTH ? me.cfg.sonar : me.cfg.radar;
        ctx.strokeStyle = "rgba(110,255,160,0.12)"; ctx.lineWidth = 1 / cam.zoom;
        ctx.beginPath(); ctx.arc(me.x, me.y, rr, 0, 6.3); ctx.stroke();
        if (BATTLE.wpn === 2) { // torpilles : éventail de la salve jusqu'à la portée
            const am = worldMouse();
            const T = Cfg.TORPEDO, a0 = Math.atan2(am.y - me.y, am.x - me.x);
            ctx.strokeStyle = "rgba(120,220,255,0.35)"; ctx.lineWidth = 1.5 / cam.zoom; ctx.setLineDash([14 / cam.zoom, 10 / cam.zoom]);
            for (let i = 0; i < T.count; i++) { const a = a0 + (i - (T.count - 1) / 2) * T.fan; ctx.beginPath(); ctx.moveTo(me.x, me.y); ctx.lineTo(me.x + Math.cos(a) * T.range, me.y + Math.sin(a) * T.range); ctx.stroke(); }
            ctx.setLineDash([]);
        }
        const a = V.radar.a;
        for (let i = 0; i < 14; i++) { // balayage visible sur la mer, très discret
            ctx.fillStyle = `rgba(110,255,160,${0.05 * (1 - i / 14)})`;
            ctx.beginPath(); ctx.moveTo(me.x, me.y); ctx.arc(me.x, me.y, rr, a - (i + 1) * 0.045, a - i * 0.045 + 0.005); ctx.closePath(); ctx.fill();
        }
        screenSpace(ctx);
    }

    /** Repères d'échos : cercle sur la carte, flèche au bord de l'écran si hors champ. */
    function contacts(me, visibleIds) {
        for (const c of V.radar.contacts) {
            if (visibleIds.has(c.id)) continue;
            const fade = U.clamp(1 - c.age / Cfg.CONTACT_LIFE, 0.15, 1);
            const color = c.lock === 1 ? [255, 235, 90] : c.lock === 2 ? [255, 160, 60] : [255, 70, 70];
            const p = worldToScreen(c.x + (c.lock >= 2 ? c.vx * c.age : 0), c.y + (c.lock >= 2 ? c.vy * c.age : 0));
            const label = c.lock === 1 ? "écho ?" : `${Cfg.CLASSES[c.cls].label}${c.lock === 3 ? " · " + (V.board[c.id]?.name ?? "") : ""}`;
            const inside = p.x > 20 && p.x < SCREEN_WIDTH - 20 && p.y > 20 && p.y < SCREEN_HEIGHT - 20;
            ctx.strokeStyle = col(color, fade); ctx.fillStyle = col(color, fade); ctx.lineWidth = 2;
            if (inside) {
                const rr = 16 + 6 * Math.sin(performance.now() / 250);
                ctx.beginPath(); ctx.arc(p.x, p.y, rr, 0, 6.3); ctx.stroke();
                drawText(ctx, label, p.x, p.y + 32, 12, color, fade, true);
            } else {
                const dx = p.x - SCREEN_WIDTH / 2, dy = p.y - SCREEN_HEIGHT / 2, s = Math.min((SCREEN_WIDTH / 2 - 26) / Math.abs(dx || 1e-6), (SCREEN_HEIGHT / 2 - 26) / Math.abs(dy || 1e-6));
                const ex = SCREEN_WIDTH / 2 + dx * s, ey = SCREEN_HEIGHT / 2 + dy * s, a = Math.atan2(dy, dx);
                ctx.beginPath(); ctx.moveTo(ex + Math.cos(a) * 12, ey + Math.sin(a) * 12); ctx.lineTo(ex + Math.cos(a + 2.5) * 10, ey + Math.sin(a + 2.5) * 10); ctx.lineTo(ex + Math.cos(a - 2.5) * 10, ey + Math.sin(a - 2.5) * 10); ctx.fill();
                drawText(ctx, `${label} ${Math.round(Math.hypot(c.x - me.x, c.y - me.y))}u`, ex - Math.cos(a) * 14, ey - Math.sin(a) * 14 + 4, 11, color, fade, true);
            }
        }
    }

    // --------------------------------------------- classement (haut gauche), événements (haut droite), chat
    /** Alliés hors écran : flèche cyan au bord avec leur nom. */
    function allies(me, ships) {
        for (const s of ships) {
            if (!isAlly(s.id) || !s.alive) continue;
            const p = worldToScreen(s.s.x, s.s.y);
            if (p.x > 20 && p.x < SCREEN_WIDTH - 20 && p.y > 20 && p.y < SCREEN_HEIGHT - 20) continue;
            const dx = p.x - SCREEN_WIDTH / 2, dy = p.y - SCREEN_HEIGHT / 2, k = Math.min((SCREEN_WIDTH / 2 - 26) / Math.abs(dx || 1e-6), (SCREEN_HEIGHT / 2 - 26) / Math.abs(dy || 1e-6));
            const ex = SCREEN_WIDTH / 2 + dx * k, ey = SCREEN_HEIGHT / 2 + dy * k, a = Math.atan2(dy, dx);
            ctx.fillStyle = "#5fe6ff";
            ctx.beginPath(); ctx.moveTo(ex + Math.cos(a) * 12, ey + Math.sin(a) * 12); ctx.lineTo(ex + Math.cos(a + 2.5) * 10, ey + Math.sin(a + 2.5) * 10); ctx.lineTo(ex + Math.cos(a - 2.5) * 10, ey + Math.sin(a - 2.5) * 10); ctx.fill();
            drawText(ctx, `${V.board[s.id]?.name ?? "allié"} ${Math.round(Math.hypot(s.s.x - me.x, s.s.y - me.y))}u`, ex - Math.cos(a) * 14, ey - Math.sin(a) * 14 + 4, 11, [95, 230, 255], 1, true);
        }
    }

    /** Classement de la partie : en haut à gauche, objectif du mode dessous. */
    function board() {
        const L = layout(V.me), x = L.board.x, y = L.board.y, w = L.board.w, rowH = L.board.rowH;
        const goal = goalText();
        const h = L.boardH;
        drawPanel(x, y, w, h, { alpha: 0.72, r: 10 });
        drawText(ctx, "Classement", x + 8, y + 18, 12, [175, 198, 228]);
        const ml = ctfOn() ? "drapeau" : zonesOn() ? "zones" : convoyOn() ? "convoi" : dmOn() ? "deathmatch" : teamsOn() ? modeLabel() : "";
        if (ml) { ctx.font = "12px courier"; drawText(ctx, ml, x + w - 8 - ctx.measureText(ml).width, y + 18, 12, [255, 215, 90]); }
        V.board.forEach((b, i) => {
            const yy = y + 26 + i * rowH;
            if (i === V.seat) fillRect(ctx, x + 4, yy, w - 8, rowH - 2, [255, 255, 255], 0.06);
            fillRect(ctx, x + 8, yy + 4, 4, 14, seatColor(i));
            const alive = b.alive;
            const name = `${b.name.slice(0, w >= 210 ? 12 : 9)}${i === V.seat ? " ★" : ""}${b.flag != null ? " ⚑" : ""}`;
            drawText(ctx, name, x + 17, yy + 15, 12, alive ? ThemeColors.title : [140, 140, 140], alive ? 1 : 0.6);
            if (alive) bar(x + w - 86, yy + 6, 44, 8, b.hp / Cfg.CLASSES[b.cls].hp, "#4cc46a");
            else drawText(ctx, "coulé", x + w - 86, yy + 15, 11, [220, 110, 100]);
            ctx.font = "12px courier";
            const ks = `${b.kills}✕`;
            drawText(ctx, ks, x + w - 8 - ctx.measureText(ks).width, yy + 15, 12, ThemeColors.text);
        });
        if (goal) drawText(ctx, goal, x + 8, y + 26 + V.board.length * rowH + 14, 11, [255, 215, 90], 0.95);
        block(x, y, w, h);
    }

    /** Fil des événements : discrets, en haut à droite (tronqués si la fenêtre est étroite). */
    function feed() {
        const L = layout(V.me), t = performance.now() / 1000;
        V.feed.forEach((f, i) => {
            const a = U.clamp(8 - (t - f.at), 0, 1) * 0.85;
            ctx.font = "12px courier";
            const text = clipText(f.text, L.feedMaxW);
            drawText(ctx, text, SCREEN_WIDTH - 14 - ctx.measureText(text).width, L.feedY + 14 + i * 18, 12, seatColor(f.seat) || ThemeColors.title, a);
        });
    }

    // ------------------------------------------------------------ chat
    /** Journal du chat : derniers messages, discrets, dans le coin en bas à gauche, juste au-dessus du radar. */
    function chat() {
        const list = Chat.entries();
        if (!list.length) return;
        const L = layout(V.me), lineH = 16, x = 18;
        const maxW = Math.max(80, Math.min(300, L.column.x - 36));
        const yBot = L.radarTop - 14;
        ctx.font = "12px courier";
        const rows = list.map((m) => {
            const head = m.name + " : ";
            let text = m.text;
            if (ctx.measureText(head + text).width > maxW) { // message trop long : coupé avec « … » pour rester lisible
                while (text.length > 1 && ctx.measureText(head + text + "…").width > maxW) text = text.slice(0, -1);
                text += "…";
            }
            const label = head + text;
            return { label, w: ctx.measureText(label).width, m };
        });
        const yFirst = yBot - (rows.length - 1) * lineH;
        const boxW = Math.min(maxW + 16, Math.max(...rows.map((r) => r.w)) + 16), boxH = (rows.length - 1) * lineH + 20;
        const maxAlpha = Math.max(...list.map((m) => m.alpha));
        drawPanel(x - 10, yFirst - 14, boxW, boxH, { alpha: 0.34 * maxAlpha, r: 8, border: false });
        rows.forEach((r, i) => drawText(ctx, r.label, x, yFirst + i * lineH, 12, seatColor(r.m.seat), r.m.alpha * 0.95));
    }

    function frame() { prev = blocks.splice(0); }
    return { frame, block, overUI, allies, radar, status, weapons, crosshair, worldOverlay, contacts, clock, board, feed, chat, worldMap, mapPoint, slotIds, modeTop, menuButtonY, freeRect, camAnchor };
})();

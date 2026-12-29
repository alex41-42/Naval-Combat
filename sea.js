/**
 * sea.js — Décor : mer animée (vagues), îles, limites de la carte.
 *
 * La mer est faite de deux motifs de crêtes SANS COUTURE (dessinés 3 fois avec décalage),
 * ancrés au monde (ils défilent avec la caméra) et qui dérivent lentement en sens opposés,
 * ce qui donne l'impression de houle sans aucun calcul par vague.
 * Les îles sont dessinées une fois dans un canevas hors-écran, à partir de leur graine
 * (les îles qui se touchent sont fondues en une seule masse de terre, une seule côte).
 * Le décor des terres (arbres, rochers, phares) est déterministe selon la graine.
 * Les hauts-fonds suivent le contour des îles, avec une largeur proportionnelle à leur taille.
 * Tous les hauts-fonds (îles et écueils) sont dessinés dans UNE SEULE couche hors-écran (union des zones),
 * puis composés une fois sur la mer : là où deux zones se chevauchent, la teinte reste la même qu'ailleurs.
 * Les écueils sont de petites masses grises, chacun entouré de sa bande d'eau peu profonde.
 * La météo locale teinte la mer et les terres : mer plus claire par beau temps, plus sombre
 * avec des vagues déferlantes pendant la tempête, brume sur les îles dans le brouillard.
 */
const Sea = (() => {
    /** Palettes de décor selon la météo : beau temps, tempête (plus sombre), brouillard (plus pâle). */
    const PALETTES = {
        calm: { beach: "#d9c98f", sand: "#b9a870", grass: "#4f8a3b", grass2: "#3f7432", treeA: "#2c5f2a", treeB: "#356c30", rock: "#8a8f95", rockHi: "#aab0b6", wood: "#8a6239", wood2: "#6f4c2a", wall: "#ece8dc", roof: "#b64b3e", light: "#ffd75a" },
        storm: { beach: "#8d8b72", sand: "#74725d", grass: "#305828", grass2: "#264720", treeA: "#1e401f", treeB: "#254b25", rock: "#5c6269", rockHi: "#767c83", wood: "#5c442b", wood2: "#483420", wall: "#b4b4ae", roof: "#873a30", light: "#e8b840" },
        fog: { beach: "#cfc7a6", sand: "#b2ab90", grass: "#5f8c5c", grass2: "#507a4e", treeA: "#426c47", treeB: "#4c7752", rock: "#9aa0a6", rockHi: "#b5bac0", wood: "#8a7558", wood2: "#735f46", wall: "#e8e7e0", roof: "#b47068", light: "#ffe9a0" },
    };
    const mixCol = (a, b, k) => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * k));
    const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;

    /** Météo locale à un point du monde (0..1) : { fog, storm }. */
    function envAt(x, y) {
        if (typeof V === "undefined" || !V.weather || !V.weather.length || !BN.Ship) return { fog: 0, storm: 0 };
        return BN.Ship.envAt(V.weather, x, y, V.simT || 0);
    }

    function makeTile(size, seed, crests, alpha, lw, len) {
        const c = document.createElement("canvas");
        c.width = c.height = size;
        const g = c.getContext("2d");
        const rand = U.mulberry32(seed);
        g.lineCap = "round";
        for (let i = 0; i < crests; i++) {
            const x = rand() * size, y = rand() * size, l = len * (0.6 + rand() * 0.8), bend = (rand() - 0.5) * l * 0.5;
            g.strokeStyle = `rgba(190,225,245,${alpha * (0.5 + rand() * 0.5)})`;
            g.lineWidth = lw * (0.7 + rand() * 0.6);
            for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) { // coutures : on duplique autour
                g.beginPath();
                g.moveTo(x + ox - l / 2, y + oy);
                g.quadraticCurveTo(x + ox, y + oy + bend, x + ox + l / 2, y + oy);
                g.stroke();
            }
        }
        return c;
    }

    let tiles = null, patterns = null;

    function init() {
        tiles = [makeTile(256, 11, 34, 0.17, 1.6, 34), makeTile(512, 23, 36, 0.12, 2.6, 80), makeTile(384, 37, 26, 0.07, 4, 120)];
        patterns = tiles.map((t) => ctx.createPattern(t, "repeat"));
    }

    /** Fond + vagues. À appeler avant tout le reste, en coordonnées écran. */
    function drawWater(t) {
        if (!tiles) init();
        screenSpace(ctx);
        const wx = envAt(cam.x, cam.y); // météo au centre de l'écran : mer plus claire au calme, plus sombre en tempête
        let top = [16, 84, 122], bot = [11, 70, 106]; // beau temps : eau claire
        top = mixCol(top, [6, 26, 44], wx.storm); bot = mixCol(bot, [4, 18, 32], wx.storm);
        top = mixCol(top, [46, 74, 88], wx.fog * 0.7); bot = mixCol(bot, [34, 58, 72], wx.fog * 0.7);
        const g = ctx.createLinearGradient(0, 0, 0, SCREEN_HEIGHT);
        g.addColorStop(0, rgb(top)); g.addColorStop(1, rgb(bot));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
        const layers = [{ s: 1, par: 1, dx: 6, dy: 3 }, { s: 1, par: 1, dx: -4, dy: 5 }, { s: 1, par: 1, dx: 2, dy: -3 }];
        layers.forEach((L, i) => {
            const z = cam.zoom * L.s;
            const m = new DOMMatrix().translateSelf(cam.ax + (-cam.x + L.dx * t) * z + cam.sx, cam.ay + (-cam.y + L.dy * t) * z + cam.sy).scaleSelf(z, z);
            patterns[i].setTransform(m);
            ctx.fillStyle = patterns[i];
            ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
        });
        // Crêtes de vent (tempête) ou reflets du soleil (mer calme), ancrés au monde et déterministes.
        const vx0 = cam.x - cam.ax / cam.zoom - 160, vx1 = cam.x + (SCREEN_WIDTH - cam.ax) / cam.zoom + 160;
        const vy0 = cam.y - cam.ay / cam.zoom - 160, vy1 = cam.y + (SCREEN_HEIGHT - cam.ay) / cam.zoom + 160;
        const cell = 260, stormA = wx.storm * 0.4, glintA = Math.max(0, 1 - wx.storm * 4 - wx.fog * 3) * 0.1;
        if (stormA > 0.02 || glintA > 0.02) {
            ctx.lineWidth = stormA > 0.02 ? 2 : 1.2;
            ctx.lineCap = "round";
            ctx.strokeStyle = stormA > 0.02 ? `rgba(228,242,252,${stormA})` : `rgba(235,250,255,${glintA})`;
            ctx.beginPath();
            for (let gy = Math.floor(vy0 / cell); gy <= Math.ceil(vy1 / cell); gy++) for (let gx = Math.floor(vx0 / cell); gx <= Math.ceil(vx1 / cell); gx++) {
                const h1 = Math.sin(gx * 127.1 + gy * 311.7) * 43758.5, h2 = Math.sin(gx * 269.5 + gy * 183.3) * 24634.6;
                const u = h1 - Math.floor(h1), v = h2 - Math.floor(h2);
                const x = gx * cell + u * cell, y = gy * cell + v * cell;
                const p = worldToScreen(x, y), len = (24 + 30 * ((gx + gy) & 1)) * cam.zoom;
                // les crêtes déferlent doucement ; les reflets scintillent sur place
                const ph = stormA > 0.02 ? Math.sin(t * 1.3 + gx + gy * 2) * 6 * cam.zoom : 0;
                ctx.moveTo(p.x + ph, p.y);
                if (stormA > 0.02) ctx.quadraticCurveTo(p.x + len * 0.5, p.y - len * 0.35, p.x + len, p.y - len * 0.12);
                else ctx.lineTo(p.x + len * 0.6, p.y - len * 0.08);
            }
            ctx.stroke();
        }
    }

    /** Forme irrégulière d'une île : rayon selon l'angle (même graine = même forme ; calcul partagé avec la simulation). */
    function shapeOf(isl) {
        const rand = U.mulberry32(isl.seed);
        rand(); rand(); rand(); // même tirage que Config.islandRadius (la forme vient de là, identique au jeu)
        return { rand, radius: BN.Config.islandRadius(isl.seed) };
    }

    /** Trace dans `g` le contour d'un groupe d'îles fondues en une seule masse (une seule côte). */
    function tracePath(g, group, k, shapes, extra = null) {
        g.beginPath();
        for (const isl of group) {
            const radius = shapes.get(isl.seed).radius;
            for (let i = 0; i <= 48; i++) {
                const a = (i / 48) * 6.2832, r = isl.r * k * radius(a) + (extra ? extra(isl) : 0);
                g[i ? "lineTo" : "moveTo"](isl.x + Math.cos(a) * r, isl.y + Math.sin(a) * r);
            }
            g.closePath();
        }
    }

    /** Bande de basse profondeur : contour réel de chaque île élargi de sa largeur (proportionnelle à sa taille). */
    const SHALLOW_BANDS = [[1, 0.07], [0.78, 0.09], [0.56, 0.12], [0.34, 0.15], [0.14, 0.2]];
    function traceShallow(g, group, shapes, k, f) {
        tracePath(g, group, k, shapes, (isl) => BN.Config.shallowWidth(isl.r, Boolean(isl.reef)) * f);
    }

    // Calque hors-écran des hauts-fonds (taille écran, pixels réels), commun à toutes les îles et écueils.
    let shallowLayer = null, shW = 0, shH = 0, shallowShapes = new Map();
    function ensureShallowLayer() {
        const w = Math.max(1, Math.round(SCREEN_WIDTH * DPR)), h = Math.max(1, Math.round(SCREEN_HEIGHT * DPR));
        if (shallowLayer && shW === w && shH === h) return;
        shW = w; shH = h;
        shallowLayer = document.createElement("canvas");
        shallowLayer.width = w; shallowLayer.height = h;
    }

    /**
     * Une seule couche de hauts-fonds pour toutes les îles et tous les écueils.
     * Pour chaque bande, tous les contours sont remplis en UN SEUL fill (les zones qui se recouvrent
     * forment une union, sans cumul d'alpha) ; les bandes s'empilent ensuite normalement pour donner
     * le dégradé. La couche est composée une seule fois sur la mer.
     */
    function drawShallows(islands) {
        const visible = islands.filter((isl) => onScreen(isl.x, isl.y, BN.Config.islandReach(isl.r, Boolean(isl.reef))));
        if (!visible.length) return;
        ensureShallowLayer();
        for (const isl of visible) if (!shallowShapes.has(isl.seed)) shallowShapes.set(isl.seed, shapeOf(isl));
        const lc = shallowLayer.getContext("2d");
        lc.setTransform(1, 0, 0, 1, 0, 0); lc.globalAlpha = 1; lc.globalCompositeOperation = "source-over";
        lc.clearRect(0, 0, shW, shH);
        for (const [f, a] of SHALLOW_BANDS) {
            camApply(lc);
            traceShallow(lc, visible, shallowShapes, 1.0, f);
            lc.fillStyle = `rgba(90,190,200,${a})`; lc.fill(); // un seul fill par bande : union des zones
        }
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(shallowLayer, 0, 0); ctx.restore();
    }

    /** Rochers : petits amas de pierres grises avec ombre et reflet (déterministe). */
    function drawRock(g, x, y, s, pal, rand) {
        g.fillStyle = "rgba(0,0,0,0.22)"; g.beginPath(); g.ellipse(x + s * 0.25, y + s * 0.35, s * 1.05, s * 0.7, 0, 0, 6.3); g.fill();
        for (let k = 0; k < 3; k++) { // 3 blocs qui se chevauchent
            const ox = (rand() - 0.5) * s * 1.2, oy = (rand() - 0.5) * s * 0.9, r = s * (0.45 + rand() * 0.45);
            g.fillStyle = pal.rock; g.beginPath(); g.arc(x + ox, y + oy, r, 0, 6.3); g.fill();
            g.fillStyle = pal.rockHi; g.beginPath(); g.arc(x + ox - r * 0.25, y + oy - r * 0.3, r * 0.5, 0, 6.3); g.fill();
        }
    }

    /** Phare : tour blanche à bandes rouges, lanterne jaune et halo (déterministe). */
    function drawLighthouse(g, x, y, pal) {
        g.fillStyle = "rgba(0,0,0,0.25)"; g.beginPath(); g.ellipse(x + 5, y + 4, 13, 7, 0, 0, 6.3); g.fill();
        g.fillStyle = pal.wall; g.beginPath(); g.moveTo(x - 8, y); g.lineTo(x - 5, y - 34); g.lineTo(x + 5, y - 34); g.lineTo(x + 8, y); g.closePath(); g.fill();
        g.fillStyle = pal.roof; // bandes rouges
        for (const [y0, y1, w0, w1] of [[-16, -22, 6.5, 5.8], [-27, -33, 5.5, 5]]) { g.beginPath(); g.moveTo(x - w0, y + y0); g.lineTo(x - w1, y + y1); g.lineTo(x + w1, y + y1); g.lineTo(x + w0, y + y0); g.closePath(); g.fill(); }
        g.fillStyle = "#3d434a"; g.fillRect(x - 7, y - 38, 14, 4); // galerie
        g.fillStyle = pal.light; g.beginPath(); g.arc(x, y - 41, 4, 0, 6.3); g.fill(); // lanterne
        const glow = g.createRadialGradient(x, y - 41, 1, x, y - 41, 22);
        glow.addColorStop(0, "rgba(255,235,150,0.5)"); glow.addColorStop(1, "rgba(255,235,150,0)");
        g.fillStyle = glow; g.beginPath(); g.arc(x, y - 41, 22, 0, 6.3); g.fill();
        g.fillStyle = pal.roof; g.beginPath(); g.moveTo(x - 7, y - 45); g.lineTo(x, y - 52); g.lineTo(x + 7, y - 45); g.closePath(); g.fill(); // toit
    }

    /** Détails d'une île : arbres, rochers, et pour quelques grandes îles un phare (déterministes). */
    function drawDetails(g, isl, sh, pal, lightSeeds) {
        const { rand, radius } = sh;
        for (let i = 0; i < isl.r * 0.35; i++) {                           // arbres
            const a = rand() * 6.28, d = Math.sqrt(rand()) * isl.r * 0.72 * radius(a);
            g.fillStyle = rand() < 0.5 ? pal.treeA : pal.treeB;
            g.beginPath(); g.arc(isl.x + Math.cos(a) * d, isl.y + Math.sin(a) * d, 4 + rand() * 6, 0, 6.28); g.fill();
        }
        const nRocks = 4 + Math.min(5, Math.floor(isl.r / 60));            // rochers
        for (let i = 0; i < nRocks; i++) {
            const a = rand() * 6.28, d = isl.r * (0.1 + rand() * 0.62) * radius(a);
            drawRock(g, isl.x + Math.cos(a) * d, isl.y + Math.sin(a) * d, 5 + rand() * 6, pal, rand);
        }
        if (isl.r >= 150 && lightSeeds && lightSeeds.has(isl.seed) && rand() < 0.5) { // quelques phares seulement
            const a = rand() * 6.28, d = isl.r * 0.28 * radius(a);
            drawLighthouse(g, isl.x + Math.cos(a) * d, isl.y + Math.sin(a) * d, pal);
            isl.light = true; // repéré aussi sur le radar et la mini-carte
        }
    }

    /** Dessine un groupe d'îles fondues, ou un écueil gris, dans un canevas hors-écran teinté par la météo. */
    function makeLand(group, mood = "calm", lightSeeds = null) {
        const pal = PALETTES[mood] || PALETTES.calm;
        const reef = Boolean(group[0].reef);
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        const shapes = new Map();
        for (const isl of group) {
            shapes.set(isl.seed, shapeOf(isl));
            const pad = BN.Config.islandReach(isl.r, reef) + 20;
            x0 = Math.min(x0, isl.x - pad); y0 = Math.min(y0, isl.y - pad);
            x1 = Math.max(x1, isl.x + pad); y1 = Math.max(y1, isl.y + pad);
        }
        const w = x1 - x0, h = y1 - y0, maxPx = 4096;
        const Q = reef ? 2 : Math.min(1.5, Math.max(0.3, maxPx / Math.max(w, h))); // grande masse : moins de résolution pour tenir en mémoire
        const c = document.createElement("canvas");
        c.width = Math.ceil(w * Q); c.height = Math.ceil(h * Q);
        const g = c.getContext("2d");
        g.scale(Q, Q);
        g.translate(-x0, -y0);
        if (reef) {
            // Écueil : mini-île toute en gris (strates de roche) ; son haut-fond est dans la couche commune.
            tracePath(g, group, 0.82, shapes); g.fillStyle = pal.rock; g.fill();
            tracePath(g, group, 0.6, shapes); g.fillStyle = pal.rockHi; g.fill();
            tracePath(g, group, 0.36, shapes); g.fillStyle = pal.rock; g.fill();
            // Phare sur les écueils assez grands désignés par la carte (même dessin que sur les îles).
            for (const isl of group) if (isl.light) {
                const sh = shapes.get(isl.seed), rand = sh.rand;
                const a = rand() * 6.28, d = isl.r * 0.2 * sh.radius(a);
                drawLighthouse(g, isl.x + Math.cos(a) * d, isl.y + Math.sin(a) * d, pal);
            }
            return { canvas: c, x: x0, y: y0, w, h };
        }
        tracePath(g, group, 1.0, shapes); g.fillStyle = pal.beach; g.fill();                      // plage
        tracePath(g, group, 0.9, shapes); g.fillStyle = pal.sand; g.fill();
        tracePath(g, group, 0.8, shapes); g.fillStyle = pal.grass; g.fill();                      // herbe
        tracePath(g, group, 0.55, shapes); g.fillStyle = pal.grass2; g.fill();
        for (const isl of group) drawDetails(g, isl, shapes.get(isl.seed), pal, lightSeeds);
        return { canvas: c, x: x0, y: y0, w, h };
    }

    /** Regroupe les îles qui se touchent en masses de terre (chaque masse = un seul dessin). */
    function groupIslands(islands) {
        const parent = islands.map((_, i) => i);
        const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
        for (let i = 0; i < islands.length; i++) for (let j = i + 1; j < islands.length; j++) {
            const a = islands[i], b = islands[j];
            if (a.reef || b.reef) continue; // chaque écueil garde sa propre zone de basse profondeur
            if (U.dist(a.x, a.y, b.x, b.y) < (a.r + b.r) * 1.05) { // se touchent (même en comptant les hauts-fonds)
                const ra = find(i), rb = find(j);
                if (ra !== rb) parent[ra] = rb;
            }
        }
        const groups = new Map();
        islands.forEach((isl, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(isl); });
        return [...groups.values()];
    }

    let landCache = new Map(), landKey = "";

    function drawIslands(islands) {
        const key = islands.map((o) => o.seed).join(",");
        if (key !== landKey) { landKey = key; landCache = new Map(); }
        // Quelques phares au plus par carte (les trois plus grandes îles éligibles, une chance sur deux chacune).
        const lightSeeds = new Set(islands.filter((o) => !o.reef && o.r >= 150).sort((a, b) => a.seed - b.seed).slice(0, 3).map((o) => o.seed));
        drawShallows(islands); // toutes les zones de basse profondeur en une seule couche uniforme
        groupIslands(islands).forEach((group, gi) => {
            const wx = envAt(group[0].x, group[0].y);
            const mood = wx.storm > 0.3 ? "storm" : wx.fog > 0.3 ? "fog" : "calm"; // décor teinté par la météo locale
            const ck = `${gi}:${mood}`;
            let art = landCache.get(ck);
            if (!art) landCache.set(ck, art = makeLand(group, mood, lightSeeds));
            if (!onScreen(art.x + art.w / 2, art.y + art.h / 2, Math.max(art.w, art.h) / 2)) return;
            ctx.drawImage(art.canvas, art.x, art.y, art.w, art.h);
        });
    }

    /** Hors carte : mer assombrie hachurée + ligne de limite (en coordonnées monde). */
    function drawBorder() {
        const S = WORLD, B = 6000;
        ctx.fillStyle = "rgba(4,12,20,0.92)";
        ctx.fillRect(-B, -B, B + B + S, B);           // haut
        ctx.fillRect(-B, S, B + B + S, B);            // bas
        ctx.fillRect(-B, 0, B, S);                    // gauche
        ctx.fillRect(S, 0, B, S);                     // droite
        ctx.strokeStyle = "rgba(255,90,70,0.85)"; ctx.lineWidth = 5 / cam.zoom; ctx.setLineDash([40, 30]);
        ctx.strokeRect(0, 0, S, S);
        ctx.setLineDash([]);
        const grad = (x0, y0, x1, y1, rect) => { const g = ctx.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, "rgba(255,70,50,0.22)"); g.addColorStop(1, "rgba(255,70,50,0)"); ctx.fillStyle = g; ctx.fillRect(...rect); };
        grad(0, 0, 160, 0, [0, 0, 160, S]); grad(S, 0, S - 160, 0, [S - 160, 0, 160, S]);
        grad(0, 0, 0, 160, [0, 0, S, 160]); grad(0, S, 0, S - 160, [0, S - 160, S, 160]);
    }

    return { drawWater, drawIslands, drawBorder };
})();

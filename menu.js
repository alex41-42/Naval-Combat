/**
 * menu.js — Menu principal (carte marine sombre, titre, liste d'options groupées,
 * navire équipé sur un écran radar avec ses caractéristiques), pages d'aide, crédits.
 * Les rectangles des options sont mémorisés dans menuRects pour la souris (main.js).
 */
const logo = new Image();
logo.src = "favicon.png";

let menuRects = [];

const MENU_SANS = "system-ui, sans-serif";
const MENU_SERIF = 'Georgia, "Times New Roman", serif';
const MENU_GOLD = [214, 180, 108];
const MENU_IVORY = [236, 232, 222];
const MENU_MUTED = [132, 154, 178];
/** Séparations de la liste : indice de la première option du groupe → intitulé ("" = simple filet). */
const MENU_GROUPS = { 1: "EN LIGNE", 3: "RELAIS CLOUDFLARE", 5: "" };

/** Texte du menu (police complète, alignement "left" | "center" | "right"). */
function menuText(text, x, y, font, color, align = "left", alpha = 1) {
    ctx.font = font;
    const w = align === "left" ? 0 : ctx.measureText(text).width * (align === "center" ? 0.5 : 1);
    ctx.fillStyle = RGBtoHEX(color, alpha);
    ctx.fillText(text, x - w, y);
}

/** Fond calme : dégradé nuit et quelques lignes de houle très fines, lentes. */
function drawMenuSea(t) {
    const W = SCREEN_WIDTH, H = SCREEN_HEIGHT;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#0c1e31"); g.addColorStop(1, "#050c16");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.lineWidth = 1;
    for (let L = 0; L < 11; L++) {
        const k = L / 10, y0 = H * (0.08 + 0.94 * k), amp = 3 + k * 9;
        ctx.strokeStyle = `rgba(150,195,230,${0.025 + k * 0.045})`;
        ctx.beginPath();
        for (let x = -24; x <= W + 24; x += 24) {
            const y = y0 + Math.sin(x * 0.0075 + t * (0.22 + k * 0.2) + L * 2.1) * amp;
            ctx[x === -24 ? "moveTo" : "lineTo"](x, y);
        }
        ctx.stroke();
    }
}

/** Écran radar discret : anneaux, croisillon et balayage. */
function drawMenuRadar(cx, cy, r, t) {
    ctx.lineWidth = 1;
    const a = t * 0.6;
    for (let i = 0; i < 24; i++) { // traînée du faisceau, qui s'estompe
        ctx.beginPath(); ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, r, a - (i + 1) * 0.035, a - i * 0.035);
        ctx.closePath();
        ctx.fillStyle = `rgba(120,190,220,${0.07 * (1 - i / 24)})`; ctx.fill();
    }
    ctx.strokeStyle = "rgba(140,180,215,0.14)";
    for (const k of [0.34, 0.67, 1]) { ctx.beginPath(); ctx.arc(cx, cy, r * k, 0, U.TAU); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy); ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r); ctx.stroke();
}

/** Titre, filet doré et sous-titre. `y` = ligne de base du titre ; retourne le bas de l'en-tête. */
function drawMenuTitle(x, y, size, maxWidth, align) {
    menuText("Naval Combat", x, y, `${size}px ${MENU_SERIF}`, MENU_IVORY, align);
    const lineY = Math.round(y + size * 0.36);
    fillRect(ctx, align === "center" ? x - 28 : x, lineY, 56, 2, MENU_GOLD);
    const sub = "Combat naval en temps réel · 8 navires · 7 classes · 7 modes · météo";
    let fs = 13;
    ctx.font = `${fs}px ${MENU_SANS}`;
    fs = Math.max(9, Math.min(fs, fs * maxWidth / ctx.measureText(sub).width));
    menuText(sub, x, lineY + 24, `${fs}px ${MENU_SANS}`, MENU_MUTED, align);
    return lineY + 30;
}

/** Une option : texte seul ; l'option choisie reçoit un fond léger et un repère doré. */
function drawMenuButton(r, label, index, selectedOption) {
    const sel = index === selectedOption, primary = index === 0;
    if (sel) {
        const g = ctx.createLinearGradient(r.x, 0, r.x + r.w, 0);
        g.addColorStop(0, "rgba(150,190,230,0.14)"); g.addColorStop(1, "rgba(150,190,230,0.02)");
        roundRectPath(ctx, r.x, r.y + 1, r.w, r.h - 2, 6);
        ctx.fillStyle = g; ctx.fill();
        fillRect(ctx, r.x, r.y + 6, 3, r.h - 12, MENU_GOLD);
    }
    const weight = primary ? 600 : 400;
    let fs = Math.min(primary ? 21 : 17, Math.round(r.h * 0.48));
    ctx.font = `${weight} ${fs}px ${MENU_SANS}`;
    fs = Math.max(9, Math.min(fs, fs * (r.w - 52) / ctx.measureText(label).width));
    menuText(label, r.x + 18, r.y + r.h / 2 + fs * 0.35, `${weight} ${fs}px ${MENU_SANS}`,
        sel ? [255, 255, 255] : primary ? MENU_IVORY : [170, 188, 208]);
    if (sel) menuText("›", r.x + r.w - 16, r.y + r.h / 2 + 7, `22px ${MENU_SANS}`, MENU_GOLD, "right");
}

/** Liste des options, avec intitulés de groupes ; remplit menuRects. */
function drawMenuList(x, y, w, rowH, gap, options, selectedOption) {
    menuRects = [];
    options.forEach((label, i) => {
        const group = MENU_GROUPS[i];
        if (group !== undefined) {
            const mid = y + gap / 2;
            let lx = x + 18;
            if (group && gap >= 18) {
                menuText(group, lx, mid + 4, `600 10px ${MENU_SANS}`, MENU_MUTED);
                lx += ctx.measureText(group).width + 10;
            }
            fillRect(ctx, lx, Math.round(mid), x + w - lx, 1, [130, 165, 200], 0.16);
            y += gap;
        }
        const r = { x, y, w, h: rowH };
        menuRects.push(r);
        drawMenuButton(r, label, i, selectedOption);
        y += rowH;
    });
}

/** Navire équipé (G.cls) au centre d'un radar, caractéristiques en deux colonnes. */
function drawShipShowcase(x, y, w, h, t) {
    if (w < 260 || h < 260) return;
    const clsId = Cfg.CLASSES[G.cls] ? G.cls : "croiseur";
    const c = Cfg.CLASSES[clsId], cx = x + w / 2;
    const stats = [
        ["Vitesse max", `${Math.round(c.maxSpeed * KNOTS)} nd`],
        ["Coque", `${c.hp} PV`],
        ["Canons", `${c.turrets.length} × ${c.dmg} dégâts`],
        ["Recharge", `${fmtDec(c.reload, 1)} s`],
        ["Portée", `${c.range} u`],
        ["Radar", `${c.radar} u`],
    ];
    if (c.carrier) stats.push(["Frappes aériennes", `${c.strikes}`], ["Missiles téléguidés", `${c.guided}`]);
    else stats.push(["Missiles", `${c.missiles}`], ["Torpilles", `${c.torpedoes} salves`], ["Torpille guidée", `${c.guided}`]);
    if (c.canDive) stats.push(["Plongée", "touche X"]);

    const rows = Math.ceil(stats.length / 2);
    const rowH = U.clamp((h * 0.42) / rows, 18, 30);
    const statsY = y + h - rows * rowH;
    const stageH = statsY - y - 58; // place du radar, au-dessus du nom
    const radius = Math.max(40, Math.min(w * 0.45, stageH / 2));
    const cy = y + stageH / 2;
    drawMenuRadar(cx, cy, radius, t);

    ctx.save();
    const fit = Math.min(radius * 1.6 / c.length, radius * 0.6 / c.width, 3);
    ctx.translate(cx, cy + Math.sin(t * 1.2) * 2); ctx.scale(fit, fit);
    Sprites.draw(ctx, clsId, seatColor(G.seat >= 0 ? G.seat : 0), { x: 0, y: 0, h: -0.32, tur: c.turrets.map((_, i) => Math.sin(t * 0.4 + i * 1.1) * 0.35) });
    ctx.restore();

    menuText(c.label, cx, statsY - 24, `26px ${MENU_SERIF}`, MENU_IVORY, "center");

    const colGap = 28, tableW = Math.min(w, 520), colW = (tableW - colGap) / 2;
    const fs = U.clamp(Math.min(colW / 17, rowH * 0.6), 10, 13);
    stats.forEach(([k, v], i) => {
        const sx = cx - tableW / 2 + (i % 2) * (colW + colGap);
        const sy = statsY + Math.floor(i / 2) * rowH;
        fillRect(ctx, sx, Math.round(sy), colW, 1, [130, 165, 200], 0.16);
        const base = sy + rowH / 2 + fs * 0.36;
        menuText(k, sx, base, `${fs}px ${MENU_SANS}`, MENU_MUTED);
        menuText(v, sx + colW, base, `${fs}px ${MENU_SANS}`, MENU_IVORY, "right");
    });
}

function drawMenu(selectedOption = 0, options = ["Play", "How to play", "Credits"]) {
    const t = performance.now() / 1000, W = SCREEN_WIDTH, H = SCREEN_HEIGHT;
    screenSpace(ctx);
    drawMenuSea(t);

    const wide = W >= 880;
    const margin = wide ? Math.max(48, W * 0.08) : 16;
    const colW = wide ? Math.min(400, W * 0.38) : Math.min(420, W - 32);
    const colX = wide ? margin : (W - colW) / 2;
    const titleSize = U.clamp(Math.min(W * (wide ? 0.045 : 0.1), H * 0.085), 28, 58);
    const headerH = titleSize * 1.36 + 30;

    // hauteur des lignes ajustée pour que tout tienne, même sur une fenêtre basse
    const groups = options.filter((_, i) => MENU_GROUPS[i] !== undefined).length;
    const room = H - headerH - 56;
    const rowH = U.clamp(room / (options.length + groups * 0.65 + 0.6), 22, 46);
    const gap = Math.round(rowH * 0.65);
    const space = Math.min(34, rowH * 0.6); // entre l'en-tête et la liste
    const listH = options.length * rowH + groups * gap;
    const top = Math.max(10, (H - headerH - space - listH) / 2);

    const align = wide ? "left" : "center";
    const listY = drawMenuTitle(wide ? colX : W / 2, top + titleSize, titleSize, colW, align) + space;
    drawMenuList(colX, listY, colW, rowH, gap, options, selectedOption);

    if (wide) {
        const sx = colX + colW + Math.max(40, W * 0.06);
        const sh = Math.min(H - 80, 600);
        drawShipShowcase(sx, (H - sh) / 2, W - margin - sx, sh, t);
        if (listY + listH < H - 44) menuText("↑ ↓  choisir     Entrée  valider     M  son", colX, H - 22, `11px ${MENU_SANS}`, MENU_MUTED, "left", 0.7);
    }
    if (G.notice && performance.now() - G.noticeAt < 8000) {
        ctx.font = `14px ${MENU_SANS}`;
        const tw = ctx.measureText(G.notice).width;
        drawPanel(W / 2 - tw / 2 - 14, H - 48, tw + 28, 30, { alpha: 0.9, border: [170, 104, 104], r: 8 });
        menuText(G.notice, W / 2, H - 28, `14px ${MENU_SANS}`, [240, 170, 160], "center");
    }
    ctx.font = "12px courier";
}

/** Pages de l'aide (←/→ ou boutons pour tourner les pages). */
const HELP_PAGES = [
    { title: "Pilotage et vue", lines: [
        "Pilote : Z/W (ou ↑) accélère, S (ou ↓) ralentit puis recule, Q/A et D (ou ← →) tournent la barre. Le navire a de l'inertie : il glisse, freine et tourne progressivement.",
        "Tir : la souris oriente les tourelles (vitesse limitée), clic gauche ou Espace pour tirer. Un obus met du temps à arriver : vise EN AVANCE d'une cible qui bouge (le viseur donne distance et temps de vol).",
        "Armes : touches 1 / 2 / 3 / 4 (ou E pour changer), ou clic sur les cartes en bas de l'écran. 1 canons (illimités) · 2 missiles (frappe aérienne pour le porte-avions) · 3 torpilles (missile téléguidé pour le porte-avions) · 4 torpille guidée (tous les navires sauf le porte-avions). X plonge (sous-marin). Molette : zoom. M : son.",
        "Radar (en bas à gauche) : un tour toutes les 3,5 s. Un ennemi n'apparaît que quand le faisceau le croise : écho « ? », puis classe et vitesse, puis position fiable ; l'écho s'estompe entre deux passages.",
        "Vue directe : ~900 u autour de toi. Un navire qui tire se trahit de loin pendant quelques secondes.",
        "Îles : elles arrêtent la vue, le radar, le sonar et les obus : cache-toi derrière ! Après 6 s sans dégâts la coque se répare ; à l'abri d'une île (aucun ennemi en ligne de vue) c'est environ 4× plus rapide.",
        "Réapprovisionnement : quand ta coque est de nouveau à 100 % après avoir été touchée, tes missiles, torpilles, frappes et téléguidés sont remplis. Un navire jamais touché n'est pas réapprovisionné.",
    ] },
    { title: "Armes et navires", lines: [
        "Missiles et torpilles sont en nombre LIMITÉ et font des dégâts de ZONE (le viseur montre le cercle touché ; le tireur peut s'y blesser). Le missile se guide sur un écho identifié ; la torpille (salve de 3, lente, droite) touche aussi les plongés et s'arrête sur les îles.",
        "Classes : Destroyer (rapide, fragile) · Croiseur (équilibré) · Cuirassé (lent, résistant, gros canons) · Éclaireur (radar très long) · Furtif (repéré tard) · Sous-marin · Porte-avions.",
        "Sous-marin : X plonge. Plongé, il est invisible au radar, hors de portée des obus et missiles ; son radar est coupé (sonar court) et il ne tire que des torpilles. Torpille guidée (touche 4, 700 u/s, 1 à 2 par navire) : elle suit ton curseur et touche même les navires plongés ; le sous-marin peut la tirer EN PLONGÉE.",
        "Porte-avions : lent et fragile de près, mais il voit TOUTE la carte (sauf les plongés). Touche 2 ou clic sur la mini-carte : frappe aérienne n'importe où, impact 5 s après l'alerte (les cibles peuvent fuir). Touche 3 : missile téléguidé ultra rapide (900 u/s) qui suit ton curseur. Dézoome pour voir toute la carte.",
        "Téléguidés : la caméra suit le missile ou la torpille pendant son vol ; si le pilote est coulé, ils filent droit. Les dégâts du porte-avions sont modérés : frappe 130, missile 100.",
    ] },
    { title: "Types de cartes", lines: [
        "L'hôte choisit la carte dans le salon (bouton « Carte »). Archipel : îles au hasard. Détroit : un mur de terre au milieu, passage central étroit. Canal : un bloc de terre traversé par un canal en croix. Atoll : anneau d'îles autour d'un lagon, 4 passes. Rivière : berges sinueuses. Haute mer : presque aucune île.",
        "Les îles protègent des tirs et permettent de se réparer à couvert ; toucher une île inflige des dégâts de collision. Une eau plus claire entoure chaque île et chaque écueil : la bande est plus large autour des grandes îles. Dans les canaux et détroits, mines, tourelles et radars portatifs sont très efficaces.",
    ] },
    { title: "Anti-sous-marin", lines: [
        "Touche 5 (slot « Anti-sm ») : torpille anti-sous-marine. Tire-la dans la direction voulue : dès qu'un sous-marin ennemi (plongé ou non) passe à moins de 1500 u, elle s'y accroche et le poursuit toute seule. Elle ignore les navires de surface et les alliés.",
        "Stock : 3 pour le destroyer, 1 pour toutes les autres classes (recharge 7 s, dégâts 170, rayon 110, portée 2400). Le brouillard et la tempête réduisent sa portée d'accrochage. Réapprovisionnée avec le reste quand la coque est réparée à 100 %.",
        "Sous-marins : plongé, la réparation de coque est environ 3 fois plus lente (x0,35) ; remonte en surface pour te soigner vite.",
    ] },
    { title: "Équipements déposables", lines: [
        "Tous les navires, sous-marins compris (même plongés), en ont un de chaque ; le furtif (4 mines de surface, 3 anti-sous-marines, 2 radars, 2 tourelles), l'éclaireur (3 / 2 / 3 / 1) et le porte-avions (4 / 4 / 2 / 3) en ont davantage. Touches R, T, F, G (ou cartes d'équipement en bas de l'écran) ; on dépose derrière soi, en surface, une pièce toutes les 1,5 s. Réapprovisionnés avec les munitions quand la coque est réparée à 100 %.",
        "R · Mine de surface : s'arme en 3 s puis explose (230 dégâts, rayon 170) sous un navire ennemi en surface. T · Mine anti-sous-marine : même principe mais ne vise que les sous-marins plongés (280 dégâts). Invisibles aux ennemis au-delà de ~260 u ; les alliés ne les déclenchent pas.",
        "F · Radar portatif : l'équipe voit tous les navires de surface ennemis dans 1300 u autour (pas les plongés), 240 s. G · Tourelle : tire seule sur l'ennemi le plus proche à 750 u (16 dégâts, 160 s). Radars et tourelles se détruisent avec des explosions ennemies.",
    ] },
    { title: "Météo et collisions", lines: [
        "Événements météo : toutes les ~30 s un brouillard ou une tempête se forme quelque part et dérive lentement (70 à 110 s). Ils apparaissent sur la mini-carte du porte-avions.",
        "Brouillard : la vue directe et le sonar sont réduits (jusqu'à -65 % / -50 %) pour qui est dedans, ou pour une cible qui s'y cache. Le radar n'est pas touché.",
        "Tempête : radar et sonar brouillés (-55 %), navire ralenti (-20 %), moins maniable, drossé par le vent et qui embarde ; tirs d'obus bien moins précis. Le porte-avions garde sa vision globale.",
        "Collision avec une île : dégâts = (vitesse d'impact - 6) x 3,5, soit ~85 PV à 30 u/s et ~140 à pleine vitesse ; le choc ralentit et repousse le navire. Pas de dégâts à petite vitesse, ni sous bouclier de réapparition, ni contre le bord de la carte. Un navire peut couler en s'écrasant.",
        "Écueils gris : environ 30 par carte, placés au hasard dans l'eau libre (hors îles, zones de capture, bases et départs). Ils bloquent le navire et infligent des dégâts de frottement modérés et réguliers (8 à 40 PV), jamais instantanés, même à pleine vitesse.",
    ] },
    { title: "Phares, tourelles auto et tempête", lines: [
        "Phares : radars fixes communs à tous les navires (tous camps, même en deathmatch). Ils signalent les navires de surface ennemis dans 2500 u, à travers les îles et même en tempête. Indestructibles ; point jaune inchangé sur le radar et la mini-carte.",
        "Tourelles automatiques : le croiseur, le cuirassé et le porte-avions visent et tirent seuls sur l'ennemi visible le plus proche à 900 u, avec leurs canons (même cadence et dégâts, sans stock). Jamais à travers une île, sur un plongé ou un allié ; le tir manuel des canons reste prioritaire, les autres armes restent manuelles.",
        "Obus et tempête : en tempête, les obus des canons et des tourelles sont déviés dans le sens du vent (60 u/s² × force + bruit de 30 u/s² par obus) ; les missiles dérivent. Hors tempête, rien ne change.",
    ] },
    { title: "Modes de jeu et réseau", lines: [
        "L'hôte choisit le mode avec le bouton « Mode » du salon (8 sièges, 6 en 3v3 et 2v2v2 ; les libres sont pris par des bots). Chacun choisit son nom et, en équipe, son équipe (Auto ou une équipe pas encore complète) avant « Prêt ».",
        "Chacun pour soi : le dernier navire à flot gagne.",
        "4v4 : deux équipes de quatre (haut contre bas), mêmes règles que le 3v3.",
        "Capture du drapeau (4v4) : chaque équipe a une base (disque coloré) et un drapeau. Touche le drapeau ennemi (en surface) pour le prendre, ramène-le dans ta base tant que le tien y est, 3 captures ou 15 min. Le porteur est ralenti et visible de tous, partout sur la carte ; coulé, il lâche le drapeau : un allié qui le touche le ramène, sinon il revient seul après 20 s. On réapparaît dans son camp après 8 s ; la base répare vite.",
        "3v3 : bord du haut contre bord du bas. 2v2v2 : trois équipes de deux (bleue, rouge, verte). En équipe : vision et échos radar partagés, alliés toujours visibles, pas de tir ami ; victoire quand il ne reste qu'une équipe.",
        "Deathmatch : chacun pour soi, sans élimination. Coulé, tu choisis un autre navire et tu réapparais après 8 s, protégé 3 s (bulle bleue). Premier à 8 victimes, ou le plus de victimes après 10 min.",
        "Capture de zones (2 équipes, 4 bouées) : un navire seul dans une zone la capture (jauge de capture) ; chaque zone tenue rapporte 1 point par seconde. Premier à 150 points, sinon le score à la fin (15 min). Les morts réapparaissent après 8 s.",
        "Convoi (2 équipes, réapparition) : chaque équipe a 3 cargos lents qui traversent la carte de son bord vers le bord opposé (équipe bleue : haut → bas, équipe rouge : bas → haut). Un cargo arrivé marque 1 point ; un cargo coulé ne marque rien. Dans les deux cas, un nouveau cargo repart du départ après 6 s. Premier à 3 cargos arrivés, sinon le score à la fin (15 min). Les joueurs réapparaissent après 8 s. Voir la page « Mode Convoi ».",
        "Fin du temps (12 min hors deathmatch) : le plus de coque restante l'emporte.",
        "En ligne : « Héberger » affiche un code de 5 caractères, les autres choisissent « Rejoindre » et le tapent. Si un joueur part, un bot prend son navire.",
    ] },
];
HELP_PAGES.push({ title: "Mode Convoi", lines: [
        "Convoi (2 équipes, réapparition) : chaque équipe a 3 cargos lents qui longent une route droite de son bord au bord opposé (bleus : haut → bas, rouges : bas → haut). Un cargo arrivé marque 1 point, un cargo coulé rien ; dans les deux cas il repart du départ après 6 s. Premier à 3 arrivées, sinon score à 15 min ; joueurs : réapparition après 8 s.",
        "Cargos (1800 PV) : visibles au radar et sur la mini-carte (carrés colorés par équipe), tourelle automatique faible (16 dégâts, portée 650 u) sur le navire ennemi le plus proche, jamais un plongé, un allié ou à travers une île ; toutes les armes les touchent, ils ne capturent ni drapeau ni zone. HUD : score, cargos en vie, prochaine arrivée, barre de vie. Bots alliés : escorte du convoi ou attaque des cargos.",
    ] });
let helpPage = 0;

/** Dessine la page d'aide courante ; retourne true quand on demande à revenir au menu. */
function drawHowToPlay() {
    screenSpace(ctx);
    const t = performance.now() / 1000, W = SCREEN_WIDTH, H = SCREEN_HEIGHT;
    // fond : mer sombre animée, discrète
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#0a2238"); g.addColorStop(1, "#06131f");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    for (let L = 0; L < 2; L++) {
        ctx.fillStyle = `rgba(150,205,240,${0.035 + L * 0.02})`;
        ctx.beginPath(); let started = false;
        for (let x = -20; x <= W + 20; x += 26) {
            const y = H * (0.3 + L * 0.35) + Math.sin(x * 0.012 + t * (0.5 + L * 0.3) + L * 1.6) * (9 + L * 6);
            if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
        ctx.lineTo(W + 20, H); ctx.lineTo(-20, H); ctx.closePath(); ctx.fill();
    }
    const page = HELP_PAGES[helpPage];
    const titleY = Math.max(40, H * 0.08);
    const head = `Comment jouer — ${page.title}  (${helpPage + 1}/${HELP_PAGES.length})`;
    const hfs = Math.max(13, Math.min(26, Math.floor((W - 24) / (head.length * 0.62)))); // tient dans la largeur de la fenêtre
    ctx.fillStyle = "rgba(0,0,0,0.5)"; ctx.font = `bold ${hfs}px courier`; ctx.fillText(head, W * 0.5 - ctx.measureText(head).width * 0.5 + 2, titleY + 3);
    drawText(ctx, head, W * 0.5, titleY, hfs, ThemeColors.accent, 1, true);
    const w = Math.min(780, W - 40), x = (W - w) * 0.5;
    const topText = titleY + 36;
    // hauteur du texte mesurée d'abord (même largeur qu'avant), pour poser le panneau derrière
    let textH = 0;
    for (const line of page.lines) textH += wrapText(ctx, line, w, 15).length * 15 * 1.35 + 8;
    const panelH = Math.min(H - 52 - (topText - 24) - 8, textH + 22);
    drawPanel(x - 16, topText - 24, w + 32, Math.max(60, panelH), { alpha: 0.66, border: [88, 124, 184], r: 14 });
    let y = topText;
    for (const line of page.lines) y = drawParagraph(ctx, line, x, y, w, 15, [214, 224, 238]) + 8;
    const by = H - 52, bw = 150;
    let close = pressed.has("Enter") || pressed.has("Escape");
    if (button("← Précédent", W / 2 - bw * 1.5 - 10, by, bw, 36, { enabled: helpPage > 0 }) || (pressed.has("ArrowLeft") && helpPage > 0)) helpPage--;
    if (button("Menu", W / 2 - bw / 2, by, bw, 36)) close = true;
    if (button("Suivant →", W / 2 + bw / 2 + 10, by, bw, 36, { enabled: helpPage < HELP_PAGES.length - 1 }) || (pressed.has("ArrowRight") && helpPage < HELP_PAGES.length - 1)) helpPage++;
    if (close) helpPage = 0;
    return close;
}

function drawCredits() {
    screenSpace(ctx);
    const W = SCREEN_WIDTH, H = SCREEN_HEIGHT, t = performance.now() / 1000;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#0a2238"); g.addColorStop(1, "#06131f");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const pw = Math.min(560, W - 40), px = (W - pw) / 2, py = H * 0.22, ph = Math.min(280, H * 0.5);
    drawPanel(px, py, pw, ph, { alpha: 0.66, border: [88, 124, 184], r: 16 });
    const titleY = py + 52;
    ctx.font = "bold 34px Georgia, serif";
    ctx.fillStyle = "rgba(0,0,0,0.5)"; ctx.fillText("Crédits", W / 2 - ctx.measureText("Crédits").width / 2 + 3, titleY + 3);
    drawText(ctx, "Crédits", W / 2, titleY, 34, ThemeColors.accent, 1, true);
    drawText(ctx, "Base du jeu et direction : toi", W / 2, py + ph * 0.42, 20, ThemeColors.title, 1, true);
    drawText(ctx, "Moteur, bots et réseau pair à pair : Claude", W / 2, py + ph * 0.42 + 36, 20, ThemeColors.text, 1, true);
    if (logo.complete && logo.naturalWidth) { // petit rappel du blason
        const h = Math.min(72, ph * 0.24), w = h * (logo.naturalWidth / logo.naturalHeight);
        ctx.globalAlpha = 0.9; ctx.drawImage(logo, W / 2 - w / 2, py + ph - h - 52, w, h); ctx.globalAlpha = 1;
    }
    const pulse = 0.65 + 0.25 * Math.sin(t * 2);
    drawText(ctx, "Appuie sur Entrée ou clique pour revenir au menu", W / 2, H * 0.88, 16, [190, 205, 225], pulse, true, "system-ui, sans-serif");
}

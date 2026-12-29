/**
 * ui.js — Éléments d'interface communs : boutons arrondis « mode immédiat » (on dessine ET on
 * teste le clic dans le même appel), panneaux arrondis translucides et bandeau du haut.
 * Dépend de mouseX, mouseY, click et mouseDown (globals.js / main.js).
 */

/** Trace un rectangle à coins arrondis dans le contexte `c`. */
function roundRectPath(c, x, y, w, h, r) {
    const rr = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
    c.beginPath();
    c.moveTo(x + rr, y);
    c.arcTo(x + w, y, x + w, y + h, rr);
    c.arcTo(x + w, y + h, x, y + h, rr);
    c.arcTo(x, y + h, x, y, rr);
    c.arcTo(x, y, x + w, y, rr);
    c.closePath();
}

/** Panneau arrondi translucide (fond sombre + liseré), à poser AVANT son contenu. */
function drawPanel(x, y, w, h, o = {}) {
    const r = o.r ?? 10, fill = o.fill || [10, 14, 22], border = o.border || [70, 92, 132];
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = RGBtoHEX(fill, o.alpha ?? 0.62); ctx.fill();
    if (o.border !== false) {
        ctx.strokeStyle = RGBtoHEX(border, o.borderAlpha ?? 0.85);
        ctx.lineWidth = o.lw || 1.2; ctx.stroke();
    }
}

/** Dessine un bouton arrondi ; retourne true s'il vient d'être cliqué. */
function button(label, x, y, w, h, o = {}) {
    const enabled = o.enabled !== false;
    const hover = enabled && mouseX >= x && mouseX <= x + w && mouseY >= y && mouseY <= y + h;
    const down = hover && mouseDown;
    const r = Math.min(o.r ?? 9, h * 0.34);
    const dy = down ? 1.5 : 0;
    const base = o.active ? [54, 100, 214] : o.primary ? [66, 96, 200] : hover ? [44, 52, 78] : [26, 31, 46];
    if (hover) { // halo discret au survol
        roundRectPath(ctx, x - 1.5, y - 1.5 + dy, w + 3, h + 3, r + 1.5);
        ctx.fillStyle = RGBtoHEX(o.active ? [96, 146, 255] : [84, 116, 180], 0.20); ctx.fill();
    }
    roundRectPath(ctx, x, y + dy, w, h, r);
    ctx.fillStyle = RGBtoHEX(base, enabled ? 1 : 0.5); ctx.fill();
    ctx.strokeStyle = RGBtoHEX(hover ? ThemeColors.sel_text : o.active ? [140, 185, 255] : [60, 68, 94], enabled ? 1 : 0.4);
    ctx.lineWidth = 1; ctx.stroke();
    const size = o.size || 14;
    drawText(ctx, label, x + w * 0.5, y + dy + h * 0.5 + size * 0.33, size, ThemeColors["title"], enabled ? 1 : 0.4, true);
    if (hover && click) {
        click = null; // le clic est consommé : la carte ne le reçoit pas
        Sound.click();
        return true;
    }
    return false;
}

/** Bandeau du haut : titre à gauche, message à droite (ou au centre si étroit). */
function drawTopBar(text, color = ThemeColors["text"]) {
    ctx.fillStyle = "rgba(12,16,26,0.92)"; ctx.fillRect(0, 0, SCREEN_WIDTH, 38);
    ctx.fillStyle = "rgba(90,120,180,0.35)"; ctx.fillRect(0, 38, SCREEN_WIDTH, 1);
    drawText(ctx, "Naval Combat", 14, 25, 18, ThemeColors.accent);
    drawText(ctx, text, 168, 25, 14, color);
}

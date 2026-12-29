/**
 * camera.js — Caméra qui suit le navire. Convertit monde (u) ↔ écran (px).
 *
 * Le navire est placé au centre de la zone libre du HUD (ancrage lissé cam.ax/cam.ay),
 * et la caméra vise le navire décalé vers la souris (30 % du chemin) : on voit plus loin
 * dans la direction où l'on tire. Molette = zoom. Tremblement lors des impacts proches.
 */
const cam = { x: WORLD / 2, y: WORLD / 2, zoom: 1.0, shake: 0, sx: 0, sy: 0, minZoom: 0.4, maxZoom: 2.2, ax: 0, ay: 0 }; // ax/ay : point de l'écran où apparaît la cible (centre de la zone libre)
const LOOK_AHEAD = 0.3;

function camReset() {
    Object.assign(cam, { x: WORLD / 2, y: WORLD / 2, zoom: 1.0, shake: 0, sx: 0, sy: 0, ax: SCREEN_WIDTH / 2, ay: SCREEN_HEIGHT / 2 });
}

/**
 * Suit (tx, ty) ; (px, py) = position de la souris à l'écran pour le décalage.
 * (anchorX, anchorY) = point de l'écran où doit se trouver la cible (centre de la zone libre du HUD).
 * L'ancrage et la caméra glissent doucement : pas de saut quand le HUD change.
 */
function camUpdate(dt, tx, ty, px, py, snap = false, anchorX = SCREEN_WIDTH / 2, anchorY = SCREEN_HEIGHT / 2) {
    if (wheelSteps) {
        cam.zoom = U.clamp(cam.zoom * Math.pow(1.15, -wheelSteps), cam.minZoom, cam.maxZoom);
        wheelSteps = 0;
    }
    const ka = snap ? 1 : 1 - Math.exp(-dt * 5.5);
    cam.ax += (anchorX - cam.ax) * ka;
    cam.ay += (anchorY - cam.ay) * ka;
    const ox = (px - cam.ax) / cam.zoom * LOOK_AHEAD;
    const oy = (py - cam.ay) / cam.zoom * LOOK_AHEAD;
    const k = snap ? 1 : 1 - Math.exp(-dt * 9);
    cam.x += (tx + ox - cam.x) * k;
    cam.y += (ty + oy - cam.y) * k;
    cam.shake = Math.max(0, cam.shake - dt * 18);
    cam.sx = cam.shake > 0 ? (Math.random() - 0.5) * cam.shake : 0;
    cam.sy = cam.shake > 0 ? (Math.random() - 0.5) * cam.shake : 0;
}

/** Fixe la transformation du contexte : on dessine ensuite en coordonnées monde. */
function camApply(c) {
    const z = cam.zoom;
    c.setTransform(DPR * z, 0, 0, DPR * z, DPR * (cam.ax - cam.x * z + cam.sx), DPR * (cam.ay - cam.y * z + cam.sy));
}

/** Retour aux coordonnées écran (px CSS). */
function screenSpace(c) { c.setTransform(DPR, 0, 0, DPR, 0, 0); }

function worldToScreen(x, y) {
    return { x: (x - cam.x) * cam.zoom + cam.ax + cam.sx, y: (y - cam.y) * cam.zoom + cam.ay + cam.sy };
}

function screenToWorld(px, py) {
    return { x: (px - cam.ax - cam.sx) / cam.zoom + cam.x, y: (py - cam.ay - cam.sy) / cam.zoom + cam.y };
}

/** Un disque (x, y, r) est-il (au moins en partie) à l'écran ? */
function onScreen(x, y, r = 0) {
    const p = worldToScreen(x, y), rr = r * cam.zoom;
    return p.x + rr > 0 && p.x - rr < SCREEN_WIDTH && p.y + rr > 0 && p.y - rr < SCREEN_HEIGHT;
}

/** Point du monde sous la souris. */
const worldMouse = () => screenToWorld(mouseX, mouseY);

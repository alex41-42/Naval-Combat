/**
 * chat.js — Chat texte en partie (touche Entrée).
 *   Entrée en combat : ouvre le champ de saisie DOM (index.html, #chat-input) ; les touches tenues sont relâchées.
 *   Entrée dans le champ : envoie { type:"chat", text } à l'hôte, puis ferme.
 *   Échap, ou clic hors du champ : ferme sans envoyer.
 *   Envoi : comme tout ordre du client (clientSend) → l'hôte impose l'expéditeur (siège réel), nettoie le texte
 *   et rediffuse { type:"chat", from, text } à tous les humains branchés, expéditeur compris. En solo, l'hôte
 *   local renvoie donc le message au joueur : même chemin, aucun cas particulier. Même chose via PeerJS ou le
 *   relais Cloudflare (le relais transmet tout message JSON tel quel).
 *   Affichage : HUD.chat() dessine les derniers messages (journal local `log`).
 */
const Chat = (() => {
    const KEEP = 5;        // messages gardés dans le journal
    const HOLD_MS = 8000;  // opacité pleine pendant 8 s
    const FADE_MS = 4000;  // puis fondu progressif jusqu'à MIN_ALPHA (les derniers messages restent lisibles)
    const MIN_ALPHA = 0.35;
    const log = [];        // { seat, name, text, at } — les plus récents en dernier
    const el = document.getElementById("chat-input");

    function isOpen() { return Boolean(el && el.style.display === "block"); }
    function clearKeys() { for (const k in keys) keys[k] = false; }

    /** Ouvre la saisie (Entrée en combat). Les touches tenues sont relâchées : le navire s'arrête. */
    function open() {
        if (!el || isOpen() || state !== "Game" || overlayOpen) return;
        clearKeys();
        el.value = "";
        el.style.display = "block";
        el.focus();
    }

    /** Ferme la saisie sans envoyer. */
    function close() {
        if (!el || !isOpen()) return;
        el.style.display = "none";
        el.value = "";
        el.blur();
    }

    /** Envoie le texte saisi (s'il n'est pas vide) puis ferme la saisie. */
    function submit() {
        if (!el) return;
        const text = el.value.replace(/\s+/g, " ").trim();
        close();
        if (!text) return;
        clientSend({ type: "chat", text }); // l'hôte impose l'expéditeur et nettoie le texte
    }

    /** Message reçu de l'hôte : { type:"chat", from, text } (texte déjà nettoyé par l'hôte). */
    function receive(from, text) {
        if (!Number.isInteger(from) || from < 0 || typeof text !== "string" || !text) return;
        const name = V.board?.[from]?.name || `Joueur ${from + 1}`;
        log.push({ seat: from, name, text: text.slice(0, 120), at: performance.now() });
        while (log.length > KEEP) log.shift();
    }

    /** Messages à dessiner dans le HUD, avec leur opacité (fondu après HOLD_MS). */
    function entries() {
        const now = performance.now();
        return log.map((m) => ({ seat: m.seat, name: m.name, text: m.text, alpha: U.clamp(1 - (now - m.at - HOLD_MS) / FADE_MS, MIN_ALPHA, 1) }));
    }

    /** Retour au menu / nouvelle partie : ferme la saisie et vide le journal. */
    function reset() { close(); log.length = 0; }

    if (el) {
        el.addEventListener("keydown", (e) => {
            e.stopPropagation(); // rien de ce qui est tapé n'arrive au jeu : ni touches, ni son
            if (e.key === "Enter") { e.preventDefault(); submit(); }
            else if (e.key === "Escape") { e.preventDefault(); close(); }
        });
        el.addEventListener("keyup", (e) => { e.stopPropagation(); clearKeys(); });
    }
    // Clic hors du champ : ferme la saisie sans envoyer, et le clic n'atteint pas le canevas (pas de tir).
    document.addEventListener("mousedown", (e) => {
        if (!isOpen() || e.target === el) return;
        close();
        e.preventDefault();
        e.stopPropagation();
    }, true);

    return { open, close, submit, receive, entries, reset, isOpen };
})();

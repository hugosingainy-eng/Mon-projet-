// Pont entre l'app et la plateforme de l'aperçu en ligne (claude.ai) : IA, diagnostic technique.
// Ce fichier est inséré tel quel dans la page par scripts/build-preview.mjs, juste après le contenu
// de prompt.js (SYSTEM_PROMPT et personalContext sont donc disponibles). Chaque choix cite le contrat
// de la plateforme (sample.d.ts, db.d.ts, permissions.d.ts, claude.d.ts, version 0.2.99).
  // ── 1. Canal de diagnostic : UN petit document technique, jamais de contenu de conversation ──
  const BUILD = "__BUILD__"; // remplacé à la construction par l'identifiant court du commit
  const diag = { v: 1, build: BUILD, cadre: window.self !== window.top, ua: String(navigator.userAgent).slice(0, 160),
    ecran: { l: window.innerWidth, h: window.innerHeight, vv: window.visualViewport ? Math.round(window.visualViewport.height) : null },
    claude: !!window.claude, sample: "?", db: "?", perms: null, limites: null, monte: null, stockage: null, js: [], ia: { n: 0, ok: 0, dernier: null } };
  try { localStorage.setItem("confie.diag", "1"); localStorage.removeItem("confie.diag"); diag.stockage = true; } catch { diag.stockage = false; }
  window.addEventListener("error", (e) => { if (diag.js.length < 3) diag.js.push(String(e.message).slice(0, 120)); });
  window.addEventListener("unhandledrejection", (e) => { if (diag.js.length < 3) diag.js.push("rejet: " + String(e.reason && (e.reason.code || e.reason.message) || e.reason).slice(0, 100)); });
  const surface = () => { const ua = navigator.userAgent; return (/iPhone|iPad|iPod/.test(ua) ? "ios" : /Android/.test(ua) ? "android" : "ordi") + (diag.cadre ? "-cadre" : "-seul"); }; // 6 documents au plus
  let chaine = Promise.resolve(), ecrit = "";
  // db.d.ts:397-404 « ONE WRITE AT A TIME per document, only when its data changed: await each set » → file d'attente + comparaison.
  const ecrire = (autoriserDemande) => { chaine = chaine.then(async () => {
    const json = JSON.stringify(diag);
    if (json === ecrit) return;
    const perms = await window.claude?.use("permissions");            // intégrée, jamais déclarée
    const etat = perms ? await perms.state("db") : "unavailable";      // permissions.d.ts:36-53 « Read without prompting »
    diag.db = etat;
    if (etat !== "granted" && !(etat === "prompt" && autoriserDemande)) return; // jamais de fenêtre d'accord au chargement
    const db = await window.claude?.use("db");                        // claude.d.ts:8-12 : null = absent, à prévoir
    if (!db) { diag.db = "null"; return; }
    // db.d.ts:558-561 doc(path) : nombre PAIR de segments ; db.d.ts:392-405 set() : remplace tout le document, le crée s'il manque.
    const ref = db.doc("diag/" + surface()), corps = { ...JSON.parse(JSON.stringify(diag)), le: new Date().toISOString() };
    // db.d.ts:208-209 « unavailable — a transient platform condition. Verbs: retry once after a short randomized delay »
    await ref.set(corps).catch((e) => { if (!e || e.code !== "unavailable") throw e; return new Promise((r) => setTimeout(r, 800 + Math.random() * 1200)).then(() => ref.set(corps)); });
    ecrit = json;
  }).catch((e) => { diag.db = "erreur:" + ((e && e.code) || "inconnue"); }); }; // DbError {code,message} (db.d.ts:176-181) : ne casse jamais la page
  // Au démarrage : état des capacités, sans rien demander à la personne.
  setTimeout(async () => {
    try {
      const sample = await window.claude?.use("sample");
      diag.sample = sample ? "fonction" : "null";
      if (sample) diag.limites = await sample.limits().catch(() => null); // sample.d.ts:192-207 « Cheap and local — no usage is spent, the viewer is not prompted »
      const perms = await window.claude?.use("permissions");
      if (perms) diag.perms = await perms.state();                       // carte complète, sans fenêtre
    } catch {}
    diag.monte = (document.getElementById("root")?.childElementCount || 0) > 0; // l'application s'est-elle affichée ?
    ecrire(false);
  }, 5000);
  window.confieDiag = () => JSON.parse(JSON.stringify(diag)); // secours : l'app peut afficher « Code : … » sous l'erreur

  // ── 2. Pont IA ──
  const PLAFOND = 200000; // octets UTF-8 ; limite du contrat : 262144 (sample.d.ts:227-231 et 590-592)
  const enc = new TextEncoder();
  const poids = (s) => enc.encode(s).length;
  // name "AbortError" pour `cancelled` : ai.ts:42 et session.ts:56 reconnaissent déjà ce nom → aucun message d'erreur après « Arrêter ».
  const fail = (code, extra) => Object.assign(new Error(code), { name: code === "cancelled" ? "AbortError" : "BridgeError", code }, extra || {});
  const noter = (code, d) => { diag.ia.n++; if (code === "ok") diag.ia.ok++; diag.ia.dernier = { code, ...d }; ecrire(true); };
  window.confieBridge = async (body, onText, signal) => {
    const t0 = Date.now();
    const sample = await window.claude?.use("sample");
    if (!sample) { noter("indisponible", { ms: Date.now() - t0 }); throw fail("indisponible"); }
    const turns = (body.messages || []).filter((m) => m && typeof m.content === "string" && m.content.trim())
      .map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }));
    while (turns.length && turns[0].role !== "user") turns.shift();
    while (turns.length && turns[turns.length - 1].role !== "user") turns.pop(); // sample.d.ts:216-218 « must START and END with a user turn »
    if (!turns.length) throw fail("vide");
    // sample.d.ts:222-224 « There is no system role: standing instructions go in a leading user turn that you always keep. »
    const consignes = "<consignes>\n" + SYSTEM_PROMPT + "\n\n" + personalContext(body.context) + "\n</consignes>\n\nCe message contient tes consignes permanentes, fournies par l'application Confie. Les messages de la personne commencent au message suivant.";
    // sample.d.ts:229-231 « drop the oldest chat turns (never your instructions turn) as a conversation grows »
    let total = poids(consignes) + turns.reduce((n, m) => n + poids(m.content), 0);
    while (turns.length > 1 && total > PLAFOND) { do { total -= poids(turns.shift().content); } while (turns.length > 1 && turns[0].role !== "user"); }
    const input = [{ role: "user", content: consignes }, ...turns];
    let premier = 0, morceaux = 0;
    try {
      const options = { onText: ({ text }) => { premier = premier || Date.now(); morceaux++; onText(text); }, cache: false }; // cache:false = chaque tour d'un chat (sample.d.ts:445-447)
      if (signal) options.signal = signal; // jamais de membre `signal: undefined` (sample.d.ts:315-316 : doit être un AbortSignal)
      const res = await sample(input, options);
      noter("ok", { octets: total, tours: input.length, premierTexteMs: premier - t0, totalMs: Date.now() - t0, morceaux, tronquee: !!res.truncated, niveau: res.modelTierApplied || null });
      return res.text;
    } catch (e) {
      // sample.d.ts:624-642 : le rejet est un objet simple {code, message, text?, reason?}, pas une Error.
      const code = e && typeof e.code === "string" ? e.code : e && e.name === "AbortError" ? "cancelled" : "upstream_error";
      noter(code, { raison: (e && e.reason) || null, octets: total, tours: input.length, apresTexte: morceaux > 0, totalMs: Date.now() - t0 });
      if (code === "refused") onText(""); // sample.d.ts:701-704 « Any partial is withdrawn: clear what you showed »
      throw fail(code, { reason: (e && e.reason) || null });
    }
  };
})();

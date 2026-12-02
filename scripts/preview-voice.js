// Pont vocal de l'aperçu Confie : expose window.confieVoice à l'application.
// À inclure dans le <script> en ligne de scripts/build-preview.mjs, à côté de window.confieBridge.
// Chaque appel reste dans le contrat 0.2.99 (tts.d.ts, dictation.d.ts, claude.d.ts, permissions.d.ts).
// Les citations « ... » sont recopiées du contrat ; [tts:N] = ligne N de tts.d.ts, [dic:N] = dictation.d.ts.
//
// CE QUE L'APPLICATION DOIT FAIRE QUAND LA VOIX DE LA PLATEFORME EST ABSENTE (available().tts === false) :
//   attendu sur iPhone avec le contrat 0.2.99 : « null means this view cannot speak (Safari, Firefox,
//   the Claude mobile apps, ... » [tts:12-16]. Alors : 1) le texte reste affiché (« design for absence:
//   the text must be on screen too » [tts:16-17]) ; 2) le choix « voix naturelle » est masqué ;
//   3) l'app garde sa voix actuelle de l'appareil (expo-speech), présentée comme « voix de l'appareil ».
//   Interdit en revanche après un refus "not_granted" : « do not say the text another way (the browser's
//   own voice would override their choice) » [tts:113-116].
(() => {
  "use strict";

  // « type Voice = "buttery" | "airy" | "glassy" | "rounded" » [tts:51]. Aucun genre n'est décrit.
  const VOICES = ["buttery", "airy", "glassy", "rounded"];
  let voiceNames = VOICES; // remplacé par la réponse de voices() : « The voice names this platform has now » [tts:266-267]
  // « text is plain text, 1 to 2,000 characters » [tts:142]. Marge : le contrat ne dit pas comment il compte.
  const MAX_CHARS = 1800;
  // « more than 100 lines » => "invalid_argument" [tts:102] ; « At most 100 lines may be waiting » [tts:220-221].
  const MAX_LINES = 100;
  // « today 0.7 to 1.5: a number outside that is brought to the nearer of the two » [tts:168-169].
  const RATE_MIN = 0.7;
  const RATE_MAX = 1.5;
  const noop = () => {};

  // Que faire pour chaque code (fin de lecture ou rejet). hide = masquer le haut-parleur ; tap = attendre un
  // nouveau toucher ; wait = réessayer plus tard, jamais en boucle ; deviceVoice = la voix de l'appareil est permise.
  const ADVICE = {
    absent: { hide: true, deviceVoice: true }, // use("tts") === null [tts:12-18]
    completed: {}, stopped: {}, replaced: {}, // lecture finie, arrêtée par la page, ou remplacée [tts:62-64]
    viewer_stopped: { tap: true }, // « until a speak() or add() that comes straight from a click » [tts:67-69]
    no_gesture: { tap: true }, // « has not yet clicked or typed in this page since it loaded » [tts:104-107]
    busy: { wait: true }, // « the platform is using the microphone, or is asking the viewer something; wait » [tts:108-109]
    interrupted: { wait: true }, // « the platform's microphone, or a question it put to them » [tts:70-71]
    hidden: {}, // « the view was hidden or left » [tts:72]
    time_limit: { tap: true }, // « stayed paused longer than the platform allows » [tts:73-74]
    rate_limited: { wait: true, tap: true }, // « try again later » [tts:75-76] ; « a fresh press ... is still needed » [tts:136-137]
    not_granted: { hide: true }, // « hide your speaker control, do not retry on your own » [tts:113-116]
    unavailable: { hide: true }, // « not available to this viewer just now; hide your speaker control » [tts:79-80]
    upstream_error: { tap: true }, // « the speech service or the sound failed » [tts:81-82] : relecture à la demande seulement
    invalid_argument: {}, // « fix the call » [tts:100] : erreur de programme, pas de l'utilisateur
    dismissed: { tap: true }, // dictée : « a later click may ask again » [dic:73-74]
  };
  const known = (code) => (Object.prototype.hasOwnProperty.call(ADVICE, code) ? code : "upstream_error"); // « Treat an unknown reason as "upstream_error" » [tts:83]
  const err = (code, message, more) => Object.assign({ code, message: message || code }, more || {});
  const normalize = (e) => {
    if (e && typeof e.code === "string") return err(known(e.code), String(e.message || e.code), { reason: e.reason ? known(e.reason) : undefined, retryAfterMs: typeof e.retryAfterMs === "number" ? e.retryAfterMs : undefined });
    return err("upstream_error", String((e && e.message) || e || "erreur"));
  };

  // « claude.use(name) — the one way to reach a capability » ; null = absent ; pas de window.claude du tout
  // sur une copie hors plateforme ; « it resolves null after 10 s » si l'hôte ne répond pas [claude.d.ts:2-30].
  const use = (name) => {
    try {
      const c = window.claude;
      if (!c || typeof c.use !== "function") return Promise.resolve(null);
      return Promise.resolve(c.use(name)).then((ns) => ns || null, () => null);
    } catch (_) { return Promise.resolve(null); }
  };

  // ————— Parole —————
  let T = null; // l'espace de noms tts : « frozen ... Call them and keep the reference » [claude.d.ts:32-36]
  let ttsSettled = false;
  let tts = { state: "idle", reason: undefined };
  let off = null; // "not_granted" | "unavailable" : haut-parleur masqué jusqu'au rechargement
  let needsTap = false; // après l'arrêt par la personne ou un rejet "no_gesture"
  let closed = false; // lecture finie avant la fin : ne plus rien ajouter
  const stateHandlers = new Set();
  const lineHandlers = new Set();
  const snapshot = () => ({
    present: !!T, state: tts.state, reason: tts.reason,
    showStop: tts.state !== "idle", // « whenever the state is not "idle", show your own Stop » [tts:7-8]
    hide: off, needsTap,
  });
  const emit = () => { const s = snapshot(); stateHandlers.forEach((h) => { try { h(s); } catch (_) { /* l'app */ } }); };

  const ttsReady = use("tts").then((t) => {
    T = t; ttsSettled = true;
    if (!T) return;
    try {
      // « Only a return to "idle" carries reason » [tts:279-280].
      T.onState((e) => {
        const state = e && e.state;
        const reason = state === "idle" && e.reason ? known(e.reason) : undefined;
        tts = { state, reason };
        if (state === "starting" || state === "speaking") needsTap = false;
        if (reason && reason !== "completed" && reason !== "replaced") closed = true; // « stop adding, because a later add() may start a new reading » [tts:221-223]
        if (reason === "viewer_stopped") needsTap = true;
        if (reason === "not_granted" || reason === "unavailable") off = reason;
        emit();
      });
      T.onLine((e) => { lineHandlers.forEach((h) => { try { h({ line: e.line, id: e.id }); } catch (_) { /* l'app */ } }); });
    } catch (_) { /* une plateforme plus ancienne */ }
  });

  // Coupe un texte trop long en morceaux d'au plus MAX_CHARS : fin de paragraphe, sinon de phrase, sinon espace.
  const splitText = (raw) => {
    let text = String(raw).trim();
    const out = [];
    while (text.length > MAX_CHARS) {
      const head = text.slice(0, MAX_CHARS);
      let cut = head.lastIndexOf("\n\n");
      if (cut < MAX_CHARS / 2) cut = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "), head.lastIndexOf("… ")) + 1;
      if (cut < MAX_CHARS / 2) cut = head.lastIndexOf(" ");
      if (cut < 1) cut = MAX_CHARS;
      out.push(text.slice(0, cut).trim());
      text = text.slice(cut).trim();
    }
    if (text) out.push(text);
    return out.filter(Boolean);
  };
  // « a value that is not a finite number is read at 1 (null counts as none named) » [tts:169-171] : on n'envoie qu'un nombre fini.
  const rateOf = (r) => (typeof r === "number" && Number.isFinite(r) ? Math.min(RATE_MAX, Math.max(RATE_MIN, r)) : undefined);
  const common = (src, dst) => {
    // « A name the platform does not have is read in the default voice » [tts:161-163] : on n'envoie qu'un nom du contrat.
    if (voiceNames.includes(src.voice)) dst.voice = src.voice;
    const rate = rateOf(src.rate);
    if (rate !== undefined) dst.rate = rate;
    // « A value that is not a string is "invalid_argument" » [tts:187-188].
    if (typeof src.language === "string" && src.language) dst.language = src.language;
    return dst;
  };
  const prepare = (what, opts) => {
    const lines = [];
    for (const item of Array.isArray(what) ? what : [what]) {
      const line = typeof item === "string" ? { text: item } : item;
      if (!line || typeof line.text !== "string") continue;
      for (const text of splitText(line.text)) {
        const l = common(line, { text });
        if (typeof line.id === "string" && line.id) l.id = line.id.slice(0, 64); // « up to 64 characters » [tts:145]
        lines.push(l);
      }
    }
    if (!lines.length) throw err("invalid_argument", "rien à dire"); // « no text » [tts:100]
    if (lines.length > MAX_LINES) throw err("invalid_argument", "plus de 100 lignes");
    return { lines, options: common(opts || {}, {}) };
  };
  const remember = (e) => {
    if (e.code === "no_gesture") needsTap = true;
    if (e.code === "not_granted" || e.code === "unavailable") off = e.code;
    if (e.code === "no_gesture" || off) emit();
    return e;
  };
  // Appel direct, sans rien attendre avant : un appel fait dans un toucher doit rester « straight from a click » [tts:67-69].
  const say = (method, what, opts) => {
    if (!ttsSettled) return ttsReady.then(() => say(method, what, opts));
    if (!T) return Promise.reject(err("absent", "voix de la plateforme absente sur cet appareil"));
    if (off) return Promise.reject(err(off, "lecture à voix haute coupée")); // « do not retry on your own » [tts:115]
    if (method === "add" && closed) return Promise.reject(err("stopped", "la lecture s'est arrêtée", { reason: tts.reason })); // [tts:221-223]
    let pending;
    try {
      const a = prepare(what, opts);
      if (method === "speak") closed = false;
      pending = T[method](a.lines, a.options); // « Rejects, never throws, with a SpeakError » [tts:209]
    } catch (e) { return Promise.reject(remember(normalize(e))); }
    return Promise.resolve(pending).then((r) => ({ playedMs: (r && r.playedMs) || 0 }), (e) => { throw remember(normalize(e)); });
  };
  // « it can reject with a SpeakError ..., so catch them too » [tts:229-232] : ces appels ne rejettent jamais ici.
  const quiet = (name, arg) => { try { return T && typeof T[name] === "function" ? Promise.resolve(T[name](arg)).then(() => true, () => false) : Promise.resolve(false); } catch (_) { return Promise.resolve(false); } };

  // ————— Dictée (facultative) —————
  let D = null;
  let dict = { state: "idle", reason: undefined };
  let dictOff = null; // "not_granted" | "unavailable" : micro masqué
  let frenchRefused = false; // la plateforme a refusé « fr » : on retente sans langue au toucher suivant [dic:46-49]
  let session = null;
  const dictHandlers = new Set();
  const dictSnapshot = () => ({ present: !!D, state: dict.state, reason: dict.reason, hide: dictOff });
  const emitDict = () => { const s = dictSnapshot(); dictHandlers.forEach((h) => { try { h(s); } catch (_) { /* l'app */ } }); };
  // « trim a leading space when the field is empty » [dic:132-133].
  const heard = (s) => (s.finals + (s.partial ? " " + s.partial : "")).replace(/\s+/g, " ").trim();
  const meaningful = (text) => (text.match(/\p{L}/gu) || []).length >= 2; // même règle que mobile/src/lib/voice.ts:184
  const endSession = (s) => { if (s.timer) clearTimeout(s.timer); s.timer = null; if (session === s) session = null; };
  const refuse = (code) => {
    if (code === "not_granted") dictOff = "not_granted"; // « don't ask again on your own » [dic:70-72]
    if (code === "unavailable") { if (session && session.language) frenchRefused = true; else dictOff = "unavailable"; } // [dic:45-49]
  };
  const finish = () => {
    const s = session;
    if (!s || s.ending || !meaningful(heard(s))) return false;
    s.ending = true;
    if (s.timer) clearTimeout(s.timer);
    // « Resolves once the last words have been delivered to onFinal » [dic:117-119] : le micro est rendu avant de parler.
    let stopping;
    try { stopping = D.stop(); } catch (e) { stopping = Promise.reject(e); }
    Promise.resolve(stopping).catch(noop).then(() => { if (session !== s) return; const text = heard(s); endSession(s); if (s.handlers.onEndOfSpeech) s.handlers.onEndOfSpeech(text); });
    return true;
  };
  const changed = (s) => {
    if (s.handlers.onPartial) s.handlers.onPartial(heard(s));
    if (s.timer) clearTimeout(s.timer);
    s.timer = heard(s) ? setTimeout(finish, s.partial ? s.silenceMs : s.afterFinalMs) : null;
  };
  const dictReady = use("dictation").then((d) => {
    D = d;
    if (!D) return;
    try {
      D.onState((e) => {
        const state = e && e.state;
        const reason = state === "idle" && e.reason ? known(e.reason) : undefined;
        dict = { state, reason };
        const s = session;
        if (reason && s && !s.ending && s.started && reason !== "stopped") {
          // Arrêt venu d'ailleurs : bouton Stop de la plateforme, page masquée, limite de 60 minutes… [dic:37-53]
          refuse(reason); const text = heard(s); endSession(s);
          if (s.handlers.onStopped) s.handlers.onStopped(reason, text);
        }
        emitDict();
      });
      D.onPartial((e) => { const s = session; if (s && !s.ending) { s.partial = e.text; changed(s); } }); // « Each call REPLACES the previous guess » [dic:125-127]
      D.onFinal((e) => { const s = session; if (s) { s.finals += e.text; s.partial = ""; if (!s.ending) changed(s); } }); // « append it as is » [dic:130-132]
    } catch (_) { /* une plateforme plus ancienne */ }
  });

  // listen() DOIT être appelé dans le gestionnaire du toucher, sans rien attendre avant :
  // « Call it FROM the viewer's click or key press on your control, synchronously » [dic:104-105].
  // Conséquence : après une réponse lue, le micro ne se rouvre PAS tout seul ; il faut un nouveau toucher.
  const listen = (handlers, opts) => {
    const h = handlers || {};
    const fail = (code) => { if (h.onError) h.onError(code); return false; };
    if (!D) return fail("absent");
    if (dictOff) return fail(dictOff);
    if (session) { endSession(session); }
    const language = frenchRefused ? undefined : "fr"; // « name one only when the page needs it » [dic:97-100] : Confie est en français
    const s = session = { handlers: h, finals: "", partial: "", language, timer: null, ending: false, started: false, silenceMs: (opts && opts.silenceMs) || 2000, afterFinalMs: (opts && opts.afterFinalMs) || 1300 };
    // Ouvrir le micro pendant une lecture y met fin de toute façon (« interrupted » [tts:70-71]) ; on l'arrête nous-mêmes, sans attendre.
    if (T && tts.state !== "idle") quiet("stop");
    let starting;
    try { starting = D.start(language ? { language } : undefined); } catch (e) { starting = Promise.reject(e); }
    Promise.resolve(starting).then(
      () => { if (session === s) { s.started = true; if (h.onStart) h.onStart(); } },
      (e) => { const n = normalize(e); if (session !== s) return; refuse(n.code); endSession(s); emitDict(); if (h.onError) h.onError(n.code, n.message); },
    );
    return true;
  };

  window.confieVoice = {
    /** { tts, dictation, voices, french } — peut prendre jusqu'à 10 s ; l'app s'affiche sans attendre [claude.d.ts:24-30]. */
    available: () => Promise.all([ttsReady, dictReady]).then(async () => {
      if (!T) return { tts: false, dictation: !!D, voices: [], french: null };
      // « The voice names this platform has now, the default first » [tts:266-267] ; voices() peut rejeter [tts:229-232].
      const voices = await Promise.resolve().then(() => T.voices()).then((v) => (Array.isArray(v) && v.length ? v.filter((x) => typeof x === "string") : VOICES), () => VOICES);
      voiceNames = voices;
      // « await t.languages?.().catch(() => undefined) gives undefined there » [tts:273-274] : french === null = inconnu.
      const langs = await Promise.resolve().then(() => (typeof T.languages === "function" ? T.languages() : undefined)).catch(() => undefined);
      return { tts: !off, dictation: !!D && !dictOff, voices, french: Array.isArray(langs) ? langs.includes("fr") : null };
    }),
    /** Dire maintenant (remplace la lecture en cours) [tts:193-215]. lines : texte, ou liste de { text, voice?, rate?, language?, id? }. */
    speak: (lines, opts) => say("speak", lines, opts),
    /** Dire à la suite, sans nouveau toucher [tts:217-227]. Un paragraphe ou une réponse par appel, pas une phrase [tts:208-209]. */
    add: (lines, opts) => say("add", lines, opts),
    stop: () => quiet("stop"),
    pause: () => quiet("pause"),
    resume: () => quiet("resume"),
    /** « Absent on a platform build that predates it: call t.setRate?.(r) » [tts:259-260]. */
    setRate: (rate) => quiet("setRate", rateOf(rate) === undefined ? 1 : rateOf(rate)),
    state: snapshot,
    /** Rappel d'état : appelé tout de suite avec l'état courant, puis à chaque changement. Renvoie une fonction de désabonnement. */
    onState: (handler) => { stateHandlers.add(handler); Promise.resolve().then(() => { if (stateHandlers.has(handler)) handler(snapshot()); }); return () => { stateHandlers.delete(handler); }; },
    onLine: (handler) => { lineHandlers.add(handler); return () => { lineHandlers.delete(handler); }; },
    advice: (code) => Object.assign({ hide: false, tap: false, wait: false, deviceVoice: false }, ADVICE[known(code)]),
    /** Bouton « Réactiver la lecture » seulement : « Call it when the viewer asks for it (a button), never on load » [permissions.d.ts:72-77]. */
    openPermissions: () => use("permissions").then((p) => (p ? p.manage() : Promise.reject(err("unavailable")))).then(() => { off = null; dictOff = null; emit(); emitDict(); return true; }, () => false),
    dictation: {
      listen,
      /** « J'ai fini » : envoie sans attendre le silence. */
      finish,
      /** Ferme le micro et abandonne ce qui était en cours. */
      cancel: () => { const s = session; if (s) endSession(s); try { return D ? Promise.resolve(D.stop()).then(() => true, () => false) : Promise.resolve(false); } catch (_) { return Promise.resolve(false); } },
      state: dictSnapshot,
      onState: (handler) => { dictHandlers.add(handler); Promise.resolve().then(() => { if (dictHandlers.has(handler)) handler(dictSnapshot()); }); return () => { dictHandlers.delete(handler); }; },
    },
  };
})();

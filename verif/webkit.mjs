// Parcours de l'aperçu dans un VRAI moteur WebKit (la famille de Safari), via WebKitGTK.
// Ce n'est pas Safari sur iPhone (pas de clavier iOS, pas la même application), mais c'est le même
// moteur de rendu et de JavaScript. Lancer avec : npm run webkit
// Installation (Ubuntu) : apt-get install -y webkit2gtk-driver xvfb
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIR = path.join(ROOT, "mobile/dist-preview");
const SHOTS = process.env.WEBKIT_SHOTS || "";
const SKELETON = '<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><style>:root{color-scheme:light;box-sizing:border-box;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}html{scroll-padding-top:env(safe-area-inset-top,0px)}body{margin:0;padding:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif;background:#fff;color:#000}img{max-width:100%}[hidden]:not([hidden=until-found i]){display:none!important}</style></head><body>';
const INJECT = `<script>
window.__errors = [];
addEventListener("error", (e) => __errors.push(String(e.message || (e.target && e.target.src)) + " @" + String(e.filename || "").slice(-24) + ":" + e.lineno), true);
addEventListener("unhandledrejection", (e) => __errors.push("rejet: " + String((e.reason && (e.reason.message || e.reason.code)) || e.reason)));
window.__tts = [];
const __sample = Object.assign(async (input, opts) => { opts && opts.onText && opts.onText({ text: "Je t'entends." }); await new Promise((r) => setTimeout(r, 100)); const text = "Je t'entends. Raconte-moi ce qui pèse le plus."; opts && opts.onText && opts.onText({ text }); return { text, truncated: false }; }, { limits: async () => ({}) });
window.claude = { use: async (n) => (n === "sample" ? __sample : null) };
</script>`;

export async function webkit({ quiet = false } = {}) {
  if (spawnSync("which", ["WebKitWebDriver"]).status !== 0 || spawnSync("which", ["xvfb-run"]).status !== 0) return { ok: false, skipped: true, failures: ["WebKitWebDriver ou xvfb absent sur cette machine"], steps: 0 };
  if (!process.env.DISPLAY) {
    // Pas d'écran : on se relance sous un écran virtuel.
    const r = spawnSync("xvfb-run", ["-a", "-s", "-screen 0 1280x1024x24", process.execPath, fileURLToPath(import.meta.url), "--json"], { encoding: "utf8", timeout: 240000, env: process.env });
    try { return JSON.parse(r.stdout.trim().split("\n").at(-1)); } catch { return { ok: false, failures: ["WebKit ne s'est pas lancé : " + String(r.stderr || r.stdout).slice(-200)], steps: 0 }; }
  }
  const page = SKELETON + INJECT + fs.readFileSync(path.join(DIR, "preview.html"), "utf8") + "</body></html>";
  const srv = http.createServer((q, r) => {
    if (q.url.endsWith("/app.js")) { r.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" }); return r.end(fs.readFileSync(path.join(DIR, "app.js"))); }
    r.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); r.end(page);
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + srv.address().port;
  const port = await new Promise((r) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
  const drv = spawn("WebKitWebDriver", ["--port=" + port], { stdio: "ignore" });
  const D = "http://127.0.0.1:" + port;
  const wd = async (m, p, b) => { const r = await fetch(D + p, { method: m, headers: { "Content-Type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(JSON.stringify(j.value).slice(0, 200)); return j.value; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 80; i++) { try { await wd("GET", "/status"); break; } catch { await sleep(100); } }
  const failures = []; let steps = 0; let engine = "";
  let S = null;
  try {
    const c = await wd("POST", "/session", { capabilities: { alwaysMatch: { "webkitgtk:browserOptions": { args: ["--automation"] } } } });
    S = "/session/" + c.sessionId; engine = `${c.capabilities.browserName} ${c.capabilities.browserVersion}`;
    const ex = (script, args = []) => wd("POST", S + "/execute/async", { script, args });
    await wd("POST", S + "/window/rect", { width: 390, height: 844, x: 0, y: 0 }).catch(() => {});
    await wd("POST", S + "/url", { url: base + "/" });
    // Dans la page : attendre un élément au premier plan (par testid, texte exact ou libellé) puis éventuellement le toucher ou y écrire.
    const ACT = `
      const [how, what, action, value, done] = arguments;
      const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
      const find = () => {
        let list = [];
        if (how === "tid") list = [...document.querySelectorAll('[data-testid="' + what + '"]')];
        else if (how === "label") list = [...document.querySelectorAll('[aria-label="' + what + '"]')];
        else if (how === "tab") list = [...document.querySelectorAll('[role="tab"][aria-label="' + what + '"]')];
        else list = [...document.querySelectorAll("#root *, [role=dialog] *, body > div *")].filter((e) => e.children.length === 0 && (how === "text" ? e.textContent.trim() === what : new RegExp(what).test(e.textContent)));
        list = list.filter(vis);
        return list[list.length - 1] || null;
      };
      const t0 = Date.now();
      (function tick() {
        const el = find();
        if (!el) { if (Date.now() - t0 > 7000) return done({ ok: false }); return setTimeout(tick, 120); }
        if (action === "click") { (el.closest('[role="button"],[role="tab"],[role="radio"],[role="switch"],[role="checkbox"],a,button') || el).click(); }
        if (action === "type") { const set = Object.getOwnPropertyDescriptor(el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value").set; el.focus(); set.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); }
        done({ ok: true, text: (el.innerText || "").slice(0, 80), font: getComputedStyle(el).fontFamily });
      })();`;
    let n = 0;
    const step = async (name, fn) => {
      steps++; n++;
      try { await fn(); } catch (e) { failures.push(`${name} — ${String(e.message).slice(0, 140)}`); }
      await sleep(350);
      const errs = await wd("POST", S + "/execute/sync", { script: "const e = window.__errors || []; const c = e.slice(); e.length = 0; return c;", args: [] }).catch(() => []);
      for (const e of errs) failures.push(`${name} — erreur JavaScript : ${String(e).slice(0, 140)}`);
      if (SHOTS) fs.writeFileSync(`${SHOTS}/wk-${String(n).padStart(2, "0")}.png`, Buffer.from(await wd("GET", S + "/screenshot"), "base64"));
    };
    const act = async (how, what, action = "", value = "") => { const r = await ex(ACT, [how, what, action, value]); if (!r.ok) throw new Error(`introuvable : ${what}`); return r; };

    await step("écran de bienvenue, titres en Fraunces", async () => { const r = await act("re", "^Tu peux tout dire"); if (!/Fraunces/.test(r.font)) throw new Error("police des titres : " + r.font); await act("text", "Commencer", "click"); });
    await step("onboarding : prénom", async () => { await act("tid", "onboarding"); await act("label", "Ton prénom ou un surnom", "type", "Léa"); await act("text", "Continuer", "click"); });
    await step("onboarding : sujets", async () => { await act("text", "Stress et anxiété", "click"); await act("text", "Continuer", "click"); });
    await step("onboarding : plusieurs styles cochés", async () => { await act("tid", "style-franche", "click"); await act("tid", "style-positive", "click"); await act("text", "Continuer", "click"); await act("text", "En général, tu préfères…"); });
    await step("onboarding : fin et entrée", async () => { await act("text", "Continuer", "click"); await act("text", "Quelques réglages"); await act("text", "Continuer", "click"); await act("label", "J'ai compris et j'accepte", "click"); await act("text", "Entrer", "click"); await act("tid", "home"); });
    await step("accueil : écrire et recevoir une réponse", async () => { await act("tid", "home-input", "type", "Je suis stressée"); await act("tid", "home-send", "click"); await act("re", "Raconte-moi ce qui pèse"); });
    await step("deuxième message", async () => { await act("tid", "composer", "type", "Et je dors mal"); await act("tid", "send", "click"); await sleep(600); await act("text", "Et je dors mal"); });
    await step("recharger en pleine conversation : l'app revient", async () => { await wd("POST", S + "/refresh", {}); await act("tid", "home"); await act("re", "^Reprendre : Je suis stressée"); });
    await step("onglets Journal, Exercices, Progrès, Profil", async () => { for (const t of ["Journal", "Exercices", "Progrès", "Profil"]) { await act("tab", t, "click"); await sleep(250); } await act("tid", "profile"); });
    await step("humeur depuis l'accueil", async () => { await act("tab", "Accueil", "click"); await act("tid", "home-mood-4", "click"); await act("tid", "mood-save", "click"); await act("re", "^Aujourd'hui : plutôt bien"); });
  } catch (e) { failures.push("WebKit — " + String(e.message).slice(0, 160)); }
  if (S) await wd("DELETE", S).catch(() => {});
  drv.kill(); srv.close();
  if (!quiet) console.log(failures.length ? `WebKit (${engine}) : ${failures.length} échec(s) sur ${steps} étapes\n` + failures.map((x) => "  ❌ " + x).join("\n") : `WebKit (${engine}) : ${steps} étapes réussies, aucune erreur JavaScript`);
  return { ok: failures.length === 0, failures, steps, engine };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const json = process.argv.includes("--json");
  const r = await webkit({ quiet: json });
  if (json) console.log(JSON.stringify(r));
  process.exit(r.ok ? 0 : 1);
}

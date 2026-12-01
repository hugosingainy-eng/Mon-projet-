// Contrôle de chaque écran sur plusieurs tailles de téléphone, dans l'aperçu publié.
// Cherche : débordement horizontal, éléments qui sortent de l'écran, zones tactiles trop petites,
// textes trop petits, textes coupés. Lancer avec : npm run audit:mobile
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIR = path.join(ROOT, "mobile/dist-preview");
const SHOTS = process.env.AUDIT_SHOTS || "";

const SIZES = [["petit iPhone", 320, 568], ["iPhone", 390, 844], ["grand Android", 412, 915]];
const ROUTES = ["/", "/journal", "/exercices", "/progres", "/profil", "/humeur?m=3", "/ecrire", "/exercice/coherence", "/exercice/cnv-message", "/videos", "/memoire", "/confidentialite", "/aide", "/conversations", "/chat/c1", "/voix?id=c1", "/bienvenue", "/onboarding"];

const day = (n) => { const d = new Date(Date.now() - n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const P = (state, version = 1) => JSON.stringify({ state, version });
const SEED = {
  "confie.settings": P({ onboarded: true, consentAt: 1, name: "Maximilienne", topics: [], styles: ["douce", "franche", "analyse"], frankness: 2, defaultMode: "ecoute", memory: "on", prefersVoice: false, notifications: false, appearance: "light", voiceId: null, voiceRate: 1, showTranscript: true, shareJournalWithAi: false }, 2),
  "confie.chats": P({ chats: { c1: { id: "c1", title: "Une conversation au titre vraiment très long pour voir", topic: "stress", mode: "comprendre", temporary: false, createdAt: Date.now(), updatedAt: Date.now(), messages: [
    { id: "a", role: "user", content: "Je suis épuisée, je n'arrive plus à suivre au travail et je dors mal depuis trois semaines.", at: 1 },
    { id: "b", role: "assistant", content: "Trois semaines sans vrai repos, c'est long. Tu tiens debout, mais à quel prix ?\n\nUne chose à essayer ce soir :\n- éteins les écrans **30 minutes** avant de dormir\n- note ce qui tourne dans ta tête\n\nQu'est-ce qui te réveille le plus souvent ?\n\n[[exercice: routine-sommeil]]\n[[video: mieux dormir conseils psychologue sommeil]]", at: 2 },
  ] } } }),
  "confie.memory": P({ items: [{ id: "ab12cd", text: "Maximilienne prépare un concours très exigeant en juin et dort mal depuis plusieurs semaines", at: Date.now(), source: "ia" }] }),
  "confie.wellbeing": P({ moods: [4, 2, 3, 5, 1, 3, 4].map((m, i) => ({ id: "m" + i, day: day(i), at: Date.now() - i * 864e5, mood: m, emotions: ["Anxiété", "Fatigue", "Espoir"], intensity: 3, stress: 4, energy: 2, sleepHours: 6.5, note: "" })), journal: [{ id: "j1", at: Date.now() - 864e5, prompt: null, text: "Aujourd'hui j'ai osé lui dire ce que je ressentais, et ça s'est mieux passé que prévu.", emotions: ["Fierté", "Espoir", "Gratitude", "Calme"], shareWithAi: false, reflection: null }], exerciseLogs: [{ id: "e1", exerciseId: "coherence", at: Date.now(), helpful: true }], goals: [{ id: "g1", text: "Appeler une amie cette semaine et marcher vingt minutes chaque jour", createdAt: 1, doneAt: null }], videos: [{ id: "v1", title: "Comprendre l'anxiété : explications d'une psychologue clinicienne", channel: "Une chaîne au nom assez long", url: "https://www.youtube.com/watch?v=x", why: "anxiété", category: "Anxiété", savedAt: 1 }] }),
};

const frameHtml = () => `<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><style>body{margin:0;font:14px system-ui}[hidden]{display:none!important}</style></head><body>${fs.readFileSync(path.join(DIR, "preview.html"), "utf8")}</body></html>`;

export async function audit({ quiet = false } = {}) {
  if (!fs.existsSync(path.join(DIR, "preview.html"))) return { ok: false, problems: ["l'aperçu n'est pas construit (npm run preview:build)"], pages: 0 };
  const { chromium } = createRequire(import.meta.url)("playwright");
  const html = frameHtml();
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, "http://x").pathname;
    if (p.endsWith("/app.js")) { res.writeHead(200, { "Content-Type": "text/javascript" }); return res.end(fs.readFileSync(path.join(DIR, "app.js"))); }
    if (path.extname(p)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": "text/html" }); res.end(html);
  });
  await new Promise((r) => server.listen(0, r));
  const base = `http://localhost:${server.address().port}`;
  const browser = await chromium.launch();
  const problems = [];
  let pages = 0;

  for (const [label, width, height] of SIZES) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "fr-FR" });
    const page = await ctx.newPage();
    for (const route of ROUTES) {
      const fresh = route === "/bienvenue" || route === "/onboarding";
      await page.addInitScript(([seed, on]) => { for (const k of Object.keys(seed)) { if (on) localStorage.setItem(k, seed[k]); else localStorage.removeItem(k); } }, [SEED, !fresh]);
      await page.goto(base + route);
      await page.waitForTimeout(route.startsWith("/voix") ? 1500 : 900);
      pages++;
      const found = await page.evaluate(() => {
        const out = [];
        const vw = innerWidth;
        const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && parseFloat(s.opacity) > 0.05; };
        // Seul l'écran au premier plan compte (les écrans précédents restent montés derrière).
        const onTopStrict = null; // (les textes recouverts sont détectés séparément, plus bas)
        const onTop = (el) => { const r = el.getBoundingClientRect(); const x = Math.min(vw - 1, Math.max(0, r.left + r.width / 2)), y = r.top + r.height / 2; if (y < 0 || y > innerHeight) return true; const hit = document.elementFromPoint(x, y); return !hit || el.contains(hit) || hit.contains(el) || el.parentElement?.contains(hit); };
        const inHScroller = (el) => { for (let p = el.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if ((s.overflowX === "auto" || s.overflowX === "scroll") && p.scrollWidth > p.clientWidth + 2) return true; } return false; };
        const name = (el) => (el.getAttribute("aria-label") || el.innerText || el.getAttribute("placeholder") || el.tagName).replace(/\s+/g, " ").trim().slice(0, 40);
        if (document.documentElement.scrollWidth > vw + 1) out.push(`la page déborde sur le côté (${document.documentElement.scrollWidth}px pour ${vw}px)`);
        for (const el of document.querySelectorAll("#root *")) {
          if (!visible(el) || !onTop(el)) continue;
          const r = el.getBoundingClientRect();
          const clipped = (() => { for (let p = el.parentElement; p; p = p.parentElement) if (getComputedStyle(p).overflow === "hidden") return true; return false; })();
          if ((r.right > vw + 1 || r.left < -1) && !inHScroller(el) && !clipped && el.children.length === 0 && r.top < innerHeight && r.bottom > 0 && r.width < vw) out.push(`sort de l'écran : « ${name(el)} »`);
          const s = getComputedStyle(el);
          const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
          if (own && parseFloat(s.fontSize) < 12) out.push(`texte trop petit (${s.fontSize}) : « ${name(el)} »`);
          // Un texte raccourci proprement par « … » est voulu ; un mot cassé en deux lignes ne l'est jamais.
          if (own && s.whiteSpace !== "nowrap") {
            for (const node of el.childNodes) {
              if (node.nodeType !== 3) continue;
              const re = /[\p{L}\p{N}'’-]{4,}/gu; let m;
              while ((m = re.exec(node.textContent))) {
                const range = document.createRange(); range.setStart(node, m.index); range.setEnd(node, m.index + m[0].length);
                const tops = new Set([...range.getClientRects()].map((q) => Math.round(q.top)));
                if (tops.size > 1 && !m[0].includes("-")) { out.push(`mot coupé en deux : « ${m[0]} » dans « ${name(el)} »`); break; }
              }
            }
          }
          // Un texte dont le centre est recouvert par autre chose est illisible.
          if (own && r.top >= 0 && r.bottom <= innerHeight && r.width > 0) {
            const hit = document.elementFromPoint(Math.min(vw - 1, Math.max(0, r.left + r.width / 2)), r.top + r.height / 2);
            if (hit && !el.contains(hit) && !hit.contains(el) && !(el.parentElement && el.parentElement.contains(hit) && hit.children.length === 0 && !hit.innerText)) out.push(`texte recouvert : « ${name(el)} » par « ${name(hit)} »`);
          }
        }
        const targets = document.querySelectorAll('[role="button"],[role="link"],[role="tab"],[role="radio"],[role="switch"],[role="checkbox"],a[href],button,input,textarea');
        for (const el of targets) {
          if (!visible(el) || !onTop(el)) continue;
          if (el.closest('[style*="pointer-events: none"]') || getComputedStyle(el).pointerEvents === "none") continue; // décor non cliquable dans une zone tactile plus grande
          const r = el.getBoundingClientRect();
          if (r.top > innerHeight || r.bottom < 0) continue;
          if (r.width < 40 || r.height < 40) out.push(`zone tactile trop petite (${Math.round(r.width)}×${Math.round(r.height)}) : « ${name(el)} »`);
        }
        return [...new Set(out)];
      });
      for (const f of found) problems.push(`[${label} ${width}px] ${route} — ${f}`);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/a-${width}-${route.replace(/\W+/g, "_") || "home"}.png` });
    }
    await ctx.close();
  }
  await browser.close();
  server.close();
  if (!quiet) console.log(problems.length ? `Contrôle téléphone : ${problems.length} défaut(s) sur ${pages} écrans\n` + problems.map((p) => "  • " + p).join("\n") : `Contrôle téléphone : ${pages} écrans sans défaut détecté`);
  return { ok: problems.length === 0, problems, pages };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) { const r = await audit(); process.exit(r.ok ? 0 : 1); }

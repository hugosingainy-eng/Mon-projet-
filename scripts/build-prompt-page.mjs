// Construit la page « prompts Lovable » à partir de docs/PROMPT-LOVABLE.md : chaque prompt y a
// son bouton « Copier », pour un copier-coller en un geste sur téléphone.
// Usage : node scripts/build-prompt-page.mjs [fichier.md] [sortie.html]
//
// Convention du fichier source :
//   # Titre de la page
//   (mode d'emploi : paragraphes, listes numérotées ou à puces)
//   ## Prompt 1 — Nom du prompt
//   (quelques lignes pour la personne : quand le coller, ce qu'on doit obtenir)
//   ~~~prompt
//   …texte à coller dans Lovable…
//   ~~~
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SRC = path.resolve(process.argv[2] || path.join(ROOT, "docs/PROMPT-LOVABLE.md"));
const OUT = path.resolve(process.argv[3] || path.join(ROOT, "dist-prompt/prompt-lovable.html"));

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const inline = (s) =>
  esc(s)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

// Markdown minimal pour les textes destinés à la personne : paragraphes, listes, citations.
function prose(md) {
  const out = [];
  let list = null;
  let para = [];
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(" "))}</p>`); para = []; } };
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of md.split("\n")) {
    const line = raw.replace(/^>\s?/, "").trimEnd();
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const ul = line.match(/^\s*[-•*]\s+(.*)$/);
    if (ol || ul) {
      flushPara();
      const tag = ol ? "ol" : "ul";
      if (list !== tag) { closeList(); out.push(`<${tag}>`); list = tag; }
      out.push(`<li>${inline((ol || ul)[1])}</li>`);
    } else if (!line.trim()) {
      flushPara(); closeList();
    } else if (/^#{3,}\s+/.test(line)) {
      flushPara(); closeList();
      out.push(`<h3>${inline(line.replace(/^#+\s+/, ""))}</h3>`);
    } else {
      closeList();
      para.push(line.trim());
    }
  }
  flushPara(); closeList();
  return out.join("\n");
}

export function parse(md) {
  const title = (md.match(/^#\s+(.+)$/m) || [, "Prompts Lovable"])[1].trim();
  const body = md.replace(/^#\s+.+$/m, "");
  const parts = body.split(/^##\s+/m);
  const intro = parts.shift().trim();
  const sections = parts.map((part) => {
    const nl = part.indexOf("\n");
    const heading = part.slice(0, nl).trim();
    const rest = part.slice(nl + 1);
    const m = rest.match(/^~~~prompt[ \t]*\n([\s\S]*?)\n~~~[ \t]*$/m);
    const prompt = m ? m[1].replace(/\s+$/, "") : null;
    const note = (m ? rest.replace(m[0], "") : rest).trim();
    return { heading, note, prompt };
  });
  return { title, intro, sections };
}

export function build(md) {
  const { title, intro, sections } = parse(md);
  const prompts = sections.filter((s) => s.prompt);
  if (!prompts.length) throw new Error("aucun bloc ~~~prompt trouvé dans le fichier source");
  const data = JSON.stringify(prompts.map((s) => s.prompt)).replace(/</g, "\\u003c");
  const count = (n) => new Intl.NumberFormat("fr-FR").format(n);
  let k = -1;
  const blocks = sections.map((s) => {
    if (!s.prompt) return `<section class="info"><h2>${inline(s.heading)}</h2>${prose(s.note)}</section>`;
    k++;
    return `<section class="prompt" data-k="${k}">
  <h2>${inline(s.heading)}</h2>
  ${s.note ? `<div class="note">${prose(s.note)}</div>` : ""}
  <div class="actions">
    <button type="button" class="copy" id="copy-${k}" data-k="${k}">Copier ce prompt</button>
    <span class="size">${count(s.prompt.length)} caractères</span>
  </div>
  <p class="status" id="status-${k}" role="status" aria-live="polite"></p>
  <details id="details-${k}">
    <summary>Voir le texte</summary>
    <textarea id="text-${k}" readonly rows="14" spellcheck="false" aria-label="Texte du prompt ${k + 1}"></textarea>
  </details>
</section>`;
  }).join("\n");

  return `<title>Prompts Lovable Confie</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600&family=Fraunces:opsz,wght@9..144,600&display=swap">
<style>
/* Mise en page : une seule colonne étroite ; chaque prompt est un bloc avec un grand bouton « Copier ». */
:root {
  --bg: #F6F3EC; --surface: #FCFBF8; --tint: #E7EDE4; --line: #E3DED1;
  --ink: #30483C; --ink-soft: #4C6156; --muted: #66776C; --sage: #A8B9A1;
  --btn: #30483C; --btn-ink: #FCFBF8; --done: #E7EDE4; --done-ink: #30483C;
  --display: "Fraunces", "Iowan Old Style", Georgia, serif;
  --text: "Figtree", system-ui, -apple-system, "Segoe UI", sans-serif;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {
  --bg: #171D19; --surface: #1F2722; --tint: #27322B; --line: #2E3A32;
  --ink: #E9EEE6; --ink-soft: #B5C0B4; --muted: #8C968C; --sage: #A8B9A1;
  --btn: #A8B9A1; --btn-ink: #16201A; --done: #27322B; --done-ink: #E9EEE6; color-scheme: dark } }
:root[data-theme="dark"] {
  --bg: #171D19; --surface: #1F2722; --tint: #27322B; --line: #2E3A32;
  --ink: #E9EEE6; --ink-soft: #B5C0B4; --muted: #8C968C; --sage: #A8B9A1;
  --btn: #A8B9A1; --btn-ink: #16201A; --done: #27322B; --done-ink: #E9EEE6; color-scheme: dark }

* { box-sizing: border-box; }
body { background: var(--bg); color: var(--ink); font: 400 16.5px/1.55 var(--text); -webkit-text-size-adjust: 100%; }
.page { max-width: 680px; margin: 0 auto; padding-block: 28px 56px; padding-left: max(20px, env(safe-area-inset-left, 0px)); padding-right: max(20px, env(safe-area-inset-right, 0px)); display: flex; flex-direction: column; gap: 22px; }
h1 { font: 600 30px/1.2 var(--display); letter-spacing: -0.4px; margin: 0; text-wrap: balance; }
h2 { font: 600 21px/1.25 var(--display); letter-spacing: -0.2px; margin: 0; text-wrap: balance; }
h3 { font: 600 16.5px/1.4 var(--text); margin: 0; }
p, ol, ul { margin: 0; }
ol, ul { padding-left: 1.3em; display: flex; flex-direction: column; gap: 6px; }
a { color: inherit; text-underline-offset: 3px; }
code { font: 500 0.92em var(--text); background: var(--tint); padding: 1px 6px; border-radius: 6px; }
.intro { display: flex; flex-direction: column; gap: 12px; color: var(--ink-soft); }
.intro strong, .note strong { color: var(--ink); font-weight: 600; }
section { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
section.prompt { background: var(--surface); border-radius: 24px; padding: 22px 20px; box-shadow: 0 1px 2px rgba(48, 72, 60, .05), 0 10px 30px rgba(48, 72, 60, .06); }
section.info { color: var(--ink-soft); }
.note { display: flex; flex-direction: column; gap: 8px; color: var(--ink-soft); font-size: 15px; }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; }
.copy { appearance: none; border: 0; cursor: pointer; min-height: 54px; padding: 0 26px; border-radius: 999px; background: var(--btn); color: var(--btn-ink); font: 600 16.5px var(--text); touch-action: manipulation; -webkit-tap-highlight-color: transparent; flex: 1 1 220px; }
.copy:active { opacity: .85; }
.copy:focus-visible, summary:focus-visible, textarea:focus-visible { outline: 3px solid var(--sage); outline-offset: 3px; }
.copy[data-done="1"] { background: var(--done); color: var(--done-ink); }
.size { color: var(--muted); font-size: 14px; font-variant-numeric: tabular-nums; }
.status { min-height: 1.4em; color: var(--ink-soft); font-size: 15px; }
details { border-top: 1px solid var(--line); padding-top: 10px; min-width: 0; }
summary { cursor: pointer; color: var(--ink-soft); font-weight: 500; min-height: 44px; display: flex; align-items: center; border-radius: 8px; }
textarea { width: 100%; min-width: 0; margin-top: 8px; padding: 14px; border: 1px solid var(--line); border-radius: 16px; background: var(--bg); color: var(--ink); font: 400 16px/1.5 var(--text); resize: vertical; }
footer { color: var(--muted); font-size: 14px; }
@media (prefers-reduced-motion: no-preference) { .copy { transition: background-color .2s, color .2s; } }
</style>
<div class="page">
  <h1>${inline(title)}</h1>
  <div class="intro">${prose(intro)}</div>
${blocks}
  <footer>Le texte de ces prompts est aussi dans le projet, fichier <code>docs/PROMPT-LOVABLE.md</code>.</footer>
</div>
<script type="application/json" id="prompts">${data}</script>
<script>
(() => {
  const prompts = JSON.parse(document.getElementById("prompts").textContent);
  const KEY = "confie.prompts.copies";
  let done = {};
  try { done = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) { done = {}; }
  const remember = () => { try { localStorage.setItem(KEY, JSON.stringify(done)); } catch (e) {} };
  const mark = (k) => {
    const b = document.getElementById("copy-" + k);
    b.dataset.done = done[k] ? "1" : "";
    b.textContent = done[k] ? "Copié. Copier encore" : "Copier ce prompt";
  };
  prompts.forEach((text, k) => {
    const area = document.getElementById("text-" + k);
    const status = document.getElementById("status-" + k);
    const details = document.getElementById("details-" + k);
    area.value = text;
    mark(k);
    const fallback = () => {
      // Presse-papiers refusé : on ouvre le texte et on le sélectionne, la personne n'a plus qu'à toucher « Copier ».
      details.open = true;
      area.focus();
      area.select();
      try { area.setSelectionRange(0, text.length); } catch (e) {}
      let ok = false;
      try { ok = document.execCommand("copy"); } catch (e) {}
      if (ok) { done[k] = 1; remember(); mark(k); status.textContent = "Copié. Colle-le maintenant dans Lovable."; }
      else status.textContent = "Le texte est sélectionné : touche « Copier » dans le menu de ton téléphone.";
    };
    document.getElementById("copy-" + k).addEventListener("click", () => {
      status.textContent = "";
      if (!navigator.clipboard || !navigator.clipboard.writeText) return fallback();
      navigator.clipboard.writeText(text).then(() => {
        done[k] = 1; remember(); mark(k);
        status.textContent = "Copié. Colle-le maintenant dans Lovable.";
      }, fallback);
    });
  });
})();
</script>
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const html = build(fs.readFileSync(SRC, "utf8"));
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, html);
  console.log(`Page prête : ${OUT} (${(html.length / 1024).toFixed(0)} Ko)`);
}

// Génère docs/PROMPT-LOVABLE.md à partir du gabarit ci-dessous et des vrais contenus de l'app
// (consignes de l'IA, modes, styles, exercices), pour que rien ne soit recopié à la main.
// Usage : node scripts/build-lovable-prompt.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { SYSTEM_PROMPT, MODES, STYLES } = await import(path.join(ROOT, "prompt.js"));
const { EXERCISES } = await import(path.join(ROOT, "mobile/src/content/exercises.ts"));
const C = await import(path.join(ROOT, "mobile/src/content/modes.ts"));

const list = (o) => Object.entries(o).map(([id, t]) => `- ${id} : ${t}`).join("\n");
const exercices = EXERCISES.map((e) => `### ${e.title} (id : ${e.id} · ${e.category} · ${e.minutes} min)
Objectif : ${e.goal}
Pourquoi : ${e.why}
Étapes :
${e.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}${e.breath ? `\nRespiration guidée : inspire ${e.breath.inhale} s${e.breath.hold ? `, retiens ${e.breath.hold} s` : ""}, expire ${e.breath.exhale} s, ${e.breath.cycles} cycles.` : ""}${e.limits ? `\nLimites : ${e.limits}` : ""}
Source : ${e.source}`).join("\n\n");

const P1 = `Construis une application web en FRANÇAIS, pensée d'abord pour le téléphone (installable comme PWA), appelée « Confie ». C'est un espace d'accompagnement émotionnel par IA : on y parle librement, par écrit ou à voix haute, à toute heure. Confie est une IA et le dit ; elle ne remplace ni psychologue ni médecin.
Promesse affichée : « Tu peux tout dire. Ici, tu n'as pas à faire semblant. »

DANS CE PREMIER MESSAGE, construis seulement : le design, la navigation, l'écran de bienvenue, l'onboarding, l'accueil et l'écran de conversation (avec une réponse factice pour l'instant). Le reste viendra dans mes messages suivants.

DESIGN (à respecter exactement)
- Couleurs clair : fond #F6F3EC (crème), surfaces #FCFBF8, surface teintée #E7EDE4 (sauge clair), sauge #A8B9A1, texte et bouton principal #30483C (vert forêt), texte secondaire #4C6156, texte discret #66776C, accent #C6A77B (sable, rare), alerte #9A6A4F. Jamais de rouge.
- Couleurs sombre : fond #171D19, surfaces #1F2722, surface teintée #27322B, texte #E9EEE6, bouton principal #A8B9A1 avec texte #16201A. Réglage Système / Clair / Sombre.
- Polices Google : titres en « Fraunces » graisse 600 (32 px grand titre, 26, 20) ; texte en « Figtree » 400/500/600 (16,5 px, jamais sous 14 px ; champs de saisie à 16 px minimum pour éviter le zoom sur iPhone).
- Formes : coins 18, 24 et 30 px, boutons en pilule de 54 px de haut. Cartes et puces PLEINES (blanches ; vert forêt quand elles sont choisies), jamais de contour fin. Une seule ombre très légère. Beaucoup d'espace.
- Illustrations vectorielles (SVG) dans la palette : plante en pot, cercles de respiration, carnet avec feuille, pousses qui grandissent. Pas de photo, pas d'emoji, pas de dégradé voyant.
- Ton : tutoiement, phrases courtes, chaleureux sans être mielleux.

NAVIGATION
Barre d'onglets en bas, 5 onglets avec icône au trait et libellé : Accueil, Journal, Exercices, Progrès, Profil. L'onglet actif a une pastille sauge clair. Chaque onglet commence par une carte verte (#E7EDE4, coins 30 px) avec petit texte, titre et illustration à droite.

BIENVENUE
Bloc vert avec illustration botanique, titre « Tu peux tout dire. Ici, tu n'as pas à faire semblant. », texte « Un espace pour toi, à n'importe quelle heure. Parler librement, être écouté, comprendre, avancer. », bouton « Commencer », mention « Confie est une intelligence artificielle. Elle ne remplace ni un psychologue ni un médecin. »

ONBOARDING (6 étapes, barre de progression, bouton « Continuer » et lien « Passer » ; chaque étape s'affiche depuis le haut de la page)
1. « Comment veux-tu que je t'appelle ? » (prénom, facultatif)
2. « De quoi aimerais-tu parler ? » (plusieurs choix) : ${C.TOPICS.filter((t) => t.id !== "autre").map((t) => t.label).join(", ")}
3. « Comment préfères-tu qu'on te parle ? » avec « Tu peux en cocher plusieurs. » : cases à cocher ${C.STYLES.map((s) => `« ${s.label} » (${s.hint})`).join(" ; ")}. Puis « Niveau de franchise » : Tout en douceur / Équilibré / Sans filtre.
4. « En général, tu préfères… » (un choix) : ${C.MODES.map((m) => `« ${m.label} »`).join(", ")}
5. « Quelques réglages », tous désactivés par défaut : Mémoire, Conversation vocale, Rappels.
6. « Avant de commencer » : rappel que c'est une IA, que les messages sont envoyés à un fournisseur d'IA pour répondre, numéros 3114 et 112, interrupteur « J'ai compris et j'accepte » obligatoire, bouton « Entrer ».

ACCUEIL
- En-tête : pastille avec l'initiale, « Bonjour » ou « Bonsoir » + prénom, icônes Historique et Aide urgente.
- Grande carte verte : « Prends un moment pour toi », titre « Comment tu te sens aujourd'hui ? », « Je suis là pour t'écouter. Tu peux prendre ton temps, tu n'as pas besoin de tout expliquer parfaitement. », champ « Écris ce que tu ressens… » avec bouton d'envoi (ouvre la conversation avec ce message), bouton « Commencer une conversation », lien « À voix haute ».
- « Ton humeur du moment » : 5 tuiles colorées avec visage dessiné (du sable au vert) : ${C.MOOD_LABELS.join(", ")}.
- « De quoi veux-tu parler ? » : cases pleines avec icône : ${C.TOPICS.map((t) => t.label).join(", ")}.
- « Pour toi » : cartes illustrées qui défilent : Respirer en paix, Vidéos, Écrire pour soi, S'ancrer.

CONVERSATION
En-tête avec retour, titre, et sous le titre le mode en cours + « changer ». Conversation vide : plante, « Je t'écoute, [prénom]. », « Prends ton temps. Tu n'as pas besoin de tout expliquer parfaitement. », question « Comment veux-tu que je t'aide aujourd'hui ? » avec les 7 modes en puces, et 3 phrases pour démarrer. Messages de la personne en bulle sauge clair à droite ; réponses de l'IA en texte simple à gauche, avec paragraphes, vraies listes à puces et gras. Zone de saisie en bas « Écris ce que tu as sur le cœur… » qui reste visible quand le clavier s'ouvre. Menu : nouvelle conversation, mes conversations, renommer, aide urgente, supprimer (avec confirmation dans l'app).

AIDE URGENTE (toujours accessible, jamais payante)
« Tu n'es pas seul·e. » puis : 3114 Prévention du suicide (gratuit, 24h/24) · 15 SAMU · 112 Urgences · 3919 Violences Femmes Info · 119 Enfance en danger · 114 Urgences par SMS. Mention : numéros valables en France ; Confie ne peut pas appeler les secours.

DONNÉES
Tout fonctionne SANS compte : enregistre réglages, conversations, humeur et journal dans le stockage local du navigateur. Si le stockage est bloqué, l'app marche quand même et prévient que rien ne sera gardé.

RÈGLES DE QUALITÉ (obligatoires)
- Parfait à 320 px de large : aucun mot coupé, rien de rogné, rien qui se chevauche.
- Zones tactiles d'au moins 44 px. Aucune boîte de dialogue du navigateur (confirm/alert) : confirmations dans l'app.
- Aucun contenu rendu invisible par une animation. Aucune page blanche : en cas d'erreur, message clair et bouton « Réessayer ».
- Recharger la page à n'importe quel moment doit toujours rouvrir l'app.`;

const P2 = `Ajoute maintenant la vraie conversation avec l'IA, en utilisant l'IA intégrée de Lovable (sans que j'aie à fournir de clé). Les réponses s'affichent au fil de l'eau. Envoie au maximum les 40 derniers messages.

1) CONSIGNES SYSTÈME : utilise EXACTEMENT le texte ci-dessous, sans le résumer ni le modifier.
<<<DÉBUT DES CONSIGNES
${SYSTEM_PROMPT}
FIN DES CONSIGNES>>>

2) CONTEXTE AJOUTÉ À CHAQUE MESSAGE, après les consignes :
- le mode choisi pour cette conversation, avec ce texte :
${list(MODES)}
- le ou les styles cochés (s'il y en a plusieurs, demander de les combiner) :
${list(STYLES)}
- le niveau de franchise (tout en douceur / équilibré / sans filtre), le prénom, le sujet choisi, l'heure locale ;
- l'état de la mémoire : « DÉSACTIVÉE » ou « ACTIVÉE » suivie de la liste « identifiant — information ».

3) BALISES : l'IA peut finir son message par des balises que l'app retire du texte et transforme :
- [[video: mots-clés]] → carte qui ouvre une recherche YouTube (vrai lien, nouvel onglet). Ne jamais inventer une vidéo.
- [[exercice: identifiant]] → carte ouvrant l'exercice.
- [[urgence]] → carte « Parler à quelqu'un maintenant » vers l'aide urgente.
- [[retenir: phrase]] → ajoute un souvenir (seulement si la mémoire est activée) et affiche « Retenu : … » avec « Annuler ».
- [[oublier: identifiant]] ou [[oublier: tout]], [[memoire: off]] → oublie, vide ou désactive la mémoire.
Une balise en cours d'écriture ne doit jamais apparaître à l'écran.

4) MÉMOIRE : désactivée par défaut. Page « Ce que mon IA retient » : explication, interrupteur, liste modifiable et supprimable, ajout manuel, « Tout effacer ». « Conversation temporaire » : ni enregistrée ni mémorisée.

5) ERREURS : si l'IA ne répond pas, garde le message de la personne et propose « Réessayer ». Bouton pour arrêter une réponse en cours.`;

const P3 = `Ajoute le suivi d'humeur, le journal, les exercices, les progrès et le profil.

HUMEUR : écran « Comment tu te sens, là, maintenant ? » : 5 visages (${C.MOOD_LABELS.join(", ")}), puis facultatif : émotions (${C.EMOTIONS.join(", ")}), intensité, stress, énergie (échelles de 1 à 5), sommeil, commentaire. Toucher un visage sur l'accueil ouvre cet écran avec ce choix déjà fait.

JOURNAL : liste des pages (date, début du texte, émotions) et éditeur : question guidée facultative, texte libre, émotions, suppression avec confirmation. Mention : « Ton journal reste sur ton téléphone. Il n'est jamais partagé avec l'IA, sauf si tu le demandes pour une page précise. » Par page, un interrupteur « Partager cette page avec l'IA » (désactivé par défaut) qui fait apparaître « Demander une réflexion à l'IA ».

EXERCICES : bibliothèque filtrable par catégorie ; fiche avec objectif, pourquoi, étapes, durée, limites, source ; mode guidé pas à pas, ou cercle animé « Inspire / Retiens / Expire » pour la respiration ; à la fin « Est-ce que ça t'a aidé ? » (Oui / Pas vraiment / Passer). Utilise exactement ces contenus :

${exercices}

PROGRÈS (« Ton chemin ») : courbe d'humeur sur 14 jours, tendances de stress et d'énergie en phrases simples, émotions les plus fréquentes, exercices faits, objectifs personnels à cocher. Mention : « Ce sont tes notes personnelles, pas une évaluation médicale. »

PROFIL : prénom ; style (plusieurs choix) ; mode par défaut ; franchise ; mémoire ; voix ; rappels ; apparence ; « Confidentialité et données » avec explication claire, « Exporter mes données » et « Supprimer toutes mes données » (confirmation dans l'app, puis retour à l'écran de bienvenue).

VIDÉOS : thèmes Anxiété, Stress, Amour, Relations, Ruptures, Confiance en soi, Motivation, Sommeil, Gestion des émotions, Pensées négatives, Communication, Solitude ; chaque thème ouvre une recherche YouTube ciblée. Ne jamais inventer de vidéo.`;

const P4 = `Ajoute la voix, uniquement À LA DEMANDE de la personne (tout est désactivé par défaut).

1) VOIX DE CONFIE : dans Profil → Voix, un choix « Voix de femme » / « Voix d'homme ». Je veux des voix NATURELLES, qui sonnent humain, pas des voix robotiques : utilise la fonction de lecture à voix haute intégrée de Lovable (ou ElevenLabs) avec une voix française féminine et une masculine. Bouton « Écouter un exemple ».
2) ÉCOUTER UNE RÉPONSE : sous chaque réponse de l'IA, un petit bouton « Écouter » qui lit cette réponse avec la voix choisie ; le toucher à nouveau arrête la lecture.
3) OPTION « Lire les réponses à voix haute » dans la conversation (désactivée par défaut).
4) MODE VOCAL (bouton « À voix haute ») : écran calme avec un grand cercle animé et quatre commandes en bas (Écrire, Micro, Interrompre, Quitter). États affichés : « Je t'écoute », « Je réfléchis », « Je te réponds ». La personne parle sans tenir de bouton ; l'app transcrit, l'IA répond en deux à quatre phrases courtes, lues avec la voix choisie ; puis l'app réécoute. Toucher le cercle interrompt. Transcription affichable. Si le micro est refusé ou indisponible : explication simple et bouton « Écrire à la place ».
5) HONNÊTETÉ : ces voix sont des voix de synthèse. L'app ne prétend jamais qu'un humain parle, et rappelle qu'elle est une IA.`;

const P5 = `Vérifie et corrige toute l'application, écran par écran, sur un téléphone de 320 px puis de 390 px de large :
- aucun mot coupé au milieu, aucun texte rogné ou recouvert, aucun bouton hors de l'écran ;
- la zone de saisie reste visible quand le clavier s'ouvre (conversation, journal, accueil) ;
- chaque étape de l'onboarding s'affiche depuis le haut, avec son titre ;
- toutes les suppressions demandent confirmation dans l'app et fonctionnent ;
- recharger la page au milieu d'une conversation rouvre l'app et propose « Reprendre » ;
- le thème sombre est lisible partout ;
- l'aide urgente est accessible depuis l'accueil, la conversation et le profil ;
- la mémoire, la voix et le partage du journal sont bien désactivés par défaut.
Donne-moi ensuite la liste de ce que tu as corrigé et de ce qui ne marche pas encore.`;

// Un seul prompt, tout compris : les cinq parties à la suite, à construire dans l'ordre.
const TOUT = `Tu vas construire une application complète. Ce message contient TOUT le cahier des charges, en cinq parties. Construis-les dans l'ordre (1 à 5), sans en sauter, et sans résumer les textes fournis. Si tu dois t'arrêter avant la fin, dis-moi à quelle partie tu t'es arrêté pour que je te demande de continuer.

═══ PARTIE 1 SUR 5 : FONDATIONS ═══
${P1.replace(/DANS CE PREMIER MESSAGE, construis seulement[^\n]*\n\n/, "")}

═══ PARTIE 2 SUR 5 : INTELLIGENCE ARTIFICIELLE ═══
${P2}

═══ PARTIE 3 SUR 5 : HUMEUR, JOURNAL, EXERCICES, PROGRÈS, PROFIL ═══
${P3}

═══ PARTIE 4 SUR 5 : LA VOIX, À LA DEMANDE ═══
${P4}

═══ PARTIE 5 SUR 5 : VÉRIFICATION ═══
Quand tout est construit : ${P5}`;

const md = `# Ton prompt pour Lovable

Lovable construit une **application web** adaptée au téléphone, pas une app React Native : ce prompt lui fait reconstruire Confie sous cette forme, à partir de ce qui a été développé ici.

1. Ouvre [lovable.dev](https://lovable.dev) et crée un nouveau projet.
2. Touche « Copier ce prompt » sur le prompt complet ci-dessous, colle-le dans Lovable, envoie.
3. Regarde le résultat sur ton téléphone.

Lovable fournit une IA intégrée sans clé à créer ; elle se paie en crédits Lovable.

## Le prompt complet, en un seul

Tout en un : copie, colle dans Lovable, envoie. C'est celui-ci qu'il te faut.

~~~prompt
${TOUT}
~~~

## Si Lovable s'arrête en route

Un prompt aussi long peut être construit en plusieurs fois. Si Lovable s'arrête, écris-lui : « Continue à partir de la partie où tu t'es arrêté ».

## Si quelque chose ne va pas

- Dis à Lovable quel écran pose problème et ce que tu as touché juste avant.
- Demande une seule correction par message.
- Ce prompt n'a pas été essayé dans Lovable : il faudra sans doute quelques allers-retours.
`;
fs.writeFileSync(path.join(ROOT, "docs/PROMPT-LOVABLE.md"), md);
// Le même contenu découpé en cinq messages, en secours (non affiché sur la page).
const etapes = `# Confie pour Lovable, en cinq étapes

À utiliser seulement si le prompt complet ne passe pas d'un coup.

## Prompt 1 — Les fondations

Design, navigation, bienvenue, onboarding, accueil et écran de conversation.

~~~prompt
${P1}
~~~

## Prompt 2 — L'intelligence artificielle

La vraie conversation, avec les consignes complètes de Confie, les modes, les styles et la mémoire.

~~~prompt
${P2}
~~~

## Prompt 3 — Humeur, journal, exercices, progrès, profil

Avec les 13 exercices mot pour mot.

~~~prompt
${P3}
~~~

## Prompt 4 — La voix, à la demande

Voix de femme ou d'homme naturelle, écoute d'une réponse, mode vocal.

~~~prompt
${P4}
~~~

## Prompt 5 — Vérification sur téléphone

À coller à la fin, et à recoller après chaque gros changement.

~~~prompt
${P5}
~~~
`;
fs.writeFileSync(path.join(ROOT, "docs/PROMPT-LOVABLE-ETAPES.md"), etapes);
fs.writeFileSync(path.join(ROOT, "docs/PROMPT-LOVABLE.txt"), TOUT + "\n");
console.log(`prompt complet : ${TOUT.length} caractères`);
for (const [n, p] of [P1, P2, P3, P4, P5].entries()) console.log(`prompt ${n + 1} : ${p.length} caractères`);

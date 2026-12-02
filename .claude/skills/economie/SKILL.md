---
name: economie
description: Mode économie de tokens pour le projet Confie. À utiliser UNIQUEMENT quand le propriétaire le demande explicitement (« mode économie », « utilise moins de tokens », /economie). Ne jamais le charger de soi-même.
disable-model-invocation: true
---

# Économie de tokens sur Confie

Le propriétaire a un quota limité. Chaque token doit servir le résultat.

## Avant d'agir
1. Reformuler la demande en une ligne, puis faire seulement ça.
2. Lire `TASKS.md` (état du projet) plutôt que de réexplorer le code.
3. Chercher avec `grep -n` et lire 20 lignes autour, jamais un fichier entier de plus de 200 lignes.

## Pendant le travail
- **Pas d'agents ni de workflows** sauf si le propriétaire le demande en toutes lettres. Une recherche web : une seule, ciblée.
- Modifier par remplacement ciblé (`Edit`, ou un script Python avec heredoc **entre apostrophes** `<<'EOF'`, sinon le shell abîme les accents graves et les `$`).
- Ne jamais afficher : bundles (`app.js`), `preview.html` (polices en base64), `package-lock.json`, sorties complètes de build. Toujours `| tail -3` ou `| grep`.
- Une seule capture d'écran par changement visuel, à 320 px de large, assemblée en planche si plusieurs écrans.
- Ne pas recharger un skill ou une doc déjà lus dans la conversation.

## Vérifier au plus juste
| Changement | Commande suffisante |
|---|---|
| Texte, style d'un écran | `npm run typecheck` puis `npm run preview:build && npm run parcours` |
| Logique serveur ou consignes IA | `npm test` |
| Mise en page | `npm run audit:mobile` |
| Avant de dire « terminé » | `npm run verif \| grep -E "^Vérif\|❌" -A1` (rejoue tout, une seule fois) |

Ne pas relancer un contrôle qui vient de passer. Le crochet de fin de réponse relance déjà `verif`.

## Répondre
- Français simple, court : ce qui est fait, ce qui ne l'est pas, ce qu'il doit faire. Pas de récit du travail.
- Recopier seulement le total de la vérification et les lignes 🟡/❌ **nouvelles ou changées**.
- Republier l'aperçu une seule fois, à la fin (chaque publication recharge la page sur son téléphone).

## Si le quota est presque atteint
Arrêter tout agent en cours, enregistrer (`git commit` + `push`), noter dans `TASKS.md` où reprendre, et le dire en trois lignes.

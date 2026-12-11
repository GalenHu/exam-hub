# Exam Hub

Un site moderne pour pratiquer les anciens intras et finaux de Polytechnique Montréal, hébergé gratuitement sur GitHub Pages.

- **Tous les cours** : les 679 sigles de Moodle Examen, avec recherche et filtres par département.
- **Mode Moodle sur les vrais examens** : le PDF original à gauche, une feuille de réponses à droite (navigation Q1, Q2…, drapeaux, minuterie, « Terminer la tentative »). Les questions et le barème sont lus dans le PDF quand c'est possible. Après la remise, la solution s'ouvre à côté et tu corriges chaque question (Bonne / Partielle / Mauvaise) : la note est calculée sur le barème, avec l'historique des tentatives.
- **Quiz d'entraînement** : questions originales sur la matière (INF1015, INF2010, INF2610, INF3405, LOG2440), dans un ordre aléatoire, avec explication immédiate, « Refaire mes erreurs », filtres par thème et un mode examen chronométré.
- **Progression** : tout reste dans le navigateur (localStorage), avec export/import.
- Mode sombre, responsive, aucune étape de build.

Les fichiers viennent de [o-benz/OverEngineered](https://github.com/o-benz/OverEngineered) (lus directement depuis GitHub) et de tes propres fichiers dans `site/exams/`.

## Mettre en ligne

1. Crée un dépôt sur GitHub et pousse ce dossier sur la branche `main`.
2. Dans le dépôt : **Settings → Pages → Source : GitHub Actions**.
3. Le workflow `.github/workflows/pages.yml` publie le site à chaque push, et chaque lundi pour récupérer les nouveaux fichiers d'OverEngineered.

## Ajouter des examens

Dépose les fichiers dans `site/exams/` en suivant la même structure qu'OverEngineered (voir `site/exams/README.md`) :

```
site/exams/INF/INF1015/Intra/A24.pdf
site/exams/INF/INF1015/Final/H25Q.pdf   (énoncé)
site/exams/INF/INF1015/Final/H25S.pdf   (solution, associée automatiquement)
```

## Ajouter un quiz

Crée `site/quizzes/<id>.json` (voir `inf2610-processes.json`). Types : `single`, `multi`, `tf` (0 = vrai, 1 = faux), `short` (liste de réponses acceptées), `numeric` (avec `tolerance`), `match` (`pairs: [[gauche, droite], …]` et `distractors` optionnels). Les réponses `single`/`multi` sont des index à partir de 0. `src` sert de thème (filtre), `code` affiche un bloc de code. `node scripts/build-quizzes.mjs` valide les fichiers.

## En local

```
node scripts/build-catalog.mjs && node scripts/build-quizzes.mjs
python3 -m http.server 8765 --directory site
```

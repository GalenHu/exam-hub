# Exam Hub

Un site moderne pour pratiquer les anciens intras et finaux de Polytechnique Montréal, hébergé gratuitement sur GitHub Pages.

- **Tous les cours** : les 679 sigles de Moodle Examen, avec recherche et filtres par département.
- **Salle d'examen** : le PDF s'affiche dans la page, avec une minuterie (2 h pour un intra, 2 h 30 pour un final), un brouillon sauvegardé automatiquement, une auto-évaluation et la solution associée quand elle existe.
- **Quiz interactifs** : corrigés automatiquement (choix unique, choix multiples, vrai/faux, réponse courte, numérique), avec explications et navigation par question.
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

Crée `site/quizzes/<id>.json` (voir `inf2610-processes.json`). Types : `single`, `multi`, `tf` (0 = vrai, 1 = faux), `short` (liste de réponses acceptées), `numeric` (avec `tolerance`). Les réponses `single`/`multi` sont des index à partir de 0.

## En local

```
node scripts/build-catalog.mjs && node scripts/build-quizzes.mjs
python3 -m http.server 8765 --directory site
```

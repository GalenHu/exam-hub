Put your own exam files here, using the same layout as OverEngineered:

    site/exams/<DEPT>/<COURSE>/<Intra|Final|Quiz|TDs|TPs>/<Session><suffix>.pdf

Examples:

    site/exams/INF/INF1015/Intra/A24.pdf      -> Fall 2024 midterm
    site/exams/INF/INF1015/Final/H25Q.pdf     -> Winter 2025 final, questions
    site/exams/INF/INF1015/Final/H25S.pdf     -> Winter 2025 final, solution (paired automatically)

Sessions: A = Automne (Fall), H = Hiver (Winter), E = Été (Summer) + 2-digit year.
Then run `node scripts/build-catalog.mjs` (the GitHub workflow does it on every push).

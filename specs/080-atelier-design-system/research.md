# Research — 080 Design system

Décisions tranchées par lecture du code (29/11/2026).

## R-1 — Le catalogue ui-ux est DÉJÀ dans le dépôt, versionné

`.qoder/skills/ui-ux-pro-max/data/` : **39 fichiers trackés git**
(`git ls-files` vérifié) dont `styles.csv`, `colors.csv`,
`typography.csv`, `ux-guidelines.csv`, `products.csv`, `landing.csv`,
`motion.csv` + `data-provenance.json` (schéma, dates de vérification,
policies de fraîcheur). Licence MIT (DECISIONS.md, commit 6ae86f6).
FR-003 « données versionnées avec provenance » = **déjà satisfait** ;
le vrai chantier = la **recherche TS** (le `search.py` Python ne doit
jamais s'exécuter) et la **consommation** par l'atelier.

## R-2 — Recherche TS, pas BM25 complet

`search.py` fait du BM25 sur CSV. Portage intégral = complexe et
non requis : la spec demande « ré-implémentée en TS ou encapsulée
derrière un appel borné ». Choix : **score TF-light** — tokenisation
mots + matching exact/partiel sur colonnes `Keywords`/`Best For`/
`Style Category`, résultats triés, bornés à N=5. Honnête : le module
documente qu'il n'est PAS du BM25 (score déclaré, pas de faux-semblant
de parité avec le skill Python).

## R-3 — Tokens : catalogue d'abord, LLM en repli DÉCLARÉ

`brief.colors` = chaîne libre ≤120 car. (« bleu marine et blanc »).
Chaîne de résolution :
1. **hex explicites** dans le brief → tokens directs (validation CSS) ;
2. **catalogue** `styles.csv`/`colors.csv` via `uiuxSearch` sur
   `style`+`domain` → palette/type recommandés (SC-002 : « palette
   SaaS sobre » → vraie ligne du CSV) ;
3. **repli LLM** rôle `design` : proposition JSON palette validée zod —
   **indisponible → KernelError nommé** (SC-003), jamais de repli
   silencieux sur des couleurs inventées.

## R-4 — globals.css Tailwind 4 `@theme`, pas de CSS custom à la main

Le scaffold utilise `tailwindcss@^4` + `@tailwindcss/postcss` : les
tokens s'expriment en `@theme { --color-…: …; --radius-…: …;
--font-…: … }` — les classes utilitaires (`bg-surface`, `text-ink`,
`rounded-card`) sont alors **natives**, pas inventées. `tokens.ts`
du module maquettes lit `:root` — les tokens `@theme` émettent aussi
les variables `:root` correspondantes, compatible.

## R-5 — Composants : templates TSX déterministes, états réels

`src/components/ui/{button,card,input,badge,alert}.tsx` : templates
paramétrés par les tokens (`bg-primary`, `hover:bg-primary/90`,
`focus-visible:ring`, `disabled:opacity-50`, variante `error` sur
input, `loading` sur button). Échappement JSX via le patron
`escapeJsx` — mais les templates n'interpolent AUCUN texte utilisateur
(props typées), donc pas besoin d'échappement : les valeurs sont des
enums/chaînes de classes contrôlées. Le contenu métier reste dans
`SITE_CONTENT` (existant).

## R-6 — Écrans : extraction déterministe du CDC (spec 079)

FR-001 « ≥1 page par écran du CDC » : le CDC multi-passes a une
section `## Interfaces et écrans` (CDC_PLAN `interfaces`).
`cdc-screens.ts` extrait les items de liste (`- `/`1. `) de cette
section → slugs bornés (≤12, `[a-z0-9-]`). Chaque écran =
`src/app/<slug>/page.tsx` rendant `ScreenScaffold` + titre/placeholder
de section — **jamais de contenu métier inventé** (le corps reste un
placeholder honnête « écran <nom> — contenu à implémenter », le vrai
contenu viendra de 081). Extraction vide → page unique + le rapport
design-system.md le dit.

## R-7 — Provenance sans migration

`prd_project_files` n'a pas de colonne provenance (seul `generatedBy`
existe). FR-005 est satisfait par : (a) en-tête de chaque fichier
produit `// design-system: tokens=<source> model=<m> catalogue=<ids>` ;
(b) `docs/design-system.md` = rapport déterministe listant tokens
(source brief/catalogue/LLM), composants émis, écrans extraits,
modèle utilisé, date — vérifiable, pas de schéma nouveau.

## R-8 — Rôle `design` dans planner config

Ajout à `OllamaModelRole` : `design` (env `OLLAMA_MODEL_DESIGN`,
défaut = `converse` — honnête : pas de modèle « vision » dédié
mesuré). `modelForRole("design")` n'est appelé QUE sur le chemin
repli LLM ; le chemin nominal catalogue ne touche aucun modèle.

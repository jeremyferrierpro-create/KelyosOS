# Evidence — specs/069 P097 · US5 (T036–T043) : PDF KelyOS + livraison ZIP/GitHub sous #09 — 19/11/2026

## Mesures jouées

- **`npx tsc --noEmit`** : EXIT 0.
- **`npx eslint`** sur les fichiers touchés : 0 erreur.
- **`npx vitest run src/lib/atelier`** : **347 passed / 0 failed**
  (28 fichiers) — zip.test.ts (CRC32 connu, signatures PK/EOCD,
  anti-traversal), markdown.test.ts (échappement script/img,
  titres/listes/code, `javascript:` jamais promu en href),
  deliver.test.ts (collecte docs+code/, refus secret, proposition
  pending → apply refusé sans décision → approuvé → push → **usage
  unique**, empreinte repo≠ → refus, credential absent → refus),
  pipeline.test.ts (dispatch `deliver` → done/bundle:N/delivered).
- **Preuve live SC-003** `npx tsx scripts/check-atelier-pdf.ts` :
  **15 PASS / 0 FAIL** — specify réel → `GET /pdf?path=docs/cdc.md`
  → PDF 225 637 octets valide ; **cache = mêmes octets** ; PyMuPDF :
  2 pages, **1 image (logo KelyOS)**, en-tête projet, titre doc,
  mentions légales en pied, charte brief (« Épuré » + « Noir »)
  extraites du fichier ; cross-tenant 404, doc absent 404,
  chemin hostile 400, sans session 401.
- **Preuve live SC-004** `npx tsx scripts/check-atelier-deliver.ts`
  (pipeline complet LLM ~3 min) : **24 PASS / 0 FAIL / 1 NOTE** —
  6 étapes done (`deliver` → `bundle:26 entrées`) ; GET /deliver
  checklist 4/4 ok ; **ZIP réel 40 804 octets, 26 entrées** inspecté
  par Python zipfile : `docs/*`, `README.md` racine, `code/*`
  (package.json, src/app/page.tsx), aucun traversal ; POST /deliver
  → proposition #09 **pending** visible via GET ?repo= ; apply sans
  décision → **422 approval_required** ; approvalId bidon → 422 ;
  décision humaine `approve` → 200 ; apply approuvé →
  **refus honnête `github_not_configured` (503)** — voir NOTE ;
  cross-tenant 404 sur /deliver, /deliver/zip, /deliver/apply
  (correctif post-preuve : visibilité projet vérifiée avant collecte,
  rejoué : 4×404).

## Décisions d'implémentation

- **T036** : `markdownToHtml` = sous-ensemble Markdown → HTML **sûr
  par construction** (échappement systématique, `javascript:` jamais
  href) — pas de `marked`. Template KelyOS : CSS inline, logo
  `public/logo.png` embarqué en data URI (le SVG demandé n'existe
  pas dans `public/` — écart assumé, documenté), en-tête projet +
  charte brief, pied mentions fixes via `footerTemplate` Chromium.
  Cache LRU borné (20) par `(projectId, path, version)`.
- **T038** : `zip.ts` = ZIP **store-only sans dépendance** (en-têtes
  locaux + central + EOCD, CRC32) — ~4 Mo max de livrable, la
  compression n'apporterait rien et ajouterait une dépendance à
  auditer. `buildDeliverableZip` re-scanne chaque corps anti-secret
  avant archivage.
- **T039 — acté dans research.md (D-8)** : push via **Git Data API
  REST** (blobs→tree→commit→ref `main`, jamais de force-push), PAS
  `gh` CLI (absent de l'environnement, non portable) ni le connecteur
  catalogue `github` (lecture/exploration, pas d'écriture vérifiée).
  `GITHUB_TOKEN` via `readCredential` (env → settings chiffrés),
  jamais du client ni des logs. Préconditions locales (credential,
  livrable) vérifiées AVANT consommation de l'approbation — une config
  absente ne brûle pas la décision #09.
- **T041 honnête** : l'étape `deliver` = agrégation des checks +
  régénération mentions-legales/README ; `delivered_at` n'est posé
  QUE par `applyDeliverPush` après push réussi.

## Honnêteté — NON prouvé / limites

- **SC-004 partiel** : tout le volet gouvernance est prouvé (proposition
  pending, refus sans décision, décision explicite, refus cross-tenant,
  usage unique testé en unitaire) ; **le push réel n'a PAS été exécuté**
  — `GITHUB_TOKEN` absent du coffre dans cet environnement (env et
  settings vérifiés par le chemin réel → `github_not_configured`).
  La preuve attendue « dépôt réel jetable » reste à rejouer dès qu'un
  jeton avec scope `repo` est configuré : la commande est
  `npx tsx scripts/check-atelier-deliver.ts` (déjà écrite pour ça).
- ZIP = Markdown + code, **pas de PDF embarqué** (les PDF sont à la
  demande via `/pdf?path=` — T038 « à la demande » interprété ainsi ;
  un `?pdf=1` d'archive n'est pas implémenté).
- `gh` CLI documenté comme fallback humain, non implémenté.
- Mentions légales PDF = texte fixe KelyOS (pas les mentions du projet
  — le gabarit projet reste `docs/mentions-legales.md`).

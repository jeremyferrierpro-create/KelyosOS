# Research — 083 devis CDC → écriture ERP gouvernée

Décisions mesurées dans le code (2026-12-03).

## R-1 — D'où vient la donnée financière ?

**Mesuré** : `docs/devis.md` = `generateDevis` (docs.ts:327) — prose LLM **indicative** (« fourchettes, jamais un prix ferme », « aucun deal CRM/ERP lié »). Le brief (`briefSchema`) n'a **aucun champ financier**. FR-001 interdit « parsé en prose libre ».

**Décision** : la source structurée = un artefact `docs/.engine/devis-quote.json` produit par un appel LLM borné (JSON → zod `DevisQuoteSchema`), généré **à la demande** par `ensureDevisQuote` (lazy — pas de coût si l'utilisateur ne synchronise jamais). Le devis.md prose reste le document lisible ; la quote JSON est la donnée déclarée. `generated_by='llm:doc-engine'` (CHECK migré par 0053 — plus de `'llm:converse'` fictif).

## R-2 — Comment écrire dans l'ERP sans contourner la gouvernance ?

**Mesuré** : `src/lib/kernel/governed-route.ts` — `callGovernedRoute(identity, path, method, body)` mint une session 5 min pour `(tenantId, principalId)`, frappe la route HTTP réelle, révoque en `finally`. Précédent : routines + moteur de briefing (spec 070 R-3) — « les MÊMES routes gouvernées que la voix ».

**Décision** : `syncDevisToErp` appelle `callGovernedRoute(scope, "/api/erp/documents", "POST", input)`. Scope `erp:write`, TVA pack légal, numérotation serveur : **tout est jugé par la route**. Aucun import de `repository.ts` ERP dans l'atelier.

## R-3 — `contactId` est obligatoire — d'où vient le client ?

**Mesuré** : `DocumentCreateInputSchema.contactId` = uuid **requis** ; `contactInTenant` (`@/lib/crm/repository`) vérifie l'appartenance tenant. Contacts = `crm_contacts` via `/api/crm/contacts` (scope `crm:write`). Le brief ne contient pas de client.

**Décision** : `DevisQuote.client` optionnel `{name, email?, phone?}` — le LLM peut le déclarer depuis le brief (« pour qui ? ») mais ne l'invente pas (champ absent → null). Résolution :
1. `client.email` présent → `GET /api/crm/contacts` (filtres bornés) → match email → sinon `POST` création.
2. Pas de client → contact de secours **déclaré** : `POST /api/crm/contacts` {name: `Client — <projet>`, email: `client+<slug>@projet.local`?} — **non** : email synthétique = donnée inventée. À la place : si aucun contact n'existe et que le tenant n'en a aucun candidat → `blocked` `contact_required` avec message actionnable (« créez un contact CRM ou précisez le client dans le brief »). Honnêteté > automation.
   - **Affiné** : si le tenant a exactement UN contact, proposition ? Non — jamais de choix silencieux. `contact_required` nominé, l'utilisateur passe `client` dans le brief ou crée le contact. La quote peut aussi être re-générée avec client si le brief est enrichi.

## R-4 — Idempotence (FR-004) : quelle clé ?

**Mesuré** : `erp_documents` n'a pas de champ « référence externe atelier » ; `references[{kind:"project"}]` existe (BG-13..24, table `erp_document_references`) — parfait pour la provenance mais **non indexé** pour recherche.

**Décision** : clé d'unicité = artefact `docs/.engine/devis-erp.json` `{documentId, number, quoteHash, syncedAt, lastError?}` — le projet est la clé, le document ERP la valeur. Rejeu :
- liaison absente → POST création.
- liaison présente + `quoteHash` identique → `GET /api/erp/documents?id=<documentId>` (scope `erp:read`) → document trouvé → `already_synced` ; 404 → liaison périmée → nouveau POST (document supprimé = resync légitime).
- `quoteHash` différent → document brouillon → PATCH gouverné (`/api/erp/documents?id=` PATCH) ; document non-brouillon → `blocked` `quote_locked`.

## R-5 — Le devis ERP : quels champs ?

**Mesuré** : `DocumentLineInputSchema` = `{description ≤500, quantityHundredths (1,5→150), unitPriceCents, taxBps}` ; `DocumentCreateInput` = `kind, contactId, currency, issuedOn?, paymentTermDays?, notes?, projectId?, lines?, references?, paymentTerms?, allowances?…`. `DOC_KINDS=["quote","invoice"]`, `CURRENCIES` (crm-input — EUR attendu).

**Décision** : `quoteToDocumentInput(quote, contactId, project)` →
- `kind:"quote"`, `currency:"EUR"` (ou `quote.currency` si déclaré ∈ CURRENCIES),
- `lines` : `unitPriceCents` entiers (le LLM rend des centimes — zod borne), `quantityHundredths`, `taxBps` (défaut 2000 si non déclaré ? **non** — `taxBps` requis par le schéma ligne ; la quote DOIT le déclarer ou le plan le fixe à 0 et le dit ? La route refuse les taux hors pack légal → échec nommé honnête. **Décision** : `taxBps` requis dans DevisQuote par ligne, défaut absent → erreur de validation avant appel, pas de taux inventé),
- `references:[{kind:"project", value:<slug>, uri:<projectId>}]`,
- `notes` : `Projet Atelier <slug> — <name>` + conditions (≤2000),
- `paymentTerms` : conditions texte ; `paymentTermDays` si acompte/délai déclaré.

## R-6 — Acompte et conditions (FR-001)

**Mesuré** : pas de champ « acompte » dans le contrat document ; `allowances` = remises/surtaxes ; `paymentTerms`/`paymentTermDays` existent ; `installments` = spec ERP séparée (hors périmètre : « facturation/paiements au-delà du devis »).

**Décision** : l'acompte est **déclaré dans la quote** (`acompte: {percentBps?, amountCents?}`) et reporté dans `notes`/`paymentTerms` du document (« Acompte : 30 % à la commande ») — jamais transformé en écriture financière (hors périmètre assumé, documenté dans `devis-erp.md`).

## R-7 — Déclencheur : route dédiée, pas sous-étape pipeline

**Mesuré** : les sous-étapes `generate.*` ont un CHECK en base (migration 0052, liste fermée) ; ajouter `deliver.devis` exigerait une migration pour une action qui n'est pas une étape de génération. `verification.md` est régénéré à `verify` — il peut lire la liaison.

**Décision** : `POST /api/atelier/projects/[id]/devis-erp` (scope `atelier:write` + `assertTrustedOrigin`) + `GET` statut. `generateVerificationReport` gagne une section « Devis ERP » : quote présente ? liaison ? documentId/numéro ? lastError ? — lu depuis les artefacts, jamais deviné. La sync n'est **pas** automatique dans `deliver` : écriture ERP = action explicite (cohérent avec #09 : l'humain décide).

## R-8 — Budget et échec (FR-005)

- 1 appel LLM pour la quote (artefact réutilisé ensuite) — timeout `callConverse` existant.
- governedFetch timeout 45 s ; POST documents = 1 appel ; GET vérif = 1 ; contacts ≤ 3 appels.
- Toute erreur governed (`ok:false`) → `KernelError` avec `reason` = `erp_unavailable`/`erp_rejected`/`contact_required`/`quote_invalid`/`quote_locked` ; `lastError` persisté dans la liaison → `verification.md` le montre.

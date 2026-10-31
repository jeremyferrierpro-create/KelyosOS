# Checklist des exigences — feature 023 (P058 · G7 · parcours unique entre applications)

Contrôle de complétude **avant** plan, comme pour 014→022. Une ligne sans `[x]` est une raison de ne
pas ouvrir `/speckit.plan`.

## Spécification

- [x] Chaque exigence est **mesurable** (FR-001→FR-020, SC-001→SC-008) et renvoie à un test, à une
  assertion de preuve live ou à un invariant de coquille.
- [x] Le terrain est **mesuré**, pas supposé : 11 `AppId`, 2 seuls dossiers de route, `openApp` sans
  cible, **3** appels `openApp(` dont **0** hors `Terminal`, `projectId` accepté mais jamais envoyé,
  **0** filtre `projectId` côté route, `sourceQuoteId` jamais rendu, `epoch` écouté par **2**
  consommateurs sur **9**.
- [x] Les **moteurs non prouvés** sont nommés (`#10`, `#11`, `#12`, `#18`, `#20`, `#28`) et **aucun**
  statut du catalogue n'est relevé par cette feature (D7).
- [x] Les deux constats du mandat sont traités **sans être maquillés** : applications de développement
  web **absentes par décision** (ADR-0003), douze clés d'environnement **sans consommateur** — les
  deux renvoyés à une unité distincte (§ 9), pas absorbés par G7.
- [x] Aucun `NEEDS CLARIFICATION` : les huit décisions (D1→D8) sont tranchées **par mesure** et
  écrites avant tout plan.
- [x] Le périmètre exclu est **écrit** : pas d'URL/deep-link, pas de lien devis ↔ affaire (D2), pas de
  Gantt/Kanban, pas de multi-utilisateur.

## Architecture

- [x] Cinq étages du dépôt respectés : module **PUR** de résolution → état de navigation **éphémère**
  → route **existante** (au plus un filtre additif) → client **pur** → vue **additive**.
- [x] **Aucune** `AppId`, **aucune** fenêtre, **aucun** thème, **aucune** table, **aucun** groupe de
  route nouveaux (SC-006). Le seul ajout serveur est un **filtre de lecture** sur une route existante.
- [x] Le périmètre « documents d'un espace » est **calculé par le serveur** : filtrer un écran sur une
  première page tronquée serait un décompte faux (D3, FR-007, SC-004).
- [x] La lignée devis → facture est **lue** (`sourceQuoteId`) et jamais **déduite** d'un numéro, d'une
  date ou d'un montant (US3, FR-008).

## Gouvernance

- [x] Admission `P058` dans `specs/REGISTRE.md` **avant** ce plan (FR-004), statut honnête « Admise ·
  Spécifié », plan non ouvert.
- [x] La navigation **n'écrit rien** : ni création, ni conversion, ni envoi, ni approbation (D5, FR-013,
  SC-003).
- [x] **Aucune** portée nouvelle ni élargie ; naviguer ne donne aucun droit (FR-014), et l'écran cible
  applique **ses** règles côté serveur.
- [x] Session : un seul magasin, `epoch` comme seul signal, aucune identité copiée ou persistée
  (D4, FR-002, FR-011).
- [x] Isolation multi-tenant : `tenant_id` premier paramètre partout ; cible d'un autre tenant =
  « introuvable » (FR-016, SC-007).
- [x] Aucun commit/push sans demande explicite.

## Porte

- [x] `tsc --noEmit` EXIT 0 exigé.
- [x] Suite complète verte exigée, socle **1974** tests **non régressé**.
- [x] `eslint --max-warnings=0` sur les fichiers livrés exigé.
- [x] `evidence.test.ts` (I1/I2/I3a/I3b) et `scripts/audit-catalogue-evidence.ts` restent à
  **0 violation** : G7 ne touche pas les preuves du catalogue.
- [x] Preuve navigateur **exigée** cette fois (les unités 016→022 l'avaient laissée `NON_PROVEN`) :
  le parcours contact → devis → facture → production est joué contre serveur + Neon réels.

## Notes

- Les cases ci-dessus qualifient la **qualité des exigences**, pas l'avancement de l'implémentation.
- Toute case non cochée après revue bloque `/speckit.plan`.

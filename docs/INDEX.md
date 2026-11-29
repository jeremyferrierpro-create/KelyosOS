# Index de `docs/` — Kelyos

> Index créé le 2026-11-29 (audit remediation Phase D). Ce dossier est un
> **corpus historique et de référence**, non versionné comme source de
> vérité : la vérité du QUOI est `specs/` (Spec Kit), celle du COMMENT est
> `.aidf/docs/` (AIDF). Les documents ci-dessous sont datés — vérifier la
> date avant de s'y fier.

## Références vivantes (à consulter en priorité)

| Document | Rôle | Fraîcheur |
|---|---|---|
| `GUIDE-DEMARRAGE-KELYOS.md` | démarrer l'app (kelyos.bat, prérequis) | à maintenir |
| `GUIDE-PREUVES-KELYOS.md` | comment produire/vérifier les preuves | à maintenir |
| `PRODUIT-APPS-ET-FONCTIONS.md` | inventaire apps & fonctions | partiellement daté |
| `ARCHITECTURE.md` | architecture produit | daté — recouper avec `.aidf/docs/TRD.md` |
| `CHAINE-PRODUCTION-CLIENT.md` | chaîne brief → livraison client | lié spec 069/073 |
| `KELYOS_AUTH_DESIGN.md` | design auth (kernel sessions/scopes) | référence design |
| `declaration-accessibilite.md` | déclaration accessibilité (RGAA) | juridique |
| `adr/` | ADR produit 0001–0006 (runtime, effets, catalogue, RAG, approvals, egress) | compléments de `.aidf/docs/DECISIONS.md` |

## Audits & rapports (snapshots datés — ne pas prendre pour l'état courant)

| Document | Date | Objet |
|---|---|---|
| `AUDIT-FONCTIONNEL-KELYOS-2026-10-28.md` | 2026-10-28 | audit fonctionnel |
| `AUDIT-MOTEURS-2026-10-08/11-08` | 2026-11-08 | audit moteurs |
| `AUDIT-COMPLET-2026-11-08.md` | 2026-11-08 | audit complet |
| `AUDIT-ETAT-DES-LIEUX-2026-11-10.md` | 2026-11-10 | état des lieux |
| `AUDIT-PROFOND-POINT-PAR-POINT-2026-11-10.md` | 2026-11-10 | audit point par point |
| `AUDIT-COMPLET-JARVIS-2026-11-10.md` | 2026-11-10 | audit comparatif Jarvis |
| `RAPPORT-AUDIT-2026-11-10.md` / `RAPPORT-AUDIT-ARIA.md` | 2026-11-10 | rapports d'audit |
| `AVANCEMENT-2026-11-10.md` | 2026-11-10 | avancement |
| `PHASE1-RESULTATS-2026-11-10.md`, `PHASE2-RAPPORT-2026-11-10.md`, `PHASE2-SPEC-BRAIN-OLLAMA.md` | 2026-11-10 | phases historiques |
| `KELYOS_PHASE_*` (0→4M) | historique | journal de phases antérieures — archive de fait |
| `PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` | — | plan moteurs (historique) |
| `VOIX-QR-OLLAMA-2026-11-10.md` | 2026-11-10 | voix (chantier reconstruit depuis) |

## Corpus & sous-dossiers (exclus du lint/tsc, non garantis)

| Chemin | Contenu |
|---|---|
| `MODULES/` | corpus documentaire de cours/exemples (~88 k fichiers) — référence, pas du code |
| `vibecoding/` | ressources vibecoding |
| `kelyos-transformation/` | documents de transformation produit |
| `neutts/` | clone TTS externe (non suivi git — vendorisé) |
| `CLAUDE.md` | pointeur `@AGENTS.md` (compat Claude) |

## Audit AIDF 2026-11-29 (récent, fait foi)

Le rapport d'audit complet et le plan de remédiation A–E ont été livrés en
session Devin le 2026-11-29 ; les phases A–D sont exécutées (commits
`3cf1980`→HEAD). État de référence : `specs/REGISTRE.md`, `.aidf/docs/*`,
`.aidf/evidence/index.json` (147 enregistrements intègres).

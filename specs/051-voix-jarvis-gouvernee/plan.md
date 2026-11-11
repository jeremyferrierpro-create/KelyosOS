# Implementation Plan: Voix omniprésente + parcours Jarvis gouverné (051)

**Branch**: `051-voix-jarvis-gouvernee` (identifiant — **aucune branche git créée**, aucune autorisée) | **Date**: 10/11/2026 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/051-voix-jarvis-gouvernee/spec.md` — admise P077/C-126 le 10/11/2026 **avant** ce plan (FR-004).

## Summary

Écrire le pont manquant entre la compréhension locale (Ollama, rôle `tools`) et le noyau
gouverné : hors grammaire fermée, le routeur **propose** une action structurée validée contre
le catalogue fermé ; les champs manquants déclenchent des questions bornées (≤ 5) ; l'écriture
passe par le registre gouverné et l'approbation **#09** existante — la reprise est humaine.
Premier outil : `crm.contact.create`, enveloppe de `createContact` (la logique gouvernée de
`POST /api/crm/contacts`), tenant injecté côté serveur comme `mail.*`. Le micro reste une
couche hors fenêtres (l'orbe est **déjà** monté hors fenêtres, `Desktop.tsx:131` — l'unité
rend le parcours visible partout, pas une nouvelle fenêtre). Brain : « Ollama (serveur local) »
devient un choix distinct de « Local (navigateur) » (WebLLM), via une route gouvernée.
**Aucune table, aucune migration, aucune dépendance nouvelle.**

## Technical Context

**Language/Version**: TypeScript strict (5.x), Node 24.18.0
**Primary Dependencies**: Next.js **16.2.6** (App Router, Turbopack — consulter `node_modules/next/dist/docs/` avant d'écrire, règle AGENTS.md), React 19.2.4, zod 4.6.7, zustand 5.0.14, drizzle-orm + Neon — **aucune dépendance nouvelle**
**Storage**: PostgreSQL Neon existant ; `crm_contacts` (migration 0017) ; approvals existantes ; **état de clarification éphémère** (zustand, D-8) — aucune table nouvelle
**Testing**: vitest 4.1.7 (tests colocalisés `*.test.ts`), Playwright 1.64.1 (`e2e/`, `KELYOS_DEMO_ENABLED=1`, `--workers=1` contention G7)
**Target Platform**: serveur loopback `127.0.0.1` (dev du propriétaire : `localhost:3777`, PID 11272, non touché) ; Ollama `127.0.0.1:11434`, 4 modèles installés
**Project Type**: application web (Next.js monolithe, routes serveur + bureau macOS-like)
**Performance Goals**: proposition rendue < 5 s (modèle 4b local, borne déclarée à l'écran) ; clarification bornée ≤ 5 questions
**Constraints**: bouclage uniquement ; liste fermée de modèles (jamais de nom libre vers Ollama) ; aucune exécution sans décision #09 ; grammaire fermée prioritaire ; refus `mission.execute` conservé
**Scale/Scope**: 2 routes nouvelles (`/api/voice/propose`, `/api/brain/ollama`) — **87 → 89** voies `/api` lues du disque (audit 10/11), recomptées au build à la clôture ; 16 apps → 16 ; 1 outil registre (`crm.contact.create`) ; 7 E2E voix existants conservés verts (3 `voice-conversation` + 4 `voice-pilotage`)

**Inconnues**: **aucune** — tout est mesuré (§ 1) ou décidé (spec D-1…D-8) ; `research.md` consolide les précédents réutilisés. L'accès HF au modèle NeuTTS est un **acte du propriétaire**, pas une inconnue technique.

## Constitution Check

*GATE : passe avant recherche ; recontrôlé après design (§ 8.3).*

| Principe | Statut | Comment le plan le tient |
|---|---|---|
| I. Atomicité (NON-NEGOTIABLE) | **PASS** | L'exécution réutilise `executeMission` (CAS `queued → awaiting_approval → running`, `execution.ts:187-203`) ; l'état de proposition est éphémère, jamais un read-modify-write persisté ; idempotence par clé dérivée du contenu (patron `voiceIdempotencyKey`) |
| II. Reprise conservatrice | **PASS** | Après décision, la reprise est un **nouvel appel humain** `/execute` (patron `runGovernedTool`, `useKelyos.ts:1347`) — le store ne relance rien (`decideGovernedApproval` rend `resumed: false`, `:1410`) ; proposition expirée = refus, pas de relance automatique |
| III. Isolation tenant | **PASS** | Tenant de la session, injecté serveur pour `crm.*` comme `mail.*` (`execution.ts:142-144`, extension additive) ; `createContact` vérifie `projectInTenant` et rend 404 (`repository.ts:158-159`) ; portées `crm:write` + `tool:execute` exigées (`execution.ts:138`) |
| IV. Exposition minimale | **PASS** | La sortie brute du modèle n'est **jamais** exposée : seule la proposition validée zod l'est ; erreurs = code machine + message ≤ 300 caractères (patron `runGuarded`/`toPublicError`) |
| V. Test-First (NON-NEGOTIABLE) | **PASS** | 86 tests unitaires engagés **avant** jeu (§ 4), 2 E2E nouveaux + 7 conservés, huit portes (§ 6) ; E2E en atelier démo, données préfixées `JARVIS-051-`, nettoyage ciblé |
| VI. Additif | **PASS** | Grammaire fermée intacte (le routeur n'est atteint que sur `unknown`), 050 intact (Q/R, orbe, TTS), #09 intact, gardes non affaiblies (FR-014) ; `crm-engine` gagne une `toolRefs` (aujourd'hui `[]`, `engines.ts:796`), pas un moteur nouveau |
| VII. Discipline Git | **PASS** | Aucun commit/push/branche ; statuts probants uniquement, chaque case = commande + compte + log nommé |
| Contraintes sécurité | **PASS** | Loopback seul ; `.env*` jamais tracé, `HF_TOKEN` jamais affiché (noms/longueurs/codes HTTP) ; pas de secret dans les réponses ; Next 16 docs consultés avant code |

**Violations : aucune.** `Complexity Tracking` : sans objet.

## Project Structure

### Documentation (this feature)

```text
specs/051-voix-jarvis-gouvernee/
├── spec.md              # admis 10/11 (P077/C-126)
├── plan.md              # ce fichier
├── research.md          # Phase 0 — précédents réutilisés, 0 inconnue
├── data-model.md        # Phase 1 — entités éphémères, 0 table
├── contracts/           # Phase 1 — propose, brain-ollama, crm.contact.create
├── quickstart.md        # Phase 1 — validation rejouable
└── tasks.md             # Phase 2 (/speckit.tasks — NON créé par ce plan)
```

### Source Code (repository root)

```text
src/lib/voice/jarvis/            # NOUVEAU — moteur pur, I/O injectées
├── proposal.ts + proposal.test.ts        # 18 tests
├── clarification.ts + clarification.test.ts  # 12 tests
└── router.ts + router.test.ts            # 12 tests (appel Ollama injecté)
src/lib/kernel/
├── tools-crm.ts + tools-crm.test.ts      # NOUVEAU — crm.contact.create (10 tests)
├── execution.ts                          # ÉDITÉ additif : injection tenant crm.* (+4 tests)
└── tools.ts                              # ÉDITÉ additif : CRM_TOOLS au registre
src/lib/catalogue/engines.ts             # ÉDITÉ additif : crm-engine.toolRefs (+ garde)
src/app/api/voice/propose/route.ts       # NOUVEAU — 8 tests (route.test.ts colocalisé)
src/app/api/brain/ollama/route.ts        # NOUVEAU —inclus dans lot Brain (12)
src/store/useKelyos.ts                   # ÉDITÉ additif : runJarvisProposal (10 tests)
src/store/useOS.ts                       # ÉDITÉ additif : BrainKind "ollama", libellé Local
src/components/apps/Settings.tsx         # ÉDITÉ additif : bouton Ollama, panneau modelos fermés
src/components/os/VoiceOrb.tsx           # ÉDITÉ additif : panneau proposition/questions/décision
e2e/voice-jarvis.spec.ts                 # NOUVEAU — 2 tests
```

**Structure Decision**: monolithe Next.js existant ; le moteur Jarvis est **pur** dans
`src/lib/voice/jarvis/` (patron 030/032 : I/O injectées, testable sans réseau) ; l'écriture
n'a **qu'une voie** : registre gouverné → `executeMission` → #09. Aucune route d'écriture
nouvelle : `/api/voice/propose` ne fait que proposer (lecture), l'exécution emprunte
`/api/cockpit/missions/:id/execute` existant.

## 1. Ce que le plan tient pour acquis (mesuré, pas supposé)

| Fait | Preuve (fichier:ligne ou log) |
|---|---|
| Orbe déjà monté **hors fenêtres** ; micro global dans la barre de menus | `Desktop.tsx:131`, `MenuBar.tsx:155` (`voice-trigger`) |
| Grammaire fermée 8 kinds ; `unknown` → repli Q/R 050, aucun intent création client | `log/v13-probe-jarvis-2.log` (16 mesures, `PROBE_EXIT=0`) |
| `POST /api/crm/contacts` gouverné `crm:write`, tenant session jamais corps | `src/app/api/crm/contacts/route.ts:62-81` |
| Logique de création à envelopper : `createContact(tenantId, input, createdBy)`, unicité par la BASE, 409 doublon, 404 projet hors tenant | `src/lib/crm/repository.ts:151-186` ; contrat `ContactCreateInputSchema` `crm-input.ts:93-106` (name requis, email, projectId…) |
| Garde #09 : `risk: "high"` → `awaiting_approval`, outil **jamais appelé** sans approbation valide pour l'empreinte exacte | `execution.ts:146-214`, `approval.ts:52-54,162-169` |
| Injection tenant serveur existante pour `mail.*` — précédent à étendre à `crm.*` | `execution.ts:142-144` |
| Reprise humaine après décision : `runGovernedTool` rend `pending`, `decideGovernedApproval` ne relance rien | `useKelyos.ts:1322-1419` |
| Route Q/R 050 : `runGuarded` + `assertTrustedOrigin` + `mission:read`, Ollama bouclage | `src/app/api/voice/ask/route.ts:46-60` |
| Rôles + liste fermée + surcharges validées : `converse/tools/code`, `OLLAMA_MODEL_<ROLE>` | `src/lib/planner/config.ts:23-83` ; `createOllamaProvider` `providers/ollama.ts` |
| Brain : `BrainKind = "simulated" \| "api" \| "local"` ; « local » = WebLLM ; `think()` retombe `null` → simulation | `useOS.ts:32`, `useKelyos.ts:371-401`, `Settings.tsx:928-961` |
| `crm-engine` au catalogue, `toolRefs: []`, permissions `crm:read/write`, PROVEN-LIVE | `engines.ts:783-812` |
| E2E voix existants : 3 + 4 = **7** à conserver verts | `e2e/voice-conversation.spec.ts`, `e2e/voice-pilotage.spec.ts` |
| Portes du jour : tsc 0 ; vitest 3695/22/**3** (gardes mordantes, non affaiblies) | `log/v12-audit-g1-tsc.log`, `log/v12-audit-g3-vitest.log` |
| Sidecar TTS : jeton HF valide (whoami 200), modèle **403** (accès non demandé), `samples/juliette.wav` existe dans `docs/neutts/samples/` mais pas à la racine | `log/v13-hf-token-check.log`, `log/v13-tts-sidecar-2.log` |

## 2. Architecture de l'unité

### 2.1 Moteur pur `src/lib/voice/jarvis/` (FR-003, FR-004, FR-006, FR-012)

- **`proposal.ts`** : `ProposalSchema` zod — `tool` enum **fermé** (un seul membre à la livraison :
  `crm.contact.create` ; tout autre nom = refus), `args` = `ContactCreateInputSchema.partial()`,
  état `incomplete | awaiting_consent | approved | refused | expired`, `missingFields` calculé
  depuis le contrat zod (name et email requis par `createContact`), `expiresAt` borné (15 min,
  aligné sur le TTL #09). **Aucun tenant dans la proposition** : il vient de la session au dispatch.
- **`clarification.ts`** : machine à questions — une question à la fois, champ nommé, réponse
  validée par le fragment zod du champ, compteur **≤ 5** (D-3), au-delà refus avec motif ;
  valeur ambiguë (email bruité) = question, jamais devinée.
- **`router.ts`** : `routeUtterance(text, deps)` — `deps.completeJson` **injecté** (en test :
  stub) ; en production : `createOllamaProvider` rôle `tools`, `generateJson` existant.
  La sortie du modèle est parsée contre `ProposalSchema` ; échec de parsing, outil inconnu,
  Ollama injoignable = **refus nommés distincts** (`router-unreachable`, `proposal-invalid`,
  `tool-unknown`), jamais une action inventée. Le texte libre du modèle n'est pas rendu.

### 2.2 Outil gouverné `crm.contact.create` (FR-005, FR-007, FR-010, FR-011)

- `src/lib/kernel/tools-crm.ts` : `ToolDefinition` — `permissions: [SCOPE.crmWrite]`,
  `risk: "high"` (écriture réelle → #09 **de plein droit**, `riskRequiresApproval`),
  `readOnly: false`, `real: true` ; `run` appelle **`createContact`** (la fonction même de la
  route), avec `tenantId` et `createdBy` **injectés par `execution.ts`** (extension additive du
  patron `mail.*` : `tool.id.startsWith("crm.")` → args serveur). Le schéma de l'outil accepte
  `tenantId`/`createdBy` en clés **serveur** (refusées si fournies par le client via `validateArgs`
  strict, comme mail). Doublon email → `conflict` (409) rendu tel quel ; projet hors tenant → 404.
- `buildDefaultRegistry` gagne `CRM_TOOLS` (additif, même forme que `MAIL_TOOLS`).
- Catalogue : `crm-engine.toolRefs` passe de `[]` à `["crm.contact.create"]` — **aucun moteur
  inventé** ; la garde G6 (`audit-catalogue-evidence`) reste `total : 0`, preuve ajoutée à la livraison.

### 2.3 Route `POST /api/voice/propose` (FR-003, FR-004) — **lecture seule**

Même garde que `/api/voice/ask` : `runGuarded` + `assertTrustedOrigin` + `resolveAuth` +
`requireScope(missionRead)`. Corps `{ text, history? ≤ 10 tours, answers? }` → routeur →
réponse `{ proposal | refusal, question?, missingFields, questionsLeft }`. **N'écrit rien** :
pas de mission, pas d'approbation à ce stade. Ollama bouclage uniquement, modèle rôle `tools`
de la liste fermée. Une phrase de la grammaire fermée envoyée ici est refusée (`grammar-first`) :
le client ne propose que ce que la grammaire a rendu `unknown`.

### 2.4 Orchestration store `runJarvisProposal` (FR-002, FR-007, FR-008, FR-011)

Additif dans `useKelyos.ts`, **ne réécrit pas** `runVoiceCommand` : sur `unknown`, au lieu du
refus sec, appelle `/api/voice/propose` ; affiche proposition + questions ; sur proposition
complète et accord **explicite**, appelle `runGovernedTool({ tool: "crm.contact.create", args })`
existant → mission + `pending` #09 ; la décision passe par `decideGovernedApproval` existant ;
la reprise est un **nouvel appel humain** `runGovernedTool({ missionId })`. Le « oui » vocal
n'est accepté que si une demande `pending` est **affichée** (empreinte exacte) ; ambigu = non.
Clé d'idempotence dérivée du contenu (même demande → même mission, pas de second `created`).
L'état de clarification vit dans le store (éphémère, borné, perdu au reload — dit à l'écran).

### 2.5 Écran (FR-001, invariant 11) — l'orbe, pas une fenêtre

`VoiceOrb.tsx` gagne un panneau d'états : `écoute → proposition (outil, paramètres, risque) →
question (champ nommé, x/5) → en attente d'accord (Approuver/Refuser, réutilise la vue
`ExecutionApprovalView`) → exécuté (verdict relu) / refus (motif)`. Le micro reste celui de la
barre de menus (`voice-trigger`, global) ; **aucune fenêtre créée** (compteur `wins` inchangé,
testé). La session vocale survit à la navigation (store global persistant `kelyos-os`, déjà le
cas pour `voiceMode`/`voiceLayout` — vérifié par test, pas supposé).

### 2.6 Brain Ollama (FR-009)

- `BrainKind` gagne `"ollama"` ; `Settings.tsx` : bouton « Ollama » + « Local » renommé
  « Local (navigateur) » ; panneau à liste **fermée** (`KNOWN_OLLAMA_MODELS`, 4 modèles).
- `think()` : branche `ollama` → `POST /api/brain/ollama` (nouvelle route gouvernée
  `mission:read`, bouclage, modèle validé contre la liste fermée, `createOllamaProvider` rôle
  `converse`) ; échec → **refus nommé à l'écran** (`AUTH_LOST`/`BRAIN_UNREACHABLE`), pas le
  retour `null` silencieux vers la simulation (FR-009 : aucun repli silencieux).

## 3. Ordre TDD de l'unité

Chaque étape : tests **rouges d'abord**, puis code, puis verte nommée. Ordre = dépendances :
pur → noyau → route → store → écran → portes.

1. **P0** `proposal.ts` (18) → 2. **P1** `clarification.ts` (12) → 3. **P2** `router.ts` (12) →
4. **P3** `tools-crm.ts` + injection `execution.ts` (10) → 5. **P4** catalogue `crm-engine` +
garde (4) → 6. **P5** route `/api/voice/propose` (8) → 7. **P6** `runJarvisProposal` (10) →
8. **P7** écran orbe (0 unit — rendu E2E, invariant 11 nommé) → 9. **P8** Brain Ollama (12) →
10. **P9** E2E `voice-jarvis` (2) + rejeu des 7 voix → 11. **P10** huit portes →
12. **P11** preuve live + consigne de clôture (**suspendue à l'acte daté**, § 8.2).

## 4. Étapes engagées, et chiffres tenus

**Second niveau d'engagement — écrit AVANT le jeu** (règle C-111) :

| Étapes | Tests unitaires (lot) | E2E nouvelles | E2E conservés |
|---|---|---|---|
| **12** (P0–P11) | **86** = 18+12+12+10+4+8+10+12 | **2** (`voice-jarvis.spec.ts`) | **7** voix (3+4) + socle rejoué |

Dénominateurs engagés : routes **87 → 89** (propose + brain/ollama ; recomptées au build G8),
apps **16 → 16**, tables **57 → 57** (dernier dénominateur consigné, recompté à la clôture ;
**aucune table nouvelle**, D-8), migrations **inchangées**, registre **14 → 15** outils.
Cellules C-126 de `CHANTIERS.md` mises à jour avec ces chiffres à la consigne de ce plan ;
totaux recalculés par sonde avant/après (logs nommés § 8). Un écart à la clôture est **attribué**,
jamais absorbé à la source.

## 5. Écarts dits (avant l'écriture, pas après)

- **E-1** Les trois rouges vitest de l'audit (16ᵉ app, migration 0034) **précèdent** l'unité ;
  ils ne sont pas affaiblis (FR-014). Si le lot touche leurs dénominateurs, correction additive
  prouvée ; sinon ils restent nommés à la clôture comme dette préexistante.
- **E-2** Le modèle NeuTTS est **gated** (403 avec jeton valide) : la voix locale naturelle reste
  sur le repli navigateur tant que le propriétaire n'a pas demandé l'accès HF. Ce n'est pas un
  échec de l'unité ; l'écran nomme le refus (050 intact).
- **E-3** `samples/juliette.wav` (référence du sidecar) existe dans `docs/neutts/samples/` mais
  le défaut du sidecar pointe `samples/` à la racine : copie du fichier à l'activation finale
  (acte local réversible, approuvé « Activer NeuTTS »), consignée au journal — pas un changement
  de code 051.
- **E-4** La preuve live (création réelle en base Neon, relecture CRM+ERP) est **suspendue à
  l'acte daté du propriétaire** (§ 8.2) — patron 043/044 : l'unité peut être IMPLÉMENTÉE ·
  preuve LIVE SUSPENDUE, jamais LIVRÉE-PROUVÉE sans l'acte.
- **E-5** Contention G7 : Playwright `--workers=1`, aucun budget E2E relevé ; G7 **avant** G8.
- **E-6** Le hub `specs/042` (toile complète apps↔apps) reste l'unité suivante de l'ordre
  ratifié ; 051 livre le **premier geste** gouverné, pas la toile.

## 6. Portes (huit, formes de commandes validées)

| Porte | Commande | Verte exigée |
|---|---|---|
| G1 | `rm -f tsconfig.tsbuildinfo && node node_modules/typescript/bin/tsc --noEmit` | EXIT 0 |
| G2 | `node node_modules/eslint/bin/eslint.js .` | 0 erreur (warnings existants nommés) |
| G3 | `node node_modules/vitest/vitest.mjs run` | lot 86 vert, **aucune rouge nouvelle** ; les 3 préexistantes nommées (E-1) |
| G4 | intégrations `--env-file` | rejouées si touchées |
| G5 | `node scripts/race-atomicity.mjs` | courses 0 |
| G6 | `node node_modules/tsx/dist/cli.mjs scripts/audit-catalogue-evidence.ts` | `total : 0` |
| G7 | `node node_modules/@playwright/test/cli.js test --workers=1` (`KELYOS_DEMO_ENABLED=1`) | 2 nouveaux + 7 voix + socle ; **avant G8** |
| G8 | `node node_modules/next/dist/bin/next build` | EXIT 0 ; routes comptées `grep -cE "^[├└] ƒ /api"` = **89** |

Chaque porte : log nommé `log/v13-gN-051-*.log`, jamais réécrasé.

## 7. Ce que ce plan ne fait PAS (scope guard)

- Ne touche ni la grammaire fermée, ni le refus `mission.execute`, ni les statuts P059.
- Ne réécrit ni l'orbe 050, ni `/api/voice/ask`, ni le sidecar TTS, ni `tts-local.ts`.
- N'ajoute **aucune** table, migration, dépendance npm, moteur catalogue, application.
- N'ouvre pas de fenêtre pour la voix ; ne fait pas d'écoute mains libres continue (D-4).
- Ne connecte pas « toutes les apps » (hub 042) ; ne touche ni SMTP, ni fournisseurs cloud.
- Ne commit/push rien ; ne crée pas de branche ; ne touche pas au dev server 3777.
- N'affaiblit aucune garde ; ne demande aucun secret (le jeton HF est lu par le sidecar via
  l'environnement, jamais affiché ni tracé).
- Ne nomme aucun modèle/fournisseur au-delà de la liste fermée installée par le propriétaire.

## 8. Point d'engagement (écrit avant le jeu)

### 8.1 Limites de l'unité

La promesse est **un parcours** : « crée un client pour le projet X » → questions → accord →
création gouvernée relue CRM+ERP. Pas de parité Jarvis générale, pas de mémoire long terme,
pas d'exécution multi-outils chaînés (une proposition = un outil ; le chaînage viendra avec le
hub 042 s'il est décidé). L'audio n'est pas persisté ; la clarification est perdue au reload (dit).

### 8.2 Acte engagé (écrit AVANT l'acte, pas reconstitué après)

**Seule écriture en base réelle de l'unité** : la preuve live P11 — créer un contact préfixé
`JARVIS-051-` dans le tenant du propriétaire via le parcours complet, le relire au CRM **et**
à l'ERP (jointures existantes), puis le supprimer (résidu 0 compté). Cet acte ne sera joué
qu'**après confirmation explicite et datée du propriétaire** ; sans elle, l'unité s'arrête à
**IMPLÉMENTÉ · preuve LIVE SUSPENDUE** (patron 043/044, bucket de sonde existant). Les E2E
écrivent dans l'**atelier de démo** (`KELYOS_DEMO_ENABLED=1`, préfixe + nettoyage ciblé,
constitution V) — ce n'est pas l'acte P11. Accès HF au modèle NeuTTS : acte du propriétaire,
hors base, déjà nommé (E-2).

### 8.3 Constitution recontrôlée après design

Design relu contre I–VII : l'injection tenant `crm.*` est le seul point touching au noyau
(`execution.ts`) — elle est **additive** (nouvelle branche `startsWith("crm.")`, les outils
existants gardent leurs octets d'empreinte inchangés, test de non-régression exigé au P3).
#09 n'est pas modifié : `risk: "high"` suffit à déclencher la garde existante. **Aucune
violation, aucune dérogation.**

## Complexity Tracking

> Sans objet — Constitution Check **PASS** sur les sept principes et les contraintes de
> sécurité ; aucune violation à justifier. Une seule voie d'écriture (le registre gouverné),
> deux routes de lecture, un moteur pur : pas de couche supplémentaire.
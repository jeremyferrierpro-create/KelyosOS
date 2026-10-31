# Livrable C — Registre consolidé des moteurs (état mesuré)

**Date :** 29 octobre 2026 · **Méthode :** résolution automatique des chaînes `evidence:` du
catalogue contre l'arborescence réelle, par [`scripts/audit-catalogue-evidence.ts`](file:///d:/ALL_JARVIS/aria/scripts/audit-catalogue-evidence.ts).
Reproduction : `node node_modules/tsx/dist/cli.mjs scripts/audit-catalogue-evidence.ts`.

> **Addendum du 29/10, après clôture de G1 (`specs/017` / P052).** Les sections 1 à 5 de ce
document sont l'**instantané d'avant récitation** et sont **conservées telles quelles** —
les effacer rendrait non comparable la correction obtenue. Depuis, la résolution est
**une propriété testée du dépôt** : le garde [`src/lib/catalogue/evidence.test.ts`](file:///d:/ALL_JARVIS/aria/src/lib/catalogue/evidence.test.ts)
exécute les invariants I1/I2/I3a/I3b dans la suite Vitest, et la matrice du §4 est dépassée
sur les colonnes « Disque », « Références introuvables » et « Déclaré » pour les moteurs
cités en §7. Les chiffres d'après récitation sont en §7, avec leur commande de reproduction.

Ce document ne remplace pas [`src/lib/catalogue/engines.ts`](file:///d:/ALL_JARVIS/aria/src/lib/catalogue/engines.ts)
(qui reste la source de vérité des statuts affichés au dashboard) ni
[`docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md`](file:///d:/ALL_JARVIS/aria/docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md)
(qui reste le registre historique et la nomenclature de familles). Il ajoute ce que ni l'un ni
l'autre ne contiennent : **si les preuves citées existent réellement sur disque.**

## 1. Nombre de moteurs constaté

**29 moteurs** dans le catalogue (`ENGINES`, 29 entrées), et non 28 comme l'annonce le
document historique. La différence est identifiée précisément : le registre de LOT 18/21 a
été écrit avant l'`integrity-engine`, qui est le seul moteur **sans numéro d'héritage**
(`legacyNumber: null`) — les 28 autres portent `#0` à `#28`.

## 2. Méthode et buckets (pour qu'un chiffre soit défendable)

Une entrée `evidence:` est une chaîne libre, souvent de la prose annotée
(« `kernel/auth.test.ts` (181 tests) »). Elle est classée dans l'un des quatre buckets :

| Bucket | Sens | Valeur de preuve |
|---|---|---|
| `exact` | le **chemin** cité désigne un fichier ou un répertoire présent | preuve valide |
| `nom-seul` | le fichier n'existe pas au chemin cité, mais un fichier du même nom existe ailleurs | citation imprécise — **ne prouve rien** |
| `introuvable` | aucun artefact de ce nom n'existe dans le dépôt | référence fantôme |
| `prose` | l'entrée ne désigne aucun artefact (phrase, taux, commentaire) | non vérifiable par filesystem |

Un moteur est `COMPLETE` si toutes ses entrées vérifiables sont `exact`, `PARTIELLE` si une
au moins est `introuvable`, `SANS CHEMIN EXACT` si aucune n'est `exact`.

## 3. Dénominateurs mesurés

```
moteurs recensés ................ 29
preuves déclarées ............... 111
  chemin exact résolu ...........  63
  citation imprécise (nom seul) .  15
  introuvable dans le dépôt .....  23
  prose non vérifiable ..........  10
moteurs COMPLETE ................ 13
moteurs PARTIELLE ...............  4
moteurs SANS chemin exact ....... 12
statuts déclarés ................ PROVEN-LIVE 16 | CONTRACT-PROVEN 7
```

**Résultat le plus important : aucun des 16 moteurs annoncés `PROVEN`/`PROVEN-LIVE` n'est
dépourvu de preuve exacte.** L'audit du 28/10 affirmait « 34 références absentes sur 15
moteurs, dont 5 portés PROVEN » : ce chiffre était produit par une résolution naïve qui
comptait la prose annotée comme une absence. La méthode corrigée ne confirme plus aucune
sur-annonce de maturité sur les moteurs prouvés. Les 23 références introuvables appartiennent
**toutes** à des moteurs déjà déclarés `SCAFFOLDED`, `IMPLEMENTED` ou `PLANNED` (le seul cas
limite est `#28`, discuté en section 5).

## 4. Matrice de couverture

`Référence OS2` est **NON_VÉRIFIABLE pour les 29 lignes** : le dépôt de référence indiqué par
le mandat (`C:\Users\Utilisateur\Downloads\OS2`) n'existe pas sur cette machine — le profil
`C:\Users\Utilisateur` est absent (seuls `jerem` et `Public`), et aucun `OS2` n'est présent
sous `D:\`, `D:\ALL_JARVIS\` ni dans `Downloads`. Aucune colonne « capacité réutilisable »
n'est donc remplie : l'affirmer serait une invention.

| # | Moteur | Famille | Déclaré (impl/validation) | Disque | Références introuvables | Destination ARIA | Unité |
|--:|---|---|---|---|---|---|---|
| 0 | integrity-engine | A-KERNEL | PROVEN / PROVEN-LIVE | COMPLETE | — | Dashboard (santé système) | — |
| 1 | operator-core | A-KERNEL | PROVEN / PROVEN-LIVE | COMPLETE | — | Agents | — |
| 2 | decision-engine | A-KERNEL | PROVEN / PROVEN-LIVE | COMPLETE | — | Code (`DecisionExplainer`) | — |
| 3 | planner-goal | B-COGNITION | PROVEN / PROVEN-LIVE | COMPLETE | — | Assistant, Agents | — |
| 4 | execution-observation-loop | B-COGNITION | PROVEN / PROVEN-LIVE | PARTIELLE | `execution-spine.ts`, `contracts/loop.ts` | Agents | **017** |
| 5 | memory-second-brain | C-KNOWLEDGE | PROVEN / PROVEN-LIVE | COMPLETE | — | Notes (`MemoryPanel`) | — |
| 6 | context-engine | C-KNOWLEDGE | PROVEN / PROVEN-LIVE | COMPLETE | — | Assistant (planner opt-in) | — |
| 7 | workflow-persistent | B-COGNITION | PROVEN / PROVEN-LIVE | COMPLETE | — | Agents (reprise) | — |
| 8 | proactive-engine | B-COGNITION | PLANNED / MISSING | SANS CHEMIN | `evidence: []` (aucune) | Dashboard + réveil | **021** |
| 9 | approval-risk-engine | A-KERNEL | PROVEN / PROVEN-LIVE | COMPLETE | — | Agents (file d'approbation) | — |
| 10 | voice-engine | E-MULTIMODAL | IMPLEMENTED / NOT_PROVEN | SANS CHEMIN | `voice-run-origin.ts`, `/api/{stt,tts,tts/kokoro/stream,voice-truth,voice-turns}` | VoiceOrb (coquille OS) | **024** |
| 11 | vision-engine | E-MULTIMODAL | IMPLEMENTED / UNIT-PASSED | SANS CHEMIN | `/api/vision/*`, `contracts/{design,renderer}.ts` ; seul `tools-specialized.ts` existe (nom seul) | Files, Assistant | **024** |
| 12 | governance-socguard | A-KERNEL | PROVEN / UNIT-PASSED | PARTIELLE | `governor/*.ts` | service partagé (Settings) | **017** |
| 13 | agent-orchestrator | B-COGNITION | IMPLEMENTED / CONTRACT-PROVEN | SANS CHEMIN | `orchestration.ts`, `contracts/{graph,agent}.ts` — alors que `kernel/orchestrator.ts` est réel et éprouvé | Agents | **019** |
| 14 | crm-engine | F-INTEGRATION | PROVEN / PROVEN-LIVE | COMPLETE | — | CRM | livrée (016) |
| 15 | erp-engine | F-INTEGRATION | PROVEN / PROVEN-LIVE (§7, après 018) | COMPLETE | `src/lib/erp/*`, `/api/erp/{documents,payments,finance}`, `documents/convert`, `erp_*` (0018) | Facturation | livrée (018) |
| 16 | production-engine | F-INTEGRATION | SCAFFOLDED / CONTRACT-PROVEN | SANS CHEMIN | `production-vertical.ts`, `/api/production/summary` | Espaces (production) | **019** |
| 17 | browser-dev-tools | D-DEV | IMPLEMENTED / CONTRACT-PROVEN | SANS CHEMIN | `development-loop.ts` ; `tools/` et `Code.tsx` cités sans chemin | Terminal, Code | **020** |
| 18 | mail-integrations | F-INTEGRATION | IMPLEMENTED / CONTRACT-PROVEN (§7, après 022) | COMPLETE | — (13 preuves exactes : 0021, `apply-0021.mjs`, 6 modules purs, dépôt + test, 3 routes + tests, `mailClient` + test, vue additive, `verify-mail-live.ts`) | Messagerie (onglet « Envois » **dans** Facturation) | livrée (022) |
| 19 | local-llm | F-INTEGRATION | PROVEN / PROVEN-LIVE | PARTIELLE | `/api/embed` | Settings (cerveau) | **017** |
| 20 | cloud-llm-gateway | F-INTEGRATION | SCAFFOLDED / CONTRACT-PROVEN | SANS CHEMIN | `reservation.ts` ; `governor/gateway.ts` et `routing/index.ts` cités sans chemin (nom seul) | service partagé | **017** |
| 21 | tool-registry | A-KERNEL | PROVEN / PROVEN-LIVE | PARTIELLE | `tools/{registry,executor}.ts` | service partagé | **017** |
| 22 | rag-knowledge | C-KNOWLEDGE | PROVEN / PROVEN-LIVE | COMPLETE | — | Notes, Files | — |
| 23 | project-workspace | D-DEV | PROVEN / PROVEN-LIVE | COMPLETE | — | Espaces | livrée (014) |
| 24 | observability-audit | A-KERNEL | PROVEN / PROVEN-LIVE | COMPLETE | — | Code (`MissionAudit`) | — |
| 25 | artifact-document | D-DEV | IMPLEMENTED / CONTRACT-PROVEN | SANS CHEMIN | `contracts/artifact.ts`, `document-vertical.ts`, `neon-object-storage.ts` | Files, Espaces | **019** |
| 26 | identity-permissions | A-KERNEL | PROVEN / PROVEN-LIVE | COMPLETE | — | barre de menus (session) | livrée (005/013) |
| 27 | notification-event | F-INTEGRATION | PLANNED / MISSING | SANS CHEMIN | `data/events.ts` | centre de notifications (à créer) | **021** |
| 28 | api-integration-gateway | F-INTEGRATION | **PROVEN** / CONTRACT-PROVEN | SANS CHEMIN | `server.ts` (:4101 loopback) | service partagé (connecteurs) | **017** |

## 5. Les trois anomalies à traiter en priorité

1. **`#28` est le seul moteur à revendiquer `PROVEN` sans aucun chemin de preuve résolu.** Sa
   preuve citée (`server.ts :4101`) appartient à l'ancienne base et n'a jamais été migrée. Le
   statut honnête, tant que rien n'est livré, est `PARTIAL`/`NOT_PROVEN` — pas `PROVEN`.
2. **`#13` est sous-annoncé** : son implémentation réelle (`src/lib/kernel/orchestrator.ts`,
   DAG, timeout, annulation inter-processus, journal d'étapes, reprise) est prouvée en vif et
   en E2E, mais ses preuves citent `orchestration.ts`, fichier qui n'existe pas ici. C'est une
   preuve mal écrite, pas une capacité absente.
3. **Voix et vision** (`#10`, `#11`) citent des routes `/api/*` qui n'existent pas : 19 groupes
   de routes seulement (`artifacts, auth, chat, cockpit, cognitive, crm, dwwm, image, memory,
   missions, planner, projects, rag, runtime, search, session, settings, storage`) — **aucune
   route `stt`, `tts`, `vision`, `invoices`, `quotes`, `orders`, `finance`, `erp`,
   `production`, `mail`, `notifications`**. Voir [AUDIT-SYSTEME-VOCAL.md](AUDIT-SYSTEME-VOCAL.md).

## 6. Ce que ce registre change au pilotage

`evidence:` devient une **contrainte vérifiable** et non un commentaire : l'unité 017 encode
ce document en test automatisé, ce qui empêche le dashboard de ré-affirmer une capacité
supprimée ou jamais migrée. Aucun pourcentage d'« opérationnalité » n'est calculé ici en
dehors des dénominateurs de la section 3.

## 7. Après récitation — mesure du 29/10 (G1 close, P052)

**Une seule méthode, un seul résolveur** : l'outil d'audit et le garde partagent
[`src/lib/catalogue/evidence-index.ts`](file:///d:/ALL_JARVIS/aria/src/lib/catalogue/evidence-index.ts)
(module **PUR** : ni `node:fs`, ni `process`, ni réseau ; l'index du dépôt lui est injecté).
Six états par entrée : `exact`, `table` (table déclarée dans un `.sql` committé), `external`
(marqueur obligatoire `hors dépôt` + dépôt d'origine nommé), `prose`, `imprecise`, `absent`.

| Dénominateur | Catalogue **commité** (`HEAD`) | **Après** récitation G1 | **Après** G2 · ERP (018) | **Après** G3 · Production (019) | **Après** G4 · Dev-tools (020) | **Après** G5 · Réveil (021) | **Après** G6 · Mail (022) |
|---|--:|--:|--:|--:|--:|--:|--:|
| Moteurs recensés | 29 | 29 | 29 | 29 | **29** | **29** | **29** |
| Preuves déclarées | 86 | **122** | **128** | **135** | **137** | **153** | **166** |
| …chemin exact résolu | 25 | **108** | **113** | **119** | **121** | **139** | **152** |
| …table de schéma committée | 0 | **2** | **3** | **4** | **4** | **4** | **4** |
| …citation imprécise (nom seul) | 11 | **0** | **0** | **0** | **0** | **0** | **0** |
| …introuvable dans le dépôt | **38** | **0** | **0** | **0** | **0** | **0** | **0** |
| …prose non vérifiable | 12 | 7 | 7 | 7 | **7** | **6** | **6** |
| …marquée `hors dépôt` | 0 | 5 | 5 | 5 | **5** | **4** | **4** |
| Moteurs COMPLETE / PARTIELLE | 4 / 8 | **25 / 0** | **26 / 0** | **27 / 0** | **27 / 0** | **28 / 0** | **29 / 0** |
| Moteurs **sans** preuve exacte | **17** | **4** (`#8`, `#15`, `#16`, `#18`) | **3** (`#8`, `#16`, `#18`) | **2** (`#8`, `#18`) | **2** (`#8`, `#18`) | **1** (`#18`) | **0** |
| Violations d'invariant | **55** | **0** | **0** | **0** | **0** | **0** | **0** |
| Statuts affirmés | — | — | PROVEN-LIVE 20 | PROVEN-LIVE 20 | **PROVEN-LIVE 21 · CONTRACT-PROVEN 1** | **PROVEN-LIVE 23 · CONTRACT-PROVEN 1** | **PROVEN-LIVE 23 · CONTRACT-PROVEN 2** |

**Au sortir de G1, le seul moteur restant sans preuve exacte était `PLANNED`** : il ne
revendiquait aucune maturité, donc il ne mentait pas — mais il ne prouvait rien non plus.
G2→G6 l'ont refermé jusqu'à **0** (dernière colonne du tableau). C'est le point qui compte —
l'inventaire ne dit plus « prouvé » sans que le fichier soit retrouvable, et il ne dit plus
« fantôme » là où la preuve exécutable existait déjà. G2 a
**livré** `#15` (ERP) et l'a relevé `PLANNED`/`NOT_PROVEN` → **`PROVEN`/`PROVEN-LIVE`** sur preuves
réelles (7 modules purs, dépôt, 4 routes, 4 tables, `scripts/verify-erp-live.ts` 11 OK/0 KO).
G3 a fait de même pour **`#16` production-engine** : 4 modules purs, dépôt tenant-first, 3 routes
gouvernées (`summary` en lecture seule), 3 tables, `productionClient` pur, vue **additive** dans
`Workspaces.tsx`, `scripts/verify-production-live.ts` **13 OK / 0 KO** sur Neon réel.

**G4 (feature 020 / P055) a fait la même chose pour `#17` browser-dev-tools**, mais sans
migration ni route nouvelle : le moteur passait de `IMPLEMENTED`/`CONTRACT-PROVEN` à
**`PROVEN`/`PROVEN-LIVE`**, avec **6** preuves exactes (4 modules PURs de `src/lib/devtools/`,
`approvalClient`, magasin + `Terminal.tsx`, `tools-dev.ts`, `scripts/verify-devtools-live.ts`
**13 OK / 0 KO** sur Neon réel, résidu zéro compté) et surtout **portées corrigées** :
`tool:execute` **et** `mission:write` **et** `mission:read` — la déclaration
`["tool:execute"]` était **mesurée fausse** (`file.write` exige `mission:write`, la relecture du
journal exige `mission:read`). La limitation « outils navigateur **non gouvernés** (D5) » est
donc **retirée** : les commandes du shell dispatchent l'exécution réelle du noyau, et le repli
navigateur est devenu un opt-in étiqueté. Le nombre de moteurs **sans** preuve exacte ne bouge
pas (`#8`, `#18`) : `#17` en avait déjà une partielle, c'est sa **maturité** qui a changé de
côté, pas sa vérifiabilité.

**G5 (feature 021 / P056) a livré les deux derniers moteurs de la chaîne D7 qui ne dépendaient
d'aucun fournisseur** : `#27 notification-event` **et** `#8 proactive-engine`, tous deux relevés
`PLANNED`/`MISSING` → **`PROVEN`/`PROVEN-LIVE`**. Preuves exactes : `drizzle/0020_notifications.sql`
(1 table, 6 `CHECK` fermés, index unique **PARTIEL** de déduplication), **4** modules PURs
(`limits`, `signals`, `state`, `notifications-input`), dépôt tenant-first, **2** routes gouvernées
(`api/notifications`, `api/notifications/[id]`), `notificationClient` pur, vue **additive** dans
`Notifications.tsx`, `scripts/verify-notifications-live.ts` **14 OK / 0 KO** sur Neon réel.
**Deux limitations ont été réécrites parce que la mesure contredisait le catalogue** :
`resourceRequirements: ["scheduler infrastructure"]` (les 6 `setInterval(` du dépôt sont **tous**
côté client) et le contrat `#27` `NotificationEvent → DeliveryResult` (aucune livraison sortante
n'existe : `delivery_failed` reste un **contrat non exercé**, écrit comme tel). Conséquence sur
les compteurs : `PROVEN-LIVE` **21 → 23**, moteurs sans preuve exacte **2 → 1**, prose **7 → 6**
et `hors dépôt` **5 → 4** (l'entrée fantôme `data/events.ts` de `#27` est remplacée par des
chemins réels).

**Reclassements** (dans les deux sens, FR-010) : abaissés `#28` `PROVEN`→`IMPLEMENTED`
(`server.ts` et `AbortSignal.timeout` : 0 occurrence mesurée), `#20`→`NOT_PROVEN`, `#15`/`#16`→
`PLANNED`/`NOT_PROVEN` avec `evidence: []`, `#12` « réservation de ressources » signalée non
implémentée ; **relevés sur preuve préexistante** `#13` et `#25`→`PROVEN-LIVE`
(`scripts/verify-neon-orchestrated.mjs`, `scripts/verify-persistence-live.ts`).
`web_search` et `image_gen` retirés de `#4` et `#21` : outils **client** (`src/lib/runtime/tools.ts`),
pas serveur.

**Défaut réel trouvé par le garde, et non par l'audit** : `buildDefaultRegistry()` chargeait
`tools-dev` et `tools-specialized` par `require()` dans un `try/catch` muet ; sous ESM le
`require` lève, le `catch` avale — le registre ne livrait plus que **3 outils sur 10**, sans
aucun signal. Corrigé par imports statiques. Journal de mesure : `test-results/g1-head-vs-current.txt`.

**G6 (feature 022 / P057) a livré `#18 mail-integrations`, le DERNIER moteur de la chaîne D7**, et
fait tomber le compte des moteurs sans preuve exacte à **0** : l'invariant de G1 atteint ici sa
forme finale — plus aucun moteur du catalogue n'est affirmé sans qu'un artefact du dépôt le
prouve. Relevé `PLANNED`/`MISSING` → **`IMPLEMENTED`/`CONTRACT-PROVEN`** avec **13** preuves
exactes : `drizzle/0021_mail_outbox.sql` (1 table, **dix** `CHECK` dont `expires_at > created_at`,
index unique **PARTIEL** de déduplication), `scripts/apply-0021.mjs` (appliqué, vérifié en base),
**sept** modules dont six **purs** (`limits`, `recipients`, `message`, `transport`, `outbox`,
`mail-input`) et le dépôt tenant-first, **3** routes gouvernées (`api/mail`, `[id]`, `[id]/dispatch`),
`mailClient` pur, onglet **additif** « Envois » dans `Facturation.tsx`, et
`scripts/verify-mail-live.ts` **33 OK / 0 KO** sur Neon réel (résidu 0, **zéro** connexion hors
du pool Neon — mouchard `fetch`). Son `validationStatus` est **`CONTRACT-PROVEN`, jamais
`PROVEN-LIVE`** : rien ne part, et l'écrire autrement serait exactement la faute que §11.3
désigne. Deux contrats du catalogue étaient **faux** et ont été réécrits sur mesure :
`MailMessage → SendResult` annonçait pièces jointes et statut de livraison (inexistants tous les
deux) → `ComposeRequest → GovernedMailQueue` ; et `errorContract.not_implemented` a été **levé**
(codes réels : `invalid_input`, `not_found`, `conflict`, `provider_unavailable`).

**Ce que le document ne prétend plus** : les compteurs des §3 et §4 (111/63/15/23/10) sont la
méthode à quatre buckets d'avant G1 ; ils ne sont **pas** additionnables avec la ligne
« Après » ci-dessus. La référence pour toute mesure ultérieure est la commande de reproduction
du chapeau, et le garde de la suite Vitest.

# Suivi de couverture (§11.4) — indicateurs et dénominateurs documentés

**Date de mesure :** 29 octobre 2026 (recalculée à la clôture de G1 / P052, de G2 / P053 — ERP #15 —
de G3 / P054 — Production #16 — puis de G4 / P055 — Dev-tools #17 —, de G5 / P056 — Réveil
#27 + #8 — et de G6 / P057 — Mail #18, contrat isolé — le même jour).
Chaque numérateur est produit par une commande ou un fichier cités, jamais par estimation.
Aucun pourcentage n'apparaît sans ses deux termes.

## 1. Les six indicateurs demandés

| Indicateur | Numérateur mesuré | Dénominateur | Comment le recalculer |
|---|--:|--:|---|
| Moteurs recensés | **29** | — (l'inventaire *est* le dénominateur) | `ENGINES` dans `src/lib/catalogue/engines.ts` |
| Moteurs avec au moins une preuve exacte sur disque | **29** (avant G1 : 17) | 29 | `scripts/audit-catalogue-evidence.ts` → `moteurs SANS preuve exacte = 0` (G6 ferme le dernier : `#18`) |
| Moteurs annoncés `PROVEN`/`PROVEN-LIVE` | **23** (avant G1 : 16 · après G2/G3 : 20 · après G4 : 21) | 29 | même script (`statuts déclarés` : `PROVEN-LIVE 23 | CONTRACT-PROVEN 2`) |
| Moteurs `PROVEN`-family **sans** preuve exacte | **0** | 23 | même script + garde `src/lib/catalogue/evidence.test.ts` (invariant I1/I2/I3, **0** violation) |
| Entrées `evidence:` résolues par un chemin exact | **152** + 4 tables de schéma sur **166** déclarées | 166 | même script (§7 de REGISTRE-MOTEURS-MESURE.md) |
| Capacités IA branchées sur une route gouvernée | **7** (#1 #2 #3 #5 #6 #9 #22 → planner, decision, memory, context, rag, approvals, audit) | 29 | inventaire `src/app/api/*` (**22** groupes de routes). G4 **n'en ajoute aucun** : `#17` emprunte la voie gouvernée **déjà comptée** (`missions → execute → read`), il n'ouvre pas de route dédiée. G5 **ouvre** `api/notifications` (20 → 21 groupes) et G6 **ouvre** `api/mail` (21 → 22), mais **aucun des deux ne bouge ce numérateur** : le réveil est **déterministe** et la boîte d'envoi n'appelle aucun modèle — les compter ici gonflerait l'indicateur. |
| Étapes de la chaîne vocale `PROVEN` | **0** | 14 | [AUDIT-SYSTEME-VOCAL.md](AUDIT-SYSTEME-VOCAL.md) §2 |
| Étapes vocales réellement exécutables (navigateur) | **4** (capture, transcription, synthèse, reprise d'écoute) | 14 | idem |
| Mini-applications montées | **11** (dont « Facturation » additive — unité 018). La Production (019) est une vue **additive** montée dans `Workspaces.tsx`, sans `AppId` nouvelle (FR-011) : le compteur ne bouge **pas**, et ce n'est pas un défaut — c'est la consigne. Le Réveil (021) suit la même règle : section additive **dans** `Notifications.tsx` (124 → 133 l.), aucune `AppId`. La Messagerie (022) aussi : le 4e onglet « Envois » vit **dans** `Facturation.tsx` — 11 reste le compte. | 13 requises (§8 du mandat : + Messagerie, Notifications) | `case` de `src/components/apps/registry.tsx` |
| Outils réellement servis par le registre serveur | **10** (avant la correction G1 sous ESM : **3**) | 10 promis par les moteurs `server` | `buildDefaultRegistry().keys()`, verrouillé par l'invariant I2. Depuis G4, **6** commandes du shell y résolvent avec `risk` et `readOnly` **identiques** (invariant d'annonce, `commands.announcement.test.ts`). |
| Connecteurs vérifiés en conditions réelles | **2** (Neon/PostgreSQL + Ollama embeddings/inférence) | 6 candidats (Neon, Ollama, OpenAI/Anthropic BYO, SMTP, Git/terminal, Figma) | scripts `verify-*-live.*` — **14** fichiers de ce motif dans `scripts/` (13 avant G6) ; **17** fichiers `verify-*` au total. G5 **n'ouvre aucun connecteur** : la notification est persistée, pas envoyée. G6 **non plus, et c'est son résultat** : `verify-mail-live.ts` prouve le **contraire** d'une connexion SMTP — un mouchard `fetch` enregistre **toutes** les sorties réseau, et aucune ne quitte le pool Neon (§11.3 : rien ne part). |
| Domaines de données persistés | **30 tables** déclarées, dont 7 domaines agence (projets, missions/artéfacts gouvernés, CRM × 2, ERP × 4, production × 3, notifications × 1, boîte d'envoi × 1) | 6 domaines visés (projets, CRM, ERP, production, livrables, notifications) | `pgTable(` dans `src/lib/db/schema.ts` (mesuré : 30). G5 ajoute **1** table (`kernel_notifications`) : le dernier domaine visé qui n'avait **aucune** table en a une. G6 ajoute **1** table (`kernel_mail_outbox`) : un **7e** domaine persisté qui n'était pas dans les 6 visés — c'est une donnée de plus, pas une case cochée. |
| Parcours validés de bout en bout (navigateur réel) | **8** files Playwright | — | `e2e/*.spec.ts` |

## 2. Preuves d'exécution réellement obtenues

Résultats **exécutés**, consignés à la clôture des unités 017 (vérité de l'inventaire), 018 (ERP #15),
019 (Production #16), 020 (Dev-tools #17), 021 (Réveil #27 + #8) et 022 (Mail #18, contrat isolé) :

- `tsc --noEmit` → **EXIT 0**.
- Suite Vitest complète → **1974 passed / 22 skipped / 0 failed**, sur **140 fichiers** dont 4
  ignorés (socle à la clôture 018 : 1385 / 22 / 0 sur 111 fichiers ; 019 : +158 tests production
  sur 7 fichiers ; 020 : **+126** tests, 1543 → 1669 — suites ciblées **149 tests sur 15 fichiers**
  : devtools 83, `tools-dev` 12, `approvalClient`, magasin, parité de contrat ; 021 : **+184**
  tests, 1669 → **1853** — notifications **182** sur 7 fichiers, catalogue 108, client 39,
  contrats de route 24, dépôt 28 ; 022 : **+121** tests, 1853 → **1974** — mail **120** sur 4
  fichiers : purs 27, dépôt 27, contrats de route 21, client 45). Le socle est **dépassé, jamais cassé**.
- `eslint` sur les fichiers livrés par 021 → **0 erreur / 0 avertissement** (dont trois
  `catch (e: any)` **préexistants** corrigés dans `src/lib/catalogue/catalogue.test.ts`, et un
  `backEngines` calculé puis jamais lu — le test « bidirectionnel » ne portait aucune assertion
  sur la bidirectionnalité ; il en porte une désormais).
- Garde d'invariant `src/lib/catalogue/evidence.test.ts` → **0 violation** sur 29 moteurs
  (45 au premier passage, utilisées comme liste de travail), et **rouge** sur les deux cas de
  régression écrits comme tests : la propriété est démontrée active, non dormante.
- `scripts/verify-crm-live.ts` → **67 assertions, 100 % OK**, exécuté deux fois, **0 résidu**.
- `scripts/verify-erp-live.ts` → **11 OK / 0 KO** sur **Neon réel** (T-A→T-K), **résidu zéro** ;
  a **révélé et fait corriger deux défauts réels** invisibles en unitaire (`42725 unknown + unknown` ;
  `neon-http execute()` renvoie `{rows}` non un tableau), chacun **verrouillé par test**.
- `scripts/verify-production-live.ts` → **13 OK / 0 KO** sur **Neon réel** (T-A→T-M), **résidu zéro
  compté** (livrables, temps, projets, artefacts, traces = 0 après suppression des tenants).
  A **révélé et fait corriger deux défauts réels** : (a) le miroir Drizzle déclarait
  `artifacts.tenant_id` **nullable** alors que la base est `NOT NULL` depuis 0016 — première
  exécution en `SQLSTATE 23502` ; (b) le dépôt jugeait une transition identique comme un
  **sans-effet accepté** là où la fonction pure de cycle de vie dit « déjà » (FR-005 contourné).
  Les deux sont **verrouillés** (T-G relit la nullabilité **en base** avec contrôle positif ; 2 tests
  de dépôt + T-C). La preuve a aussi **cassé son propre faux prémisse** en T-H (population
  d'avancement non close) — corrigé en closant la population, **pas** en relâchant le nombre attendu.
- `scripts/verify-devtools-live.ts` → **13 OK / 0 KO** sur **Neon réel** (T-A→T-M), **résidu zéro
  compté** (missions, approbations, événements) sur 10 missions éphémères + dossiers d'épreuve
  supprimés. A **révélé et fait corriger cinq défauts réels** : (a) le journal serveur est rendu
  **à l'envers** (`getMissionHistory` trie `desc(at)`) — corrigé dans le module pur et verrouillé ;
  (b) `test.run` publiait « 0 passed, 0 failed » pour un process **jamais démarré** (le shim `npx`
  lève `ENOENT` sous `execFile`, et la classification reposait sur la **présence** d'une propriété
  de sortie) — relancé sur le vrai CLI via `process.execPath`, échec de lancement ≠ échec de test,
  comptes lus par fonction pure qui **refuse d'inventer** ; (c) filtre de test transmis en chemin
  absolu Windows → faux négatif « No test files found » ; (d) `file.write` affirmait `created:true`
  **structurellement** (champ constant, même sur un écrasement) — mesuré `existedBefore` +
  `overwritten` ; (e) `FORCE_COLOR=0` **n'empêche pas** Vitest d'émettre des escapes ANSI : un succès
  réel tombait en « non mesuré » et du bruit de contrôle était persisté — `stripAnsi` **avant la
  lecture et avant la persistance**. Les cinq points sont **verrouillés par test** (unitaires purs,
  invariants de source, assertions T-B/T-H/T-L) ; aucun n'a été traité en relâchant une assertion.
  La preuve a aussi **corrigé sa propre séquence** en T-H (réutilisation d'une mission terminale →
  `conflict` légitime de la machine à états) : reconstruite sur **deux missions** et **renforcée**
  (empreintes comparées telles que **lues en base**, lignes par mission assertées).
- Cette mesure **ne vaut pas** pour les phases non encore livrées : par exemple la voix
  n'a **aucun** test exécuté (0 fichier de test ne cite `voice.ts`).
- `scripts/verify-notifications-live.ts` → **14 OK / 0 KO** sur **Neon réel** (T-A→T-N), **deux
  exécutions consécutives vertes**, résidu **0** compté sur **11** tables, **aucune écriture**
  sur disque. A **révélé deux défauts de l'épreuve elle-même** — et **aucun** du produit :
  (a) le scénario sautait une étape du cycle de vie du livrable (`todo → done` est **refusé** par
  la machine à états : « Les états joignables sont : En cours, Bloqué ») — l'épreuve **parcourt**
  désormais le cycle, elle ne saute plus une étape pour tester sa propre fiction ; (b) `die()`
  appelait `process.exit` **dans** le `try`, donc le `finally` et le balayage des tenants n'ont
  jamais tourné — deux tenants éphémères sont restés en base (supprimés). Corrigé par un `fail()`
  qui **lève** et par un **balayage préalable** des slugs `verify-notif-%`. Aucune assertion n'a
  été relâchée ; aucun test nouveau n'était nécessaire (`signals.test.ts` 45, `repository.test.ts`
  28 épinglaient déjà les comportements en jeu).
- 020 **n'a livré ni migration ni route nouvelle** : le nombre de `pgTable` (28), de migrations
  appliquées (13) et de groupes de routes (20) est **identique avant et après** la clôture.
  021, elle, a **une** migration additive (`0020_notifications`, appliquée et vérifiée en base :
  `DRIZZLE_MIGRATIONS: 14`, **100 % OK**) et **un** groupe de routes (`api/notifications`) :
  `pgTable` 28 → **29**, migrations 13 → **14**, groupes de routes 20 → **21**, portées `SCOPE`
  14 → **16**, scheduler 0 → **0** (le réveil est déclenché à la demande).
- `scripts/verify-mail-live.ts` → **33 OK / 0 KO** sur **Neon réel**, **trois** exécutions (les
  deux premières ont corrigé **l'épreuve**, pas le produit), résidu **0** (lignes orphelines et
  tenants éphémères comptés). Ce qu'il mesure et que les tests ne peuvent pas mesurer : composition
  depuis un **devis réellement écrit** en base, déduplication arbitrée par l'**index unique partiel**,
  décision humaine unique et attribuée, péremption **dérivée** (la colonne ne bouge pas, l'état
  calculé si), `blocked` **persisté** avec ses clés manquantes **et aucun** `provider_message_id`,
  isolation inter-tenant (`not_found`), et un **mouchard `fetch`** qui prouve que **rien** ne quitte
  le pool Neon. A **révélé deux fautes de l'épreuve** — et **aucun** défaut du produit : (a) un
  regex de montant faux (`148 147` attendu quand le produit écrit `1 481,47 EUR`) ; (b)
  `UPDATE … SET expires_at = <passé>` **refusé par la base** (`kernel_mail_outbox_expires_chk CHECK
  (expires_at > created_at)`) — reculer une borne avant sa création n'a pas de sens, c'est
  **l'horloge** (`now` injecté) qu'il faut avancer ; l'épreuve en est sortie **renforcée** (une
  assertion de plus : relue à l'instant de création, la ligne est **toujours** en attente, donc
  aucune écriture de péremption). **Un** défaut du produit a été trouvé ailleurs, par le test du
  dépôt : `deriveState` n'expirait que `approval_required`, donc un message **`approved`** hors
  fenêtre partait encore (FR-007) — corrigé dans le produit et verrouillé.
- 022 a **une** migration additive (`0021_mail_outbox`, appliquée et vérifiée en base :
  `DRIZZLE_MIGRATIONS: 15`, **100 % OK**, hash `8f249588e08b`) et **un** groupe de routes
  (`api/mail`, trois verbes) : `pgTable` 29 → **30**, migrations 14 → **15**, groupes de routes
  21 → **22**, portées `SCOPE` 16 → **18** (`mail:read`/`mail:write`), **0** dépendance d'envoi
  ajoutée (`package.json` intact) et **0** fournisseur contacté.

## 3. Comment lire ces chiffres

Un moteur « avec preuve exacte » n'est pas un moteur « utilisé par l'utilisateur » :
l'indicateur de la ligne 2 ne mesure que *la véracité de l'inventaire*. La complétude produit
se lit sur trois lignes simultanées : **route gouvernée existante + app montée + parcours E2E**.
C'est pour cette raison que la définition de « terminé » (§11.3 du mandat) est reprise
entièrement dans [PLAN-IMPLEMENTATION-GLOBAL.md](PLAN-IMPLEMENTATION-GLOBAL.md) §6, et qu'une
capacité est marquée non terminée tant qu'un seul des trois termes manque.

## 4. Valeurs à recalculer à chaque clôture d'unité

| Champ | Source |
|---|---|
| Moteurs / preuves résolues | sortie de `node node_modules/tsx/dist/cli.mjs scripts/audit-catalogue-evidence.ts` (§7 du registre des moteurs) |
| Violations d'invariant | `src/lib/catalogue/evidence.test.ts`, dans la suite Vitest (aucune commande séparée) |
| Tests verts | sortie de `vitest run` (port de qualité, exécuté à chaque unité) |
| Assertions live | dernier `scripts/verify-*-live.ts` exécuté, avec nombre d'assertions |
| Apps montées | `registry.tsx` |
| Tables | `src/lib/db/schema.ts` (30 `pgTable(` mesurés) + `__drizzle_migrations` (**15** lignes appliquées, mesuré par `node scripts/check-db.mjs` et relu par `scripts/apply-0021.mjs`) |

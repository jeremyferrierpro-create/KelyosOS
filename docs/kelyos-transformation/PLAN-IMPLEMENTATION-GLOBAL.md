# Livrables B, D, F, G, I — Plan global d'implémentation KelyOS dans ARIA

**Date :** 29 octobre 2026. **Statut du mandat :** la mission d'audit est close ici ; ce
document est le plan d'exécution, et l'implémentation enchaîne à partir de la phase 017.

**Règle architecturale appliquée :** *KelyOS s'adapte à ARIA ; ARIA n'est pas reconstruite
autour de KelyOS* (§1). Ce plan ne propose donc **aucune** nouvelle coquille, aucun nouveau
routeur, aucun nouveau thème : il raccorde des capacités aux écrans qui existent déjà.

## 1. Ce qui existe déjà et ne doit pas être refait (Livrable B)

| Couche | Artefact autoritaire | Rôle |
|---|---|---|
| Catalogue des moteurs | [`src/lib/catalogue/engines.ts`](file:///d:/ALL_JARVIS/aria/src/lib/catalogue/engines.ts) | 29 moteurs, maturité + validation + dépendances + `evidence` |
| Registre des phases | [`specs/REGISTRE.md`](file:///d:/ALL_JARVIS/aria/specs/REGISTRE.md) | source de vérité d'avancement (P001 → P055) |
| Exécution gouvernée | `src/lib/kernel/{execution,orchestrator,state-machine,step-journal,continuation,approval,decision,audit}.ts` | CAS, journal, approbations, reprise |
| Edge de gouvernance | `runGuarded` + `resolveAuth` + `requireScope` + `assertTrustedOrigin` + `mustParse` | enveloppe `{ok,data|error,correlationId}` |
| Frontend | `src/components/apps/registry.tsx`, `src/store/{useOS,useKelyos,...}` | **11** applications montées (mesuré : 11 `case` dans `registry.tsx`) |
| Persistée | `drizzle/*.sql` (13 lignes appliquées dans `__drizzle_migrations`, mesuré par `node scripts/check-db.mjs`) | Neon réel, migrations additives |

`ARCHITECTURE.md` décrit les cerveaux, outils, runtime et coquille OS : il n'est pas dupliqué.

## 2. Architecture cible d'intégration (Livrable F)

**Un seul patron, déjà éprouvé par les unités 007-016, est la norme d'intégration.** Chaque
capacité KelyOS ajoutée à ARIA respecte les cinq étages :

```
module PUR (aucun I/O, aucun LLM, déterministe — ADR-0001)
  → service FIDÈLE (réappelle les capacités existantes, n'en réinvente aucune, aucune SQL directe)
    → route GOUVERNÉE (baseContext → requireScope → runGuarded → mustParse ; tenant lu serveur)
      → CLIENT PUR (parseur de réponse testable, fail-fermé, projection assainie)
        → VUE ADDITIVE (« dedans, pas autour » : sous l'écran ARIA existant, jamais à côté)
```

Trois contraintes non négociables, mesurées comme tenant déjà :

1. **Isolation par construction** : le tenant est le premier paramètre de chaque fonction de
   dépôt, et les clés étrangères composées `(tenant_id, …)` rendent une lecture inter-tenant
   **impossible à représenter** (éprouvé CRM, erreur PG `23503`).
2. **Permission serveur** : le scope est exigé sur la route, jamais déduit du client. Un
   client ne peut pas s'inventer un `tenantId` (`mustParse` supprime les clés inconnues).
3. **Preuve** : chaque unité livre un script `scripts/verify-*-live.ts` exécuté contre Neon
   réel, avec tenants éphémères, assertions étiquetées et **résidu zéro vérifié**.

Base de données KelyOS (§9) : **aucune reconstruction**. Périmètre conservé = 19 tables
existantes + `kernel_projects` (0015) + persistance gouvernée (0016) + `crm_contacts` /
`crm_deals` (0017). Créées depuis : documents commerciaux et échéances (**0018**, 4 tables),
production et livrables (**0019**, 3 tables) — **28** `pgTable` et **13** migrations
appliquées, mesurés (`node scripts/check-db.mjs`). L'unité 020 (Dev-tools) **n'a ajouté ni table
ni route** : la bascule D5 se branche sur la voie gouvernée `missions → execute → read` et sur les
routes d'approbation **déjà existantes** (FR-013). Les tables `missions`, `artifacts`,
`agent_logs`, `settings` côté *legacy* restent gelées : la voie gouvernée est `kernel_*`.
Sauvegarde et rétention : Neon PITR plateforme ; aucune politique propre au produit n'existe
→ consignée aux risques R-06.

## 3. Cartographie des mini-applications (Livrable D)

**11** applications réellement montées (mesuré : 11 `case` dans `registry.tsx` — la ligne
`erp` rend la vue `Facturation` ; l'audit du 28/10 en comptait 8, `Espaces` et `CRM` étant
arrivés depuis, `Facturation` en 018). L'unité 020 **n'a créé aucune `AppId`** (FR-011/FR-012) :

| App ARIA | état | Moteurs servis | Données | Reste à raccorder |
|---|---|---|---|---|
| `assistant` | PARTIAL | #3 #6 #20 | chat local | intention → mission gouvernée (024-B) |
| `agents` | PROVEN | #1 #4 #7 #9 #13 | `kernel_orchestrated_missions` | DAG piloté par le planificateur : **non livré par 019** (la Production n'ouvre aucune voie d'exécution) — suivi additif, arbitrage consigné à P041 |
| `dashboard` | PROVEN | #0 #12 | catalogue + balayage | vérité des preuves (017) |
| `workspaces` (Espaces) | PROVEN-LIVE | #23 #25 #16 | `kernel_projects`, `kernel_artifacts`, `prd_*` (0019) | unité 019 **livrée** : panneau Production **additif** (livrables, temps, avancement dérivé), preuve live 13 OK/0 KO |
| `crm` | PROVEN-LIVE | #14 | `crm_contacts`, `crm_deals` | liens vers documents ERP (018) |
| `code` | PROVEN | #2 #24 #17 | journal + audit | Python gouverné **tranché par 020** : `BLOCKED` à l'écran — aucun outil serveur Python n'existe et il n'est **jamais** simulé |
| `terminal` | PROVEN-LIVE | #17 #21 | voie gouvernée (`missions → execute → read`) + store local pour le repli | unité 020 **livrée** : **6** commandes résolvent un outil gouverné du registre (`inspect`, `js`, `test`, `scan`, `analyze`, `write`), repli navigateur devenu opt-in étiqueté `--local`, `whoami`/`neofetch` sur faits **lus** (`GET /api/session`) — plus aucune valeur codée en dur ; preuve live 13 OK/0 KO |
| `files` | PARTIAL | #22 #25 | `artifacts` legacy + RAG | ingestion de fichiers (non livré) ; le **lien livrable↔artefat gouverné** est posé et éprouvé (019, T-G : même tenant, `ON DELETE SET NULL`) |
| `notes` | PROVEN-LIVE | #5 #22 | documents RAG | rien d'immédiat |
| `settings` | PROVEN | #19 #26 | clés chiffrées | langue vocale + service local (024) |
| `facturation` (`AppId` `erp`) | PROVEN-LIVE | #15 | `erp_documents`, `erp_document_lines`, `erp_payments`, `erp_number_sequences` (0018) | unité 018 **livrée** (vue additive, preuve live 11 OK/0 KO) |
| **Messagerie** (section **additive**, pas d'`AppId` — 4e onglet « Envois » **dans** `Facturation.tsx`) | CONTRACT-PROVEN | #18 | `kernel_mail_outbox` (0021) + `api/mail` (3 verbes) | unité 022 **livrée** : boîte d'envoi **gouvernée** — composition depuis un **devis lu**, déduplication arbitrée par un index unique **partiel**, décision humaine unique et attribuée, péremption **dérivée** au read ; preuve live 33 OK/0 KO. `CONTRACT-PROVEN` et **non** `PROVEN-LIVE` : aucun transport n'existe — l'expédition écrit `blocked` + `smtp_not_configured` avec les clés **manquantes nommées**, et un mouchard `fetch` prouve que **rien** ne sort du pool Neon. PARTIAL côté **écran** : le parcours n'a pas été photographié en navigateur. |
| **Centre de notifications** (section **additive**, pas d'`AppId`) | PARTIAL | #27 #8 | `kernel_notifications` (0020) + `api/notifications` | unité 021 **livrée** : section « Serveur — persisté » **dans** `Notifications.tsx` (124 → 133 l.), les toasts de mémoire restent **étiquetés à part**, preuve live 14 OK/0 KO. PARTIAL et non PROVEN-LIVE côté **écran** : aucune capture navigateur du parcours n'a été exécutée. |

§8 du mandat (wireframes, UML, MCD/MLD, Gantt, Kanban) : **aucune de ces applications
n'existe** dans le dépôt — statut `ABSENT`, aucune n'est revendiquée. Elles ne sont pas
planifiées comme écran dédié mais comme **vues additives** dans `Espaces` et `Files`, portée
par #25/#16 (unité 019). La production de 019 a livré la **donnée** (livrables, échéances,
temps, états) ; l'écran **Gantt/Kanban reste ABSENT** et n'est pas revendiqué — la donnée
existe, la vue n'a pas été écrite.

## 4. Phases (Livrable G) — ordre de dépendance, jamais ordre de facilité

Dépendances mesurées : #15 ERP exige #14 CRM (livré) et #23 (livré) · #16 Production exige
#23 et #25 · #13 Orchestrator exige #3 (livré) · #8 Proactive exige #27 (livré) · #18 Mail
n'exige **rien** pour livrer son contrat : la dépendance externe (un compte SMTP) est **isolée**
derrière l'interface `MailTransport`, et son absence est **persistée** (`blocked`) au lieu d'être
contournée par un mock · #10 Voix exige une voie de commande gouvernée (livrée).

| Phase | Unité Spec Kit | Objectif opérationnel | Moteurs | Applications | Dépendance | Critère d'acceptation observable | Débloque |
|---|---|---|---|---|---|---|---|
| **G1** | `specs/017` · P052 | Le dashboard ne peut plus affirmer une capacité absente | #28 #4 #11 #12 #13 #17 #19 #20 #21 | Dashboard | aucune | `tsc` 0 **et** le test d'invariant échoue si une `evidence:` ne résout pas | G2 |
| **G2** | `specs/018` · P053 | Devis → facture → encaissement, isolé par tenant, à l'écran | #15 (+ liens #14 #23) | Facturation, CRM, Espaces | G1, CRM (016) | preuve live `verify-erp-live.ts` verte, résidu 0 | G3 |
| **G3** | `specs/019` · P054 | Production d'un projet : jalons, livrables, validation client | #16 #25 | Espaces, Files | G2 | un livrable réellement écrit et relu en vif | G4 |
| **G4** | `specs/020` · P055 | Outils de développement réellement pilotés (bascule D5) | #17 | Terminal, Code | G1 | commande → exécution réelle → résultat journalisé | G5 — **livrée** 2026-10-29 : critère atteint et **mesuré** en vif (`verify-devtools-live.ts` **13 OK / 0 KO**, T-B : `created → started → completed` relu **chronologique** avec `output` persisté) |
| **G5** | `specs/021` · P056 | Le système remonte de lui-même une échéance ou un blocage | #27 #8 | Dashboard, notifications | **arbitrage D7** | réveil borné prouvé en vif, aucune exécution automatique | G6 — **livrée** 2026-10-29 : critère atteint et **mesuré** en vif (`verify-notifications-live.ts` **14 OK / 0 KO** ; T-E second scan `créées=0`, T-J clôture du livrable → alerte **éteinte**, T-N résidu 0 sur 11 tables **et** aucune écriture sur disque — rien ne s'exécute) |
| **G6** | `specs/022` · P057 | Envoyer un devis par mail après validation humaine | #18 | Messagerie | **fournisseur SMTP** *(isolé)* | envoi réel vérifié **ou** contrat isolé + statut `BLOCKED` assumé | G7 — **livrée** 2026-10-29 : critère tenu par sa **seconde branche** — contrat `MailTransport` + `resolveTransportConfig(env)` **pur**, décision humaine unique, péremption dérivée, `blocked` **persisté** avec les clés manquantes **et aucun** `provider_message_id` ; `verify-mail-live.ts` **33 OK / 0 KO** sur Neon réel, mouchard `fetch` : **0** connexion hors base, résidu 0 |
| **G7** | `specs/023` · P058 | Un seul parcours relie les apps (navigation, liens, session) | assemblage | toutes | G2-G6 | enchaînement CRM → devis → production → facture sans sortir du cockpit | G8 |
| **G8** | `specs/024` · P059 | La voix dit la vérité et pilote ARIA | #10 | VoiceOrb, Assistant, Agents | G7 | une commande vocale crée une mission réellement persistée | G9 — **livrée** 2026-10-29 : critère atteint et **mesuré** en vif (`verify-voice-live.ts` **25 OK / 0 KO**, V-B : phrase dictée → mission **persistée puis relue** `queued`, V-C : rejeu = **même** identifiant et **un seul** événement `created` ; preuve navigateur `e2e/voice-pilotage.spec.ts` **4/4** avec **opérateur réel**, mission relue par un **appel API indépendant**) — l'exécution reste un **geste humain** (D3), `#10` reste `NOT_PROVEN` (D9) |
| **G9** | `specs/026` · P060 | Voix continue, interruptible, locale si disponible | #10 #11 | VoiceOrb | service local vérifié | barge-in + VAD prouvés, consentement explicite | — · **reste bloquée** : mesuré le 29/10/2026, le service local **n'existe pas** (`whisper`/`faster-whisper`/`kokoro`/`piper`/`ffmpeg` **absents** du PATH, aucune des voies locales `:8000`/`:8880`/`:5000` ne répond ; Ollama répond mais ne sert **que** du texte et des embeddings — `nomic-embed-text`, `qwen3:1.7b`). Renumérotée `specs/026` car `specs/025` est prise par **P061** (passerelle de connecteurs), admise avant elle |

Chaque phase porte les champs obligatoires §11.2 dans son `spec.md`. Une seule dépendance
**externe** reste ouverte dans la séquence — le compte SMTP de G6 — et elle n'a **pas** empêché
G6 d'être livrée : elle a été isolée derrière un contrat, et son absence est **écrite en base**
à chaque tentative, conformément à §11.2 (« poursuivre les parties indépendantes et isoler le
connecteur bloqué »). Ce n'est pas une simulation présentée comme intégration (§11.3) : le
seul chemin d'expédition qui existe écrit `blocked`.

## 5. Première phase immédiatement exécutable (Livrable I)

**G1 — `specs/017-preuves-catalogue-invariant`** : aucune dépendance, aucun service externe,
aucune migration, et elle conditionne la lecture de tout le reste. Elle livre :

- un **test d'invariant** (`src/lib/catalogue/evidence.test.ts`) qui échoue si une entrée
  `evidence:` d'un moteur annoncé `PROVEN`/`PROVEN-LIVE` ne désigne aucun artefact du dépôt,
  et qui force toute autre référence fantôme à être soit corrigée, soit déclarée
  explicitement comme hors dépôt ;
- la **rectification des citations** : `#13 agent-orchestrator` (sous-annoncé : son
  orchestrateur réel existe et est éprouvé) et `#4`, `#12`, `#17`, `#19`, `#20`, `#21`,
  `#11` (chemins exacts à la place des noms hérités) ;
- le **redeclassement honnête** de `#28 api-integration-gateway`, seul `PROVEN` sans preuve.

*Sortie attendue : un inventaire dont chaque ligne est défendable — condition pour que les
phases G2-G9 soient mesurables.*

## 6. Définition de la complétude (§11.4)

Le projet est complet lorsque, **pour les 29 moteurs recensés et les 11 applications montées**
(dénominateurs fixes, mesurables par script) :

1. tout moteur est dans l'un de ces trois états seulement : prouvé en vif, partiel avec
   travail restant écrit, ou absent assumé — **aucun** moteur `PROVEN` sans preuve exacte ;
2. toute capacité annoncée est atteignable **depuis un parcours ARIA existant** (§11.3), avec
   permission appliquée côté serveur et erreur gérée ;
3. les 14 étapes de la chaîne vocale sont chacune `PROVEN` ou consignées bloquées avec
   dépendance explicite ;
4. les preuves existent sous forme de résultats **exécutés** (suite vitest, E2E Playwright,
   scripts `verify-*-live.ts`), pas de déclarations.

Un pourcentage n'est jamais affiché sans son numérateur et son dénominateur mesurés le même
jour. Voir [SUIVI-COUVERTURE.md](SUIVI-COUVERTURE.md).

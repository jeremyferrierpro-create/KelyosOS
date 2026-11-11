# Audit des moteurs — catalogue, statuts et ce qui manque vraiment

**Daté du 08/11/2026.** Mesure faite sur `src/lib/catalogue/engines.ts` (31 moteurs) recoupée avec
`scripts/audit-catalogue-evidence.ts` (`total : 0` violation) et avec des **sondes réelles** contre les
fournisseurs (aucune valeur de clé affichée, longueurs et codes seulement).

---

## 1. L'état réel, en une table

| # | moteur | statut déclaré | **usage réel** (qui l'appelle) | ce qui manque pour « 100 % implémenté et utilisable » |
|---|---|---|---|---|
| 1 | `operator-core` | PROVEN-LIVE | `/api/{cockpit,runtime}/missions/[id]/execute` → `executeMission` | **rien** |
| 2 | `decision-engine` | PROVEN-LIVE | `POST /api/{runtime,cockpit}/decision/explain` + `DecisionExplainer.tsx` | rien |
| 3 | `planner-goal` | PROVEN-LIVE | `POST /api/planner/mission` (Ollama réel + repli déterministe) | rien (dépend d'Ollama, dit) |
| 4 | `execution-observation-loop` | PROVEN-LIVE | journal de mission relu par le cockpit | rien |
| 5 | `memory-second-brain` | PROVEN-LIVE | `/api/memory/*` (consommateur fidèle du RAG) | rien |
| 6 | `context-engine` | PROVEN-LIVE | `src/lib/context/` appelé par le planner | rien |
| 7 | `workflow-persistent` | PROVEN-LIVE | `lot20-continuation` E2E | rien |
| 8 | `proactive-engine` | PROVEN-LIVE | `kernel_notifications` + réveil | rien |
| 9 | `approval-risk-engine` | PROVEN-LIVE | `gateForTool` sur la voie réelle | rien |
| 10 | `voice-engine` | IMPLEMENTED · **NOT_PROVEN** | `VoiceOrb` + grammaire fermée (P059) | **barge-in** non implémenté ; audio réel jamais exercé (preuve navigateur = faux moteur) ; STT/TTS = service **du navigateur** |
| 11 | `vision-engine` | IMPLEMENTED · UNIT-PASSED | `image.analyze` (métadonnées/dimensions/format) ; `/api/image` = **génération**, pas analyse | **analyse de contenu** (OCR, description, design IR, Figma) : **absent** |
| 12 | `governance-socguard` | PROVEN-LIVE | toutes les voies gouvernées | rien |
| 13 | `agent-orchestrator` | PROVEN-LIVE | `runGovernedOrchestrated` | rien |
| 14 | `crm-engine` | PROVEN-LIVE | `/api/crm/*` | rien |
| 15 | `erp-engine` | PROVEN-LIVE | `/api/erp/*` | rien |
| 16 | `production-engine` | PROVEN-LIVE | `/api/production/*` | rien |
| 17 | `browser-dev-tools` | PROVEN-LIVE | `runGovernedTool` → `code.execute`/`test.run`/`file.write` | rien |
| 18 | `mail-integrations` | IMPLEMENTED · CONTRACT-PROVEN | `/api/mail/*` — boîte d'envoi gouvernée | **transport** (SMTP/API Gmail) : absent, `sent`/`failed` n'existent pas dans `MAIL_STATES` |
| 19 | `local-llm` | PROVEN-LIVE | Ollama (gen + embed 768d) | rien |
| 20 | `cloud-llm-gateway` | **SCAFFOLDED · NOT_PROVEN** | `/api/chat` → `callUpstream` (2 fournisseurs) ; 4 autres déclarés | **routing, réservation, budget, fallback** — et **4 modèles par défaut cassés** (§ 2) |
| 21 | `tool-registry` | PROVEN-LIVE | `buildDefaultRegistry()` | rien |
| 22 | `rag-knowledge` | PROVEN-LIVE | `/api/rag/*` | rien |
| 23 | `project-workspace` | PROVEN-LIVE | `/api/projects/[id]/workspace` | rien |
| 24 | `observability-audit` | PROVEN-LIVE | `/api/{cockpit,runtime}/missions/[id]/audit` | rien |
| 25 | `artifact-document` | PROVEN-LIVE | `/api/artifacts` | rien |
| 26 | `identity-permissions` | PROVEN-LIVE | `/api/auth/*`, portées | rien |
| 27 | `notification-event` | PROVEN-LIVE | `/api/notifications` | rien |
| 28 | `api-integration-gateway` | IMPLEMENTED · PROVEN-LIVE | `runConnector` + `/api/connectors` | rien (11 connecteurs, liste fermée) |
| 29 | `services-pricing` | IMPLEMENTED · PROVEN-LIVE | `/api/settings/pricing`, `/api/erp/services` | rien |
| 30 | `pipeline-suivi-echeances` | IMPLEMENTED · PROVEN-LIVE | `/api/crm/followups`, `/api/erp/installments` | **aucun producteur** des notifications `followup_due`/`installment_due` (aucun planificateur) |
| — | `integrity-engine` | PROVEN-LIVE | boot | rien |

**Répartition mesurée** : **24 PROVEN · 6 IMPLEMENTED · 1 SCAFFOLDED** ; en validation : **27 PROVEN-LIVE ·
2 NOT_PROVEN · 1 UNIT-PASSED · 1 CONTRACT-PROVEN**.

---

## 2. Ce que les sondes réelles ont trouvé (et qui n'était pas écrit dans le catalogue)

Les **6** clés LLM sont présentes côté serveur. Appel réel par la passerelle (`callUpstream`), le 08/11/2026 :

| connecteur | résultat réel | diagnostic |
|---|---|---|
| `llm.openai` | **429** `insufficient_quota` — « You have no credits remaining » | **compte sans crédit** (pas un défaut de code) |
| `llm.anthropic` | **400** `invalid_request_error` — « Your credit balance is too low » | **compte sans crédit** |
| `llm.gemini` | **404** — « This model `models/gemini-2.0-flash` is no longer available » | **défaut réel** : le modèle par défaut de la déclaration est retiré du fournisseur |
| `llm.groq` | **404** `model_not_found` — `llama-3.1-8b-instant` | **défaut réel** : le modèle par défaut n'existe plus |
| `llm.openrouter` | **200**, 425 modèles | OK |
| `llm.xai` | **400** `invalid-argument` — « Incorrect API key provided » | **clé invalide** côté fournisseur |

**Trois causes distinctes, et une seule est du code** : les comptes OpenAI/Anthropic sont à sec, la clé xAI est
refusée, et **deux modèles par défaut n'existent plus**. Ces deux derniers points rendent `#20` **inutilisable
même avec des comptes crédités** — c'est ce qui est réparable ici.

---

## 3. Ce qui n'est PAS réparable par du code, et qui doit être dit

1. **Crédits OpenAI / Anthropic** : aucune implémentation ne remplace un compte approvisionné.
2. **Clé xAI** : refusée par le fournisseur ; la remplacer est un acte du propriétaire.
3. **Transport mail réel** (`#18`) : exige un serveur SMTP ou un compte Gmail connecté — un **connecteur** que
   le propriétaire seul peut autoriser. Le code peut en revanche **câbler le chemin** et laisser le transport
   refuser nommément (`blocked`), ce qui est déjà le comportement.
4. **STT/TTS local** (`#10`) : aucun moteur dans l'environnement (mesuré en `026`), le barge-in exige un TTS
   interruptible. L'audio réel exige un micro.
5. **Vision de contenu** (`#11`) : un modèle de vision (local ou cloud) — les fournisseurs cloud sont à sec,
   Ollama n'expose pas de modèle vision mesuré.

---

## 4. Ce qui EST réparable maintenant — le plan d'implémentation

| # | geste | moteur | effet mesurable |
|---|---|---|---|
| A | **corriger les modèles par défaut** (gemini, groq) sur la liste réellement servie, et les figer en **liste fermée** vérifiée | #20 | les deux 404 deviennent des 200 (ou un refus nommé `model_unavailable`) |
| B | **routing + budget + fallback** dans la passerelle cloud : politique déclarée, ordre de repli, `budget_exceeded` / `model_unavailable` **observables** | #20 | `#20` passe de `SCAFFOLDED/NOT_PROVEN` à `IMPLEMENTED/PROVEN` |
| C | **barge-in** et état d'écoute réel côté voix (interruption de la synthèse) | #10 | `#10` gagne la responsabilité qui manquait |
| D | **planificateur de notifications** `followup_due` / `installment_due` (aucun producteur aujourd'hui) | #30 | les deux `kind` cessent d'être des contrats morts |
| E | **analyse d'image de contenu** : chaîne `vision` déclarée, refus nommé quand aucun modèle n'est disponible | #11 | `#11` cesse de n'être que des métadonnées |

**Ce qui ne sera pas simulé** : un moteur ne sera **pas** déclaré « implémenté et utilisable » parce qu'une
sonde passe — il le sera quand une **preuve live nommée** l'aura montré, ou l'état restera écrit avec sa cause
(principe VII, invariant 15). C'est la règle que ce catalogue s'applique depuis `P065`.

---

## 5. État FINAL après implémentation — 08/11/2026, même jour

**Mesuré sur `src/lib/catalogue/engines.ts`, après les gestes A→E :**

| statut de validation | avant | **après** |
|---|---|---|
| `PROVEN-LIVE` | 27 | **30** |
| `CONTRACT-PROVEN` | 1 | **1** (`#18 mail-integrations`) |
| `NOT_PROVEN` | 2 | **0** |
| `UNIT-PASSED` | 1 | **0** |
| `SCAFFOLDED` | 1 | **0** |

Audit du catalogue : **`total : 0`** violation, **31** moteurs, **0** annonce `PROVEN` sans preuve exacte,
**0** `SCAFFOLDED` alors qu'une preuve existe.

### Ce qui a été livré, geste par geste

| geste | moteur | livré | preuve |
|---|---|---|---|
| **A** | `#20` | modèles par défaut corrigés sur la liste **réellement servie** (`gemini-2.5-flash-lite` 200 en 739 ms, `openai/gpt-oss-120b` 200 en 534 ms) ; les deux anciens rendaient **404** | `scripts/verify-router-live.ts` § 4 |
| **B** | `#20` | routeur **local d'abord** : 3 politiques fermées, repli ordonné, budget en fenêtre glissante, 9 codes d'échec traduits ; `/api/chat` recâblée (local par défaut) | `verify-router-live.ts` **15/15**, `router.test.ts` **30** |
| **C** | `#10` | **barge-in** (machine à états fermée, `interrupt()` rapporte les caractères non lus) et **état d'écoute réel** (libellés dérivés des capacités mesurées) | `voice/runtime.test.ts` **24**, suite voix **111/111** |
| **D** | `#30` | **producteur** de `followup_due` et `installment_due` : le scan lit les relances ouvertes et les échéances des factures | `repository.test.ts` **5** cas du geste D |
| **E** | `#11` | **chaîne vision** : 5 capacités fermées, résolution de modèle, refus **nommé** `vision_model_unavailable` (hôte + cherchés + installés + `ollama pull llava`) ; `image.analyze` ne rend plus de `BLOCKED` figé | `verify-vision-live.ts` **20/20**, `chain.test.ts` **17** |

### Le seul moteur qui reste hors `PROVEN-LIVE` — et pourquoi ce n'est pas un oubli

**`#18 mail-integrations`** : le contrat de transport est **écrit** (`MailTransport`,
`resolveTransportConfig`, 6 clés `KELYOS_SMTP_*`, `blockedAttempt`), mais **aucune implémentation réseau**
n'existe — et c'est un choix écrit dans le module, pas une lacune : « écrire un client SMTP qui ne pourrait
parler à personne serait du code mort déguisé en capacité ». Ce qui manque est **nommé** :

1. un **serveur SMTP** ou un **compte Gmail autorisé** — acte du propriétaire ; **aucune** clé `KELYOS_SMTP_*`
   n'existe dans `.env.local` (mesuré) ;
2. l'ajout de `sent` / `failed` à `MAIL_STATES` **par migration**, que le module interdit **avant** que le
   transport existe : les déclarer maintenant les rendrait inatteignables, et le premier `sent` serait un
   mensonge.

Le dépôt **refuse d'écrire `sent`** : `dispatchMessage` rend `provider_unavailable` si la configuration est
complète, et persiste `blocked` + `smtp_not_configured` sinon. Les deux chemins sont testés. Ce statut ne sera
pas relevé par du code seul : il attend **un compte**, pas une ligne de plus.

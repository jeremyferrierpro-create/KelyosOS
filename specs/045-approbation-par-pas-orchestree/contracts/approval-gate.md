# Contract: garde d'approbation par pas dans le chemin orchestré (045)

**Statut** : contrat de conception — chaque propriété C1…C10 est reprise mot pour mot
par un test (unitaire, preuve live ou E2E). Aucune propriété « admise sur parole ».

## C1 — Pause avant effet (FR-001/FR-002)

Pour toute étape `s` dont `registry.get(s.tool).risk` satisfait `riskRequiresApproval`,
au moment où `orchestrateMission` a résolu les args et avant tout claim journal :

- si aucune approbation valide (empreinte `argsHash(tool, argsRésolus, {projectId, stepId})`,
  statut `approved`, `decided_at` non expiré à `now`) n'existe pour ce **pas** :
  1. une demande `pending` est persistée (idempotente par empreinte — index partiel) ;
  2. la mission passe par CAS `running → awaiting_approval` (une ré-exécution du même
     pas en attente est idempotente : pas de double demande, pas de double transition) ;
  3. `tool.run` n'est **jamais** appelé pour ce pas dans cette passe ;
  4. le rapport rendu porte `overallState = "AWAITING_APPROVAL"` et
     `awaiting = { stepId, tool }` ; les étapes non traitées ne sont pas synthétisées ;
  5. l'étape reste `pending` au journal (aucune écriture d'étape).
- si une approbation valide existe : l'étape s'exécute, aucune demande nouvelle.
- si la persistance des approbations est indisponible : refus fail-closed nommé
  (mission `failed`, message « persistance des approbations indisponible »), jamais
  d'exécution à risque sans garde.

## C2 — Décision humaine (FR-003)

`POST /api/cockpit/missions/orchestrated/:id/approvals/:approvalId/decision`
 corps `{ decision: "approve" | "deny" }` (schéma zod fermé) :

- `401` sans session, `403` sans `mission:write` **et** `tool:execute`, `404` si mission
  ou demande absente **ou** d'un autre tenant (message identique aux deux cas) ;
- CAS `pending → approved|denied` : la première décision fait foi ; la seconde → `409`
  (`already_decided`) ; demande expirée → `409` (`expired`) **sans** mutation ;
- `deny` : transition `awaiting_approval → failed` avec `error = { code: "denied",
  message ≤ 300 car. }` ; le pas refusé n'a jamais d'effet ;
- `approve` : **aucune exécution** n'est déclenchée ; réponse `{ approval, resumed: false }`
  — `resumed: false` est un contrat, pas une option (test d'assertion sur la valeur).

## C3 — Reprise humaine explicite (FR-004/FR-005)

`POST /api/cockpit/missions/orchestrated/:id/resume` (aucun corps requis) :

- garde d'état : mission non `awaiting_approval` → `409` (`invalid_transition:…`) ;
- CAS `awaiting_approval → running` ; perdant d'une reprise concurrente → `409` ;
- la reprise recharge `priorResults` depuis le journal (`succeeded → output = result`)
  et reprend la boucle **sans réexécuter** les étapes terminales ;
- les pas `high` dont l'empreinte est approuvée s'exécutent ; un pas `high` non approuvé
  (autre demande `pending`, ou empreinte expirée) **repause** la mission en
  `awaiting_approval` (sémantique par pas : pauses séquentielles) ;
- après épuisement des pas : rapport final écrit, état terminal dérivé (C4).

## C4 — Rapport et terminaison

- `reportToState` : `"AWAITING_APPROVAL"` n'est **pas** une terminaison — la passe en
  pause n'écrit **aucun** rapport en base (le rapport final sera celui de la terminaison
  effective) ; `decideFinalOnCancel` garde ses comportements LOT 17 inchangés pour les
  autres verdicts.
- Une mission en pause conserve son `error = null` et son dernier `report` intact
  (aucun écrasement) : `awaiting_approval` est observable par la route GET mission + la
  liste des demandes.

## C5 — Projections assainies (FR-007, principe IV)

`GET /api/cockpit/missions/orchestrated/:id/approvals` (`mission:read`) rend
`{ approvals: [ { id, missionId, stepId, tool, risk, status, requestedAt, decidedAt,
expiresAt } ] }` — **ni** `argsHash`, **ni** args, **ni** identifiants internes
d'empreinte ; vérifié mécaniquement côté client par `findForbiddenKeys` (patron #055).

## C6 — Résilience de l'attente (FR-008, principe II)

- `reconcileStaleMissions` ne modifie jamais une mission `awaiting_approval` (sa cible
  est `["running","cancel_requested"]`, mesurée) ;
- après redémarrage du process, la demande `pending` reste décidable jusqu'à
  `expires_at` ; la reprise est toujours possible ; rien ne s'exécute tout seul.

## C7 — Isolation tenant (FR-009, principe III)

Toute route/lecture de demande ou de mission filtre `tenant_id` dans la requête ;
un identifiant d'un autre tenant rend le **même** 404 qu'un identifiant inexistant
(anti-énumération). Éprouvé inter-tenant en preuve live.

## C8 — Non-régression (FR-011, SC-004)

- Plans sans outil `high` (les E2E existants, LOT 10/19/20) : exécution identique,
  aucune demande créée, aucun état `awaiting_approval` ;
- chemin mono-outil #008 : les octets d'empreinte sont inchangés (le `stepId` n'entre jamais dans
  le scope mono), routes/approvals mono inchangées ;
- `MISSION_VALID_TRANSITIONS` existantes conservées (aucune retirée) ; les additions ne
  font qu'ouvrir les voies humaines du nouveau cycle.

## C9 — Surface navigateur (FR-010, invariant 11)

Quand la mission orchestrée courante du cockpit est `awaiting_approval` : panneau
**additif** dans `Agents.tsx` listant les demandes (outil, pas, risque, expiration),
boutons `Approuver` / `Refuser` par demande et `Reprendre`, `data-testid` dédiés
(`orchestrated-approval-item`, `orchestrated-approval-approve`,
`orchestrated-approval-deny`, `orchestrated-resume`) ; l'issue (succès, 409, expiration)
est rendue **telle quelle**, en français, sans réinterprétation ; le client navigateur
est **fail-fermé** (vue illisible = erreur typée, jamais objet à moitié lu).

## C10 — Épreuve live

`scripts/verify-approval-orchestrated-live.ts` sur Neon réel + VRAI disque (atelier
HORS dépôt) :
1. `file.write` orchestré → **0 octet écrit** avant décision, demande `pending` lisible ;
2. approve → resume → fichier présent dans l'atelier du projet, rien hors atelier,
   mission `succeeded` ;
3. refus : seconde mission → deny → `failed` `denied`, 0 octet ;
4. pauses séquentielles : plan à deux pas `high` distincts → pause, approve+resume →
   **seconde** pause pour le second pas → approve+resume → `succeeded` ;
5. cross-tenant → 404 ; réconciliation → attente intacte ; résidu compté, 0.

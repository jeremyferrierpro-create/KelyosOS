# Data Model — Feature 010 (#02) : projections pures de décision

**Aucune table, aucune migration.** Ce modèle décrit les **structures calculées** émises par le module pur `decision.ts` et son service fidèle. Persistance lue (existante, non modifiée) : `kernel_mission_approvals` (#09). Tout le reste est **éphémère** (rendu/recoupement via `correlationId`).

## Types (module pur)

```ts
export type DecisionOutcome = "allowed" | "denied" | "blocked_awaiting_approval";
export type FactorCode = "engine_resolution" | "scope" | "risk_tier" | "approval";
export type FactorStatus = "pass" | "fail" | "n/a";
/** Code machine de l'échec d'admission (miroir EngineResolutionError / KernelError). */
export type AdmissionCode = "ok" | "ENGINE_NOT_FOUND" | "ENGINE_DEPRECATED" | "ENGINE_BLOCKED" | "SCOPE_DENIED";
export type ApprovalState = "none" | "pending" | "approved" | "denied" | "expired" | "n/a";

export interface DecisionFactor {
  code: FactorCode;
  status: FactorStatus;
  reason: string;                      // motif COURT, ASSAINI (aucune credential, aucun args)
  detail?: {                           // métadonnées sûres uniquement
    scopesRequired?: string[];         // noms de scopes (métadonnée catalogue)
    scopesMissing?: string[];          // noms manquants (intersection required \ held)
    admissionCode?: AdmissionCode;     // code machine du déni
    risk?: "low" | "medium" | "high";  // palier (métadonnée contrat d'outil)
  };
}

/** Signaux PRÉ-RÉSOLUS par la couche fidèle (le pur ne calcule aucune règle). */
export interface DecisionSignals {
  tool: string;
  correlationId: string;
  missionId?: string;
  admission: "ok" | "denied";
  admissionCode?: AdmissionCode;       // présent si denied
  admissionReason?: string;            // motif public (déjà assaini par le noyau)
  risk?: "low" | "medium" | "high";    // absent si outil inconnu du registre
  engineId?: string;                   // moteur résolu si admission ok
  scopesRequired?: string[];
  scopesHeld?: string[];               // le propre principal (métadonnée, jamais élargi)
  approval?: ApprovalState;            // n/a si non-high ou sans mission/args
}

export interface DecisionTrace {
  tool: string;
  correlationId: string;
  missionId?: string;
  outcome: DecisionOutcome;
  factors: DecisionFactor[];           // TOUJOURS dans l'ordre canonique (ci-dessous)
  reasons: string[];                   // codes machine des facteurs déclenchés (traçabilité)
  traceHash: string;                   // SHA-256 canonique borné (déterministe)
}
```

## Ordre canonique des facteurs (FR-002)

`engine_resolution` → `scope` → `risk_tier` → `approval`. Un facteur jamais évalué (ex. `scope`
quand l'admission échoue pour `ENGINE_BLOCKED`) est rendu `n/a`, **jamais omis** — la trace est
complète et stable pour l'empreinte.

## Table de décision (issue) — alignée sur `execution.ts`, NON réinventée

```
admission == "denied"                      → denied
admission ok && risk in {low,medium}       → allowed
admission ok && risk == high:
    approval == "approved"                 → allowed
    approval == "denied"                   → denied        (décision humaine)
    approval in {pending,none,expired,n/a} → blocked_awaiting_approval   (jamais un faux allowed)
```
`risk` absent (outil inconnu) ⇒ l'admission est déjà `denied` (`ENGINE_NOT_FOUND`/aucun moteur) ⇒ `denied`.

## Invariants

- **I-Fidélité** : l'`outcome` de `explainDecision(signals)` doit coïncider avec l'`outcome` réellement
  observé de `executeMission` pour les mêmes signaux (prouvé par la batterie SC-002, unit + live).
- **I-Assainissement (FR-007)** : la trace ne porte **jamais** `args`, `argsHash`, `requestedBy`,
  `decidedBy`, `tokenHash`, ni scope élargi. `scopesRequired`/`scopesMissing` = noms de scope (métadonnée).
  Les motifs sont les messages **publics** déjà produits par le noyau (`EngineResolutionError.message`,
  `gateForTool.reason`), tronqués à la borne ci-dessous.
- **I-Additivité** : aucune écriture nulle part (ni `kernel_mission_events`, ni approbations). Lecture seule.
- **I-Tenant (FR-008)** : `approval` n'est dérivé que de lectures `WHERE tenant_id = auth.tenant.id`.

## Empreinte de décision (`decisionTraceHash`)

SHA-256 hex, en **utf8**, sur la forme **canonique triée et bornée** de la trace :
`[ tool, clip(correlationId), clip(missionId ?? ""), outcome, factors.map(f => [f.code, f.status, clip(f.reason)]) ]`
(facteurs déjà dans l'ordre canonique ; `clip` tronque à `MAX_FIELD = 200`). Déterministe : mêmes
signaux → même empreinte ; un `status`/`code`/`reason` altéré → empreinte différente. **Ce n'est pas**
une signature à clé (hors V1) — c'est une **ancre d'explicabilité** recoupable via `correlationId`.

# Contracts — 072

## 1. `src/lib/apps/actions.ts` — extension

```ts
export interface VoiceAppAction {
  id: string; app: AppId; access: VoiceActionAccess;
  method: "GET" | "POST" | "PATCH"; path: string;
  channel?: "api" | "atelier-voice";        // NEW, défaut "api"
  query?: Record<string, string>;           // NEW — filtres fixes
  params: readonly { name: string; required: boolean; max?: number }[];
  summary: string;
}
```

Invariants : tout `path` ∈ routes existantes ; `channel:"atelier-voice"`
⇒ `path` ∈ {`/api/atelier/voice`, `/api/atelier/voice/apply`} ;
`write` ⇒ `channel` ne change pas la règle #09.

## 2. `src/lib/voice/catalog-voice.ts` — dérivation unique

```ts
const APP_VOICE_TOOLS: VoiceTool[] = APP_ACTIONS.map((a) => ({
  id: a.id,
  family: "applications",
  status: a.access === "read" ? "local" : "governed",
  params: a.params,
  description: `${a.summary} [app:${a.app}]`,
}));
// ATELIER_VOICE_TOOLS SUPPRIMÉ — atelier.* vit dans APP_ACTIONS.
// catalog.describe ajouté en dur (family "systeme", status "local").
```

Garde existante renforcée : `VOICE_CATALOGUE` ∩ intents applications
== `APP_ACTIONS` ∪ {catalog.describe} — test interdit tout intent
`atelier.*`/`app.*` en dur hors bloc déclaré.

## 3. `src/lib/voice/ambiguity.ts` — pur

```ts
export function resolveAmbiguity(
  candidates: readonly string[], utterance: string,
): AmbiguityResolution;   // voir data-model.md
```

Cas : `[]` → `{kind:"none"}` ; un seul candidat + match flou → resolved ;
« premier »/« la première » → index 0 ; sinon clarify avec prompt
« Plusieurs X correspondent : A, B, C — lequel ? ».

## 4. `src/lib/voice/catalog-audit.ts` — pur

```ts
export const APP_NOT_APPLICABLE: Partial<Record<AppId, string>>;
export function describeAppActions(appId: AppId | "all"): string;
export function catalogSummary(): string;
export function catalogAuditRows(): {
  app: string; appName: string; action: string; access: string;
  route: string; status: string;
}[];
```

## 5. `scripts/audit-voice-catalog.ts` — sonde

```text
npx tsx scripts/audit-voice-catalog.ts [--check]
  → régénère docs/catalogue-actions-vocal.md
  → --check : exit 1 si le doc est périmé ou si un écart non justifié
    (action sans route, app sans action ni NOT_APPLICABLE)
```

## 6. VoicePanel — comportement (pas de signature nouvelle)

- `pendingClarification` state ; au début de `handleUserTranscript` :
  si pending non expiré → `resolveAmbiguity` → resolved ⇒ rejoue
  l'intent avec le slot rempli ; clarify/none ⇒ réponse bornée.
- `executeAppAction` centralisé (channel api|atelier-voice) ; résultat
  → `oralizeForSpeech` ; `ambiguity` ⇒ populate pendingClarification
  avec les noms réels retournés par le serveur (parse de la liste).
- Intent `catalog.describe` → `describeAppActions`/`catalogSummary`,
  réponse locale immédiate (zéro réseau).

## 7. Routes API — AUCUNE nouvelle

`/api/artifacts`, `/api/projects`, `/api/atelier/voice`,
`/api/atelier/voice/apply` existent et appliquent session+scopes.
Le champ `query` est injecté côté client dans l'URL — jamais côté
serveur (pas de surface d'attaque nouvelle).

# Data Model — 072

Aucune table nouvelle. Modèles ci-dessous = types TypeScript purs.

## `VoiceAppAction` (étendu — `src/lib/apps/actions.ts`)

```ts
export interface VoiceAppAction {
  id: string;                       // "note.list" — stable, exposé en note_list realtime
  app: AppId;                       // id dock stable ("notes", "production"…)
  access: "read" | "write";         // read = auto scope *:read + audit ; write = #09
  method: "GET" | "POST" | "PATCH"; // conservé pour channel "api"
  path: string;                     // route gouvernée
  channel?: "api" | "atelier-voice";// défaut "api" ; atelier-voice → méta-routes intent+params
  query?: Record<string, string>;   // filtres fixes (ex. { kind: "note" })
  params: readonly { name: string; required: boolean; max?: number }[];
  summary: string;                  // résumé parlé (catalogue + prompt)
}
```

### Actions ajoutées (cible ~12)

| id | app | access | channel | path/query |
|---|---|---|---|---|
| `workspace.list` | workspaces | read | api | GET `/api/projects` |
| `project.create` | workspaces | write | api | POST `/api/projects` {name} |
| `note.list` | notes | read | api | GET `/api/artifacts` query `{kind:"note"}` |
| `note.create` | notes | write | api | POST `/api/artifacts` {kind:"note",name,content} |
| `files.list` | files | read | api | GET `/api/artifacts` query `{kind:"file"}` |
| `file.write` | files | write | api | POST `/api/artifacts` {kind:"file",name,content} |
| `diagram.list` | diagrammes | read | api | GET `/api/artifacts` query `{kind:"diagramme"}` |
| `mockup.list` | maquettes | read | api | GET `/api/artifacts` query `{kind:"maquette"}` |
| `atelier.status` | production | read | atelier-voice | POST `/api/atelier/voice` |
| `atelier.list` | production | read | atelier-voice | POST `/api/atelier/voice` |
| `atelier.pdf` | production | read | atelier-voice | POST `/api/atelier/voice` |
| `atelier.step.run` | production | write | atelier-voice | POST `/api/atelier/voice/apply` (#09) |
| `atelier.doc.gen` | production | write | atelier-voice | POST `/api/atelier/voice/apply` (#09) |
| `atelier.deliver` | production | write | atelier-voice | POST `/api/atelier/voice/apply` (#09) |

Kinds `note|file|diagramme|maquette` = valeurs réelles du store
(`useKelyos`/`persistenceClient` → `/api/artifacts`) — vérifiés à
l'implémentation, ajustés si le kind réel diffère (ex. `maquette`).

### `NOT_APPLICABLE` déclarés (`src/lib/voice/catalog-audit.ts`)

```ts
export const APP_NOT_APPLICABLE: Partial<Record<AppId, string>> = {
  code:     "runner 100% client (Code.tsx zéro fetch) — aucun état persisté côté API",
  terminal: "session shell non persistée ; l'exécution relève de os.* (governed)",
};
```

## `AmbiguityResolution` (`src/lib/voice/ambiguity.ts` — pur)

```ts
export type AmbiguityResolution =
  | { kind: "resolved"; value: string }
  | { kind: "clarify"; prompt: string; candidates: string[] }
  | { kind: "none" };

export function resolveAmbiguity(
  candidates: readonly string[],   // noms RÉELS (jamais d'ids)
  utterance: string,               // réponse utilisateur au tour courant
): AmbiguityResolution;
```

Règles : « le premier »/« la première »/« premier » → index 0 ; match
exact insensible casse+diacritiques → resolved ; match partiel unique →
resolved avec warning ; sinon → clarify listant tous les candidats.

## `PendingClarification` (volatile — VoicePanel state)

```ts
interface PendingClarification {
  intentId: string;                 // intent en attente de résolution
  params: Record<string, string>;   // params déjà collectés
  candidates: string[];             // noms réels proposés
  slot: string;                     // paramètre à résoudre (ex. "project")
  expiresAt: number;                // now + 60_000
}
```

## `CatalogDescription` (`src/lib/voice/catalog-audit.ts` — pur)

```ts
export function describeAppActions(appId: AppId): string;  // « Sur le CRM : … »
export function catalogSummary(): string;                  // « Je peux agir sur N apps… »
export function catalogAuditRows(): AuditRow[];            // lignes pour le doc généré
```

## Intent `catalog.describe` (ajout catalogue)

```ts
{ id: "catalog.describe", family: "systeme", status: "local",
  params: [{ name: "app", required: false, max: 64 }],
  description: "Répond « que sais-tu faire » depuis le catalogue réel — global ou par app." }
```

## `ActionOutcome` (retour exécuteur unifié)

```ts
type ActionOutcome =
  | { ok: true; summary: string }
  | { ok: false; reason: "route-down" | "scope" | "param" | "denied" | "ambiguity" | "error"; detail?: string };
```

`detail` ≤ 120 car. — borné avant oralisation (FR-006).

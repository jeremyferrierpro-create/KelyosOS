# Data Model — 082 preview + livraison installable

Aucune table nouvelle. Modèles en mémoire (serveur) et types de contrats.

## PreviewSession (mémoire, `preview.ts`)

```ts
type PreviewState = "stopped" | "installing" | "starting" | "running" | "error";

interface PreviewSession {
  key: string;                    // `${tenantId}:${principalId}:${projectId}`
  projectId: string;
  dir: string;                    // tmpdir/kelyos-preview-<tenant8>-<project8>
  state: PreviewState;
  port: number | null;
  pid: number | null;
  detail: string | null;          // raison nommée : "install_timeout", stderr queue…
  startedAt: string;              // ISO
  installMs: number | null;
  child: ChildProcess | null;     // spawn npm run dev
  listeners: Set<() => void>;     // notification changement d'état (optionnel UI)
}
```

Registre : `Map<string, PreviewSession>` au niveau module — partagé par les routes du même processus Next. Après redémarrage serveur : map vide → `GET` répond `stopped` (vérité).

## Budgets (`PREVIEW_BUDGET`, `preview.ts`)

```ts
interface PreviewBudget {
  installTimeoutMs: number;   // 240_000
  devReadyTimeoutMs: number;  // 60_000
  statusTimeoutMs: number;    // 5_000
  maxNodeModulesBytes: number;// 400 * 1024 * 1024
  maxConcurrent: number;      // 3
  portMin: number;            // 4100
  portMax: number;            // 4199
  maxOutputChars: number;     // 64_000 (queue stderr/stdout conservée)
  stopGraceMs: number;        // 5_000 avant kill forcé
}
```

## ZipEntry étendu (`zip.ts`)

```ts
interface ZipEntry {
  path: string;
  content: string | Uint8Array;   // string → encodé UTF-8 ; Uint8Array → octets bruts (PDF)
}
```

`buildZipStore` : `Buffer.isBuffer`/`instanceof Uint8Array` → CRC32 direct ; string → `Buffer.from(content, "utf8")`. Rétrocompatible : tous les appelants actuels passent des strings.

## Livrable installable (`deliver.ts`)

```ts
interface DeliverableLayout {
  /** Entrées ZIP : docs/ + pdf/ + README.md + code à la racine. */
  zipEntries: ZipEntry[];
  /** Vue GitHub #09 inchangée : docs/ + code/ (prefixé). */
  githubFiles: GithubFile[];
  stats: DeliverableStats & { pdfs: number; pdfFailures: string[] };
}
```

`collectDeliverable` reste la source (docs + fichiers) ; `buildDeliverableZip` devient `buildInstallableZip` :
- doc `docs/x.md` → `docs/x.md` (identique)
- fichier `package.json` → `package.json` (racine, plus de `code/`)
- doc canonique → `pdf/<nom>.pdf` via `renderDocPdf` (borné, échecs nommés dans `pdfFailures`)
- `docs/.engine/*` toujours exclu (079)

## Contrat de routes

```
GET  /api/atelier/projects/[id]/preview
  → 200 { state, port, detail, dir?, installMs? }   (scope atelier:read)

POST /api/atelier/projects/[id]/preview
  body { action: "start" | "stop" | "restart" }
  → 200 { state, port, detail } | 409 preview_limit | 409 preview_running (start sur running)
  (scope atelier:write + assertTrustedOrigin)
```

## Flux `start`

```
POST start
 → auth + scope + projet (getProjectRow, 404 cross-tenant)
 → PreviewManager.start(key, projectId, scope, deps)
    1. état courant ? running → 409 ; installing/starting → 409 busy
    2. global count < 3 sinon 409 preview_limit
    3. materialize : listFilesMeta + getFile → écriture arbre (chemins validés : pas de .., pas de absolu — garde existante à répliquer)
    4. state=installing → npm install borné
    5. state=starting → port alloué → spawn npm run dev
    6. sonde HTTP / ≤60 s → running | error+raison
 → réponse immédiate { state:"installing"|"starting", port? } — le client poll GET
```

`POST` répond **sans attendre** la fin d'install (bornée à 240 s mais l'UX poll) — la transition d'état est visible via GET. Alternative : await complet → timeout client (leçon 081 : fetch client ~300 s). **Décision : réponse immédiate + polling**, état `installing`/`starting` honnête.

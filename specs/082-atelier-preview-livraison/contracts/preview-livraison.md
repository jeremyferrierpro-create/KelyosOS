# Contracts — 082 preview + livraison installable

## `preview.ts` (nouveau, `src/lib/atelier`)

```ts
export interface PreviewDeps {
  // injectables pour les tests — défauts = implémentations réelles
  mkdtempFn?: (prefix: string) => string;
  writeFileFn?: (path: string, content: string) => void;
  mkdirFn?: (path: string) => void;
  spawnFn?: typeof spawn;
  fetchFn?: typeof fetch;
  listFilesMetaFn?: typeof listFilesMeta;
  getFileFn?: typeof getFile;
  getProjectRowFn?: typeof getProjectRow;
  budget?: Partial<PreviewBudget>;
  nowFn?: () => number;
}

export class PreviewManager {
  constructor(deps?: PreviewDeps);

  /** État courant — sonde réelle à chaque appel (processus + HTTP). */
  status(key: string): Promise<PreviewStatus>;

  /** Démarre install+dev. Réponse immédiate ; le client poll status(). */
  start(key: string, projectId: string, scope: Scope, deps?): Promise<PreviewStatus>;

  stop(key: string): Promise<PreviewStatus>;
  restart(key: string, projectId: string, scope: Scope, deps?): Promise<PreviewStatus>;

  /** Test/ops : tue tous les processus enregistrés (finally-safe). */
  shutdownAll(): Promise<void>;
}

export interface PreviewStatus {
  state: PreviewState;
  port: number | null;
  detail: string | null;      // raison nommée, jamais de secret
  url: string | null;         // http://127.0.0.1:<port> quand running
  installMs: number | null;
}
```

### Invariants

1. **Jamais `running` sans sonde HTTP** : `state=running` exige processus vivant ET `GET /` < 5 s avec réponse HTTP (tout statut < 500 accepté — une page d'erreur Next est quand même "servie" ; le détail HTTP est reporté).
2. **Erreur nommée** : toute sortie anormale → `state=error`, `detail` = code borné (`install_timeout`, `install_failed`, `dev_timeout`, `port_unavailable`, `spawn_failed`, `http_probe_failed`) + queue stderr assainie ≤ 500 car. (findSecretLike appliqué).
3. **Un seul cycle par clé** : `start` sur `installing|starting|running` → erreur `preview_busy` ; `stop` sur `stopped` → no-op idempotent.
4. **Kill garanti** : `stop`/`shutdownAll` tue le processus et son arbre ; pas de zombie après erreur.
5. **Chemins sûrs** : la matérialisation rejette tout chemin avec `..`, absolu, `\` ou lecteur Windows — même garde que `collectDeliverable`.
6. **Budget global** : >3 sessions actives → `preview_limit` (409), jamais de 4e spawn.
7. **Répertoire par tenant** : `kelyos-preview-<tenant8>-<project8>` — deux tenants ne partagent jamais un dossier.

## `zip.ts` — extension binaire

```ts
export interface ZipEntry {
  path: string;
  content: string | Uint8Array;
}
```

`buildZipStore` encode `string` en UTF-8 ; `Uint8Array` posé tel quel. CRC32 inchangé (déjà `Buffer`).

## `deliver.ts` — layout installable

```ts
export async function buildInstallableZip(
  projectId: string, scope: Scope, deps?: DeliverDeps,
): Promise<{ zip: Buffer; stats: DeliverableStats & { pdfs: number; pdfFailures: string[] } }>;
```

- `collectDeliverable` **inchangé** (source unique, docs+files, secrets re-scannés).
- Mapping ZIP : `docs/*` → `docs/*` ; `README.md` → `README.md` ; fichiers code → **racine** (`package.json`, `src/…`) ; PDFs → `pdf/<slug>.pdf`.
- `githubFiles` : **inchangé** (layout `code/`).
- PDF : un par doc de `CANONICAL_DOCS` présent en base ; timeout 30 s chacun ; échec → `pdfFailures[]` + log, jamais d'exception globale.
- `prepareDeliverable` : checklist enrichie — `ok installable` = `package.json` présent à la racine des entrées ZIP (mesuré, pas supposé).

## Route `preview/route.ts`

```ts
GET  → resolveAuth + requireScope(atelierRead) → manager.status(projectKey)
POST → assertTrustedOrigin + resolveAuth + requireScope(atelierWrite)
       body zod { action: enum(start|stop|restart) }
       → manager.start/stop/restart → statut ou KernelError 409/422
```

`projectKey` dérivé **uniquement** de `auth.tenant.id` + `auth.principal.id` + `params.id` — le client ne fournit jamais de clé.

## `PreviewPanel.tsx` (frontend)

- Lit `GET /preview` au montage + toutes les 5 s tant que `installing|starting`.
- `running` → iframe `url` (sandbox non requis : contenu local first-party, même machine) + bouton « Arrêter ».
- `error|stopped` → raison nommée + bouton « Lancer »/`Reprendre`.
- Jamais d'iframe sur état non `running` — pas de fausse preview.

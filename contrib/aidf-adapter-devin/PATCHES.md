# Adapter `devin` — patch d'intégration framework-aidf

Contribution proposée pour `framework-aidf` (npm `framework-aidf`, aucun
repo public identifié à ce jour — appliquer sur la source du package).
Cible : ajouter un adaptateur **Devin** (Cognition Devin CLI/Desktop) au
même niveau que `qoder`, `opencode`, `generic`.

## Fichiers à ajouter / modifier

### 1. `src/core/adapters/devin.mjs` — NOUVEAU

Copier `devin.mjs` (fourni à côté de ce fichier) vers
`src/core/adapters/devin.mjs`.

### 2. `src/core/adapters/index.mjs` — enregistrer l'adaptateur

```diff
 import { QoderAdapter } from './qoder.mjs';
 import { GenericAdapter } from './generic.mjs';
 import { OpenCodeAdapter } from './opencode.mjs';
+import { DevinAdapter } from './devin.mjs';
 
 const FACTORIES = {
   qoder: () => new QoderAdapter(),
   generic: () => new GenericAdapter(),
   opencode: () => new OpenCodeAdapter(),
+  devin: () => new DevinAdapter(),
 };
```

### 3. `src/core/adapters/base.mjs` — `skillTargetPath`

```diff
 export function skillTargetPath(adapterKey, skillName) {
   if (adapterKey === 'qoder') return path.posix.join('.qoder', 'skills', skillName, 'SKILL.md');
   if (adapterKey === 'opencode') return path.posix.join('.opencode', 'skills', skillName, 'SKILL.md');
+  if (adapterKey === 'devin') return path.posix.join('.devin', 'skills', skillName, 'SKILL.md');
   return path.posix.join('.aidf', 'skills', skillName, 'SKILL.md');
 }
```

### 4. `src/core/skills.mjs` — `defaultSkillRoots`

```diff
   return [
     path.join(root, '.qoder', 'skills'),
     path.join(root, '.opencode', 'skills'),
+    path.join(root, '.devin', 'skills'),
     path.join(root, '.aidf', 'skills'),
```

(Devin discovers project skills in `.devin/skills/` ; global skills under
`~/.agents/skills/` sont déjà couverts par `path.join(root, '.agents',
'skills')` pour les projets qui l'utilisent, et `~/.agents/skills` peut être
ajouté en racine utilisateur si souhaité.)

### 5. `src/core/detect.mjs` — détection Devin

Dans `detectEnvironment()`, ajouter la détection binaire + dossier de
config :

```diff
   const tools = {};
-  for (const tool of ['node', 'npm', 'pnpm', 'yarn', 'bun', 'python', 'uv', 'git', 'gh', 'specify', 'qodercli', 'docker']) {
+  for (const tool of ['node', 'npm', 'pnpm', 'yarn', 'bun', 'python', 'uv', 'git', 'gh', 'specify', 'qodercli', 'docker', 'devin']) {
     tools[tool] = await which(tool);
   }
```

```diff
+  const devinConfig =
+    process.platform === 'win32'
+      ? path.join(process.env.APPDATA ?? '', 'devin')
+      : path.join(home, '.config', 'devin');
   return {
     …
     ide: {
       qoder: { … },
+      devin: {
+        installed: Boolean(tools.devin) || existsSync(devinConfig),
+        home: existsSync(devinConfig) ? devinConfig : null,
+        projectSkills: '.devin/skills',
+        agentsMd: true,
+      },
     },
```

Et dans `detectProject().aiConfig` :

```diff
     qoderSettings: existsSync(path.join(root, '.qoder', 'settings.json')),
+    devinSkills: existsSync(path.join(root, '.devin', 'skills')),
+    devinConfig: existsSync(path.join(root, '.devin', 'config.json')),
```

### 6. `assets/registry/skills.yaml` — compatibilité (optionnel)

Chaque skill builtin déclare `ide: [qoder, generic, opencode]`. Le fallback
`generic` rend déjà les skills compatibles avec n'importe quel adaptateur
(`skills.mjs` ~l.176), donc **non bloquant**. Par propreté, ajouter
`- devin` dans chaque liste `ide:`.

### 7. `INSTALLATION.md` / `README.md` — doc

Ajouter `devin` aux adaptateurs documentés (`--adapter devin`), avec la
limitation : pas de règles/hooks natifs — la gouvernance passe par le bloc
managé `AGENTS.md` + skills `.devin/skills/`.

## Vérification proposée

```powershell
node .aidf/bin/aidf.mjs install --adapter devin --dry-run   # plan WOULD_*
node .aidf/bin/aidf.mjs doctor                              # adapter-devin checks
# Runtime : ouvrir une session Devin et invoquer le skill aidf-project-context
```

## Statut de preuve

- **CONTRACT-level** : fichiers écrits + `verify()` PASS attendu (AGENTS.md
  block + N/N SKILL.md sous `.devin/skills/`).
- **Runtime NOT_PROVEN** par design : seul une session Devin réelle peut
  prouver la découverte/Invocation des skills — comme pour opencode.

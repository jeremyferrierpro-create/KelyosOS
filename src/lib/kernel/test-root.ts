/**
 * Feature 039 (T006) — racine d'atelier **temporaire** pour les tests du noyau.
 *
 * Le défaut **D-FK-06** : les tests passaient `root: process.cwd()`, donc une écriture
 * pouvait atteindre le dépôt Kelyos lui-même. Un test d'exécution ne doit **jamais**
 * enraciner sur le dépôt : il passe une racine temporaire ici, nettoyée en `afterAll`.
 *
 * Exception assumée : les tests de **lecture du dépôt** (analyse réelle de `src/`,
 * lecture d'un fichier source du dépôt) continuent d'assumer `process.cwd()` — ils ne
 * sont pas le défaut (ils ne rédigent rien). Cette règle est lue par `tools-dev.test.ts`.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

/** Crée une racine d'atelier jetable sous le répertoire temporaire du système. */
export function makeTempRoot(): string {
  return mkdtempSync(join(tmpdir(), "kelyos-t006-"));
}

/** Supprime récursivement une racine créée par {@link makeTempRoot} (idempotent). */
export function removeTempRoot(root: string): void {
  rmSync(root, { recursive: true, force: true });
}

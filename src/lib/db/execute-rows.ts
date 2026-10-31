/**
 * Dépileur de résultat d'instruction SQL nue — unique au dépôt, partagé par tous les dépôts.
 *
 * POURQUOI CE FICHIER EXISTE, ET POURQUOI IL N'EST PAS COPIÉ AILLEURS : la normalisation a
 * été écrite une première fois dans `erp/repository.ts` après un défaut **mesuré en preuve
 * live** (feature 018). En laisser une seconde copie dans un autre dépôt, ce serait deux
 * dépileurs pouvant diverger sur le cas qui compte — et le reprocher au pilote deux fois.
 *
 * SUR `drizzle-orm/neon-http`, `db.execute()` rend un objet `{ rows, fields, … }`, **jamais un
 * tableau nu** : le pilote est HTTP, chaque appel est une requête. Un appelant qui lit
 * `result[0]` obtient `undefined` sans aucune erreur — le défaut le plus cher qui soit, parce
 * qu'il se déguise en « rien trouvé ».
 *
 * Un dépôt moqué en tableau ne peut pas voir ce détail : c'est le rôle de la preuve live, pas
 * celui du test unitaire.
 */
import type { SQL } from "drizzle-orm";
import { getDb } from "@/lib/db";

export async function executeRows<T>(query: SQL): Promise<T[]> {
  const result = (await getDb().execute(query)) as unknown as { rows?: T[] } | T[];
  return Array.isArray(result) ? result : (result.rows ?? []);
}

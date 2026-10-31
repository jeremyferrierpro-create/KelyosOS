/**
 * KelyOS — unité des COMPTEURS d'inventaire (module PUR, sans aucune I/O).
 *
 * Échappatoire mesurée (VII) : le widget du bureau affichait `missions.length` et
 * `files.length` — le contenu du **cache local** (Zustand persisté), où se côtoient des
 * missions réellement **persistées côté serveur** (portant un `remoteId` = uuid
 * `kernel_missions`) et des missions **localement seulement** (brouillons, jamais écrits
 * dans le noyau). Rendre la somme sous un unique « N missions » faisait passer un état
 * client pour la vérité serveur — le même défaut, à l'échelle de l'écran, que le registre
 * affirmant 155 missions pendant que la base est à 0.
 *
 * Ce module ADMET UNE UNITÉ : ce qui compte est la distinction, jamais la somme implicite.
 *   - `persisted`  = l'élément porte un `remoteId` → il existe dans le noyau (vérité serveur) ;
 *   - `localOnly`  = pas de `remoteId` → cache du poste, non écrit dans le noyau.
 * L'écran rend les deux séparément et étiquetés ; il ne les additionne jamais sous une
 * étiquette qui prétendrait décrire le serveur.
 */

/** Un élément d'inventaire ne se distingue que par la présence de son `remoteId`. */
export interface Persistable {
  readonly remoteId?: string;
}

export interface InventorySplit {
  /** Persisté côté serveur : `remoteId` non vide (uuid du noyau). */
  readonly persisted: number;
  /** Présents seulement dans le cache local : aucun `remoteId`. */
  readonly localOnly: number;
  /** Total rendu = les deux, mais JAMAIS présenté comme une grandeur serveur. */
  readonly total: number;
}

/** `remoteId` exploitable = chaîne non vide après trim (un uuid, pas un placeholder). */
function hasRemoteId(item: Persistable): boolean {
  return typeof item.remoteId === "string" && item.remoteId.trim() !== "";
}

/**
 * Répartit un inventaire entre vérité serveur et cache local. Le tri est sur une
 * propriété **optionnelle** : un `remoteId` présent mais vide compte comme local — on
 * ne déclare rien persisté sans identifiant noyau réel.
 */
export function splitByPersistence(items: readonly Persistable[]): InventorySplit {
  const persisted = items.reduce((n, it) => (hasRemoteId(it) ? n + 1 : n), 0);
  const total = items.length;
  return { persisted, localOnly: total - persisted, total };
}

/**
 * Libellé produit du compteur. L'unité est dite à l'écran : « serveur » pour ce qui est
 * persisté, et l'appoint local **explicitement nommé** quand il existe. Aucun chiffre
 * n'est présenté comme une vérité serveur s'il sort du cache local.
 */
export function counterLabel(unit: string, split: InventorySplit): string {
  if (split.total === 0) return `0 ${unit}`;
  if (split.localOnly === 0) return `${split.persisted} ${unit}`;
  if (split.persisted === 0) return `${split.localOnly} ${unit} · local (non persisté)`;
  return `${split.persisted} ${unit} · serveur + ${split.localOnly} local`;
}

/**
 * specs/043 T018-T021 — le **traducteur** entre le vocabulaire du moteur et l'enveloppe HTTP.
 *
 * Un refus du moteur (`PricingError`) est déjà nommé : code en tête de message, colonne fautives,
 * dates et valeur reçue dans `details`. Ce fichier n'ajoute **aucune** décision — il ne fait pas
 * passer un 422 en 400, il n'efface pas un `details`, il ne remplace pas un code par « invalid_input ».
 *
 * Deux bornes quand même, mesurées ailleurs dans le dépôt :
 *  - le **statut** : un refus sémantique du moteur est un **422** (`KernelError.unprocessable`),
 *    jamais un 500 (le moteur a décidé, ce n'est pas une panne) ni un 400 (la forme était bonne) ;
 *  - la **longueur** du message rendu : 300 caractères au plus (principe IV, acquis `specs/046`) —
 *    le `code` est en tête, donc la troncature ne peut pas effacer ce qui sert à l'écran ; le détail
 *    complet reste dans `details`, qui n'est pas tronqué.
 *
 * Une erreur qui n'est **pas** un `PricingError` traverse sans être empaquetée : `runGuarded` la rend
 * en 500_corrélé sans fuite. La masquer dans un 422 « refus du moteur » serait mentir sur sa nature.
 */
import { KernelError } from "@/lib/kernel/errors";
import { PricingError } from "@/lib/pricing/refs";

/** Message rendu : borné, et le code machine reste en tête. */
export const MESSAGE_RENDER_MAX = 300;

export function toKernelRefus(e: unknown): KernelError {
  if (e instanceof PricingError) {
    return new KernelError("unprocessable", e.message.slice(0, MESSAGE_RENDER_MAX), e.details);
  }
  if (e instanceof KernelError) return e;
  return new KernelError("internal", "Erreur interne du runtime.");
}

/**
 * Joue un calcul **pur** et traduit son refus. Synchrones et asynchrones passent par là, parce que
 * la ligne de démarcation n'est pas le temps d'exécution mais la nature : `try` autour du calcul,
 * `throw` traduit, **avant** le premier appel au dépôt.
 */
export async function jouePure<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    // Seul un refus DU moteur est traduit. Une panne reste une panne : `runGuarded` doit voir
    // l'erreur d'origine (et son origine) pour la journaliser en 500 corrélé.
    if (e instanceof PricingError) throw toKernelRefus(e);
    throw e;
  }
}

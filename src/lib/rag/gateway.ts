/**
 * Feature 007 (PHASE MOTEUR 22) — traduit une issue RAG typée en refus
 * fail-closed du noyau (contrat d'erreurs unifié). Le message public du noyau
 * ne contient **jamais** de contenu de document ni de secret (principe IV) ;
 * seuls le code machine et un message court générique transitent.
 */
import { KernelError } from "@/lib/kernel/errors";
import { RagError } from "./types";

export function ragErrorToKernel(err: unknown): KernelError {
  if (err instanceof KernelError) return err;
  if (err instanceof RagError) {
    switch (err.code) {
      case "invalid_input":
      case "empty":
      case "too_large":
        return KernelError.invalidInput(err.message);
      case "model_incompatible":
        return KernelError.conflict(err.message);
      case "dimension_mismatch":
      case "store_unavailable":
      case "embedding_unavailable":
        return KernelError.unavailable(err.message);
      default:
        return KernelError.unavailable("Traitement RAG indisponible.");
    }
  }
  // Échec inattendu : refus générique, aucune fuite de l'interne.
  return KernelError.unavailable("Traitement RAG indisponible.");
}

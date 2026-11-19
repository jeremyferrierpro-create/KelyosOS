/**
 * Spec 060 / T024 — persistance des tours vocaux (FR-012).
 *
 * Finement mince : assainit via `turn-audit.ts` (module PUR), puis insère
 * dans `kernel_voice_turns` sous le tenant/principal de la SESSION — jamais
 * ceux du corps de la requête. `null` en entrée = rien écrit (refus net) ;
 * base absente = `KernelError.unavailable`, pas de journal silencieux.
 */
import { getDb, isDatabaseConfigured, kernelVoiceTurns } from "@/lib/db";
import { KernelError } from "@/lib/kernel/errors";
import { sanitizeVoiceTurn, type VoiceTurnInput, type VoiceTurnRecord } from "./turn-audit";

export interface VoiceTurnActor {
  tenantId: string;
  principalId: string;
}

/**
 * Écrit UN tour vocal dans le journal kernel. Retourne l'enregistrement
 * assaini persisté, ou `null` si l'entrée était invalide (rien n'est écrit).
 */
export async function recordVoiceTurn(actor: VoiceTurnActor, input: VoiceTurnInput): Promise<VoiceTurnRecord | null> {
  const record = sanitizeVoiceTurn(input);
  if (!record) return null;
  if (!isDatabaseConfigured()) throw KernelError.unavailable("Persistance du runtime indisponible.");
  await getDb()
    .insert(kernelVoiceTurns)
    .values({
      tenantId: actor.tenantId,
      principalId: actor.principalId,
      sessionRef: record.sessionRef,
      seq: record.seq,
      kind: record.kind,
      intent: record.intent,
      decision: record.decision,
      field: record.field,
      excerpt: record.excerpt,
      latencyMs: record.latencyMs,
    });
  return record;
}

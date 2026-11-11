/**
 * Feature 046 (D-FK-02) — fenêtre de clés escrivables de `/api/settings`, en pur.
 *
 * Pourquoi cette borne existe : la table `settings` est **globale** (aucune colonne
 * `tenant_id`, mesuré `src/lib/db/schema.ts` L165–173) et sa clé primaire est la `key`.
 * Border la route sans borner les clés ne ferait que donner à un porteur le droit
 * d'écrire **n'importe quelle** clé globale — le défaut changerait de propriétaire,
 * pas de nature. La fenêtre est donc fermée sur la famille **réellement appelée** par
 * l'écran (mesuré : `Settings.tsx` L728 → `apiKeySettingKey`, `src/lib/api.ts` L59).
 *
 * Deux règles, toutes deux **nommées** dans la réponse (principe IV) :
 *  - une clé hors fenêtre est **refusée**, jamais ignorée silencieusement ;
 *  - un secret ne se stocke **pas en clair** : le chiffrement n'est pas une option
 *    que le client peut choisir.
 */

/** Seules clés que `POST`/`DELETE /api/settings` acceptent (adhésion **exacte**, pas un préfixe). */
export const SETTINGS_WRITE_KEYS = ["secret.apikey.openai", "secret.apikey.anthropic"] as const;

export type SettingKeyCode = "setting_key_not_allowed" | "secret_must_be_encrypted";

export type WriteKeyDecision =
  | { ok: true; key: string }
  | { ok: false; code: SettingKeyCode; key: string; message: string };

function notAllowed(key: string): WriteKeyDecision {
  return {
    ok: false,
    code: "setting_key_not_allowed",
    key,
    message:
      `Clé hors fenêtre autorisée (${SETTINGS_WRITE_KEYS.join(", ")}). ` +
      `Clé demandée : « ${key} ».`,
  };
}

/** Refus d'une pose de valeur hors fenêtre, ou d'une valeur en clair sur une clé `secret.*`. */
export function assessWriteKey(key: string, isEncrypted: boolean): WriteKeyDecision {
  if (!SETTINGS_WRITE_KEYS.includes(key as (typeof SETTINGS_WRITE_KEYS)[number])) return notAllowed(key);
  if (!isEncrypted) {
    return {
      ok: false,
      code: "secret_must_be_encrypted",
      key,
      message: `Le chiffrement n'est pas une option du client : isEncrypted doit être vrai pour « ${key} ».`,
    };
  }
  return { ok: true, key };
}

/** Refus d'un retrait hors fenêtre (la valeur n'est pas en cause). */
export function assessDeleteKey(key: string): WriteKeyDecision {
  if (!SETTINGS_WRITE_KEYS.includes(key as (typeof SETTINGS_WRITE_KEYS)[number])) return notAllowed(key);
  return { ok: true, key };
}

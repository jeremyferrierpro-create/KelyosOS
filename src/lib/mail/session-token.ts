/**
 * Moteur `#18` — **jeton d'accès Gmail, en mémoire du processus** (geste F du 08/11/2026).
 *
 * Un `access_token` Google vit une heure. Le redemander à chaque lecture serait une requête de plus par message ;
 * le garder en base serait un secret de plus à protéger. Ce module le garde **en mémoire**, par boîte, avec sa
 * date d'expiration, et le rafraîchit **une fois** quand il est périmé.
 *
 * Trois règles tenues ici, et c'est tout :
 *  1. **aucune trace** : le jeton n'est jamais journalisé, jamais rendu à l'appelant au-delà de la fonction ;
 *  2. **un `invalid_grant` est un état** : le refresh token est mort (7 jours en statut Testing, ou révoqué) →
 *     la boîte est marquée `reauth_required` **en base**, et l'appel rend ce code. L'écran dit « reconnecter » ;
 *  3. **le succès efface l'erreur** : un rafraîchissement qui passe prouve que la boîte est saine, donc
 *     `last_auth_error` est remis à `NULL` — sinon un état périmé resterait affiché pour toujours.
 */
import { createHash } from "node:crypto";
import { readGoogleClient } from "./oauth";
import { refreshAccessToken, type GmailOutcome } from "./gmail";
import type { MailAccountSecret } from "./accounts";
import { clearAuthError, markAuthError } from "./repository-accounts";

interface CacheEntry {
  readonly accessToken: string;
  /** Instant (ms) au-delà duquel il faut rafraîchir — 60 s de marge avant l'expiration réelle. */
  readonly renewAt: number;
}

/** Invalide le cache Gmail d'une boîte après un (re)consentement (scopes potentiellement élargis). */
export function resetGmailCache(tenantId: string, accountId: string): void {
  resetAccessTokenForAccount(tenantId, accountId);
}

/** Le cache, borné par construction (une entrée par boîte utilisée). */
const CACHE = new Map<string, CacheEntry>();

/** Pour les tests : vide le cache (aucun secret n'y survit). */
export function resetAccessTokenCache(): void {
  CACHE.clear();
}

/** Invalide le cache d'une boîte après un (re)consentement : l'ancien access token
 *  (scopes partiels périmés) ne doit JAMAIS resservir après un nouveau refresh token. */
export function resetAccessTokenForAccount(tenantId: string, accountId: string): void {
  for (const key of [...CACHE.keys()]) {
    if (key === `${tenantId}:${accountId}` || key.startsWith(`${tenantId}:${accountId}:`)) CACHE.delete(key);
  }
}

/**
 * Exécute `fn` avec un access token valide pour cette boîte. Rafraîchit si nécessaire, et **marque la boîte**
 * quand le refresh token est mort.
 */
export async function withAccessToken<T>(
  secret: MailAccountSecret,
  ctx: { tenantId: string; fetchImpl: typeof fetch; now?: () => number },
  fn: (accessToken: string) => Promise<GmailOutcome<T>>,
): Promise<GmailOutcome<T>> {
  const now = ctx.now ?? Date.now;
  const cacheKey = `${ctx.tenantId}:${secret.id}:${createHash("sha256").update(secret.refreshToken).digest("hex")}`;
  const cached = CACHE.get(cacheKey);
  let accessToken: string;

  if (cached && cached.renewAt > now()) {
    accessToken = cached.accessToken;
  } else {
    const client = await readGoogleClient();
    if (!client.ok) {
      return { ok: false, code: "reauth_required", status: null, message: client.reason };
    }
    const refreshed = await refreshAccessToken(
      { clientId: client.value.clientId, clientSecret: client.value.clientSecret, refreshToken: secret.refreshToken },
      { fetchImpl: ctx.fetchImpl },
    );
    if (!refreshed.ok) {
      if (refreshed.code === "reauth_required") {
        // Le refresh token est mort : c'est un ÉTAT persistant, pas une panne passagère.
        await markAuthError(ctx.tenantId, secret.id, refreshed.message);
      }
      return refreshed;
    }
    accessToken = refreshed.value.accessToken;
    for (const [key, entry] of CACHE) if (entry.renewAt <= now()) CACHE.delete(key);
    if (CACHE.size >= 200) CACHE.clear();
    CACHE.set(cacheKey, { accessToken, renewAt: now() + Math.max(refreshed.value.expiresInSec - 60, 30) * 1000 });
    // Un rafraîchissement réussi prouve que la boîte est saine : l'erreur affichée n'a plus de cause.
    if (secret.lastAuthError) await clearAuthError(ctx.tenantId, secret.id);
  }

  const result = await fn(accessToken);
  if (!result.ok && result.code === "reauth_required") {
    // Le jeton d'accès a pu être révoqué entre-temps : on jette le cache et on marque la boîte.
    CACHE.delete(cacheKey);
    await markAuthError(ctx.tenantId, secret.id, result.message);
  }
  return result;
}

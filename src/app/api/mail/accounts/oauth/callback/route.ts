/**
 * Moteur `#18` — **retour du consentement Google** (geste F du 08/11/2026).
 *
 * C'est la SEULE route qui écrit une boîte. Elle reçoit `code` + `state` de Google, et :
 *
 *  1. **consomme le `state`** (usage unique, lié au tenant ET au principal) : un `state` inconnu, expiré ou
 *     étranger est refusé — pas de connexion silencieuse au nom d'une autre session ;
 *  2. **échange le code côté serveur** (`access_type=offline` → refresh token) ;
 *  3. **lit l'adresse réelle** du compte par le jeton (`userinfo`) : l'utilisateur n'a pas à la déclarer, et une
 *     adresse saisie à la main ne pourrait pas mentir sur la boîte connectée ;
 *  4. **VÉRIFIE les scopes réellement accordés** : si l'agenda n'a pas été coché, le retour dit QUEL scope
 *     manque et comment reconnecter — jamais un enregistrement partiel silencieux ;
 *  5. **chiffre le refresh token** et l'enregistre (`upsertAccount`) ;
 *  6. **redirige vers l'écran** avec un verdict lisible (`?mail=connected` / `?mail=error&reason=…`).
 *
 * Ce qu'elle ne fait pas : elle n'affiche aucun jeton (le refresh token ne quitte pas le serveur), elle n'écrit
 * pas de cookie de session, et elle ne « réessaie » pas un consentement refusé.
 */
import { NextRequest, NextResponse } from "next/server";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { SCOPE } from "@/lib/kernel/types";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { exchangeCode, fetchAccountEmail, GMAIL_SCOPES } from "@/lib/mail/gmail";
import { resetAccessTokenForAccount } from "@/lib/mail/session-token";
import { consumeConsentState, defaultRedirectUri, readGoogleClient } from "@/lib/mail/oauth";
import { upsertAccount } from "@/lib/mail/repository-accounts";

export const dynamic = "force-dynamic";

/** Retour à l'écran : un verdict court, jamais une valeur secrète ni un message Google brut. */
function retour(req: NextRequest, params: Record<string, string>): NextResponse {
  const base = new URL(req.url).origin;
  const url = new URL("/", base);
  url.searchParams.set("app", "settings");
  url.searchParams.set("section", "messagerie");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return NextResponse.redirect(url);
}

export async function GET(req: NextRequest) {
  const params = new URL(req.url).searchParams;
  const erreurGoogle = params.get("error");
  if (erreurGoogle) {
    // L'utilisateur a refusé, ou Google a refusé : c'est DIT, pas avalé.
    return retour(req, { mail: "error", reason: erreurGoogle === "access_denied" ? "consentement refusé" : erreurGoogle });
  }

  const code = params.get("code");
  const state = params.get("state");
  if (!code || !state) return retour(req, { mail: "error", reason: "code ou state absent" });

  let auth;
  try {
    auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.mailWrite);
  } catch {
    return retour(req, { mail: "error", reason: "session requise pour terminer la connexion" });
  }

  const verdict = consumeConsentState(state, { tenantId: auth.tenant.id, principalId: auth.principal.id });
  if (!verdict.ok) return retour(req, { mail: "error", reason: verdict.message });

  const client = await readGoogleClient();
  if (!client.ok) return retour(req, { mail: "error", reason: client.reason });

  const echanges = await exchangeCode(
    {
      code,
      redirectUri: defaultRedirectUri(req),
      clientId: client.value.clientId,
      clientSecret: client.value.clientSecret,
    },
    { fetchImpl: fetch },
  );
  if (!echanges.ok) {
    // Échec d'échange (code rejoué, redirect_uri différente, client secret invalide) :
    // le state a DÉJÀ été consommé (usage unique) — on le dit au lieu d'un 400 brut.
    return retour(req, { mail: "error", reason: `échange Google refusé (${echanges.code}) : ${echanges.message}. Recommencez la connexion depuis Réglages → Messagerie.` });
  }
  if (!echanges.value.refreshToken) {
    // Sans refresh token, la boîte ne survit pas à l'heure : on le DIT au lieu d'enregistrer une coquille vide.
    return retour(req, {
      mail: "error",
      reason: "Google n'a pas rendu de refresh token — révoque l'accès de l'application dans ton compte Google, puis reconnecte.",
    });
  }

  const compte = await fetchAccountEmail(echanges.value.accessToken, { fetchImpl: fetch });
  if (!compte.ok) return retour(req, { mail: "error", reason: `adresse du compte illisible : ${compte.message}` });

  // Scopes réellement accordés : un consentement partiel (agenda décoché) est DIT avant tout enregistrement.
  const accordes = new Set(String(echanges.value.scope ?? "").split(/\s+/).filter(Boolean));
  const manquants = [...GMAIL_SCOPES].filter((s) => !accordes.has(s));
  if (manquants.length > 0) {
    return retour(req, {
      mail: "error",
      reason: `consentement partiel : ${manquants.join(", ")} non accordé(s) — reconnectez en cochant TOUTES les cases Google (boîte + agenda).`,
    });
  }

  const existantes = await import("@/lib/mail/repository-accounts").then((m) => m.listAccounts(auth.tenant.id));
  const vue = await upsertAccount({
    tenantId: auth.tenant.id,
    email: compte.value,
    label: verdict.value.label,
    refreshToken: echanges.value.refreshToken,
    scopes: echanges.value.scope,
    // Première boîte = défaut. Les suivantes ne prennent pas la place sans décision humaine.
    isDefault: existantes.length === 0,
  });
  // Le consentement a changé (nouveau refresh token) : le cache d'access token du processus
  // ne doit JAMAIS servir un jeton issu de l'ancien consentement (scopes partiels périmés).
  resetAccessTokenForAccount(auth.tenant.id, vue.id);

  return retour(req, { mail: "connected", account: vue.email });
}

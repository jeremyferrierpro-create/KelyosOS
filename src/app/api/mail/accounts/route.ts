/**
 * Moteur `#18` — **la route des comptes de messagerie** : les boîtes du tenant (geste F du 08/11/2026).
 *
 *  GET    → la liste des boîtes, **sans aucun jeton**                       (scope `mail:read`)
 *  POST   → démarre un consentement OAuth : rend l'URL Google à ouvrir      (scope `mail:write`)
 *  PATCH  → défaut / désactivation d'une boîte                              (scope `mail:write`)
 *  DELETE → retire une boîte et son jeton chiffré                           (scope `mail:write`)
 *
 * CE QUE CETTE ROUTE NE FAIT PAS : elle ne reçoit **jamais** de mot de passe (Gmail se connecte par OAuth), ni de
 * jeton (le refresh token ne quitte pas le serveur), ni de `tenantId` (il vient de la session). Le `state` du
 * consentement est un **aléa serveur** à usage unique, pas un identifiant prévisible.
 */
import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { buildConsentUrl } from "@/lib/mail/gmail";
import { validateAccountInput } from "@/lib/mail/accounts";
import { deleteAccount, listAccounts, setAccountDisabled, setDefaultAccount } from "@/lib/mail/repository-accounts";
import { readGoogleClient, issueConsentState, defaultRedirectUri } from "@/lib/mail/oauth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.mailRead);
    c.auth = auth;
    const accounts = await listAccounts(auth.tenant.id);
    const client = await readGoogleClient();
    return {
      accounts,
      // L'écran doit pouvoir dire POURQUOI le bouton « Connecter » ne marche pas, sans deviner.
      oauth: {
        configured: client.ok,
        reason: client.ok ? null : client.reason,
        redirectUri: defaultRedirectUri(req),
      },
    };
  });
}

/**
 * POST /api/mail/accounts — `{ email, label?, isDefault? }` **ou** `{ action: "authorize" }`.
 *
 * Deux gestes distincts, et le second n'écrit RIEN : il prépare une URL de consentement signée par un `state`
 * serveur. C'est le retour de Google (`/api/mail/accounts/oauth/callback`) qui écrit la boîte.
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.mailWrite);
    c.auth = auth;

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide : `{ email, label?, isDefault? }` ou `{ action: \"authorize\" }` attendu.");
    }
    const body = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;

    if (body.action === "authorize") {
      const client = await readGoogleClient();
      if (!client.ok) throw KernelError.unavailable(`Configuration Google incomplète : ${client.reason}.`);
      const saisie = validateAccountInput({ email: body.email, label: body.label });
      if (!saisie.ok) throw KernelError.invalidInput(saisie.message);
      const state = await issueConsentState({ tenantId: auth.tenant.id, principalId: auth.principal.id, email: saisie.email, label: saisie.label });
      const url = buildConsentUrl({
        clientId: client.value.clientId,
        redirectUri: defaultRedirectUri(req),
        state,
        loginHint: saisie.email,
      });
      // L'URL est rendue à l'écran qui ouvre le navigateur : le consentement Google n'est jamais automatisé.
      return { consentUrl: url, state, redirectUri: defaultRedirectUri(req) };
    }

    const saisie = validateAccountInput(raw);
    if (!saisie.ok) throw KernelError.invalidInput(saisie.message);
    // Une boîte ne s'ajoute QUE par consentement : sans OAuth, il n'y a pas de refresh token, donc rien à ajouter.
    throw KernelError.invalidInput(
      "Une boîte Gmail s'ajoute par consentement : utilise `{ action: \"authorize\" }` pour obtenir l'URL Google, puis reviens par la redirection.",
    );
  });
}

/** PATCH /api/mail/accounts — `{ id, isDefault: true }` ou `{ id, disabled: true|false }`. */
export async function PATCH(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.mailWrite);
    c.auth = auth;

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide : `{ id, isDefault? , disabled? }` attendu.");
    }
    const body = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) throw KernelError.invalidInput("`id` requis.");

    if (body.isDefault === true) {
      const account = await setDefaultAccount({ tenantId: auth.tenant.id, accountId: id });
      return { account };
    }
    if (typeof body.disabled === "boolean") {
      const account = await setAccountDisabled({ tenantId: auth.tenant.id, accountId: id, disabled: body.disabled });
      return { account };
    }
    throw KernelError.invalidInput("Rien à changer : `isDefault: true` ou `disabled: <booléen>` attendu.");
  });
}

/** DELETE /api/mail/accounts?id=… — retire la boîte et son jeton chiffré. */
export async function DELETE(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.mailWrite);
    c.auth = auth;

    const id = new URL(req.url).searchParams.get("id") ?? "";
    if (!id) throw KernelError.invalidInput("`id` requis.");
    const removed = await deleteAccount({ tenantId: auth.tenant.id, accountId: id });
    if (!removed) throw KernelError.notFound("Boîte de messagerie introuvable.");
    return { deleted: id };
  });
}

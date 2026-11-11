/**
 * Moteur `#18` — **client d'écran des boîtes de messagerie** (geste F du 08/11/2026).
 *
 * Ce module est **pur** et **fail-fermé** (patron `connectorClient`) : il valide ce que le serveur rend au lieu
 * de le croire. Une réponse illisible est une **erreur nommée**, jamais une liste vide — une boîte disparue ne
 * doit pas ressembler à « aucune boîte ».
 *
 * Il ne contient **aucun jeton** : la vue serveur n'en porte pas, et le parseur **refuserait** un champ
 * `refreshToken` s'il apparaissait (`.strict()` — garde de forme).
 */
import { z } from "zod";

/** Les états d'une boîte, côté client — **même liste fermée** que le serveur. */
export const CLIENT_ACCOUNT_STATES = ["connected", "reauth_required", "disabled"] as const;
export type ClientAccountState = (typeof CLIENT_ACCOUNT_STATES)[number];

export interface ClientMailAccount {
  readonly id: string;
  readonly email: string;
  readonly provider: "gmail";
  readonly label: string | null;
  readonly state: ClientAccountState;
  readonly isDefault: boolean;
  readonly connectedAt: string | null;
  readonly lastAuthError: string | null;
  /** Scopes Google réellement accordés (noms courts) : sert à diagnostiquer l'agenda manquant. */
  readonly scopes: readonly string[];
}

export interface ClientMailAccounts {
  readonly accounts: readonly ClientMailAccount[];
  /** Vrai quand les identifiants Google sont configurés côté serveur ; sinon `reason` dit lequel manque. */
  readonly oauth: { readonly configured: boolean; readonly reason: string | null; readonly redirectUri: string };
}

const AccountSchema = z
  .object({
    id: z.string().min(1),
    email: z.string().min(3),
    provider: z.literal("gmail"),
    label: z.string().nullable(),
    state: z.enum(CLIENT_ACCOUNT_STATES),
    isDefault: z.boolean(),
    connectedAt: z.string().nullable(),
    lastAuthError: z.string().nullable(),
    scopes: z.array(z.string()).default([]),
  })
  .strict(); // `.strict()` : un champ inconnu (un jeton, par exemple) fait ÉCHOUER la lecture.

const ListSchema = z
  .object({
    accounts: z.array(AccountSchema),
    oauth: z
      .object({
        configured: z.boolean(),
        reason: z.string().nullable(),
        redirectUri: z.string().min(1),
      })
      .strict(),
  })
  .strict();

/** Ce que rend une lecture : la liste, ou une erreur **nommée** (jamais un tableau vide silencieux). */
export type AccountsReading =
  | { readonly ok: true; readonly value: ClientMailAccounts }
  | { readonly ok: false; readonly message: string };

/** Valide une réponse de `GET /api/mail/accounts`. Un corps inattendu est refusé, pas toléré. */
export function parseAccountsResponse(raw: unknown): AccountsReading {
  const parsed = ListSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      message: `Réponse de la liste des boîtes illisible (${parsed.error.issues[0]?.path.join(".") ?? "forme"}).`,
    };
  }
  return { ok: true, value: parsed.data };
}

/** Valide la réponse d'un démarrage de consentement : une URL Google, et rien d'autre. */
export type ConsentReading =
  | { readonly ok: true; readonly consentUrl: string; readonly redirectUri: string }
  | { readonly ok: false; readonly message: string };

export function parseConsentResponse(raw: unknown): ConsentReading {
  const parsed = z.object({ consentUrl: z.string().url(), redirectUri: z.string().min(1) }).safeParse(raw);
  if (!parsed.success) {
    return { ok: false, message: "Le serveur n'a pas rendu d'URL de consentement exploitable." };
  }
  // On refuse une URL qui ne serait pas Google : le consentement ne se donne pas ailleurs.
  if (!parsed.data.consentUrl.startsWith("https://accounts.google.com/")) {
    return { ok: false, message: "L'URL de consentement rendue n'est pas une URL Google : refusée." };
  }
  return { ok: true, consentUrl: parsed.data.consentUrl, redirectUri: parsed.data.redirectUri };
}

/** Ce que l'écran affiche pour une boîte : un libellé court, et une tonalité (jamais une couleur inventée). */
export function accountBadge(state: ClientAccountState): { label: string; tone: "good" | "warn" | "muted" } {
  switch (state) {
    case "connected":
      return { label: "connectée", tone: "good" };
    case "reauth_required":
      return { label: "à reconnecter", tone: "warn" };
    case "disabled":
      return { label: "désactivée", tone: "muted" };
  }
}

/** Ce que la voix dit d'une boîte — la même phrase que le serveur, sans jargon. */
export function voiceLine(account: ClientMailAccount): string {
  const nom = account.label ? `${account.label} (${account.email})` : account.email;
  if (account.state === "connected") return `${nom} est connectée.`;
  if (account.state === "reauth_required") return `${nom} doit être reconnectée : le consentement Google a expiré.`;
  return `${nom} est désactivée.`;
}

/** `true` si la boîte a accordé l'agenda Google (`calendar` complet OU `calendar.events`). */
export function hasAgendaScope(account: Pick<ClientMailAccount, "scopes">): boolean {
  const granted = new Set(account.scopes ?? []);
  return granted.has("https://www.googleapis.com/auth/calendar") || granted.has("https://www.googleapis.com/auth/calendar.events");
}

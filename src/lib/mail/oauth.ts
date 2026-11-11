/**
 * Moteur `#18` — **OAuth Google** : identifiants serveur et `state` de consentement (geste F du 08/11/2026).
 *
 * Trois responsabilités, et aucune autre :
 *
 *  1. **Lire les identifiants du client** — d'abord les réglages chiffrés (Réglages → Messagerie), puis
 *     l'environnement (`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`). Le **secret ne sort jamais** de ce module
 *     autrement que vers l'endpoint de jeton ; un verdict ne dit que `configured` et, au pire, le **nom** de la
 *     clé manquante.
 *  2. **Émettre un `state`** de consentement : un aléa **à usage unique**, lié au tenant et au principal, stocké
 *     côté serveur. Un `state` rejoué, expiré ou d'un autre tenant est **refusé** — c'est la protection contre le
 *     CSRF de consentement, et elle est prouvée par test.
 *  3. **Calculer l'URI de redirection** : celle qui est **enregistrée** chez Google. Elle vient d'une variable
 *     (`KELYOS_PUBLIC_URL`) ou de la requête, jamais d'un corps envoyé par le navigateur.
 *
 * Ce module n'écrit **rien** en base : les `state` vivent en mémoire du processus, avec une durée de vie bornée.
 * Un redémarrage les perd — et c'est acceptable : un consentement abandonné se redemande, il ne se rejoue pas.
 */
import { randomUUID } from "node:crypto";
import { readCredential } from "@/lib/connectors/credentials";

/** Les noms des clés Google. Nommées ici, et nulle part ailleurs. */
export const GOOGLE_ENV_KEYS = {
  clientId: "GOOGLE_CLIENT_ID",
  clientSecret: "GOOGLE_CLIENT_SECRET",
} as const;

/** Durée de vie d'un `state` de consentement : 10 minutes. Au-delà, l'utilisateur a abandonné. */
export const CONSENT_STATE_TTL_MS = 10 * 60 * 1000;

export type GoogleClientVerdict =
  | { readonly ok: true; readonly value: { clientId: string; clientSecret: string } }
  | { readonly ok: false; readonly reason: string };

/**
 * Lit les identifiants Google : `process.env` d'abord, puis Réglages chiffrés, puis connecteurs.
 * Ordre voulu par l'opérateur : `.env.local` / `.env.example` restent la source prioritaire
 * (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_PROJECT_ID), avec repli Réglages chiffrés.
 * Le verdict ne contient **jamais** le secret.
 */
export async function readGoogleClient(): Promise<GoogleClientVerdict> {
  const manquantes: string[] = [];
  // 1. `.env.local` / environnement : source prioritaire voulue par l'opérateur.
  let clientId = (process.env.GOOGLE_CLIENT_ID ?? "").trim();
  let clientSecret = (process.env.GOOGLE_CLIENT_SECRET ?? "").trim();
  if (!clientId) manquantes.push(GOOGLE_ENV_KEYS.clientId);
  if (!clientSecret) manquantes.push(GOOGLE_ENV_KEYS.clientSecret);
  if (clientId && clientSecret) return { ok: true, value: { clientId, clientSecret } };

  // 2. Repli : Réglages chiffrés / connecteurs (même priorité que `connectors/credentials.ts`).
  manquantes.length = 0;
  const id = await readCredential(GOOGLE_ENV_KEYS.clientId);
  if (id.ok) clientId = id.value;
  else manquantes.push(GOOGLE_ENV_KEYS.clientId);

  const secret = await readCredential(GOOGLE_ENV_KEYS.clientSecret);
  if (secret.ok) clientSecret = secret.value;
  else manquantes.push(GOOGLE_ENV_KEYS.clientSecret);

  if (clientId.length === 0 || clientSecret.length === 0) {
    return {
      ok: false,
      reason: `clé(s) Google absente(s) : ${manquantes.join(", ")} — renseigne-les dans .env.local ou dans Réglages`,
    };
  }
  return { ok: true, value: { clientId, clientSecret } };
}

interface ConsentState {
  readonly tenantId: string;
  readonly principalId: string;
  readonly email: string;
  readonly label: string | null;
  readonly expiresAt: number;
}

/** Les `state` vivants du processus. Une `Map` bornée : au-delà de 200 entrées, les plus vieux partent. */
const ETATS = new Map<string, ConsentState>();
const MAX_ETATS = 200;

function purger(now: number): void {
  for (const [k, v] of ETATS) if (v.expiresAt <= now) ETATS.delete(k);
  while (ETATS.size > MAX_ETATS) {
    const premier = ETATS.keys().next().value;
    if (premier === undefined) break;
    ETATS.delete(premier);
  }
}

/** Émet un `state` à usage unique. Aucune valeur prévisible : `randomUUID`, pas un compteur. */
export async function issueConsentState(args: {
  tenantId: string;
  principalId: string;
  email: string;
  label?: string | null;
  now?: number;
}): Promise<string> {
  const now = args.now ?? Date.now();
  purger(now);
  const state = randomUUID();
  ETATS.set(state, {
    tenantId: args.tenantId,
    principalId: args.principalId,
    email: args.email,
    label: args.label ?? null,
    expiresAt: now + CONSENT_STATE_TTL_MS,
  });
  return state;
}

export type ConsumeVerdict =
  | { readonly ok: true; readonly value: { tenantId: string; principalId: string; email: string; label: string | null } }
  | { readonly ok: false; readonly code: "state_unknown" | "state_expired" | "state_foreign"; readonly message: string };

/**
 * Consomme un `state` : il est **retiré** de la table quoi qu'il arrive (usage unique). Un `state` inconnu,
 * expiré ou appartenant à un autre tenant est refusé **nommément**.
 */
export function consumeConsentState(state: string, args: { tenantId: string; principalId: string; now?: number }): ConsumeVerdict {
  const now = args.now ?? Date.now();
  const trouve = ETATS.get(state);
  if (!trouve) return { ok: false, code: "state_unknown", message: "État de consentement inconnu (déjà utilisé, ou serveur redémarré) : recommence la connexion." };
  ETATS.delete(state);
  if (trouve.expiresAt <= now) return { ok: false, code: "state_expired", message: "Consentement expiré (plus de 10 minutes) : recommence la connexion." };
  if (trouve.tenantId !== args.tenantId || trouve.principalId !== args.principalId) {
    return { ok: false, code: "state_foreign", message: "Ce consentement appartient à une autre session : refusé." };
  }
  return { ok: true, value: { tenantId: trouve.tenantId, principalId: trouve.principalId, email: trouve.email, label: trouve.label } };
}

/** Pour les tests et la maintenance : vide la table des `state` (aucun jeton n'y vit). */
export function resetConsentStates(): void {
  ETATS.clear();
}

/**
 * L'URI de redirection **enregistrée chez Google**. Elle doit correspondre au caractère près ; on ne la déduit
 * donc pas d'un en-tête `Host` fourni par le client quand une variable explicite existe.
 */
export function defaultRedirectUri(req: { headers: Headers; nextUrl?: { origin?: string } }): string {
  const explicite = process.env.KELYOS_PUBLIC_URL?.trim();
  if (explicite && explicite.length > 0) return `${explicite.replace(/\/+$/, "")}/api/mail/accounts/oauth/callback`;
  const origin = req.nextUrl?.origin ?? `http://${req.headers.get("host") ?? "127.0.0.1:3777"}`;
  return `${origin.replace(/\/+$/, "")}/api/mail/accounts/oauth/callback`;
}

/**
 * Moteur `#18` — **dépôt des comptes de messagerie** (geste F du 08/11/2026).
 *
 * Persistance tenant-first d'une seule table (`kernel_mail_accounts`), avec deux règles tenues ici :
 *
 *  1. **le refresh token ne sort jamais déchiffré d'une fonction de lecture d'écran** : `listAccounts` rend des
 *     `MailAccountView` (sans jeton), et `readAccountSecret` — la seule qui déchiffre — n'est appelée que par le
 *     service d'envoi/lecture, côté serveur ;
 *  2. **une seule boîte par défaut** : l'index partiel le tient en base, ce module le respecte (poser un défaut
 *     retire le précédent dans la même transaction logique).
 *
 * Aucune valeur secrète n'est journalisée, ni retournée dans une erreur : un échec de déchiffrement est un refus
 * typé (`reauth_required`), pas une trace de jeton.
 */
import { and, eq, isNull } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { kernelMailAccounts } from "@/lib/db/schema";
import { decryptSecret, encryptSecret } from "@/lib/crypto/secrets";
import { KernelError } from "@/lib/kernel/errors";
import {
  deriveState,
  pickDefaultAccount,
  type MailAccountSecret,
  type MailAccountView,
  type MailProvider,
} from "./accounts";

type Row = typeof kernelMailAccounts.$inferSelect;

/** Une ligne → une vue d'écran. **Le jeton chiffré est retiré ici**, une fois pour toutes. */
export function toView(row: Row): MailAccountView {
  return {
    id: row.id,
    email: row.email,
    provider: row.provider as MailProvider,
    state: deriveState({ disabledAt: row.disabledAt?.toISOString() ?? null, lastAuthError: row.lastAuthError }),
    label: row.label,
    isDefault: row.isDefault,
    connectedAt: row.connectedAt?.toISOString() ?? null,
    lastAuthError: row.lastAuthError,
    // Scopes réellement accordés : l'écran diagnostique l'agenda manquant SANS jamais voir un jeton.
    scopes: String(row.scopes ?? "").split(/\s+/).filter(Boolean),
  };
}

/** Les boîtes d'un tenant, la boîte par défaut en tête puis les autres par date. Aucun jeton rendu. */
export async function listAccounts(tenantId: string): Promise<MailAccountView[]> {
  const rows = await getDb()
    .select()
    .from(kernelMailAccounts)
    .where(eq(kernelMailAccounts.tenantId, tenantId))
    .orderBy(kernelMailAccounts.connectedAt);
  const vues = rows.map(toView);
  const defaut = pickDefaultAccount(vues);
  return vues.sort((a, b) => {
    if (a.id === defaut?.id) return -1;
    if (b.id === defaut?.id) return 1;
    return (a.connectedAt ?? "").localeCompare(b.connectedAt ?? "");
  });
}

/**
 * Pose ou MET À JOUR une boîte après un consentement OAuth réussi.
 *
 * `refreshToken` est **chiffré ici**, avant l'écriture : il n'existe à aucun moment en clair dans la base.
 * Reconnecter la même adresse remplace le jeton et efface l'erreur d'authentification (le consentement est
 * frais, l'ancien `reauth_required` n'a plus de cause).
 */
export async function upsertAccount(args: {
  tenantId: string;
  email: string;
  label: string | null;
  refreshToken: string;
  scopes: string;
  isDefault: boolean;
  now?: Date;
}): Promise<MailAccountView> {
  const now = args.now ?? new Date();
  const chiffre = await encryptSecret(args.refreshToken);

  if (args.isDefault) {
    // Un seul défaut : on retire l'ancien AVANT de poser le nouveau (l'index partiel l'exigerait de toute façon).
    await getDb()
      .update(kernelMailAccounts)
      .set({ isDefault: false, updatedAt: now })
      .where(and(eq(kernelMailAccounts.tenantId, args.tenantId), eq(kernelMailAccounts.isDefault, true)));
  }

  const [row] = await getDb()
    .insert(kernelMailAccounts)
    .values({
      tenantId: args.tenantId,
      provider: "gmail",
      email: args.email.toLowerCase(),
      label: args.label,
      refreshTokenEnc: chiffre,
      scopes: args.scopes,
      isDefault: args.isDefault,
      connectedAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [kernelMailAccounts.tenantId, kernelMailAccounts.email],
      set: {
        refreshTokenEnc: chiffre,
        scopes: args.scopes,
        label: args.label,
        isDefault: args.isDefault,
        // Un consentement frais efface l'erreur d'authentification : elle n'a plus de cause.
        lastAuthError: null,
        disabledAt: null,
        connectedAt: now,
        updatedAt: now,
      },
    })
    .returning();

  if (!row) throw KernelError.unavailable("Enregistrement de la boîte impossible.");
  return toView(row);
}

/** Scopes réellement accordés par Google, lus sur la ligne de boîte (chaîne brute, jamais un jeton). */
export function grantedScopesOf(row: { scopes?: string | readonly string[] | null }): string[] {
  if (Array.isArray(row.scopes)) return [...row.scopes].filter(Boolean);
  return String(row.scopes ?? "").split(/\s+/).filter(Boolean);
}

/** Vérifie les scopes accordés AVANT tout appel sensible : un consentement partiel est refusé en français. */
export function requireScopes(row: { scopes?: string | readonly string[] | null; email?: string }, needed: string | string[]): void {
  const want = Array.isArray(needed) ? needed : [needed];
  const granted = new Set(grantedScopesOf(row));
  const missing = want.filter((s) => !granted.has(s));
  if (missing.length > 0) {
    throw KernelError.invalidInput(
      `La boîte ${row.email ?? ""} n'a pas accordé ${missing.join(", ")} : reconnectez-la (Réglages → Messagerie → Reconnecter) en cochant toutes les cases Google, dont l'agenda.`,
    );
  }
}

/**
 * La boîte **utilisable** pour une opération : par identifiant si fourni, sinon la boîte par défaut. Une boîte
 * désactivée ou en `reauth_required` est un **refus nommé**, jamais un appel qui échouera plus loin.
 */
export async function readAccountSecret(args: {
  tenantId: string;
  accountId?: string;
}): Promise<MailAccountSecret> {
  const rows = await getDb().select().from(kernelMailAccounts).where(eq(kernelMailAccounts.tenantId, args.tenantId));
  const vues = rows.map(toView);
  const cible = args.accountId ? vues.find((v) => v.id === args.accountId) : pickDefaultAccount(vues.filter((v) => v.state !== "disabled"));
  if (!cible) {
    throw KernelError.notFound(
      args.accountId ? "Boîte de messagerie introuvable." : "Aucune boîte de messagerie connectée — ouvre Réglages, section Messagerie.",
    );
  }
  if (cible.state === "disabled") throw KernelError.invalidInput("Cette boîte est désactivée.");
  if (cible.state === "reauth_required") {
    throw KernelError.unauthorized(
      `La boîte ${cible.email} demande une nouvelle autorisation Google (${cible.lastAuthError ?? "consentement expiré"}).`,
    );
  }
  const row = rows.find((r) => r.id === cible.id);
  if (!row) throw KernelError.notFound("Boîte de messagerie introuvable.");
  // La vue porte déjà les scopes (chaîne relue en base) : on les propage au secret pour que les
  // routes puissent vérifier l'agenda AVANT tout appel réseau, sans relire la base.
  const secret: MailAccountSecret = { ...cible, refreshToken: "" };
  let refreshToken: string;
  try {
    refreshToken = await decryptSecret(row.refreshTokenEnc);
  } catch {
    // Le déchiffrement échoue (clé changée) : c'est un re-consentement, pas une panne. Aucune trace du blob.
    await markAuthError(args.tenantId, cible.id, "refresh token illisible (clé de chiffrement changée)");
    throw KernelError.unauthorized(`La boîte ${cible.email} doit être reconnectée : le jeton stocké est illisible.`);
  }
  return { ...secret, refreshToken };
}

/** Enregistre une erreur d'authentification mesurée : c'est elle qui fait passer la boîte en `reauth_required`. */
export async function markAuthError(tenantId: string, accountId: string, message: string): Promise<void> {
  await getDb()
    .update(kernelMailAccounts)
    .set({ lastAuthError: message.slice(0, 400), updatedAt: new Date() })
    .where(and(eq(kernelMailAccounts.tenantId, tenantId), eq(kernelMailAccounts.id, accountId)));
}

/** Efface une erreur d'authentification (un rafraîchissement réussi prouve que la boîte est saine). */
export async function clearAuthError(tenantId: string, accountId: string): Promise<void> {
  await getDb()
    .update(kernelMailAccounts)
    .set({ lastAuthError: null, updatedAt: new Date() })
    .where(and(eq(kernelMailAccounts.tenantId, tenantId), eq(kernelMailAccounts.id, accountId)));
}

/** Désactive (ou réactive) une boîte. La ligne et son jeton restent : une désactivation n'est pas une purge. */
export async function setAccountDisabled(args: {
  tenantId: string;
  accountId: string;
  disabled: boolean;
}): Promise<MailAccountView> {
  const [row] = await getDb()
    .update(kernelMailAccounts)
    .set({ disabledAt: args.disabled ? new Date() : null, updatedAt: new Date() })
    .where(and(eq(kernelMailAccounts.tenantId, args.tenantId), eq(kernelMailAccounts.id, args.accountId)))
    .returning();
  if (!row) throw KernelError.notFound("Boîte de messagerie introuvable.");
  return toView(row);
}

/** Déclare une boîte comme défaut. L'ancienne est retirée dans la même passe (un seul défaut, toujours). */
export async function setDefaultAccount(args: { tenantId: string; accountId: string }): Promise<MailAccountView> {
  await getDb()
    .update(kernelMailAccounts)
    .set({ isDefault: false, updatedAt: new Date() })
    .where(and(eq(kernelMailAccounts.tenantId, args.tenantId), eq(kernelMailAccounts.isDefault, true)));
  const [row] = await getDb()
    .update(kernelMailAccounts)
    .set({ isDefault: true, updatedAt: new Date() })
    .where(and(eq(kernelMailAccounts.tenantId, args.tenantId), eq(kernelMailAccounts.id, args.accountId)))
    .returning();
  if (!row) throw KernelError.notFound("Boîte de messagerie introuvable.");
  return toView(row);
}

/** Retire une boîte : la ligne part, le jeton chiffré avec elle. Action humaine explicite. */
export async function deleteAccount(args: { tenantId: string; accountId: string }): Promise<boolean> {
  const rows = await getDb()
    .delete(kernelMailAccounts)
    .where(and(eq(kernelMailAccounts.tenantId, args.tenantId), eq(kernelMailAccounts.id, args.accountId)))
    .returning({ id: kernelMailAccounts.id });
  return rows.length > 0;
}

/** Les boîtes **connectées** (ni désactivées, ni à reconnecter) — ce que la voix peut interroger. */
export async function listUsableAccounts(tenantId: string): Promise<MailAccountView[]> {
  const rows = await getDb()
    .select()
    .from(kernelMailAccounts)
    .where(and(eq(kernelMailAccounts.tenantId, tenantId), isNull(kernelMailAccounts.disabledAt), isNull(kernelMailAccounts.lastAuthError)))
    .orderBy(kernelMailAccounts.connectedAt);
  return rows.map(toView);
}

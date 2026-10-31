/**
 * Feature — sonde « premier opérateur » + élargissement de portées (ÉCART A2).
 *
 * Écart mesuré (30/10/2026) : l'instance est fermée (l'inscription initiale se ferme
 * dès le premier compte créé), AUCUN document ne dit avec quelle adresse se connecter,
 * et le compte provisionné par défaut ne porte que des portées de LECTURE — il ne peut
 * donc pas piloter une mission. Cet outil rend le compte **découvrable** et permet
 * d'accorder, **explicitement et côté serveur**, ce qui manque.
 *
 * Contrats de gouvernance (les mêmes que `scripts/provision-operator.ts`) :
 *  - AUCUN secret en argument ni en sortie : l'adresse est MASQUÉE, jamais un hachage,
 *    un jeton ou une durée de session ;
 *  - `.env.local` est chargé en LECTURE SEULE, sans jamais être créé ;
 *  - refus en production ;
 *  - les portées sont validées contre la liste blanche `GRANTABLE_SCOPES` (exactement
 *    ce que le noyau sait contrôler) — une chaîne inconnue est REFUSÉE, jamais écrite ;
 *  - un élargissement est ADDITIF : il ne retire jamais une portée existante ;
 *  - l'écriture se fait via `getDb()`, le port `KernelStore` restant en lecture seule.
 *
 * Usage :
 *   node node_modules/tsx/dist/cli.mjs scripts/operator-account.ts
 *   node node_modules/tsx/dist/cli.mjs scripts/operator-account.ts --list
 *   node node_modules/tsx/dist/cli.mjs scripts/operator-account.ts --email <adresse> --grant mission:write,tool:execute
 */
import path from "node:path";
import * as dotenv from "dotenv";
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured, kernelIdentities, kernelPrincipals, kernelTenants } from "../src/lib/db";
import { normalizeEmail } from "../src/lib/kernel/identities";
import {
  mergeScopes,
  partitionGrantableScopes,
  renderAccountReport,
  grantCommand,
  type OperatorAccount,
} from "../src/lib/session/operator-account";

/** Résultat d'exécution : code de sortie + lignes lisibles (aucun identifiant interne). */
export interface Outcome {
  exitCode: number;
  lines: string[];
}

/** Analyse des arguments — pure, testable sans I/O. */
export function parseArgs(argv: readonly string[]): { mode: "list" } | { mode: "grant"; email: string; grant: string[] } {
  const emailIdx = argv.indexOf("--email");
  const grantIdx = argv.indexOf("--grant");
  if (emailIdx === -1 || grantIdx === -1) return { mode: "list" };
  const email = argv[emailIdx + 1] ?? "";
  const grant = (argv[grantIdx + 1] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "");
  return { mode: "grant", email, grant };
}

/** Charge `.env.local` en LECTURE SEULE (aucune création, aucun écrasement). */
export function loadEnvFile(): void {
  dotenv.config({ path: path.resolve(__dirname, "..", ".env.local") });
}

/**
 * Lit tous les comptes opérateurs RÉELS (identité portant une adresse e-mail), avec
 * leur espace et leurs portées. Aucun champ secret n'est sélectionné.
 */
export async function readOperatorAccounts(): Promise<OperatorAccount[]> {
  const db = getDb();
  const rows = await db
    .select({
      email: kernelIdentities.email,
      label: kernelPrincipals.label,
      tenantSlug: kernelTenants.slug,
      tenantIsDemo: kernelTenants.isDemo,
      status: kernelPrincipals.status,
      emailVerifiedAt: kernelIdentities.emailVerifiedAt,
      scopes: kernelPrincipals.scopes,
    })
    .from(kernelIdentities)
    .innerJoin(kernelPrincipals, eq(kernelPrincipals.id, kernelIdentities.principalId))
    .innerJoin(kernelTenants, eq(kernelTenants.id, kernelIdentities.tenantId))
    .orderBy(kernelTenants.slug, kernelIdentities.email);
  return rows.map((r) => ({
    email: r.email,
    label: r.label,
    tenantSlug: r.tenantSlug,
    tenantIsDemo: r.tenantIsDemo,
    status: r.status,
    emailVerified: r.emailVerifiedAt !== null,
    scopes: r.scopes,
  }));
}

/** Rapport de la sonde : une ligne d'en-tête puis le rapport de chaque compte. */
export function renderInventory(accounts: OperatorAccount[]): string[] {
  if (accounts.length === 0) {
    return [
      "Aucun compte opérateur en base.",
      "Créez le premier : reportez-vous à docs/GUIDE-DEMARRAGE-KELYOS.md (provisionnement).",
    ];
  }
  const lines = [`Comptes opérateurs trouvés : ${accounts.length}`, ""];
  for (const account of accounts) {
    lines.push(...renderAccountReport(account));
    lines.push(`Commande : ${grantCommand(account, account.email)}`);
    lines.push("");
  }
  return lines;
}

/**
 * Accorde des portées à un compte (additif, validé). Retourne un refus typé plutôt
 * qu'une levée : le main() convertit tout en code de sortie lisible.
 */
export async function grantScopes(email: string, grant: readonly string[]): Promise<Outcome> {
  const lines: string[] = [];
  const normalized = normalizeEmail(email);
  if (normalized === "") {
    return { exitCode: 1, lines: ["refus : --email requis."] };
  }

  const { ok, unknown } = partitionGrantableScopes(grant);
  if (unknown.length > 0) {
    // Une chaîne hors liste blanche est refusée AVANT toute écriture : pas de canal
    // d'injection vers la base, pas de droit que le noyau ne sait pas contrôler.
    return { exitCode: 1, lines: [`refus : portées inconnues du noyau — ${unknown.join(", ")}.`] };
  }
  if (ok.length === 0) {
    return { exitCode: 1, lines: ["refus : aucune portée valide à accorder (--grant vide)."] };
  }

  const db = getDb();
  const rows = await db
    .select({
      principalId: kernelPrincipals.id,
      scopes: kernelPrincipals.scopes,
    })
    .from(kernelIdentities)
    .innerJoin(kernelPrincipals, eq(kernelPrincipals.id, kernelIdentities.principalId))
    .innerJoin(kernelTenants, eq(kernelTenants.id, kernelIdentities.tenantId))
    .where(eq(kernelIdentities.email, normalized))
    .limit(1);

  const target = rows[0];
  if (!target) {
    return { exitCode: 1, lines: [`refus : aucun compte pour cette adresse (${normalized}).`] };
  }

  const merged = mergeScopes(target.scopes, ok);
  const added = merged.filter((s) => !target.scopes.includes(s));
  if (added.length === 0) {
    return { exitCode: 0, lines: ["Aucune écriture : les portées demandées sont déjà accordées."] };
  }

  await db.update(kernelPrincipals).set({ scopes: merged }).where(eq(kernelPrincipals.id, target.principalId));
  lines.push(`Portées accordées : ${added.join(", ")}`);
  lines.push(`Total             : ${merged.sort().join(", ")}`);
  lines.push("Note              : élargissement additif, aucune portée existante retirée.");
  return { exitCode: 0, lines };
}

/** Point d'entrée — refuse la production et l'absence de persistance, ne lève jamais. */
export async function main(env: NodeJS.ProcessEnv = process.env, argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (env.NODE_ENV === "production") {
    console.error("refus : opération réservée au développement (NODE_ENV=production).");
    return 1;
  }
  loadEnvFile();
  if (!isDatabaseConfigured()) {
    console.error("refus : DATABASE_URL absent — impossible de lire la base.");
    return 1;
  }

  const parsed = parseArgs(argv);
  try {
    if (parsed.mode === "grant") {
      const outcome = await grantScopes(parsed.email, parsed.grant);
      const emit = outcome.exitCode === 0 ? console.log : console.error;
      for (const line of outcome.lines) emit(line);
      return outcome.exitCode;
    }
    const accounts = await readOperatorAccounts();
    for (const line of renderInventory(accounts)) console.log(line);
    return 0;
  } catch (err) {
    console.error(`échec : ${err instanceof Error ? err.message : "erreur inconnue."}`);
    return 1;
  }
}

const invokedDirectly = (process.argv[1] ?? "").replace(/\\/g, "/").endsWith("scripts/operator-account.ts");
if (invokedDirectly) {
  void main().then((code) => {
    process.exitCode = code;
  });
}

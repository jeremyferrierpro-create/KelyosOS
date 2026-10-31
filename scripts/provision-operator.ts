/**
 * Feature 013 (P048) — provisionnement d'un opérateur RÉEL.
 *
 * Le déverrouillage P0 ne passe pas par l'activation de la démonstration : il passe
 * par le chemin d'authentification réel. Ce script crée le premier compte opérateur
 * (tenant réel, principal humain, identité vérifiée, justificatif Argon2id) sans
 * écrire une ligne d'application et sans jamais afficher de secret.
 *
 * Contrats :
 *  - AUCUN secret en argument de ligne de commande — tout vient de `process.env` ;
 *  - `.env.local` est chargé (comme `scripts/launch.ts`), sans jamais le créer ;
 *  - refus en production ;
 *  - `provisionRealUser` n'étant PAS idempotent sur l'e-mail, un compte existant est
 *    REFUSÉ sans écriture, sauf `KELYOS_PROVISION_ROTATE=1` (rotation explicite) ;
 *  - le mot de passe, le jeton et le hachage n'apparaissent dans AUCUNE sortie.
 *
 * Usage :
 *   node node_modules/tsx/dist/cli.mjs scripts/provision-operator.ts
 */
import path from "node:path";
import * as dotenv from "dotenv";
import {
  DEFAULT_REAL_USER_SCOPES,
  findLoginRecord,
  normalizeEmail,
  provisionRealUser,
  upgradeCredentialParams,
} from "../src/lib/kernel/identities";
import { MIN_PASSWORD_LENGTH } from "../src/lib/kernel/credentials";

export interface ProvisionConfig {
  email: string;
  password: string;
  tenantSlug: string;
  label: string;
  /** Portées explicites ; absentes ⇒ moindre privilège par défaut. */
  scopes: string[] | null;
  rotate: boolean;
}

export interface ProvisionOutcome {
  exitCode: number;
  lines: string[];
}

const REQUIRED_VARS = [
  "KELYOS_PROVISION_EMAIL",
  "KELYOS_PROVISION_PASSWORD",
  "KELYOS_PROVISION_TENANT",
  "KELYOS_PROVISION_LABEL",
] as const;

/** Charge `.env.local` en LECTURE SEULE (aucune création, aucun écrasement). */
export function loadEnvFile(): void {
  dotenv.config({ path: path.resolve(__dirname, "..", ".env.local") });
}

/**
 * Valide l'environnement. Retourne les erreurs plutôt que de lever : le script doit
 * pouvoir expliquer précisément ce qui manque, sans jamais citer de valeur.
 */
export function readConfigFromEnv(env: NodeJS.ProcessEnv): { ok: true; config: ProvisionConfig } | { ok: false; errors: string[] } {
  const errors: string[] = [];

  if (env.NODE_ENV === "production") {
    errors.push("Refusé en production : le provisionnement opérateur est une opération de développement.");
  }

  const missing = REQUIRED_VARS.filter((name) => {
    const value = env[name];
    return typeof value !== "string" || value.trim() === "";
  });
  if (missing.length > 0) {
    errors.push(`Variables requises absentes : ${missing.join(", ")}.`);
  }

  const password = env.KELYOS_PROVISION_PASSWORD ?? "";
  if (password !== "" && password.length < MIN_PASSWORD_LENGTH) {
    // Le minimum est affiché, JAMAIS le mot de passe ni sa longueur réelle.
    errors.push(`KELYOS_PROVISION_PASSWORD trop court : ${MIN_PASSWORD_LENGTH} caractères minimum.`);
  }

  const email = (env.KELYOS_PROVISION_EMAIL ?? "").trim();
  if (email !== "" && (!email.includes("@") || email.length > 320)) {
    errors.push("KELYOS_PROVISION_EMAIL n'est pas une adresse exploitable.");
  }

  const tenantSlug = (env.KELYOS_PROVISION_TENANT ?? "").trim();
  if (tenantSlug !== "" && !/^[a-z0-9][a-z0-9-]{1,62}$/.test(tenantSlug)) {
    errors.push("KELYOS_PROVISION_TENANT doit être un slug (minuscules, chiffres, tirets).");
  }

  if (errors.length > 0) return { ok: false, errors };

  const rawScopes = (env.KELYOS_PROVISION_SCOPES ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "");

  return {
    ok: true,
    config: {
      email,
      password,
      tenantSlug,
      label: (env.KELYOS_PROVISION_LABEL ?? "").trim(),
      scopes: rawScopes.length > 0 ? rawScopes : null,
      rotate: env.KELYOS_PROVISION_ROTATE === "1",
    },
  };
}

/**
 * Exécute le provisionnement. Ne lève pas : toute erreur devient un code de sortie
 * et un message lisible. Aucun identifiant interne n'est journalisé.
 */
export async function runProvision(config: ProvisionConfig): Promise<ProvisionOutcome> {
  const lines: string[] = [];
  const email = normalizeEmail(config.email);
  const scopes = config.scopes ?? DEFAULT_REAL_USER_SCOPES;

  try {
    const existing = await findLoginRecord(email);

    if (existing && !config.rotate) {
      lines.push("Compte existant — aucune écriture effectuée.");
      lines.push(`Action : refusée (KELYOS_PROVISION_ROTATE=1 pour faire tourner le mot de passe).`);
      lines.push(`Adresse : ${email}`);
      lines.push(`Espace  : ${config.tenantSlug}`);
      return { exitCode: 1, lines };
    }

    if (existing && config.rotate) {
      await upgradeCredentialParams(existing.principalId, config.password);
      lines.push("Action : rotated (justificatif remplacé, portées inchangées).");
    } else {
      await provisionRealUser({
        email,
        password: config.password,
        tenantSlug: config.tenantSlug,
        label: config.label,
        scopes,
        status: "active",
        verified: true,
      });
      lines.push("Action : created (tenant réel, identité vérifiée, portées serveur).");
    }

    lines.push(`Adresse : ${email}`);
    lines.push(`Espace  : ${config.tenantSlug}`);
    lines.push(`Libellé : ${config.label}`);
    lines.push(`Portées : ${scopes.join(", ")}`);
    if (config.scopes !== null) {
      lines.push("Avertissement : portées personnalisées — le défaut est le moindre privilège.");
    }
    return { exitCode: 0, lines };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erreur inconnue.";
    lines.push(`Échec du provisionnement : ${message}`);
    lines.push(`Adresse : ${email}`);
    lines.push(`Espace  : ${config.tenantSlug}`);
    return { exitCode: 1, lines };
  }
}

/** Point d'entrée réel du script (jamais exécuté quand le module est importé par un test). */
export async function main(env: NodeJS.ProcessEnv = process.env): Promise<number> {
  loadEnvFile();
  const parsed = readConfigFromEnv(env);
  if (!parsed.ok) {
    for (const error of parsed.errors) console.error(`refus : ${error}`);
    return 1;
  }
  const outcome = await runProvision(parsed.config);
  const emit = outcome.exitCode === 0 ? console.log : console.error;
  for (const line of outcome.lines) emit(line);
  return outcome.exitCode;
}

const invokedDirectly = (process.argv[1] ?? "").replace(/\\/g, "/").endsWith("scripts/provision-operator.ts");
if (invokedDirectly) {
  void main().then((code) => {
    process.exitCode = code;
  });
}

/**
 * KelyOS — lecture d'inventaire des COMPTES OPÉRATEURS réels (module PUR).
 *
 * Écart mesuré (30/10/2026) : l'instance est fermée (l'inscription initiale se ferme
 * dès le premier compte créé) et AUCUN document ne dit avec quelle adresse se
 * connecter. Un testeur — humain ou agent — ne peut donc pas entrer dans l'application,
 * même quand le compte existe et fonctionne. Ce module rend le compte **découvrable**
 * sans jamais exposer une matière secrète :
 *
 *   - l'adresse est **masquée** (`j••••@d••••••.fr`) : suffisante pour se reconnaître,
 *     insuffisante pour être réutilisée par un tiers ;
 *   - aucun hachage, aucun jeton, aucune durée de session n'est projeté ;
 *   - les portées sont rendues **telles quelles** : c'est ce qui permet de dire
 *     exactement ce qui manque pour piloter une mission, au lieu d'un `403` muet.
 */
import { SCOPE } from "@/lib/kernel/types";

/** Compte opérateur tel que lu en base (aucun champ secret n'entre ici). */
export interface OperatorAccount {
  readonly email: string;
  readonly label: string;
  readonly tenantSlug: string;
  readonly tenantIsDemo: boolean;
  readonly status: string;
  readonly emailVerified: boolean;
  readonly scopes: readonly string[];
}

/** Portées strictement nécessaires pour PILOTER une mission depuis le cockpit. */
export const MISSION_PILOT_SCOPES: readonly string[] = [
  SCOPE.missionRead,
  SCOPE.missionWrite,
  SCOPE.toolExecute,
];

/**
 * Liste blanche des portées accordables par l'outil d'administration : exactement les
 * valeurs que le serveur connaît (`SCOPE`). Toute autre chaîne est REFUSÉE — un outil
 * de provisionnement ne doit pas pouvoir inventer un droit que le noyau ne sait pas
 * contrôler, et ne doit pas non plus servir de canal d'injection vers la base.
 */
export const GRANTABLE_SCOPES: readonly string[] = Object.values(SCOPE);

/** Masque une adresse e-mail : première lettre du local + première lettre du domaine. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at <= 0) return "••••";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const maskedLocal = `${local[0] ?? ""}${"•".repeat(Math.max(1, local.length - 1))}`;
  const dot = domain.lastIndexOf(".");
  const head = domain.slice(0, dot > 0 ? dot : domain.length);
  const tld = dot > 0 ? domain.slice(dot) : "";
  const maskedDomain = `${head[0] ?? ""}${"•".repeat(Math.max(1, head.length - 1))}${tld}`;
  return `${maskedLocal}@${maskedDomain}`;
}

/** Sépare une liste de portées (validées) des inconnues — aucune n'est silencieuse. */
export function partitionGrantableScopes(raw: readonly string[]): { ok: string[]; unknown: string[] } {
  const ok: string[] = [];
  const unknown: string[] = [];
  for (const item of raw) {
    const scope = item.trim();
    if (!scope) continue;
    if ((GRANTABLE_SCOPES as readonly string[]).includes(scope)) {
      if (!ok.includes(scope)) ok.push(scope);
    } else {
      unknown.push(scope);
    }
  }
  return { ok, unknown };
}

/** Union sans doublon — une grant NE RETIRE JAMAIS une portée existante (additif). */
export function mergeScopes(current: readonly string[], grant: readonly string[]): string[] {
  const out = [...current];
  for (const s of grant) if (!out.includes(s)) out.push(s);
  return out;
}

/** Portées de pilotage manquantes pour un compte donné. */
export function missingPilotScopes(scopes: readonly string[]): string[] {
  const have = new Set(scopes);
  return MISSION_PILOT_SCOPES.filter((s) => !have.has(s));
}

/**
 * Rapport lisible d'un compte. L'ordre des lignes est contractuel (testé) : c'est ce
 * que l'opérateur lit pour savoir QUOI taper pour entrer, et ce qui bloque encore.
 */
export function renderAccountReport(account: OperatorAccount): string[] {
  const lines = [
    `Adresse  : ${maskEmail(account.email)}   (masquée — l'adresse réelle est dans votre gestionnaire de mots de passe)`,
    `Compte   : ${account.label}`,
    `Espace   : ${account.tenantSlug}${account.tenantIsDemo ? "  (démo)" : "  (réel)"}`,
    `État     : ${account.status} · adresse ${account.emailVerified ? "vérifiée" : "NON vérifiée"}`,
    `Portées  : ${account.scopes.length > 0 ? [...account.scopes].sort().join(", ") : "(aucune)"}`,
  ];
  const missing = missingPilotScopes(account.scopes);
  lines.push(
    missing.length === 0
      ? "Cockpit  : les portées de pilotage de mission sont accordées."
      : `Cockpit  : il manque ${missing.join(", ")} pour piloter une mission depuis l'écran.`,
  );
  return lines;
}

/** Commande exacte d'élargissement — générée, jamais à reconstituer à la main. */
export function grantCommand(account: OperatorAccount, email: string): string {
  const missing = missingPilotScopes(account.scopes);
  const scopes = (missing.length > 0 ? missing : MISSION_PILOT_SCOPES).join(",");
  return `node node_modules/tsx/dist/cli.mjs scripts/operator-account.ts --email ${email} --grant ${scopes}`;
}

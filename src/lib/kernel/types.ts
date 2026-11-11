/**
 * KelyOS kernel — core identity + context types (Phase 1).
 *
 * Minimal principal/tenant/session model — the smallest thing that enables an
 * explicit authentication, a verifiable authorization and correct data isolation.
 * Deliberately NOT an over-engineered IAM. Scopes are simple strings; the guard
 * `hasScope` is the single source of truth for authorization checks.
 */

/** A tenant = an isolation boundary (workspace/organization). */
export interface Tenant {
  id: string;
  slug: string;
  name: string;
  isDemo: boolean;
  createdAt: string;
}

/** A principal = an actor (human or future agent) within a tenant. */
export interface Principal {
  id: string;
  tenantId: string;
  label: string;
  kind: "human" | "agent";
  /** Grants: list of scope strings, e.g. "mission:read", "tool:execute". */
  scopes: string[];
}

/** A session = an authenticated, revocable bearer credential for a principal. */
export interface Session {
  id: string;
  principalId: string;
  tenantId: string;
  /** HMAC-SHA256(secret, token) hex — the raw token is NEVER stored. */
  tokenHash: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
}

/** The resolved actor attached to every governed operation. */
export interface AuthContext {
  principal: Principal;
  tenant: Tenant;
  session: Session;
}

/** Per-request runtime context: correlation + (optional) resolved actor. */
export interface RuntimeContext {
  correlationId: string;
  receivedAt: string;
  auth: AuthContext | null;
  /** Chemin servi, renseigné par `baseContext` — sert à la trace `[governance]` (046). */
  route?: string;
}

/** Common scopes used across the roadmap (documented, not exhaustive). */
export const SCOPE = {
  runtimeRead: "runtime:read",
  identityRead: "identity:read",
  demoTenantRead: "demo_tenant:read",
  missionRead: "mission:read",
  missionWrite: "mission:write",
  toolExecute: "tool:execute",
  // Feature 014 — le Projet/Workspace est un domaine à part du cycle de mission :
  // on ne donne pas `project:write` à qui n'a que `mission:read`.
  projectRead: "project:read",
  projectWrite: "project:write",
  // Feature 016 — le CRM est un domaine métier à part entière : il a ses propres
  // portées plutôt que d'emprunter celles des missions. Un opérateur peut suivre
  // des contacts sans piloter d'exécution, et l'inverse.
  crmRead: "crm:read",
  crmWrite: "crm:write",
  // Feature 018 — la facturation engage l'entreprise : elle a ses portées propres,
  // distinctes du CRM. Lire un pipeline ne donne pas le droit d'émettre une facture,
  // et suivre des affaires ne permet pas d'enregistrer un encaissement.
  erpRead: "erp:read",
  erpWrite: "erp:write",
  // Feature 019 — le suivi de production (livrables, temps, avancement) est un domaine à
  // part : lire l'avancement d'un espace ne donne pas le droit d'y enregistrer un temps,
  // et piloter des missions ne permet pas de clôturer un livrable. Rendues effectives en
  // base par la migration 0019 (grants additifs aux porteurs de `project:write`).
  productionRead: "production:read",
  productionWrite: "production:write",
  // Feature 021 — le réveil borné (notifications dérivées de l'état déjà écrit par le noyau)
  // est une capacité à part : LIRE des alertes ne donne le droit de lire AUCUN domaine métier.
  // C'est ce qui empêche une centrale de notifications de devenir une porte dérobée vers la
  // facturation d'un tenant : chaque source n'est scannée que si le principal porte la portée
  // de lecture de SON domaine, sinon elle est dite non lue (`skippedSources`). Rendues
  // effectives en base par la migration 0020 (grants additifs aux porteurs de `mission:read`
  // et `mission:write`) — donc pas de blanc-seing implicite.
  notificationRead: "notification:read",
  notificationWrite: "notification:write",
  // Feature 022 — le mail est une capacité de COMMUNICATION, pas une lecture de domaine. Elle a
  // ses portées propres pour une raison mesurée : `mail:write` sert à demander l'envoi d'un devis,
  // et le dépôt exige EN PLUS `erp:read` (on n'envoie pas un document qu'on n'a pas le droit de
  // lire) et `crm:read` (le destinataire est le contact du devis). `mail:read` s'arrête à la file.
  // Rendues effectives en base par la migration 0021 : `mail:read` aux porteurs de `mission:read`,
  // `mail:write` UNIQUEMENT aux porteurs de `mission:write` ET `erp:read` — jamais dans une liste
  // codée en dur, pour qu'aucun compte ne puisse envoyer sans le domaine commercial.
  mailRead: "mail:read",
  mailWrite: "mail:write",
  // Feature 027 — l'identité LÉGALE du vendeur est un domaine à part, distinct du CRM et de la
  // facturation, pour une raison mesurée : avant la migration 0022 elle n'existait nulle part,
  // et ce sont des mentions obligatoires opposables (SIREN, TVA, adresse, capital). Écrire ici
  // change ce que porte TOUTE facture émise ensuite — ce n'est pas un réglage d'affichage, donc
  // pas la portée `crm:write` d'un commercial ni `erp:write` d'un comptable. Rendues effectives
  // en base par 0022 bloc 9 : `company:read` aux porteurs de `mission:read`, `company:write`
  // UNIQUEMENT aux porteurs de `mission:write` ET `erp:write` — jamais dans une liste codée.
  companyRead: "company:read",
  companyWrite: "company:write",
  // Feature 025 (passerelle de connecteurs) — sortir du dépôt est un domaine à part : `connector:read`
  // ne donne à lire AUCUN domaine métier et n'entre JAMAIS dans DEFAULT_REAL_USER_SCOPES (A3) —
  // elle est délivrée explicitement, au compte-gouttes. Elle ne gouverne que les connecteurs
  // `kind: "operator"` ; les connecteurs `kind: "product"` relèvent de la session seule.
  connectorRead: "connector:read",
  // Feature 046 (D-FK-02) — les réglages serveur et le stockage objet cessaient d'obéir à
  // quiconque. Lire n'est PAS écrire : `settings:write` donne le droit de poser une clé de la
  // fenêtre, pas celle d'en inventorier le contenu — c'est la séparation qui empêche un profil
  // de consultation de déplacer la clé API consommée par /api/chat. Aucune de ces quatre portées
  // n'entre dans DEFAULT_REAL_USER_SCOPES (règle A3) : elles se délivrent au compte-gouttes par
  // `scripts/operator-account.ts --grant`, donc aucune migration et aucun blanc-seing implicite.
  settingsRead: "settings:read",
  settingsWrite: "settings:write",
  storageRead: "storage:read",
  storageWrite: "storage:write",
} as const;

export function hasScope(p: Principal, scope: string): boolean {
  return p.scopes.includes(scope);
}

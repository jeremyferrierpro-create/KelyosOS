/**
 * Feature 025 — service de connecteurs (serveur-only, T007).
 *
 * `listConnectors()` : état RÉEL calculé côté serveur — `configured` / `blocked` + `missing`
 * (le NOM des clés, jamais des valeurs) / `reserved` (kind produit : l'éprouver depuis
 * Réglages est refusé). `runConnector()` : politique kind → portée, refus typés
 * `connector_unknown` / `op_unknown` / `mode_mutant`, `blocked` **avant** tout `fetch`,
 * bornes de paramètres appliquées ici (un hors-borne est un `400`, jamais une troncature).
 * Les clés `url`/`host`/`method`/`headers`/`body` fournies par un client sont refusées :
 * c'est un fait observable, pas une ignorance polie (contrat § 2).
 */
import type { ConnectorDeclaration, ConnectorId } from "./declarations";
import { CONNECTORS, connectorById } from "./declarations";
import { readCredential } from "./credentials";
import { callUpstream, resolveDeclaredParams, type GatewayResult } from "./gateway";
import { SCOPE } from "@/lib/kernel/types";

export type ConnectorState = "configured" | "blocked" | "reserved";

export interface ConnectorInfo {
  id: ConnectorId;
  kind: "operator" | "product";
  label: string;
  state: ConnectorState;
  /** Noms des clés absentes — jamais leurs valeurs, jamais un fragment. */
  missing?: string[];
  ops: readonly string[];
}

export type RunOutcome =
  | GatewayResult
  | { ok: false; reason: "connector_unknown" }
  | { ok: false; reason: "op_unknown" }
  | { ok: false; reason: "mode_mutant" }
  | { ok: false; reason: "product_reserved" }
  | { ok: false; reason: "forbidden_operator_scope" }
  | { ok: false; reason: "params_not_object" }
  | { ok: false; reason: "forbidden_keys"; keys: string[] }
  | { ok: false; reason: "param_missing"; param: string }
  | { ok: false; reason: "param_invalid"; param: string };

/** Clés qui « n'existent pas dans le contrat » : les envoyer est un 400, pas une ignorance. */
const FORBIDDEN_BODY_KEYS = ["url", "host", "method", "headers", "body"] as const;

/** Injectée aux tests : la lecture de credential réelle est un détail serveur. */
export interface RunConnectorOptions {
  fetchImpl: typeof fetch;
  now?: () => number;
  correlationId?: string;
  readCredentialImpl?: (keyName: string) => Promise<{ ok: true; value: string } | { ok: false; missing: string }>;
  scopes?: string[];
}

/**
 * Liste les connecteurs déclarés avec leur état serveur. `kind: "product"` → `reserved`
 * sans consultation de clé : c'est une capacité du produit, pas un outil d'opérateur.
 */
export async function listConnectors(
  readCredentialImpl: (keyName: string) => Promise<{ ok: true; value: string } | { ok: false; missing: string }> = readCredential,
): Promise<{ connectors: ConnectorInfo[]; generatedAt: string }> {
  const entries = Object.values(CONNECTORS);
  const connectors: ConnectorInfo[] = [];
  for (const decl of entries) {
    if (decl.kind === "product") {
      connectors.push({ id: decl.id, kind: decl.kind, label: decl.label, state: "reserved", ops: decl.ops });
      continue;
    }
    if (decl.keyName === null) {
      // Réservé à l'usage interne du produit (image) ou capacité sans clé (recherche) : jamais « éprouvable ».
      connectors.push({ id: decl.id, kind: decl.kind, label: decl.label, state: "reserved", ops: decl.ops });
      continue;
    }
    const cred = await readCredentialImpl(decl.keyName);
    connectors.push(
      cred.ok
        ? { id: decl.id, kind: decl.kind, label: decl.label, state: "configured", ops: decl.ops }
        : { id: decl.id, kind: decl.kind, label: decl.label, state: "blocked", missing: [cred.missing], ops: decl.ops },
    );
  }
  return { connectors, generatedAt: new Date().toISOString() };
}

/** Vérifie qu'aucune opération d'écriture n'est demandée — en v1, elle ne peut qu'échouer. */
function isMutantRequest(decl: ConnectorDeclaration, op: string): boolean {
  // Table fermée : `mode: "read"` partout, aucun op mutant n'existe. Un `op` qui ne serait
  // pas déclaré tombe d'abord en `op_unknown` ; `mode_mutant` garde son chemin propre pour
  // le jour (interdit en v1) où une écriture serait tentée via une declaration mal formée.
  return decl.mode !== "read" || op.startsWith("write");
}

/**
 * Exécute une opération déclarée. Ordre des gardes (toutes avant le moindre `fetch`) :
 * id connu → op connu → mode lecture → kind/portée → clés interdites → bornes → clé serveur.
 */
export async function runConnector(
  id: string,
  op: string,
  params: unknown,
  options: RunConnectorOptions,
): Promise<RunOutcome> {
  const decl = connectorById(id);
  if (!decl) return { ok: false, reason: "connector_unknown" };
  if (!decl.ops.includes(op)) return { ok: false, reason: "op_unknown" };
  if (isMutantRequest(decl, op)) return { ok: false, reason: "mode_mutant" };

  // Politique kind → portée : un connecteur opérateur exige `connector:read` ; un produit
  // refusé ici — l'éprouver depuis Réglages est un refus écrit, il ne s'appelle pas en test.
  if (decl.kind === "operator") {
    if (!(options.scopes ?? []).includes(SCOPE.connectorRead)) {
      return { ok: false, reason: "forbidden_operator_scope" };
    }
  } else {
    return { ok: false, reason: "product_reserved" };
  }

  if (params !== undefined && (typeof params !== "object" || params === null || Array.isArray(params))) {
    return { ok: false, reason: "params_not_object" };
  }
  const provided = (params ?? {}) as Record<string, unknown>;
  const forbidden = FORBIDDEN_BODY_KEYS.filter((k) => k in provided);
  if (forbidden.length > 0) return { ok: false, reason: "forbidden_keys", keys: forbidden };

  const spec = decl.opSpecs[op];
  if (!spec) return { ok: false, reason: "op_unknown" };
  const resolved = resolveDeclaredParams(spec, provided);
  if ("missing" in resolved) return { ok: false, reason: "param_missing", param: resolved.missing };
  if ("invalid" in resolved) return { ok: false, reason: "param_invalid", param: resolved.invalid };

  // Blocage AVANT tout fetch : la clé requise est absente côté serveur → `blocked` + noms.
  let credential: string | null = null;
  if (decl.keyName !== null) {
    const cred = await (options.readCredentialImpl ?? readCredential)(decl.keyName);
    if (!cred.ok) {
      return { ok: false, reason: "blocked", missing: [cred.missing], retryable: false };
    }
    credential = cred.value;
  }

  return callUpstream(decl, op, provided, credential, options);
}

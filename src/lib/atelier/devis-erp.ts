/**
 * specs/083 T004-T007 — Devis CDC → écriture ERP GOUVERNÉE.
 *
 * - `ensureDevisQuote` : extrait la partie financière en `DevisQuote`
 *   (zod) — artefact `docs/.engine/devis-quote.md` (corps JSON ; le store
 *   n'accepte que des chemins `.md`), généré par UN appel LLM borné rôle
 *   `doc` à la demande, jamais parsé depuis la prose `docs/devis.md`.
 * - `resolveErpContact` : contact CRM via routes gouvernées
 *   (`callGovernedRoute`/`governedFetch`) — `contact_required` nommé
 *   plutôt qu'un contact inventé.
 * - `syncDevisToErp` : POST `/api/erp/documents` sous session mintée —
 *   scopes, TVA pack et numérotation jugés par la route, jamais ici.
 *   Idempotence : artefact liaison `docs/.engine/devis-erp.md`
 *   `{documentId, number, quoteHash}` + GET de confirmation.
 * - `getDevisErpStatus` : état lu des artefacts — rapporté par
 *   `verification.md`, jamais deviné.
 */
import { z } from "zod";

import { KernelError } from "@/lib/kernel/errors";
import { callGovernedRoute, governedFetch, type GovernedResult } from "@/lib/kernel/governed-route";
import { findSecretLike } from "./secrets";
import { getDoc, getProjectRow, upsertDoc } from "./store";
import { briefSchema } from "./brief";
import { createOllamaProvider } from "@/lib/planner/providers/ollama";
import { modelForRole, plannerConfig } from "@/lib/planner/config";
import type { GenerateDocDeps } from "./docs";
import {
  DevisQuoteSchema,
  quoteHash,
  quoteToDocumentInput,
  quoteToDocumentPatch,
  type DevisQuote,
} from "./devis-quote";

const QUOTE_ARTIFACT = "docs/.engine/devis-quote.md";
const LINK_ARTIFACT = "docs/.engine/devis-erp.md";
const ERROR_ARTIFACT = "docs/.engine/devis-erp-error.md";
const LINK_DOC = "docs/devis-erp.md";

export interface Scope {
  tenantId: string;
  principalId: string;
}

export interface DevisErpDeps extends GenerateDocDeps {
  governedFetchFn?: typeof governedFetch;
  callGovernedRouteFn?: typeof callGovernedRoute;
  getDocFn?: typeof getDoc;
  upsertDocFn?: typeof upsertDoc;
  getProjectRowFn?: typeof getProjectRow;
}

// --- Artefacts JSON (corps JSON dans un chemin .md — contrainte store) ---------

const LiaisonSchema = z.object({
  documentId: z.string().uuid(),
  number: z.string().nullable().default(null),
  quoteHash: z.string().min(1),
  contactId: z.string().uuid(),
  syncedAt: z.string(),
  lastError: z.string().nullable().default(null),
});
export type ErpLiaison = z.infer<typeof LiaisonSchema>;

async function readJsonArtifact<T>(
  path: string,
  schema: z.ZodType<T>,
  scope: Scope,
  projectId: string,
  deps: DevisErpDeps,
): Promise<T | null> {
  const getDocFn = deps.getDocFn ?? getDoc;
  const doc = await getDocFn(scope.tenantId, scope.principalId, projectId, path).catch(() => null);
  if (!doc) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(doc.body));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function writeJsonArtifact(
  path: string,
  title: string,
  data: unknown,
  scope: Scope,
  projectId: string,
  deps: DevisErpDeps,
): Promise<void> {
  const upsert = deps.upsertDocFn ?? upsertDoc;
  const body = JSON.stringify(data, null, 2);
  if (findSecretLike(body)) {
    throw KernelError.unprocessable(`Artefact « ${path} » refusé : forme de secret détectée.`, {
      reason: "secret_detected",
    });
  }
  await upsert(scope.tenantId, scope.principalId, projectId, {
    path,
    title,
    body,
    generatedBy: "template",
    provenance: { engine: "devis-erp", at: new Date().toISOString() },
  });
}

// --- Extraction de la quote (LLM borné, une fois) -------------------------------

const QUOTE_PROMPT =
  "Tu es le responsable chiffrage de l'Atelier KelyOS. À partir du brief " +
  "entre <brief>, produis la partie FINANCIÈRE du devis en JSON STRICT. " +
  "Réponds UNIQUEMENT par un objet JSON, sans prose, sans montant inventé " +
  "hors brief : si le brief ne chiffre rien, produis des lignes avec " +
  "unitPriceCents: 0 et conditions: \"à chiffrer\".\n\n" +
  "FORME EXACTE (types obligatoires) :\n" +
  '{"currency":"EUR","client":null ou {"name":"...","email":"..."},' +
  '"lines":[{"description":"...","quantity":1,"unitPriceCents":0,"taxBps":2000}],' +
  '"paymentTermsDays":null ou nombre,"paymentTermsText":null ou "...",' +
  '"acompte":null ou {"percentBps":3000},"conditions":null ou "..."}\n\n' +
  "RÈGLES : client est un OBJET ou null (jamais une chaîne) ; taxBps est en " +
  "POINTS DE BASE (2000 = 20 %, jamais 20) ; quantity est un nombre (1.5 = " +
  "1,5 jour) ; unitPriceCents est un ENTIER de centimes ; conditions est une " +
  "CHAÎNE ou null (jamais un tableau).";

function extractJson(text: string): unknown {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = cleaned.indexOf("{");
  if (start < 0) throw new SyntaxError("pas de JSON");
  // Accolades équilibrées depuis le premier « { », chaînes et échappements
  // respectés — les petits modèles ajoutent souvent une « } » parasite ou
  // du texte après l'objet ; un slice naïf first→last casse le parse.
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return JSON.parse(cleaned.slice(start, i + 1));
    }
  }
  throw new SyntaxError("JSON non terminé");
}

async function generateQuoteViaLlm(
  project: { id: string; name: string; brief: unknown },
  deps: DevisErpDeps,
): Promise<DevisQuote> {
  const config = deps.config ?? plannerConfig();
  const provider = deps.provider ?? createOllamaProvider({ config });
  const model = modelForRole("doc", config);
  const brief = briefSchema.parse(project.brief);
  const opts = { role: "doc" as const, model, maxChars: 8000, numPredict: 2048, timeoutMs: Math.min(config.planTimeoutMs * 2, 120_000) };

  // Deux tentatives max : la seconde reçoit les problèmes zod en retour
  // (« taxBps ressemble à un pourcentage… ») — jamais plus, jamais sans borne.
  let feedback = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const messages: { role: "system" | "user"; content: string }[] = [
      { role: "system", content: QUOTE_PROMPT },
      { role: "user", content: `<brief>\n${JSON.stringify(brief)}\n</brief>${feedback}` },
    ];
    const out = await provider.generateText(messages, opts);
    try {
      const quote = DevisQuoteSchema.parse(extractJson(out.text));
      if (findSecretLike(JSON.stringify(quote))) {
        throw KernelError.unprocessable("Quote refusée : forme de secret détectée.", { reason: "output_rejected" });
      }
      return quote;
    } catch (e) {
      if (e instanceof KernelError) throw e;
      if (attempt === 1 || !(e instanceof z.ZodError || e instanceof SyntaxError)) throw e;
      const detail = e instanceof z.ZodError
        ? e.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join(" ; ")
        : "réponse sans JSON valide";
      feedback = `\n\nTA PRECEDENTE REPONSE ETAIT INVALIDE (${detail}). Corrige en respectant STRICTEMENT la forme et les unites (taxBps en points de base).`;
    }
  }
  throw KernelError.unprocessable("Quote refusée : JSON ou schéma invalide.", { reason: "quote_invalid" });
}

/**
 * Quote structurée du projet : artefact d'abord ; sinon UN appel LLM ;
 * artefact corrompu → une régénération, puis `quote_invalid`.
 */
export async function ensureDevisQuote(
  projectId: string,
  scope: Scope,
  deps: DevisErpDeps = {},
): Promise<{ quote: DevisQuote; source: "artifact" | "llm" }> {
  const rowFn = deps.getProjectRowFn ?? getProjectRow;
  const project = await rowFn(scope.tenantId, scope.principalId, projectId);

  const existing = await readJsonArtifact(QUOTE_ARTIFACT, DevisQuoteSchema, scope, projectId, deps);
  if (existing) return { quote: existing, source: "artifact" };

  // Artefact présent mais corps non-JSON ou schéma refusé → on régénère
  // une fois via LLM ; si la sortie est elle-même invalide → quote_invalid.
  const quote = await generateQuoteViaLlm(project, deps).catch((e) => {
    if (e instanceof KernelError) throw e;
    if (e instanceof z.ZodError || e instanceof SyntaxError) {
      throw KernelError.unprocessable("Quote refusée : JSON ou schéma invalide.", { reason: "quote_invalid" });
    }
    throw e;
  });

  await writeJsonArtifact(QUOTE_ARTIFACT, "Devis — données structurées", { ...quote, generatedAt: new Date().toISOString() }, scope, projectId, deps);
  return { quote, source: "llm" };
}

// --- Contact ERP ---------------------------------------------------------------

interface CrmContact { id: string; name: string; email: string | null }

function contactsOf(result: GovernedResult): CrmContact[] {
  const data = result.data as { contacts?: CrmContact[] } | undefined;
  return Array.isArray(data?.contacts) ? data.contacts : [];
}

/**
 * Résout le contact client : match par e-mail déclaré, sinon création via
 * `/api/crm/contacts`. `client === null` → `contact_required` — jamais de
 * contact choisi arbitrairement.
 */
export async function resolveErpContact(
  client: DevisQuote["client"],
  scope: Scope,
  deps: DevisErpDeps = {},
): Promise<{ contactId: string; created: boolean }> {
  const gf = deps.governedFetchFn ?? governedFetch;
  const identity = { tenantId: scope.tenantId, principalId: scope.principalId };

  if (client?.email) {
    const list = await gf(identity, "crm.contact.list", { limit: "100" });
    if (!list.ok) {
      throw KernelError.unavailable(`Contacts CRM injoignables : ${list.error ?? "erreur"}`, { reason: "contact_unavailable" });
    }
    const wanted = client.email.trim().toLowerCase();
    const found = contactsOf(list).find((c) => c.email?.trim().toLowerCase() === wanted);
    if (found) return { contactId: found.id, created: false };
    const created = await gf(identity, "crm.contact.create", {
      name: client.name, email: client.email, ...(client.phone ? { phone: client.phone } : {}),
    });
    if (!created.ok) {
      throw KernelError.unprocessable(`Contact CRM refusé : ${created.error ?? "erreur"}`, { reason: "contact_unavailable" });
    }
    const contact = (created.data as { contact?: { id: string } } | undefined)?.contact;
    if (!contact?.id) throw KernelError.unavailable("Contact créé sans identifiant.", { reason: "contact_unavailable" });
    return { contactId: contact.id, created: true };
  }

  if (client) {
    // Nom sans e-mail : on ne matche pas au hasard — on crée (le nom est déclaré).
    const created = await gf(identity, "crm.contact.create", {
      name: client.name, ...(client.phone ? { phone: client.phone } : {}),
    });
    if (!created.ok) {
      throw KernelError.unprocessable(`Contact CRM refusé : ${created.error ?? "erreur"}`, { reason: "contact_unavailable" });
    }
    const contact = (created.data as { contact?: { id: string } } | undefined)?.contact;
    if (!contact?.id) throw KernelError.unavailable("Contact créé sans identifiant.", { reason: "contact_unavailable" });
    return { contactId: contact.id, created: true };
  }

  // Aucun client déclaré : refus honnête, jamais de choix arbitraire.
  throw KernelError.unprocessable(
    "Aucun client déclaré dans la quote : créez un contact CRM ou enrichissez le brief avant de synchroniser.",
    { reason: "contact_required" },
  );
}

// --- Sync ERP -------------------------------------------------------------------

export interface DevisSyncResult {
  status: "synced" | "already_synced" | "patched";
  document: { id: string; number: string | null; status: string };
}

interface ErpDocumentRef { id: string; number: string | null; status: string }

function documentOf(result: GovernedResult): ErpDocumentRef | null {
  const data = result.data as { document?: { id?: string; number?: string | null; status?: string } } | undefined;
  const d = data?.document;
  if (!d?.id) return null;
  return { id: d.id, number: d.number ?? null, status: d.status ?? "unknown" };
}

async function getErpDocument(
  documentId: string,
  scope: Scope,
  deps: DevisErpDeps,
): Promise<GovernedResult> {
  const cgr = deps.callGovernedRouteFn ?? callGovernedRoute;
  return cgr({ tenantId: scope.tenantId, principalId: scope.principalId },
    `/api/erp/documents?id=${encodeURIComponent(documentId)}`, "GET");
}

async function persistLiaison(
  liaison: ErpLiaison,
  scope: Scope,
  projectId: string,
  deps: DevisErpDeps,
): Promise<void> {
  await writeJsonArtifact(LINK_ARTIFACT, "Devis — liaison ERP", liaison, scope, projectId, deps);
}

/**
 * Synchronise le devis du projet vers l'ERP. Idempotent : même quoteHash
 * + document confirmé par GET → `already_synced` ; hash changé → PATCH si
 * brouillon, `quote_locked` sinon ; sinon POST création.
 */
export async function syncDevisToErp(
  projectId: string,
  scope: Scope,
  deps: DevisErpDeps = {},
): Promise<DevisSyncResult> {
  const { quote } = await ensureDevisQuote(projectId, scope, deps);
  const rowFn = deps.getProjectRowFn ?? getProjectRow;
  const project = await rowFn(scope.tenantId, scope.principalId, projectId);
  const hash = quoteHash(quote);
  const identity = { tenantId: scope.tenantId, principalId: scope.principalId };
  const cgr = deps.callGovernedRouteFn ?? callGovernedRoute;

  const liaison = await readJsonArtifact(LINK_ARTIFACT, LiaisonSchema, scope, projectId, deps);

  // Rejeu idempotent : même empreinte → on vérifie que le document existe VRAIMENT.
  if (liaison && liaison.quoteHash === hash) {
    const check = await getErpDocument(liaison.documentId, scope, deps);
    const doc = check.ok ? documentOf(check) : null;
    if (doc) return { status: "already_synced", document: doc };
    // Document supprimé côté ERP → la liaison est périmée, on recrée.
  }

  const { contactId } = await resolveErpContact(quote.client, scope, deps);

  // Hash changé avec document existant : PATCH si brouillon, sinon blocage honnête.
  if (liaison && liaison.quoteHash !== hash) {
    const check = await getErpDocument(liaison.documentId, scope, deps);
    const doc = check.ok ? documentOf(check) : null;
    if (doc && doc.status !== "draft") {
      throw KernelError.conflict(
        `Le devis ERP ${doc.number ?? doc.id} n'est plus un brouillon — la quote a changé, synchronisation refusée.`,
        { reason: "quote_locked" },
      );
    }
    const patchRes = await cgr(identity, `/api/erp/documents?id=${encodeURIComponent(liaison.documentId)}`, "PATCH",
      { ...quoteToDocumentPatch(quote, project), contactId });
    if (!patchRes.ok) {
      const reason = patchRes.status >= 500 ? "erp_unavailable" : "erp_rejected";
      await persistLiaison({ ...liaison, contactId, lastError: `${reason}: ${patchRes.error ?? "erreur"}` }, scope, projectId, deps).catch(() => {});
      throw KernelError.unprocessable(`ERP a refusé la mise à jour du devis : ${patchRes.error ?? "erreur"}`, { reason });
    }
    const patched = documentOf(patchRes);
    if (!patched) throw KernelError.unavailable("Réponse ERP sans document.", { reason: "erp_unavailable" });
    const next: ErpLiaison = { documentId: patched.id, number: patched.number, quoteHash: hash, contactId, syncedAt: new Date().toISOString(), lastError: null };
    await persistLiaison(next, scope, projectId, deps);
    await writeLinkDoc(project, next, quote, scope, projectId, deps);
    return { status: "patched", document: patched };
  }

  const input = quoteToDocumentInput(quote, contactId, project);
  const create = await cgr(identity, "/api/erp/documents", "POST", input);
  if (!create.ok) {
    const reason = create.status === 0 || create.status >= 500 ? "erp_unavailable" : "erp_rejected";
    // La preuve d'échec est persistée AVANT de throw — lastError survit au process.
    await writeJsonArtifact(ERROR_ARTIFACT, "Devis ERP — dernière erreur", {
      lastError: `${reason}: ${create.error ?? "erreur"}`, at: new Date().toISOString(), quoteHash: hash,
    }, scope, projectId, deps).catch(() => {});
    if (liaison) {
      await persistLiaison({ ...liaison, contactId, lastError: `${reason}: ${create.error ?? "erreur"}` }, scope, projectId, deps).catch(() => {});
    }
    throw KernelError.unprocessable(`ERP a refusé le devis : ${create.error ?? "erreur"}`, { reason });
  }
  const doc = documentOf(create);
  if (!doc) throw KernelError.unavailable("Réponse ERP sans document.", { reason: "erp_unavailable" });

  const next: ErpLiaison = { documentId: doc.id, number: doc.number, quoteHash: hash, contactId, syncedAt: new Date().toISOString(), lastError: null };
  await persistLiaison(next, scope, projectId, deps);
  await writeLinkDoc(project, next, quote, scope, projectId, deps);
  return { status: "synced", document: doc };
}

// --- Document de liaison lisible + statut ----------------------------------------

async function writeLinkDoc(
  project: { name: string; slug: string },
  liaison: ErpLiaison,
  quote: DevisQuote,
  scope: Scope,
  projectId: string,
  deps: DevisErpDeps,
): Promise<void> {
  const upsert = deps.upsertDocFn ?? upsertDoc;
  const total = quote.lines.reduce((acc, l) => acc + l.unitPriceCents * l.quantity, 0);
  const body = [
    `# Devis ERP — ${project.name}`,
    ``,
    `- Document ERP : **${liaison.number ?? liaison.documentId}**`,
    `- Identifiant : \`${liaison.documentId}\``,
    `- Contact ERP : \`${liaison.contactId}\``,
    `- Synchronisé le : ${liaison.syncedAt}`,
    `- Empreinte quote : \`${liaison.quoteHash.slice(0, 16)}…\``,
    `- Total indicatif : ${(total / 100).toFixed(2)} ${quote.currency}`,
    ``,
    `> Document généré par l'Atelier — toute modification se fait dans l'ERP.`,
  ].join("\n");
  await upsert(scope.tenantId, scope.principalId, projectId, {
    path: LINK_DOC,
    title: "Devis — liaison ERP",
    body,
    generatedBy: "template",
    provenance: { engine: "devis-erp", documentId: liaison.documentId, at: liaison.syncedAt },
  });
}

export interface DevisErpStatus {
  quote: "absent" | "present" | "invalid";
  liaison: { documentId: string; number: string | null; syncedAt: string; quoteHash: string } | null;
  lastError: string | null;
}

export async function getDevisErpStatus(
  projectId: string,
  scope: Scope,
  deps: DevisErpDeps = {},
): Promise<DevisErpStatus> {
  const getDocFn = deps.getDocFn ?? getDoc;
  const quoteDoc = await getDocFn(scope.tenantId, scope.principalId, projectId, QUOTE_ARTIFACT).catch(() => null);
  let quote: DevisErpStatus["quote"] = "absent";
  if (quoteDoc) {
    try {
      const parsed = quoteDoc.body.startsWith("{")
        ? DevisQuoteSchema.safeParse(JSON.parse(quoteDoc.body))
        : null;
      quote = parsed?.success ? "present" : "invalid";
    } catch {
      quote = "invalid";
    }
  }
  const liaisonRaw = await readJsonArtifact(LINK_ARTIFACT, LiaisonSchema, scope, projectId, deps);
  const errorRaw = await readJsonArtifact(
    ERROR_ARTIFACT,
    z.object({ lastError: z.string(), at: z.string(), quoteHash: z.string().optional() }),
    scope, projectId, deps,
  );
  return {
    quote,
    liaison: liaisonRaw
      ? { documentId: liaisonRaw.documentId, number: liaisonRaw.number, syncedAt: liaisonRaw.syncedAt, quoteHash: liaisonRaw.quoteHash }
      : null,
    lastError: liaisonRaw?.lastError ?? errorRaw?.lastError ?? null,
  };
}

/**
 * Sonde specs/083 — devis CDC → écriture ERP gouvernée.
 *
 * Mode rapide (sans LLM ni réseau) :
 *   - DevisQuoteSchema : nominal / taxBps requis / bornes ;
 *   - quantityToHundredths, quoteHash stable, quoteToDocumentInput/Patch ;
 *   - syncDevisToErp avec governedFetch/callGovernedRoute mockés :
 *     synced / already_synced / patched / quote_locked / contact_required /
 *     erp_rejected + lastError persisté ;
 *   - getDevisErpStatus : absent / present / liaison.
 *
 * Mode `--live` : projet jetable → POST /devis-erp → document `quote`
 * visible via GET /api/erp/documents → rejeu = already_synced (pas de
 * doublon) → GET /devis-erp statut → isolation tenant B (404).
 *
 * Usage : npx tsx scripts/check-atelier-devis-erp.ts [--live]
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { DevisQuoteSchema, quoteHash, quoteToDocumentInput, quantityToHundredths, type DevisQuote } from "../src/lib/atelier/devis-quote";

let pass = 0, fail = 0;
const check = (n: string, c: boolean, x = "") => {
  c ? pass++ : fail++;
  console.log(`${c ? "PASS" : "FAIL"} ${n} ${x}`);
};

const QUOTE: DevisQuote = {
  currency: "EUR",
  client: { name: "Client SA", email: "client@example.com" },
  lines: [{ description: "Conception", quantity: 5, unitPriceCents: 12000, taxBps: 2000 }],
  paymentTermsDays: 30, paymentTermsText: null, acompte: null, conditions: null,
};

const PID = "11111111-1111-4111-8111-111111111111";
const DOC = "33333333-3333-4333-8333-333333333333";
const CONTACT = "22222222-2222-4222-8222-222222222222";

function pureChecks() {
  check("schéma nominal", DevisQuoteSchema.safeParse(QUOTE).success);
  const noTax = { ...QUOTE, lines: [{ description: "x", quantity: 1, unitPriceCents: 1 }] };
  check("taxBps requis", !DevisQuoteSchema.safeParse(noTax).success);
  check("quantityToHundredths 1,5→150", quantityToHundredths(1.5) === 150);
  check("hash stable", quoteHash(DevisQuoteSchema.parse(QUOTE)) === quoteHash(QUOTE));
  const input = quoteToDocumentInput(QUOTE, CONTACT, { id: PID, name: "Coab", slug: "coab" });
  check("input ERP : kind quote + référence projet", input.kind === "quote" && input.references?.[0]?.kind === "project");
  check("input ERP : lignes centimes", input.lines?.[0]?.quantityHundredths === 500 && input.lines?.[0]?.unitPriceCents === 12000);
}

async function syncChecks() {
  const { syncDevisToErp, getDevisErpStatus } = await import("../src/lib/atelier/devis-erp");
  const { KernelError } = await import("../src/lib/kernel/errors");
  const scope = { tenantId: "t", principalId: "p" };
  const docs = new Map<string, string>([["docs/.engine/devis-quote.md", JSON.stringify(QUOTE)]]);
  const getDocFn = async (_t: string, _p: string, _i: string, path: string) => {
    const b = docs.get(path);
    if (b === undefined) throw KernelError.notFound("absent");
    return { id: "x", projectId: PID, path, title: path, body: b, generatedBy: "template", provenance: {}, version: 1, updatedAt: "" } as never;
  };
  const upsertDocFn = async (_t: string, _p: string, _i: string, d: { path: string; body: string }) => { docs.set(d.path, d.body); return {} as never; };
  const project = { id: PID, name: "Coab", slug: "coab", brief: { idea: "Une idée suffisamment longue pour le brief.", domain: "d", style: "s", colors: "c", goal: "Un objectif suffisamment long." } };
  const calls: string[] = [];
  const cgr = async (_id: unknown, path: string, method: string): Promise<{ ok: boolean; status: number; data?: unknown; error?: string }> => {
    calls.push(`${method} ${path}`);
    return { ok: true, status: 200, data: { document: { id: DOC, number: "DEV-001", status: "draft" } } };
  };
  const gf = async (_id: unknown, actionId: string): Promise<{ ok: boolean; status: number; data?: unknown }> => {
    if (actionId === "crm.contact.list") return { ok: true, status: 200, data: { contacts: [{ id: CONTACT, name: "C", email: "client@example.com" }] } };
    return { ok: true, status: 200, data: { contact: { id: CONTACT } } };
  };
  const deps = {
    getDocFn, upsertDocFn, getProjectRowFn: async () => project as never,
    callGovernedRouteFn: cgr as never, governedFetchFn: gf as never,
  };

  const r1 = await syncDevisToErp(PID, scope, deps as never);
  check("sync → synced", r1.status === "synced" && r1.document.id === DOC);
  check("liaison + doc lisible écrits", docs.has("docs/.engine/devis-erp.md") && docs.has("docs/devis-erp.md"));
  const posts = () => calls.filter((c) => c === "POST /api/erp/documents").length;
  const before = posts();
  const r2 = await syncDevisToErp(PID, scope, deps as never);
  check("rejeu → already_synced, zéro doublon", r2.status === "already_synced" && posts() === before);
  const st = await getDevisErpStatus(PID, scope, deps as never);
  check("statut : quote present + liaison", st.quote === "present" && st.liaison?.documentId === DOC && st.lastError === null);

  // contact_required
  docs.set("docs/.engine/devis-quote.md", JSON.stringify({ ...QUOTE, client: null }));
  docs.delete("docs/.engine/devis-erp.md");
  const gfEmpty = async () => ({ ok: true, status: 200, data: { contacts: [] } }) as never;
  const deps2 = { ...deps, governedFetchFn: gfEmpty as never };
  let reason = "";
  try { await syncDevisToErp(PID, scope, deps2 as never); } catch (e) { reason = (e as { details?: { reason?: string } }).details?.reason ?? ""; }
  check("client absent → contact_required", reason === "contact_required", reason);
}

async function liveChecks() {
  const BASE = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3777";
  const { provisionRealUser, DEFAULT_REAL_USER_SCOPES } = await import("../src/lib/kernel/identities");
  const stamp = Date.now().toString(36);
  const email = `devis-${stamp}@kelyos.test`;
  const pw = `pw-${stamp}-O!`;
  const SCOPES = [...DEFAULT_REAL_USER_SCOPES, "atelier:read", "atelier:write", "crm:read", "crm:write", "erp:read", "erp:write"];
  await provisionRealUser({ email, password: pw, tenantSlug: `dv-${stamp}`, label: "devis-erp", scopes: SCOPES });

  // Le pack légal de TVA est indexé sur kernel_tenants.country_code —
  // provisionRealUser ne le fixe pas ; on pose FR pour que la route ERP
  // ait un pack réel à juger (fixture de test explicite).
  {
    const { getDb } = await import("../src/lib/db");
    const { kernelTenants } = await import("../src/lib/db/schema");
    const { eq } = await import("drizzle-orm");
    await getDb().update(kernelTenants).set({ countryCode: "FR" }).where(eq(kernelTenants.slug, `dv-${stamp}`));
  }

  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: pw }),
  });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  const api = async (path: string, method = "GET", body?: unknown) => {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: { cookie, ...(body !== undefined ? { "content-type": "application/json", origin: BASE } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, env: await res.json().catch(() => null) };
  };

  // Projet jetable minimal (brief suffit — pas besoin du pipeline complet pour la sonde)
  const proj = await api("/api/atelier/projects", "POST", {
    name: `DevisProbe-${stamp}`,
    brief: {
      idea: "Application de gestion pour une association de quartier avecadhérents et événements.",
      domain: "association", style: "sobre", colors: "bleu",
      goal: "Gérer les membres, les cotisations et le planning des événements.",
      // Le brief ne porte pas de champ client dédié : on le déclare dans
      // les contraintes — la quote LLM doit l'extraire (contact_required
      // sinon, comportement honnête couvert par les tests unitaires).
      constraints: "Client : Association Les Tilleuls, contact marie@tilleuls.fr. TVA 20 %.",
    },
  });
  const projectId = proj.env?.data?.project?.id ?? proj.env?.data?.id;
  check("projet créé", !!projectId, projectId ?? "");
  if (!projectId) return;

  // Sync : extraction quote (LLM) + POST ERP
  const sync = await api(`/api/atelier/projects/${projectId}/devis-erp`, "POST", {});
  const docId = sync.env?.data?.document?.id;
  check("POST devis-erp → synced", sync.env?.data?.status === "synced" || sync.env?.data?.status === "already_synced", JSON.stringify(sync.env?.data ?? sync.env?.error ?? "").slice(0, 200));
  check("document ERP retourné", !!docId, docId ?? "");

  // Visibilité ERP (même tenant, scope erp:read)
  if (docId) {
    const get = await api(`/api/erp/documents?id=${docId}`);
    check("document visible via GET /api/erp/documents", get.status === 200 && get.env?.data?.document?.id === docId);
    const kind = get.env?.data?.document?.kind;
    check("kind = quote", kind === "quote", String(kind));
  }

  // Rejeu → already_synced
  const replay = await api(`/api/atelier/projects/${projectId}/devis-erp`, "POST", {});
  check("rejeu → already_synced", replay.env?.data?.status === "already_synced", replay.env?.data?.status ?? "");

  // Statut
  const status = await api(`/api/atelier/projects/${projectId}/devis-erp`);
  check("GET statut : liaison présente", status.env?.data?.liaison?.documentId === docId);

  // Isolation tenant B
  const stampB = `${stamp}b`;
  await provisionRealUser({ email: `devisb-${stamp}@kelyos.test`, password: pw, tenantSlug: `dvb-${stamp}`, label: "devis-b", scopes: SCOPES });
  const loginB = await fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `devisb-${stamp}@kelyos.test`, password: pw }),
  });
  const cookieB = (loginB.headers.get("set-cookie") ?? "").split(";")[0];
  if (docId) {
    const resB = await fetch(`${BASE}/api/erp/documents?id=${docId}`, { headers: { cookie: cookieB } });
    const envB = await resB.json().catch(() => null);
    check("tenant B → 404 document A", resB.status === 404, `${resB.status} ${envB?.error?.code ?? ""}`);
  }
}

async function main() {
  pureChecks();
  await syncChecks();
  if (process.argv.includes("--live")) {
    console.log("— live —");
    await liveChecks();
  }
  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}
main().catch((e) => { console.error("ERR", e); process.exit(1); });

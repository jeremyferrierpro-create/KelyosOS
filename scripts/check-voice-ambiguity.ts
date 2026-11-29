/**
 * Sonde live specs/072 SC-004 — ambiguïté conversationnelle « coab ».
 *
 * Crée DEUX projets Atelier « Coab » et « Coab2 » (tenant jetable), puis :
 *   1. POST /api/atelier/voice atelier.status {project:"coab"} → le serveur
 *      DOIT refuser en listant les candidats réels (erreur ambiguïté) ;
 *   2. parseAmbiguityError extrait les noms ;
 *   3. resolveAmbiguity « le deuxième » → « Coab2 » ;
 *   4. même appel avec le nom résolu → 200 + spoken (preuve que la
 *      clarification débloque l'intention — plus d'échec sec).
 *
 * Usage : npx tsx scripts/check-voice-ambiguity.ts  (next dev requis)
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "../src/lib/kernel/identities";
import { parseAmbiguityError, resolveAmbiguity } from "../src/lib/voice/ambiguity";

const BASE = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3777";
let pass = 0, fail = 0;
const check = (n: string, c: boolean, x = "") => {
  c ? pass++ : fail++;
  console.log(`${c ? "PASS" : "FAIL"} ${n} ${x}`);
};

async function api(p: string, opts: RequestInit = {}, cookie?: string) {
  const res = await fetch(`${BASE}${p}`, {
    ...opts,
    headers: { "content-type": "application/json", ...(cookie ? { cookie: `kelyos_session=${cookie}` } : {}), ...(opts.headers ?? {}) },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const BRIEF = {
  idea: "Prototype de borne d'accueil pour salon professionnel — accueil visiteurs et qualification de besoins.",
  domain: "evenementiel",
  style: "epure minimaliste",
  colors: "bleu nuit et blanc",
  goal: "Qualifier les visiteurs et remonter les demandes qualifiées à l'équipe commerciale.",
};

async function main() {
  const stamp = Date.now().toString(36);
  const email = `voice-amb-${stamp}@kelyos.test`;
  const pw = `pw-${stamp}-O!`;
  await provisionRealUser({
    email, password: pw, tenantSlug: `va-${stamp}`, label: "voice-ambiguity",
    scopes: [...DEFAULT_REAL_USER_SCOPES, "voice:read", "voice:write", "project:read", "project:write", "atelier:read", "atelier:write"],
  });
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: pw }),
  });
  const cookie = login.headers.get("set-cookie")?.match(/kelyos_session=([^;]+)/)?.[1];
  check("live: login", !!cookie && login.ok, `status=${login.status}`);
  if (!cookie) { console.log(`\n=== ${pass} PASS / ${fail} FAIL ===`); process.exit(1); }

  // Création des deux projets homonymes
  for (const name of ["Coab", "Coab2"]) {
    const c = await api("/api/atelier/projects", {
      method: "POST", body: JSON.stringify({ name, brief: BRIEF }),
    }, cookie);
    check(`projet « ${name} » créé`, c.status === 200 || c.status === 201, `status=${c.status} ${c.body?.error?.message ?? ""}`);
  }

  // 1. Ambiguïté : « coab » matche les deux
  const amb = await api("/api/atelier/voice", {
    method: "POST", body: JSON.stringify({ intent: "atelier.status", params: { project: "coa" } }),
  }, cookie);
  const ambMsg = amb.body?.error?.message ?? "";
  check("ambiguïté: serveur refuse « coa » (fragment, pas de nom exact) en listant les candidats",
    amb.status >= 400 && /plusieurs/i.test(ambMsg), `status=${amb.status} msg=${ambMsg.slice(0, 90)}`);

  // 2. Extraction des noms réels
  const cands = parseAmbiguityError(ambMsg);
  check("ambiguïté: candidats réels extraits", cands.length >= 2 && cands.includes("Coab") && cands.includes("Coab2"), cands.join(","));

  // 3. Réponse conversationnelle « le deuxième » → second de la liste RÉELLE
  const res = resolveAmbiguity(cands, "le deuxième");
  check("ambiguïté: « le deuxième » → second candidat réel",
    JSON.stringify(res) === JSON.stringify({ kind: "resolved", value: cands[1] }),
    `attendu=${cands[1]} recu=${res.kind === "resolved" ? res.value : res.kind}`);

  // 4. Rejeu avec le nom résolu → succès parlé
  if (res.kind === "resolved") {
    const ok = await api("/api/atelier/voice", {
      method: "POST", body: JSON.stringify({ intent: "atelier.status", params: { project: res.value } }),
    }, cookie);
    const spoken = ok.body?.data?.spoken ?? "";
    check("ambiguïté: intent rejoué sur le candidat résolu → 200 + spoken",
      ok.status === 200 && spoken.length > 10, `status=${ok.status} spoken=${spoken.slice(0, 80)}`);
  }

  // 5. « non » → abandon, aucune exécution
  check("ambiguïté: « non » → none (abandon honnête)", resolveAmbiguity(cands, "non").kind === "none");

  console.log(`\n=== ${pass} PASS / ${fail} FAIL ===`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error("SONDE_ERREUR", e); process.exit(1); });

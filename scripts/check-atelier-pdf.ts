/**
 * specs/069 T042 — PREUVE LIVE SC-003 : markdown → PDF KelyOS.
 *
 * Contre le serveur réel (:3777), Neon et Ollama :
 *
 *   provision → login → POST /projects → step specify (CDC LLM)
 *   → GET /pdf?path=docs/cdc.md  → fichier PDF réel sur disque
 *   → extraction texte/images via PyMuPDF (fitz) :
 *       · en-tête projet + titre doc + version
 *       · logo KelyOS embarqué (image XObject présente)
 *       · mentions légales fixes en pied de page
 *       · charte du brief (style + couleurs) dans le corps
 *   → cache : 2e appel = même octets (version inchangée)
 *   → isolation : PDF d'un doc d'un AUTRE tenant → 404
 *   → doc inexistant / chemin hostile → 4xx
 *
 * Usage : npx tsx scripts/check-atelier-pdf.ts
 * BASE surchargeable : CHECK_BASE (défaut http://127.0.0.1:3777).
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { provisionRealUser } from "../src/lib/kernel/identities";

const BASE = process.env.CHECK_BASE ?? "http://127.0.0.1:3777";
const PASSWORD = "check-069";
const SCOPES = ["atelier:read", "atelier:write"];

let pass = 0;
let fail = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, measured = "") {
  if (cond) { pass += 1; console.log(`PASS ${name} ${measured}`); }
  else { fail += 1; failures.push(name); console.log(`FAIL ${name} ${measured}`); }
}

async function api(path: string, opts: RequestInit = {}, cookie?: string) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie: `kelyos_session=${cookie}` } : {}),
      ...(opts.headers ?? {}),
    },
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: res.status, body, headers: res.headers };
}

async function login(email: string): Promise<string> {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const token = (res.headers.get("set-cookie") ?? "").match(/kelyos_session=([^;]+)/)?.[1] ?? "";
  if (!token) throw new Error(`login impossible (status ${res.status})`);
  return token;
}

const BRIEF = {
  idea: "Site vitrine pour un salon de coiffure en centre-ville, avec présentation des prestations et prise de rendez-vous en ligne.",
  domain: "Coiffure",
  style: "Épuré et chaleureux",
  colors: "Noir profond, or, blanc cassé",
  goal: "Convertir les visiteurs en rendez-vous confirmés en moins de trois clics.",
  constraints: "Mobile-first, pas de compte client, pas de paiement en ligne.",
};

/** Extrait texte + images via PyMuPDF. Retourne null si indisponible. */
function pdfInspect(pdfPath: string): { text: string; images: number; pages: number } | null {
  const code = [
    "import pymupdf, json, sys",
    "d = pymupdf.open(sys.argv[1])",
    "pages = []",
    "imgs = 0",
    "for p in d:",
    "    pages.append(p.get_text())",
    "    imgs += len(p.get_images(full=True))",
    "print(json.dumps({'text': '\\n'.join(pages), 'images': imgs, 'pages': d.page_count}))",
  ].join("\n");
  const r = spawnSync("python", ["-c", code, pdfPath], { encoding: "utf8", timeout: 60000 });
  if (r.status !== 0) {
    console.log(`[PDF] inspection python impossible : ${(r.stderr || "").slice(0, 200)}`);
    return null;
  }
  try {
    return JSON.parse(r.stdout.trim().split("\n").pop() ?? "null");
  } catch {
    return null;
  }
}

async function fetchPdf(path: string, cookie: string): Promise<{ status: number; buf: Buffer; type: string }> {
  const res = await fetch(`${BASE}${path}`, { headers: { cookie: `kelyos_session=${cookie}` } });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, buf, type: res.headers.get("content-type") ?? "" };
}

async function main() {
  const stamp = Date.now().toString(36);
  const email = `atelier-pdf-${stamp}@kelyos.test`;
  await provisionRealUser({
    email, password: PASSWORD, tenantSlug: `atelier-pdf-${stamp}`,
    label: "Check 069 pdf", scopes: SCOPES,
  });
  const cookie = await login(email);
  const otherEmail = `atelier-pdf-other-${stamp}@kelyos.test`;
  await provisionRealUser({
    email: otherEmail, password: PASSWORD,
    tenantSlug: `atelier-pdf-other-${stamp}`, label: "Check 069 pdf bis", scopes: SCOPES,
  });
  const otherCookie = await login(otherEmail);
  console.log(`[CHECK] user=${email}`);

  const created = await api("/api/atelier/projects", {
    method: "POST",
    body: JSON.stringify({ name: `PDF ${stamp}`, brief: BRIEF }),
  }, cookie);
  const projectId = (created.body as { data?: { project?: { id?: string } } })?.data?.project?.id ?? "";
  check("POST /projects → 200", created.status === 200 && !!projectId, `status=${created.status}`);

  // CDC via specify (LLM réel).
  const spec = await api(`/api/atelier/projects/${projectId}/steps/specify/run`, { method: "POST", body: "{}" }, cookie);
  const specState = (spec.body as { data?: { step?: { state?: string } } })?.data?.step?.state;
  check("step specify → done", spec.status === 200 && specState === "done", `state=${specState}`);

  // ── PDF du CDC ───────────────────────────────────────────────────────
  const pdfPath = `/api/atelier/projects/${projectId}/pdf?path=${encodeURIComponent("docs/cdc.md")}`;
  const pdf = await fetchPdf(pdfPath, cookie);
  check("GET /pdf → 200 application/pdf", pdf.status === 200 && pdf.type.includes("application/pdf"), `status=${pdf.status} type=${pdf.type}`);
  check("PDF non vide + en-tête/queue valides", pdf.buf.length > 5000 && pdf.buf.slice(0, 5).toString() === "%PDF-" && pdf.buf.slice(-16).toString().includes("%%EOF"), `bytes=${pdf.buf.length}`);

  const out = join(tmpdir(), `atelier-cdc-${stamp}.pdf`);
  writeFileSync(out, pdf.buf);
  console.log(`[PDF] écrit : ${out}`);

  const again = await fetchPdf(pdfPath, cookie);
  check("cache : 2e appel = mêmes octets", again.buf.equals(pdf.buf), `bytes=${again.buf.length}`);

  const info = pdfInspect(out);
  check("inspection PDF possible (PyMuPDF)", info !== null);
  if (info) {
    check("PDF ≥ 1 page", info.pages >= 1, `pages=${info.pages}`);
    check("logo KelyOS embarqué (image dans le PDF)", info.images >= 1, `images=${info.images}`);
    const t = info.text;
    check("en-tête projet présent", t.includes(`PDF ${stamp}`), "");
    check("titre doc + mentions légales en pied", /Cahier des charges|CDC/i.test(t) && /KelyOS/i.test(t) && /généré par l.Atelier|mentions/i.test(t), "");
    check("charte du brief : style + couleurs", t.includes("Épuré") && t.includes("Noir"), "");
  }

  // ── Gardes ───────────────────────────────────────────────────────────
  const other = await fetchPdf(`/api/atelier/projects/${projectId}/pdf?path=${encodeURIComponent("docs/cdc.md")}`, otherCookie);
  check("PDF cross-tenant → 404", other.status === 404, `status=${other.status}`);

  const missing = await fetchPdf(`/api/atelier/projects/${projectId}/pdf?path=${encodeURIComponent("docs/inexistant.md")}`, cookie);
  check("doc absent → 404", missing.status === 404, `status=${missing.status}`);

  const hostile = await fetchPdf(`/api/atelier/projects/${projectId}/pdf?path=${encodeURIComponent("../secrets.md")}`, cookie);
  check("chemin hostile → 4xx", hostile.status >= 400 && hostile.status < 500, `status=${hostile.status}`);

  const noAuth = await fetchPdf(pdfPath, "");
  check("sans session → 401", noAuth.status === 401, `status=${noAuth.status}`);

  console.log(`\n=== SC-003 PDF : ${pass} PASS / ${fail} FAIL ===`);
  if (failures.length) console.log("Échecs :", failures.join(" | "));
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error("[CHECK] erreur fatale :", e); process.exit(1); });

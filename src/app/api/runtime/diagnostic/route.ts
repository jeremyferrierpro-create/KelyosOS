/**
 * KelyOS — Moteur d'intégrité système (côté serveur). LOT UX-STARTUP.
 *
 * GET /api/runtime/diagnostic  → flux NDJSON (une ligne par vérification réelle)
 *
 * Publie un BALAYAGE RÉEL du runtime : santé noyau, configuration d'auth,
 * connexion Neon (SELECT 1 mesuré), présence du schéma (comptage réel des
 * tables attendues), migrations appliquées, catalogue des moteurs (résolution
 * d'exécution), inventaire des skills, intégrité croisée du catalogue,
 * référentiel DWWM, version. Chaque résultat est émis dès son obtention.
 *
 * SÉCURITÉ (règle absolue) : l'endpoint est public mais n'expose AUCUN secret,
 * AUCUNE chaîne de connexion, AUCUN chemin interne, AUCUNE valeur d'environnement,
 * AUCUN message d'erreur brut. Uniquement des faits assainis : booléens, compteurs,
 * durées. Les erreurs sont réduites à un statut + un libellé générique.
 *
 * Lecture seule. Aucune écriture, aucune migration, aucun processus.
 */
import fs from "node:fs";
import path from "node:path";
import { neon } from "@neondatabase/serverless";
import { isDatabaseConfigured } from "@/lib/db";
import { isAuthConfigured, demoEnabled } from "@/lib/kernel/config";
import { ENGINES } from "@/lib/catalogue/engines";
import { SKILLS } from "@/lib/catalogue/skills";
import { validateCatalogue } from "@/lib/catalogue/validate";
import { sweepEngines, summarizeSweep } from "@/lib/boot/engine-health";
import { collectSystemDiagnostics, collectServiceDiagnostics } from "@/lib/boot/system-probe";
import { buildDefaultRegistry } from "@/lib/kernel/tools";
import type { Diagnostic, DiagnosticFrame } from "@/lib/boot/diagnostic";

export const dynamic = "force-dynamic";

/**
 * Tables que le schéma KelyOS est censé contenir (source : db/schema.ts + migrations).
 *
 * Feature 014 — liste RECALÉE sur la base réelle (information_schema, 2026-10-28). Deux
 * noms faux y figuraient : `kernel_mission_steps` alors que la table est
 * `kernel_orchestrated_mission_steps` (d'où l'alerte « 14/15 » permanente), et rien ne
 * vérifiait `kernel_mission_approvals`, `rag_chunks` ni `kernel_projects`.
 */
const EXPECTED_TABLES = [
  "projects", "missions", "artifacts", "agent_logs", "settings",
  "dwwm_modules", "dwwm_chunks", "rag_chunks",
  "kernel_tenants", "kernel_principals", "kernel_sessions", "kernel_identities",
  "kernel_credentials", "kernel_missions", "kernel_orchestrated_missions",
  "kernel_mission_events", "kernel_orchestrated_mission_steps", "kernel_mission_approvals",
  "kernel_projects",
];

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

function dbUrl(): string | null {
  const url = process.env.DATABASE_URL;
  return url && url.startsWith("postgres") ? url : null;
}

/**
 * Exécute le balayage et pousse chaque Diagnostic dès qu'il est prêt.
 * Les vérifications liées à la base réutilisent une seule sonde de connexion.
 */
async function* scan(): AsyncGenerator<Diagnostic> {
  // 1. runtime — le noyau répond (le fait même d'être ici en est la preuve).
  yield { id: "runtime", label: "Noyau KelyOS", category: "infra", status: "ok", value: "kelyos-kernel", detail: "Noyau vif", blocking: true, ms: 0 };

  // 1b. POST MATÉRIEL — OS, CPU, RAM, VRAM mesurés sur la machine réelle.
  for (const d of await collectSystemDiagnostics()) yield d;

  // 2. auth — configuration du secret de session (booléen, jamais la valeur).
  const authOk = isAuthConfigured();
  yield { id: "auth", label: "Authentification", category: "infra", status: authOk ? "ok" : "warn", detail: authOk ? "Secret de session configuré" : "Secret absent (sessions réelles inactives)", blocking: false };

  // 3. demo — chemin de démonstration borné, explicitement activé ou non.
  const demo = demoEnabled();
  yield { id: "demo", label: "Session démo", category: "infra", status: demo ? "ok" : "unavailable", detail: demo ? "Activée (hors production)" : "Désactivée", blocking: false };

  // 4. database — SELECT 1 réellement mesuré.
  let dbAlive = false;
  if (!isDatabaseConfigured() || !dbUrl()) {
    yield { id: "database", label: "Base de données", category: "data", status: "unavailable", detail: "Mode hors-ligne (cache navigateur)", blocking: false };
  } else {
    const t0 = performance.now();
    try {
      const q = neon(dbUrl()!);
      await withTimeout(q`SELECT 1 AS ok`, 8000);
      dbAlive = true;
      yield { id: "database", label: "Base de données", category: "data", status: "ok", value: `${Math.round(performance.now() - t0)} ms`, detail: "Connexion Neon vérifiée", blocking: false, ms: Math.round(performance.now() - t0) };
    } catch {
      yield { id: "database", label: "Base de données", category: "data", status: "fail", detail: "Neon injoignable", blocking: false };
    }
  }

  // 5. schema — comptage RÉEL des tables attendues (aucun nom renvoyé).
  if (dbAlive) {
    try {
      const q = neon(dbUrl()!);
      const rows = (await withTimeout(
        q`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
        8000,
      )) as Array<{ table_name: string }>;
      const present = new Set(rows.map((r) => r.table_name));
      const found = EXPECTED_TABLES.filter((t) => present.has(t)).length;
      yield {
        id: "schema", label: "Schéma", category: "data",
        status: found === EXPECTED_TABLES.length ? "ok" : "warn",
        value: `${found}/${EXPECTED_TABLES.length}`,
        detail: found === EXPECTED_TABLES.length ? "Toutes tables présentes" : "Tables manquantes",
        blocking: false,
      };
    } catch {
      yield { id: "schema", label: "Schéma", category: "data", status: "unavailable", detail: "Lecture impossible", blocking: false };
    }

    // 6. migrations — nombre de migrations appliquées (table de journalisation).
    // Le journal vit dans le SCHÉMA `drizzle` : sans qualification, la requête échouait
    // et affichait « Journal non trouvé » alors que 9 migrations étaient enregistrées.
    try {
      const q = neon(dbUrl()!);
      const rows = (await withTimeout(q`SELECT count(*)::int AS c FROM drizzle.__drizzle_migrations`, 8000)) as Array<{ c: number }>;
      const c = rows?.[0]?.c ?? 0;
      yield { id: "migrations", label: "Migrations", category: "data", status: c > 0 ? "ok" : "warn", value: String(c), detail: c > 0 ? "Journal à jour" : "Aucune migration tracée", blocking: false };
    } catch {
      yield { id: "migrations", label: "Migrations", category: "data", status: "unavailable", detail: "Journal drizzle illisible", blocking: false };
    }

    // 7. dwwm — référentiel DWWM réellement compté en base.
    try {
      const q = neon(dbUrl()!);
      const rows = (await withTimeout(q`SELECT count(*)::int AS c FROM dwwm_modules`, 8000)) as Array<{ c: number }>;
      const c = rows?.[0]?.c ?? 0;
      yield { id: "dwwm", label: "Référentiel DWWM", category: "data", status: c > 0 ? "ok" : "unavailable", value: String(c), detail: c > 0 ? "Compétences indexées" : "Non chargé", blocking: false };
    } catch {
      yield { id: "dwwm", label: "Référentiel DWWM", category: "data", status: "unavailable", detail: "Table non trouvée", blocking: false };
    }
  } else {
    yield { id: "schema", label: "Schéma", category: "data", status: "unavailable", detail: "Base hors-ligne", blocking: false };
    yield { id: "migrations", label: "Migrations", category: "data", status: "unavailable", detail: "Base hors-ligne", blocking: false };
    yield { id: "dwwm", label: "Référentiel DWWM", category: "data", status: "unavailable", detail: "Base hors-ligne", blocking: false };
  }

  // 7b. SERVICES RUNTIME — llama-server, bridge WS, Ollama : sondes réelles
  // loopback, états jamais inventés (spec 060 — le Boot affiche le vrai).
  for (const d of await collectServiceDiagnostics()) yield d;

  // 8. engines — BALAYAGE RÉEL de 100 % du catalogue (existant + futur, itéré dynamiquement).
  // 051 — chaque moteur déclare ses `toolRefs` : on les résout contre le REGISTRE
  // RÉEL (`buildDefaultRegistry`), jamais supposés présents. Un outil fantôme = fail.
  const engineIds = new Set(ENGINES.map((e) => e.id));
  const skillIdSet = new Set(SKILLS.map((s) => s.id));
  const toolIdSet = new Set(buildDefaultRegistry().keys());
  const healths = sweepEngines(ENGINES, {
    engineIds,
    skillIds: skillIdSet,
    toolIds: toolIdSet,
    resources: { database: dbAlive, authSecret: authOk },
  });
  const sweep = summarizeSweep(healths);
  yield {
    id: "engines", label: "Moteurs (catalogue)", category: "intelligence",
    status: sweep.brokenRefs > 0 ? "fail" : sweep.ok === sweep.total ? "ok" : "warn",
    value: `${sweep.ok}/${sweep.total}`,
    detail: sweep.brokenRefs > 0
      ? `${sweep.brokenRefs} référence(s) moteur cassée(s)`
      : `${sweep.warn} partiel(s) · ${sweep.unavailable} à construire`,
    blocking: false,
  };
  // 8b. UN POINT DE CONTRÔLE PAR MOTEUR — chaque entrée du catalogue, sans exception.
  // 051 — la `value` porte la MATURITÉ réelle et le `detail` la VALIDATION réelle
  // (`maturité · validation · raison`), jamais un libellé décoratif : le Boot
  // affiche exactement ce que le catalogue déclare (PROVEN · PROVEN-LIVE…).
  for (const h of healths) {
    yield { id: `engine:${h.id}`, label: h.name, category: "engine", status: h.status, value: h.maturity, detail: `${h.validation} · ${h.reason}`, blocking: false };
  }

  // 9. skills — inventaire + intégrité croisée RÉELLE (moteur ⇄ skill).
  const referencedSkills = new Set(ENGINES.flatMap((e) => e.skillRefs));
  const mobilised = SKILLS.filter((s) => referencedSkills.has(s.id) || s.engineRefs.length > 0).length;
  const orphanSkills = SKILLS.length - mobilised;
  const invalidEngineSkillRefs = ENGINES.reduce((n, e) => n + e.skillRefs.filter((s) => !skillIdSet.has(s)).length, 0);
  yield {
    id: "skills", label: "Skills (inventaire)", category: "intelligence",
    status: invalidEngineSkillRefs > 0 ? "fail" : SKILLS.length > 0 ? "ok" : "warn",
    value: String(SKILLS.length),
    detail: `${mobilised} mobilisé(s) · ${orphanSkills} orphelin(s)`,
    blocking: false,
  };

  // 10. catalogue — intégrité croisée RÉELLE (validateCatalogue).
  const issues = validateCatalogue();
  const errors = issues.filter((i) => i.severity === "ERROR").length;
  yield {
    id: "catalogue", label: "Intégrité catalogue", category: "intelligence",
    status: errors === 0 ? "ok" : "fail",
    value: String(issues.length),
    detail: errors === 0 ? "Références cohérentes" : `${errors} anomalie(s) bloquante(s)`,
    blocking: false,
  };

  // 11. version — lue depuis package.json (serveur), valeur non sensible.
  let version = "inconnue";
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"));
    version = String(pkg.version ?? "inconnue");
  } catch {
    /* non bloquant */
  }
  yield { id: "version", label: "Version", category: "infra", status: "ok", value: version, detail: "build applicatif", blocking: false };
}

export async function GET() {
  const encoder = new TextEncoder();
  const ids = [
    "runtime", "sys:os", "sys:cpu", "sys:ram", "sys:vram",
    "auth", "demo", "database", "schema", "migrations", "dwwm",
    "svc:llama", "svc:bridge", "svc:ollama",
    "engines", ...ENGINES.map((e) => `engine:${e.id}`), "skills", "catalogue", "version",
  ];

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (frame: DiagnosticFrame) =>
        controller.enqueue(encoder.encode(`${JSON.stringify(frame)}\n`));
      write({ t: "plan", ids });
      try {
        for await (const check of scan()) write({ t: "check", check });
      } catch {
        // Ne jamais laisser une erreur technique remonter au client.
      } finally {
        write({ t: "done" });
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store, max-age=0",
    },
  });
}

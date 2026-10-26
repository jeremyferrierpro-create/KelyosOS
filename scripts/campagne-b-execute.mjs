/**
 * Phase 3 — Campagne B : exécution RÉELLE de bout en bout (HTTP + Neon).
 *
 * Prouve, contre un serveur réel et la base de développement Neon, qu'une mission
 * traverse le cycle d'exécution jusqu'à un résultat d'outil RÉEL, persistant et
 * vérifiable — et que les échecs restent distincts des succès :
 *   - appel effectif d'un outil de lecture (system.info / project.analyze) ;
 *   - résultat persisté, relisible via une NOUVELLE requête ;
 *   - événements cohérents avec le cycle de vie ;
 *   - vérifications pré-dispatch (outil inconnu 400, arguments invalides 400) sans
 *     bloquer la mission en `running` ;
 *   - double exécution interdite (409) ;
 *   - isolation inter-tenant (404) et refus non-authentifié (401) ;
 *   - non-régression P1 (health/identity) ;
 *   - absence de secret dans les réponses.
 *
 * Prérequis : serveur en cours d'exécution + `seed-kernel` ( scopes incluant tool:execute ).
 */
const BASE = process.env.BASE_URL || "http://localhost:3000";
const TOKEN_A = process.env.KELYOS_DEMO_TOKEN;
const FOREIGN_B_MISSION = process.env.FOREIGN_B_MISSION;

let pass = 0;
let fail = 0;
const results = [];

function check(name, cond, detail) {
  if (cond) {
    pass++;
    results.push(`  PASS  ${name}`);
  } else {
    fail++;
    results.push(`  FAIL  ${name}${detail ? " :: " + detail : ""}`);
  }
}

async function call(method, path, { token, body, corr } = {}) {
  const headers = {};
  if (token) headers["authorization"] = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  if (corr) headers["x-kelyos-correlation-id"] = corr;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, corr: res.headers.get("x-kelyos-correlation-id"), json, text };
}

async function newMission(request) {
  const r = await call("POST", "/api/runtime/missions", {
    token: TOKEN_A,
    body: { request, idempotencyKey: `campb3-${Date.now()}-${Math.random().toString(36).slice(2)}` },
  });
  return { id: r.json?.data?.mission?.id, created: r };
}

async function main() {
  check("setup · tokens présents", !!TOKEN_A && !!FOREIGN_B_MISSION, "KELYOS_DEMO_TOKEN / FOREIGN_B_MISSION requis");

  // --- Non-régression P1 ------------------------------------------------------
  const health = await call("GET", "/api/runtime/health");
  check("P1 · health 200 + corrélé", health.status === 200 && !!health.corr, `status=${health.status}`);
  const ident = await call("GET", "/api/runtime/identity", { token: TOKEN_A });
  const scopes = ident.json?.data?.principal?.scopes ?? [];
  check("P3 · principal dispose du scope tool:execute", scopes.includes("tool:execute"), `scopes=${scopes.join(",")}`);

  // --- Refus non-authentifié --------------------------------------------------
  const anon = await call("POST", `/api/runtime/missions/whatever/execute`, { body: { tool: "system.info" } });
  check("C · execute sans token → 401", anon.status === 401 && anon.json?.ok === false, `status=${anon.status}`);

  // --- Exécution réelle #1 : system.info → completed, résultat persisté -------
  {
    const { id } = await newMission("P3 · faits système");
    const exec = await call("POST", `/api/runtime/missions/${id}/execute`, { token: TOKEN_A, body: { tool: "system.info" } });
    const m = exec.json?.data?.mission;
    check("B · execute system.info → 200", exec.status === 200, `status=${exec.status}`);
    check("B · execute system.info → mission completed", m?.state === "completed", `state=${m?.state}`);
    check("B · résultat marqué réel + audit d'outil", m?.result?.audit?.real === true && m?.result?.audit?.tool === "system.info", JSON.stringify(m?.result?.audit));
    check("B · sortie réelle contient plateforme Node", typeof m?.result?.output?.platform === "string" && m?.result?.output?.nodeVersion === process.version, JSON.stringify(m?.result?.output));

    // Re-fetch (new query) → persistence proven.
    const refetch = await call("GET", `/api/runtime/missions/${id}`, { token: TOKEN_A });
    const rm = refetch.json?.data?.mission;
    check("B · résultat relisible via nouvelle requête (persisté en base)", rm?.state === "completed" && rm?.result?.output?.platform === m?.result?.output?.platform, `state=${rm?.state}`);

    const hist = await call("GET", `/api/runtime/missions/${id}?history=1`, { token: TOKEN_A });
    const types = (hist.json?.data?.events ?? []).map((e) => e.type);
    check("B · journal créé→démarré→terminé", ["created", "started", "completed"].every((t) => types.includes(t)), types.join(","));

    // Double execution on terminal mission → 409 (startMission CAS rejects).
    const again = await call("POST", `/api/runtime/missions/${id}/execute`, { token: TOKEN_A, body: { tool: "system.info" } });
    check("C · seconde exécution sur mission terminée → 409", again.status === 409, `status=${again.status}`);
  }

  // --- Exécution réelle #2 : project.analyze → faits filesystem réels ---------
  {
    const { id } = await newMission("P3 · analyser src");
    const exec = await call("POST", `/api/runtime/missions/${id}/execute`, {
      token: TOKEN_A,
      body: { tool: "project.analyze", args: { subpath: "src", maxEntries: 5000 } },
    });
    const out = exec.json?.data?.mission?.result?.output;
    check("B · execute project.analyze → completed", exec.json?.data?.mission?.state === "completed", `state=${exec.json?.data?.mission?.state}`);
    check("B · project.analyze compte des fichiers RÉELS (>0)", typeof out?.fileCount === "number" && out.fileCount > 0, `fileCount=${out?.fileCount}`);
    check("B · histogramme d'extensions non vide", out?.byExtension && Object.keys(out.byExtension).length > 0, JSON.stringify(out?.byExtension));
  }

  // --- Échec d'outil distinct d'un succès : traversée de chemin ---------------
  {
    const { id } = await newMission("P3 · traversée interdite");
    const exec = await call("POST", `/api/runtime/missions/${id}/execute`, {
      token: TOKEN_A,
      body: { tool: "project.analyze", args: { subpath: "../../../../Windows" } },
    });
    const m = exec.json?.data?.mission;
    check("C · traversée de chemin → mission `failed` (jamais completed)", m?.state === "failed", `state=${m?.state}`);
    check("C · échec porte une erreur structurée (invalid_input)", m?.error?.code === "invalid_input", JSON.stringify(m?.error));
    check("C · aucun résultat produit sur un échec", m?.result == null, `result=${JSON.stringify(m?.result)}`);
  }

  // --- Vérifications pré-dispatch : mission ne reste jamais bloquée -----------
  {
    const { id } = await newMission("P3 · outil inconnu");
    const exec = await call("POST", `/api/runtime/missions/${id}/execute`, { token: TOKEN_A, body: { tool: "outil.fantome" } });
    check("C · outil inconnu → 400", exec.status === 400, `status=${exec.status}`);
    const after = await call("GET", `/api/runtime/missions/${id}`, { token: TOKEN_A });
    check("C · mission toujours `queued` après 400 (non bloquée en running)", after.json?.data?.mission?.state === "queued", `state=${after.json?.data?.mission?.state}`);
  }
  {
    const { id } = await newMission("P3 · arguments invalides");
    const exec = await call("POST", `/api/runtime/missions/${id}/execute`, {
      token: TOKEN_A,
      body: { tool: "project.analyze", args: { subpath: 12345 } },
    });
    check("C · arguments invalides → 400", exec.status === 400, `status=${exec.status}`);
    const after = await call("GET", `/api/runtime/missions/${id}`, { token: TOKEN_A });
    check("C · mission toujours `queued` après 400", after.json?.data?.mission?.state === "queued", `state=${after.json?.data?.mission?.state}`);
  }

  // --- Isolation inter-tenant -------------------------------------------------
  {
    const cross = await call("POST", `/api/runtime/missions/${FOREIGN_B_MISSION}/execute`, { token: TOKEN_A, body: { tool: "system.info" } });
    check("C · execute mission tenant B avec token A → 404", cross.status === 404, `status=${cross.status}`);
  }

  // --- Absence de secret dans les réponses -----------------------------------
  {
    const probe = await call("POST", `/api/runtime/missions/${(await newMission("P3 · leak probe")).id}/execute`, {
      token: TOKEN_A,
      body: { tool: "project.analyze", args: { subpath: "src" } },
    });
    const leaky = /KELYOS_RUNTIME_SECRET|tokenHash|BEGIN (RSA|PRIVATE)|at .*\.ts:\d+/.test(probe.text);
    check("C · aucune fuite de secret/stack dans la réponse execute", !leaky, probe.text.slice(0, 200));
  }

  console.log(results.join("\n"));
  console.log(`\nCAMPAGNE B (EXÉCUTION) · PASS=${pass} FAIL=${fail}`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("CAMPAGNE_B_EXECUTE_CRASH", err);
  process.exit(1);
});

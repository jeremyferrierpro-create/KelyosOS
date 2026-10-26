// Client de test BOUT-EN-BOUT : exerce les vraies routes HTTP d'KelyOS
// (Next dev) pour valider persistance Neon + miroir S3 + chiffrement secrets.
// Usage : BASE_URL=http://localhost:3210 node scripts/e2e.mjs
const BASE = process.env.BASE_URL || "http://localhost:3210";

// Contenu > 64 Ko pour déclencher le miroir S3 (LARGE_ARTIFACT_BYTES).
const LARGE = "# Artefact E2E KelyOS\n\nCe document dépasse volontairement 64 Ko.\n\n" + "Lorem ipsum dolor sit amet consectetur. ".repeat(6000);

let failures = 0;
const ok = (m) => console.log(`  ✅ ${m}`);
const bad = (m) => {
  console.log(`  ❌ ${m}`);
  failures++;
};
const info = (m) => console.log(`  ·  ${m}`);

async function readJson(res) {
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("application/json")) return await res.json();
  return { _text: await res.text() };
}

async function post(path, body) {
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await readJson(res) };
}
async function get(path) {
  const res = await fetch(BASE + path, { headers: { "content-type": "application/json" } });
  return { status: res.status, data: await readJson(res) };
}
async function del(path) {
  const res = await fetch(BASE + path, { method: "DELETE" });
  return { status: res.status, data: await readJson(res) };
}

// Patienter que le serveur (re)compile les routes.
async function waitForServer(timeoutMs = 90000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await get("/api/settings");
      if (r.status === 200 || r.status === 503) return true;
    } catch {
      /* pas encore prêt */
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

async function main() {
  console.log(`\n══ E2E KelyOS → ${BASE} ═══════════════════════════════════`);
  info(`Taille artefact = ${Buffer.byteLength(LARGE, "utf8")} octets\n`);

  if (!(await waitForServer())) {
    console.log("❌ Serveur injoignable dans les temps.");
    process.exit(1);
  }

  // 1) Persistance : créer un projet (DATABASE_URL réel).
  console.log("[1] Projet");
  const slug = `e2e-${Date.now()}`;
  const proj = await post("/api/projects", { name: "Projet E2E", slug, description: "Test bout-en-bout" });
  if (proj.status === 201 || proj.status === 200) ok(`projet créé (${proj.data?.id?.slice(0, 8)}…)`);
  else if (proj.status === 503) bad("503 — DATABASE_URL non chargé côté serveur ?");
  else bad(`HTTP ${proj.status} ${JSON.stringify(proj.data).slice(0, 120)}`);
  const projectId = proj.data?.id;

  // 2) Gros artefact → doit se miroiter dans Neon S3.
  console.log("\n[2] Artefact volumineux (> 64 Ko)");
  const art = await post("/api/artifacts", {
    projectId,
    title: "Spec E2E volumineuse",
    type: "spec",
    content: LARGE,
    metadata: { tags: ["e2e"], authorAgent: "atlas" },
  });
  if (art.status !== 201 && art.status !== 200) {
    bad(`save artefact HTTP ${art.status} ${JSON.stringify(art.data).slice(0, 160)}`);
  } else {
    ok(`artefact sauvegardé (${art.data?.id?.slice(0, 8)}…) verrou=${art.data?.checksum?.slice(0, 8)}…`);
  }
  const meta = art.data?.metadata || {};
  const remoteId = art.data?.id;
  if (meta.storageKey && meta.storageBucket) ok(`miroir S3 : bucket="${meta.storageBucket}" key="${meta.storageKey}"`);
  else bad("pas de miroir S3 (storageKey/storageBucket absents) — > 64 Ko attendu");

  // 3) Relecture depuis Neon (source de vérité).
  console.log("\n[3] Relecture depuis Neon");
  const list = await get(`/api/artifacts${projectId ? `?projectId=${projectId}` : ""}`);
  const found = Array.isArray(list.data) && list.data.find((a) => a.id === remoteId);
  if (found) ok(`retrouvé via GET ; longueur relu = ${found.content.length} (attendu ${LARGE.length})`);
  else bad("artefact absent du GET /api/artifacts");

  // 4) Téléchargement de l'objet via URL présignée S3.
  console.log("\n[4] Relecture objet S3 (URL présignée)");
  if (meta.storageKey) {
    const presign = await get(`/api/storage?key=${encodeURIComponent(meta.storageKey)}&bucket=${encodeURIComponent(meta.storageBucket)}`);
    if (presign.status === 200 && presign.data?.url) {
      const raw = await fetch(presign.data.url);
      const txt = await raw.text();
      if (raw.ok && txt === LARGE) ok(`objet téléchargé ${raw.status}, intégrité = OK (${Buffer.byteLength(txt)} o)`);
      else bad(`objet relu différent ou HTTP ${raw.status}`);
    } else bad(`présignature HTTP ${presign.status} ${JSON.stringify(presign.data).slice(0, 120)}`);

    // Nettoyage de l'objet de test.
    const d = await del(`/api/storage?key=${encodeURIComponent(meta.storageKey)}&bucket=${encodeURIComponent(meta.storageBucket)}`);
    if (d.status === 200) ok("objet S3 de test supprimé (nettoyage)");
  }

  // 5) Secret chiffré (AC 6) : stockage settings + chat server-key.
  console.log("\n[5] Secret API chiffré (AC 6)");
  const skey = `secret.apikey.openai`;
  const secretVal = "sk-" + "test-e2e-" + Date.now();
  const save = await post("/api/settings", { key: skey, value: secretVal, isEncrypted: true });
  if (save.status === 200 && save.data?.ok) ok("clé API stockée chiffrée (isEncrypted=true)");
  else bad(`HTTP ${save.status} ${JSON.stringify(save.data).slice(0, 160)} (ENCRYPTION_KEY absent ?)`);

  const status = await get("/api/settings");
  const has = Array.isArray(status.data) && status.data.find((r) => r.key === skey && r.encrypted);
  if (has) ok("GET /api/settings : inventaire révèle la clé CHIFFRÉE (sans valeur en clair)");
  else bad("secret non listé comme chiffré");

  const d2 = await del(`/api/settings?key=${encodeURIComponent(skey)}`);
  if (d2.status === 200) ok("secret supprimé (nettoyage)");

  // 6) Routes DELETE projets/artefacts (cycle complet + propreté DB).
  console.log("\n[6] Suppression (routes DELETE projets/artefacts)");
  if (remoteId) {
    const da = await del(`/api/artifacts?id=${encodeURIComponent(remoteId)}`);
    if (da.status === 200 && da.data?.ok) ok(`artefact supprimé via DELETE (s3Purged=${da.data?.s3Purged})`);
    else bad(`DELETE artefact HTTP ${da.status} ${JSON.stringify(da.data).slice(0, 120)}`);
  }
  if (projectId) {
    const dp = await del(`/api/projects?id=${encodeURIComponent(projectId)}`);
    if (dp.status === 200 && dp.data?.ok) ok("projet supprimé via DELETE (cascade artefacts/missions)");
    else bad(`DELETE projet HTTP ${dp.status} ${JSON.stringify(dp.data).slice(0, 120)}`);
  }

  console.log(`\n══ ${failures === 0 ? "E2E RÉUSSI ✅" : `E2E : ${failures} ÉCHEC(S) ❌`} ══════════════════════════\n`);
  process.exit(failures === 0 ? 0 : 2);
}

main().catch((e) => {
  console.error("Erreur E2E :", e);
  process.exit(1);
});

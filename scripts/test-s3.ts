/**
 * Test de téléversement RÉEL vers Neon S3 Storage (aller-retour).
 *
 * Charge .env.local, téléverse un petit objet texte dans un bucket de catégorie
 * (défaut: "uploads"), puis le relit via une URL présignée et vérifie l'intégrité.
 *
 * Usage : npm run --silent ne sert pas ici -> tsx scripts/test-s3.ts [categorie]
 */
import path from "node:path";
import * as dotenv from "dotenv";
import { isS3Configured, getS3Base, resolveBucket, putObject, presignedGetUrl, deleteObject, listObjectKeys } from "../src/lib/storage/s3";

// Charge .env.local à la racine du projet avant toute lecture de process.env.
dotenv.config({ path: path.resolve(__dirname, "..", ".env.local") });

const CATEGORIES = ["assets", "media", "documents", "exports", "uploads", "backups"] as const;
type Cat = (typeof CATEGORIES)[number];

const arg = process.argv[2] || "uploads";

/** Mode `cleanup` : supprime tous les objets de test aria/<cat>/selftest/ . */
async function cleanup() {
  console.log("── Cleanup des objets de test S3 ─────────────────");
  if (!isS3Configured()) {
    console.error("✗ S3 non configuré.");
    process.exit(1);
  }
  let removed = 0;
  for (const cat of CATEGORIES) {
    const bucket = resolveBucket(cat as Cat);
    try {
      const keys = await listObjectKeys(`aria/${cat}/selftest/`, bucket);
      for (const k of keys) {
        await deleteObject(k, bucket);
        console.log(`   🗑  ${bucket}/${k}`);
        removed++;
      }
    } catch (err) {
      console.warn(`   ⚠ bucket "${bucket}" (${cat}) : ${err instanceof Error ? err.message : err}`);
    }
  }
  console.log(`\n✓ ${removed} objet(s) de test supprimé(s).`);
  process.exit(0);
}

const category = arg as Cat;

async function main() {
  if (arg === "cleanup") return cleanup();
  console.log("── Test Neon S3 Storage ──────────────────────────");

  if (!isS3Configured()) {
    console.error("✗ S3 non configuré : il manque AWS_ENDPOINT_URL_S3 / credentials / AWS_REGION dans .env.local.");
    process.exit(1);
  }

  const base = getS3Base()!;
  const bucket = resolveBucket(category);
  console.log(`Endpoint : ${base.endpoint}`);
  console.log(`Région   : ${base.region}  |  path-style : ${base.pathStyle}`);
  console.log(`Catégorie → bucket : ${category} → "${bucket}"`);

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const key = `selftest/${stamp}.txt`;
  const payload = `KelyOS selftest ok — ${stamp}\nbucket=${bucket} category=${category}\n`;

  // 1) PUT
  console.log("\n[1/3] Téléversement (PUT)…");
  const up = await putObject(key, payload, "text/plain", category);
  console.log(`   ✓ key   = ${up.key}`);
  console.log(`     bucket= ${up.bucket}`);
  console.log(`     etag  = ${up.etag ?? "(absent)"}`);
  console.log(`     url   = ${up.url}`);

  // 2) Présignature GET (sur la clé COMPLÈTE telle que stockée par putObject)
  console.log("\n[2/3] Génération d'une URL présignée GET…");
  const signed = presignedGetUrl(up.key, 300, up.bucket);
  if (!signed) throw new Error("Présignature impossible (config S3 ?)");
  console.log("   ✓ URL présignée générée.");

  // 3) relecture + vérification d'intégrité
  console.log("\n[3/3] Relecture via l'URL présignée…");
  const res = await fetch(signed);
  const text = await res.text();
  if (!res.ok) {
    console.error(`✗ Échec relecture : HTTP ${res.status}`);
    console.error(text.slice(0, 500));
    process.exit(1);
  }
  const intact = text === payload;
  console.log(`   ✓ HTTP ${res.status}  |  contenu relu ${text.length} o  |  intégrité : ${intact ? "OK ✅" : "DIFFÉRENT ⚠️"}`);
  if (!intact) console.error("Contenu différé:\n" + text.slice(0, 300));

  console.log("\n── ALLER-RETOUR S3 RÉUSSI ────────────────────────");

  // 4) Nettoyage : on supprime l'objet de test (auto-clean).
  try {
    await deleteObject(up.key, up.bucket);
    console.log(`✓ Objet de test supprimé (${bucket}/${up.key}).`);
  } catch (err) {
    console.warn(`⚠ Suppression manquée (${err instanceof Error ? err.message : err}) — relance avec 'cleanup'.`);
  }
  process.exit(intact ? 0 : 2);
}

main().catch((err) => {
  console.error("\n✗ Erreur durant le test S3 :", err instanceof Error ? err.message : err);
  process.exit(1);
});

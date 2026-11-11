/**
 * P072 / T009 — **rougeur jouée** de la garde du journal (SC-003).
 *
 * Une garde qui n'a jamais été rouge n'a pas prouvé qu'elle garde. Cette sonde retire **physiquement**
 * une entrée du journal, laisse la garde tourner, puis **rétablit l'octet pour octet** le fichier d'où
 * elle est partie. Elle écrit le journal, jamais la base.
 *
 * Utilisation : `node log/v4-joue-rougeur-journal.mjs <avant|apres>`
 *   `avant` = sauvegarde l'état courant (signature SHA-256), puis casse le journal ;
 *   `apres` = rétablit l'état sauvegardé et vérifie que la signature est **revenue**.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const CHEMIN = "drizzle/meta/_journal.json";
const SAUVEGARDE = "log/v4-journal-état-courant.json";
const SIGNATURE = "log/v4-journal-état-courant.sha256";
const mode = process.argv[2];
const sha = (s) => createHash("sha256").update(s).digest("hex");

if (mode === "avant") {
  const original = readFileSync(CHEMIN, "utf8");
  writeFileSync(SAUVEGARDE, original, "utf8");
  writeFileSync(SIGNATURE, sha(original) + "\n", "utf8");
  const j = JSON.parse(original);
  const retirée = "0025_en16931_full";
  const avant = j.entries.length;
  j.entries = j.entries.filter((e) => e.tag !== retirée);
  if (j.entries.length !== avant - 1) {
    console.error(`rougeur impossible : l'entrée ${retirée} est introuvable dans le journal`);
    process.exit(2);
  }
  writeFileSync(CHEMIN, JSON.stringify(j, null, 2) + "\n", "utf8");
  console.log(
    `journal cassé pour la rougeur : ${avant} → ${j.entries.length} entrées (entrée \`${retirée}\` retirée) · état courant sauvegardé sous ${SAUVEGARDE} · sha-256 ${sha(original).slice(0, 16)}… signé dans ${SIGNATURE}`,
  );
  process.exit(0);
}

if (mode === "apres") {
  const attendu = readFileSync(SIGNATURE, "utf8").trim();
  const retabli = readFileSync(SAUVEGARDE, "utf8");
  writeFileSync(CHEMIN, retabli, "utf8");
  const relu = readFileSync(CHEMIN, "utf8");
  const ok = sha(relu) === attendu;
  console.log(
    `journal rétabli : ${relu.length} octets · sha-256 ${sha(relu).slice(0, 16)}… · signé ${attendu.slice(0, 16)}… · ${ok ? "MÊME FICHIER (retour à l'octet près)" : "DIFFÉRENT — à corriger avant toute autre mesure"}`,
  );
  console.log(`RETABLISSEMENT_EXIT=${ok ? 0 : 1}`);
  process.exitCode = ok ? 0 : 1;
  process.exit(0);
}

console.error("usage : node log/v4-joue-rougeur-journal.mjs <avant|apres>");
process.exit(2);

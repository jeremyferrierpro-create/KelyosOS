// Sonde T032 (specs/044) — mesure ce que **appellent** réellement les trois écrans 044, hors
// commentaires, avant d'écrire la garde. Artefact de mesure, pas un test.
import { readFileSync } from "node:fs";

const horsCommentaires = (s) =>
  s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[\t ]*\/\/.*$/gm, " ");

const DERIVATIONS = [
  "dueStateOf",
  "installmentStateOf",
  "settlementOf",
  "scheduleAmounts",
  "assertScheduleLines",
  "buildInstallments",
  "computeDocumentTotals",
  "canTransition",
  "overdueLines",
  "reconcileDocument",
];

const ECRANS = [
  "src/components/apps/CrmRelances.tsx",
  "src/components/apps/ErpEcheancier.tsx",
  "src/components/os/ServerNotifications.tsx",
  "src/components/apps/Crm.tsx",
  "src/components/apps/Facturation.tsx",
];

for (const f of ECRANS) {
  const brut = readFileSync(f, "utf8");
  const t = horsCommentaires(brut);
  const appels = DERIVATIONS.map((n) => [n, (t.match(new RegExp(`\\b${n}\\s*\\(`, "g")) || []).length]).filter(([, c]) => c > 0);
  const importSpec = [...t.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
  console.log(`=== ${f}`);
  console.log(`  appels de dérivation : ${JSON.stringify(appels)}`);
  console.log(`  <button> : ${(t.match(/<button/g) || []).length} | mailto: ${/mailto:/.test(t)} | fetch( : ${(t.match(/\bfetch\s*\(/g) || []).length}`);
  console.log(`  imports : ${JSON.stringify(importSpec)}`);
  console.log(`  motifs interdits hors commentaire (Envoi/Exécution) : ${JSON.stringify([...t.matchAll(/(Envoyer|Exécuter|Exécution|Relancer|mailto:)/g)].map((m) => m[1]))}`);
}

const PURS = [
  "src/lib/crm/pipeline.ts",
  "src/lib/crm/followups.ts",
  "src/lib/crm/relance-policy.ts",
  "src/lib/crm/followup-message.ts",
  "src/lib/erp/installments.ts",
  "src/lib/erp/reconcile.ts",
];
for (const f of PURS) {
  const t = horsCommentaires(readFileSync(f, "utf8"));
  console.log(`--- pur ${f} : fetch( ${(t.match(/\bfetch\s*\(/g) || []).length} | minuteur ${(t.match(/\bset(Interval|Timeout)\s*\(/g) || []).length} | cron ${/\bcron\b/.test(t)}`);
}

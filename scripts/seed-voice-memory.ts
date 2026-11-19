/**
 * Semence du coffre mémoire de Jérémy — UNIQUEMENT des faits confirmés
 * par les QCM des 16/11/2026 (tours 2+3+4). Idempotent via dédup.
 * Usage : npx tsx scripts/seed-voice-memory.ts
 */
import { config } from "dotenv";
config({ path: ".env.local" });
import { rememberFact, type MemoryCategory } from "../src/lib/voice/memory-store";

const TENANT = "74a564bd-5a78-4916-87ce-14a860b55551"; // kelyos-jeremy
const PRINCIPAL = "ddd8646a-8eab-43ae-94f2-051014032989"; // Jérémy

const FACTS: [string, MemoryCategory][] = [
  // ── Identité (confirmé) ──
  ["L'utilisateur est Jérémy FERRIER, créateur de Kelyos.", "contact"],
  ["Jérémy a 45-54 ans, est basé en France métropolitaine, travaille en solo (freelance).", "contact"],
  ["Langues de travail : français et anglais.", "fait"],
  ["Jérémy est dans le web/numérique depuis moins de 5 ans, formation mixte autodidacte + classique.", "fait"],
  ["Jérémy vise tous types de clients : petites entreprises locales, PME/ETI, grandes entreprises et portefeuilles variés.", "fait"],
  ["Jérémy n'a pas encore lancé son activité — Kelyos est construit en amont de la monétisation.", "fait"],
  // ── Rapport à la technique & temps (confirmé) ──
  ["Jérémy veut tout comprendre et maîtriser la technique ET obtenir des résultats sans s'occuper du détail — il veut les deux.", "preference"],
  ["Jérémy veut un contrôle total sur Kelyos tout en demandant des abstractions qui masquent la complexité.", "preference"],
  ["Créneaux de travail : flexibles + mode sprint sur les projets.", "fait"],
  // ── Kelyos — produit (confirmé QCM tour 4) ──
  ["Kelyos NE SERA PAS VENDU : c'est un outil de travail destiné à un client = une agence web de 1 à 100 personnes gérant plusieurs clients.", "projet"],
  ["Kelyos doit être multi-utilisateur : un tenant = une agence, avec ses propres clients et projets.", "projet"],
  ["Les données de Kelyos vivent en base de données (Neon Postgres).", "projet"],
  ["Portabilité voulue : Windows d'abord, cross-platform, prototype d'abord, et mobile à terme.", "projet"],
  ["Persona de Kelyos : pas un simple secrétaire — Jérémy veut un clone de lui-même (ton, style, priorités).", "preference"],
  ["UI voulue : bureau visible + orbe central + épuré mais complet avec raccourcis.", "preference"],
  ["Capacités V1 toutes prioritaires : voix temps réel, bureau/productivité, développement, apprentissage.", "projet"],
  ["Modèles IA : 100% local obligatoire ET qualité d'abord — les deux exigences simultanées.", "projet"],
  ["Autonomie : Jérémy décide au cas par cas ce que Kelyos fait sans demander — pas de règle globale figée.", "preference"],
  ["Évolution : processus strict ET agile ET résultats ET traçabilité — les quatre ensemble.", "preference"],
  // ── Conservés du tour 2 (confirmés) ──
  ["Kelyos sert en priorité les clients et l'agence de Jérémy.", "fait"],
  ["Les projets clients : sites vitrines/e-commerce, applications métier sur mesure, logiciels IA et sites IA nouvelle génération.", "projet"],
  ["Objectif 6-12 mois : première agence web numérique copilotée par IA propriétaire.", "projet"],
  ["Jérémy utilise : mail/agenda externes, gestion de projet, dev/technique, outils métier (design, API).", "fait"],
  ["Kelyos peut accéder à toutes les données pro de Jérémy — « tout est accessible ».", "preference"],
  ["Style attendu : ton adaptatif — concis par défaut, chaleureux si pertinent, direct, exigeant.", "preference"],
  ["4 priorités : voix d'abord, gouvernance #09, autonomie totale, preuves avant tout.", "preference"],
  ["Kelyos est le projet créé par Jérémy : bureau local à voix française, gouverné par #09 et specs.", "projet"],
];

async function main() {
  let ok = 0, dedup = 0;
  for (const [fact, category] of FACTS) {
    const r = await rememberFact(TENANT, PRINCIPAL, { fact, category, source: "seed-qcm" });
    if (r.deduplicated) dedup++; else ok++;
    console.log(`${r.deduplicated ? "~" : "+"} [${category}] ${fact.slice(0, 75)}…`);
  }
  console.log(`\n${ok} nouveaux, ${dedup} dédupliqués`);
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });

/**
 * specs/068 FR-001/003/005 — worker d'extraction automatique de faits.
 *
 * Cycle de vie identique au scheduler routines : démarré depuis
 * `instrumentation.ts`, idempotent, JAMAIS bloquant pour la voix.
 * À chaque tick (4 s) : s'il y a un job et que le cooldown LLM (5 s)
 * est écoulé → un échange → un appel `converse` → candidats validés
 * → `rememberFact` (dédup conservé). Toute erreur est comptée et
 * avalée : une panne Ollama ne doit jamais impacter la conversation.
 */
import { plannerConfig, modelForRole } from "@/lib/planner/config";
import { createOllamaProvider } from "@/lib/planner/providers/ollama";
import { rememberFact } from "@/lib/voice/memory-store";
import { bumpMemoryStat } from "@/lib/voice/memory-stats";
import {
  dequeueExtraction,
  bumpExtractionStat,
  getExtractionStats,
  ExtractionOutputSchema,
  type ExtractionJob,
} from "./extract-queue";
import { isExchangeExtractable } from "./injection-guard";

const TICK_MS = 4_000;
const COOLDOWN_MS = 5_000; // CPU seul : jamais plus d'1 extraction / 5 s
const MAX_CHARS = 2000;

const EXTRACT_SYSTEM = [
  "Tu es un extracteur de faits pour la mémoire long terme d'un assistant personnel.",
  "À partir de l'échange ci-dessous, produis au maximum 3 faits DURABLES concernant l'utilisateur :",
  "préférences, projets, personnes, contraintes, informations factuelles stables.",
  "N'extrais RIEN si l'échange ne contient aucun fait durable (salutations, questions ponctuelles,",
  "actualités, blagues). N'extrais JAMAIS d'identifiants, mots de passe, clés ou secrets.",
  "Réponds UNIQUEMENT en JSON strict, sans markdown :",
  '{"facts":[{"fact":"fait court en français","category":"fait|preference|projet|contact|contrainte"}]}',
  "Si aucun fait : {\"facts\":[]}.",
].join(" ");

/** Extrait le premier objet JSON du texte du modèle (tolère ```json). */
function parseCandidates(text: string) {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return ExtractionOutputSchema.safeParse(JSON.parse(cleaned.slice(start, end + 1)));
  } catch {
    return null;
  }
}

async function processJob(job: ExtractionJob): Promise<void> {
  // FR-003 : injection → rejet compté, aucun fait ne sort de cet échange.
  if (!isExchangeExtractable(job.userText, job.assistantText)) {
    bumpExtractionStat("rejectedInjection");
    return;
  }
  const config = plannerConfig();
  const provider = createOllamaProvider({ config });
  const out = await provider.generateText(
    [
      { role: "system", content: EXTRACT_SYSTEM },
      {
        role: "user",
        content:
          `Utilisateur : ${job.userText.slice(0, MAX_CHARS)}\n` +
          `Assistant : ${job.assistantText.slice(0, MAX_CHARS)}`,
      },
    ],
    { role: "converse", model: modelForRole("converse", config) },
  );
  const parsed = parseCandidates(out.text ?? "");
  if (!parsed?.success) {
    bumpExtractionStat("rejectedParse");
    return;
  }
  const trust = job.external ? "untrusted" : "trusted";
  for (const c of parsed.data.facts) {
    try {
      const { deduplicated } = await rememberFact(job.tenantId, job.principalId, {
        fact: c.fact,
        category: c.category,
        source: "auto-extract",
        trust,
      });
      bumpExtractionStat(deduplicated ? "deduplicated" : "written");
      // FR-008 : compteur persisté (visible par la route GET memory,
      // instance de module distincte sous Turbopack).
      if (!deduplicated) void bumpMemoryStat(job.tenantId, job.principalId, "autoExtracted");
    } catch {
      bumpExtractionStat("errors");
    }
  }
}

let draining = false;
let lastRunAt = 0;

/**
 * Draine la file — appelée par la route après chaque enqueue
 * (fire-and-forget) ET par le sweeper d'instrumentation. Sous
 * Turbopack, routes et instrumentation peuvent charger des instances
 * distinctes de la file : la route draine SA file, le sweeper la
 * sienne — jamais de double traitement du même job.
 * Borné : ≤3 jobs par appel, cooldown 5 s entre appels LLM.
 */
export async function drainExtractionQueue(maxJobs = 3): Promise<void> {
  if (draining || process.env.NEXT_RUNTIME !== "nodejs") return;
  draining = true;
  try {
    for (let i = 0; i < maxJobs; i++) {
      const job = dequeueExtraction();
      if (!job) break;
      const wait = COOLDOWN_MS - (Date.now() - lastRunAt);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastRunAt = Date.now();
      await processJob(job);
    }
  } catch {
    bumpExtractionStat("errors");
    // extracteur en échec → la conversation n'est jamais impactée
  } finally {
    draining = false;
  }
}

/** Démarre le sweeper in-process — appelé depuis instrumentation.ts.
 *  Idempotent, non bloquant, jamais d'exception vers le serveur. */
export function startMemoryExtractWorker(): void {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const tick = () => void drainExtractionQueue().catch(() => bumpExtractionStat("errors"));
  setTimeout(tick, 20_000); // laisse Ollama monter
  setInterval(tick, TICK_MS);
}

/** Sonde de santé pour les checks live (compteurs, jamais de secret). */
export function extractionHealth() {
  return getExtractionStats();
}

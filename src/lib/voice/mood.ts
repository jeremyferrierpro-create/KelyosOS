/**
 * Feature 057 — mémoire d'humeur persistante de la voix (specs/057).
 *
 * L'humeur est INFÉRÉE localement par mots-clés (classifieur pur, zéro LLM,
 * zéro réseau) puis persistée dans la table `settings` sous la clé
 * `voice.mood.<tenantId>` — la table est globale, la clé porte l'isolement.
 * `/api/voice/ask` la relit à chaque tour et l'injecte dans le prompt système :
 * Kelyos retrouve son état d'esprit entre sessions sans jamais l'inventer.
 * Base absente → `null` honnête, jamais une humeur de synthèse.
 */
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured, settings } from "@/lib/db";

export type Mood = "neutre" | "content" | "pressé" | "soucieux" | "fatigué" | "excité";

export interface MoodSignal {
  mood: Mood;
  /** Note courte expliquant le signal — bornée, jamais de citation brute. */
  note: string;
}

export interface MoodState extends MoodSignal {
  updatedAt: string;
}

const MOOD_KEY_PREFIX = "voice.mood.";

/** Frontières de mot Unicode — `\b` ASCII rate les accents finaux (« fatigué »). */
const B = String.raw`(?<![\p{L}\p{N}])`;
const E = String.raw`(?![\p{L}\p{N}])`;
const u = (src: string) => new RegExp(`${B}(?:${src})${E}`, "iu");

/** Classifieur déterministe FR — premier motif qui matche gagne, ordre = priorité. */
const RULES: Array<{ mood: Mood; note: string; re: RegExp }> = [
  { mood: "pressé", note: "rythme urgent dans la demande", re: u("press[ée]s?|vite|rapidement|urgent|urgence|maintenant|tout de suite|dépêche|pas le temps") },
  { mood: "soucieux", note: "ton inquiet ou bloqué", re: u("inquiet|stress|angoiss|probl[eè]me|bug|panne|cass[ée]|bloqu[ée]|erreur|rat[ée]|d[ée]bord[ée]|angoisse|peur") },
  { mood: "fatigué", note: "signes de fatigue", re: u("fatigu[ée]|épuis[ée]|exténu[ée]|crev[ée]|mort de fatigue|pas dormi") },
  { mood: "excité", note: "enthousiasme marqué", re: u("super|g[ée]nial|excellent|fantastique|trop bien|incroyable|yes|youpi|hourra") },
  { mood: "content", note: "satisfaction ou bonne nouvelle", re: u("content[te]?|heureux|heureuse|merci|parfait|nickel|au top|bravo|f[ée]licitations|bonne nouvelle") },
];

/**
 * Déduit l'humeur d'un énoncé utilisateur. `neutre` par défaut : une absence
 * de signal n'est PAS une humeur inventée.
 */
export function classifyMood(text: string): MoodSignal {
  const t = String(text ?? "").slice(0, 500);
  for (const r of RULES) {
    if (r.re.test(t)) return { mood: r.mood, note: r.note };
  }
  return { mood: "neutre", note: "aucun signal particulier" };
}

function keyFor(tenantId: string): string {
  return `${MOOD_KEY_PREFIX}${tenantId}`;
}

/** Lit l'humeur persistée du locataire — `null` si absente ou base indisponible. */
export async function readMood(tenantId: string): Promise<MoodState | null> {
  if (!isDatabaseConfigured()) return null;
  try {
    const rows = await getDb()
      .select({ value: settings.value, updatedAt: settings.updatedAt })
      .from(settings)
      .where(eq(settings.key, keyFor(tenantId)))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    const parsed = JSON.parse(row.value) as Partial<MoodState>;
    if (typeof parsed.mood !== "string" || !(parsed.mood in { neutre: 1, content: 1, pressé: 1, soucieux: 1, fatigué: 1, excité: 1 })) {
      return null;
    }
    return {
      mood: parsed.mood as Mood,
      note: typeof parsed.note === "string" ? parsed.note.slice(0, 120) : "",
      updatedAt: row.updatedAt?.toISOString?.() ?? new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

/** Persiste l'humeur — upsert sur la clé tenant, jamais de valeur utilisateur brute. */
export async function writeMood(tenantId: string, signal: MoodSignal): Promise<void> {
  if (!isDatabaseConfigured()) return;
  try {
    const state: MoodState = { ...signal, updatedAt: new Date().toISOString() };
    await getDb()
      .insert(settings)
      .values({ key: keyFor(tenantId), value: JSON.stringify(state), isEncrypted: false })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value: JSON.stringify(state), isEncrypted: false, updatedAt: new Date() },
      });
  } catch {
    /* la voix ne meurt pas pour une humeur */
  }
}

/** Ligne d'injection prompt — vide si aucune humeur connue. */
export function moodPromptLine(state: MoodState | null): string {
  if (!state) return "";
  return (
    `Humeur persistée de ${"l'utilisateur"} : ${state.mood} (${state.note}). ` +
    "Adapte discrètement ta tonalité à cet état, sans jamais le mentionner ni le diagnostiquer."
  );
}

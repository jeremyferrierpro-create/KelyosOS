/**
 * specs/070 — service briefing/débriefing : orchestrateur.
 *
 * Flux : réconcilier les `generating` orphelins → dédup auto → insérer
 * `generating` → collecter les faits par sources gouvernées → synthèse
 * bornée par familles → persister `ready`/`failed`. Le texte parlé est
 * TOUJOURS relu depuis l'artefact persisté — jamais régénéré à l'affichage.
 */
import { eq } from "drizzle-orm";

import { getDb, isDatabaseConfigured, settings } from "@/lib/db";
import { collectSources } from "./sources";
import { composeBriefing } from "./compose";
import { localDateString } from "./dates";
import {
  findAutoForDay, finishBriefing, getBriefing, insertGenerating,
  latestReadyForDay, listBriefings, reconcileStale, toRecord, toSummary,
  type BriefingIdentity, type ListFilter,
} from "./store";
import type { BriefingKind, BriefingRecord, BriefingTrigger } from "./types";
import { isBriefingKind } from "./types";
import { assertBriefingId } from "./store";
import { KernelError } from "@/lib/kernel/errors";

export const DEFAULT_EVENING_CUTOFF = "18:00";
const SETTING_CUTOFF_KEY = "voice.briefing_evening_cutoff";

/** Heure de coupure du débriefing auto — réglage global `settings`, défaut 18:00. */
export async function eveningCutoff(): Promise<string> {
  if (!isDatabaseConfigured()) return DEFAULT_EVENING_CUTOFF;
  try {
    const rows = await getDb()
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.key, SETTING_CUTOFF_KEY))
      .limit(1);
    const v = rows[0]?.value;
    if (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return v;
    if (v && typeof v === "object") {
      const s = (v as Record<string, unknown>).value;
      if (typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s)) return s;
    }
  } catch { /* réglage illisible → défaut */ }
  return DEFAULT_EVENING_CUTOFF;
}

/** `now` est-il après l'heure de coupure (aujourd'hui, heure locale) ? */
export async function isPastCutoff(now: Date = new Date()): Promise<boolean> {
  const [hh, mm] = (await eveningCutoff()).split(":").map(Number);
  return now.getHours() * 60 + now.getMinutes() >= hh * 60 + mm;
}

export interface GenerateOptions {
  /** `auto` (dédup SQL), `manual` (nouvelle version), `routine` (interne serveur). */
  trigger: BriefingTrigger;
}

export interface GenerateResult {
  record: BriefingRecord;
  /** true si un artefact existait déjà (auto dedup) — rien de régénéré. */
  existing: boolean;
}

/**
 * Génère (ou renvoie l'existant pour `auto`) un briefing/débriefing.
 * Ne lève jamais pour une source en échec : l'artefact `failed` est
 * persisté avec la raison bornée — la décision de réessayer est humaine.
 */
export async function generateBriefing(
  identity: BriefingIdentity, kind: BriefingKind, opts: GenerateOptions,
): Promise<GenerateResult> {
  if (!isBriefingKind(kind)) throw KernelError.invalidInput("kind doit être briefing ou debriefing.");
  const localDate = localDateString();
  await reconcileStale(identity);

  if (opts.trigger === "auto") {
    const existing = await findAutoForDay(identity, kind, localDate);
    if (existing) return { record: toRecord(existing), existing: true };
  }

  const { row, existing } = await insertGenerating(identity, kind, localDate, opts.trigger);
  if (existing || row.status !== "generating") {
    return { record: toRecord(row), existing: true };
  }

  try {
    const { facts, sources } = await collectSources(identity, kind);
    const composed = await composeBriefing(identity, kind, localDate, facts);
    const ready = composed.anyOk;
    await finishBriefing(row.id, {
      status: ready ? "ready" : "failed",
      facts, sections: composed.sections, sources,
      spoken: composed.spoken,
      model: composed.model,
      error: ready ? undefined : "aucune section synthétisée — sources indisponibles ou cerveau muet",
    });
    const fresh = await getBriefing(identity, row.id);
    return { record: toRecord(fresh ?? row), existing: false };
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 300) : "erreur interne";
    await finishBriefing(row.id, { status: "failed", error: msg }).catch(() => {});
    const fresh = await getBriefing(identity, row.id);
    return { record: toRecord(fresh ?? { ...row, status: "failed" as const, error: msg }), existing: false };
  }
}

/** Artefact `ready` du jour pour l'overlay — null si absent/échoué. */
export async function briefingOfTheDay(
  identity: BriefingIdentity, kind: BriefingKind,
): Promise<BriefingRecord | null> {
  const row = await latestReadyForDay(identity, kind);
  return row ? toRecord(row) : null;
}

/** Lecture d'un artefact par id — null si hors (tenant, principal). */
export async function readBriefing(
  identity: BriefingIdentity, id: string,
): Promise<BriefingRecord | null> {
  const row = await getBriefing(identity, assertBriefingId(id));
  return row ? toRecord(row) : null;
}

export async function listBriefingHistory(
  identity: BriefingIdentity, filter: ListFilter,
): Promise<ReturnType<typeof toSummary>[]> {
  const rows = await listBriefings(identity, filter);
  return rows.map(toSummary);
}

/**
 * Wrapper compat `GET /api/voice/briefing` : briefing du jour s'il existe,
 * sinon composition à la volée SANS persistance (trigger `compose` interne,
 * non stocké — la route historique garde sa sémantique « lecture »).
 */
export async function composeOnTheFly(identity: BriefingIdentity): Promise<{ text: string; error?: string }> {
  const existing = await briefingOfTheDay(identity, "briefing");
  if (existing?.spoken) return { text: existing.spoken };
  const { facts } = await collectSources(identity);
  const composed = await composeBriefing(identity, "briefing", localDateString(), facts);
  return composed.spoken
    ? { text: composed.spoken }
    : { text: "", error: "briefing indisponible — sources injoignables" };
}

export { isBriefingKind };
export type { BriefingRecord };

/** specs/070 — dates locales (le « jour » métier est local, pas UTC). */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** `YYYY-MM-DD` en heure LOCALE du serveur — jamais `toISOString()` (UTC). */
export function localDateString(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function isLocalDate(v: unknown): v is string {
  return typeof v === "string" && DATE_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00`));
}

/** Garde `from`/`to` des listes : bornés, `from <= to`, fenêtre ≤ 62 j. */
export function clampRange(from?: string, to?: string): { from: string; to: string } {
  const today = localDateString();
  const f = isLocalDate(from) ? from : today;
  const t = isLocalDate(to) ? to : today;
  const [lo, hi] = f <= t ? [f, t] : [t, f];
  const spanDays = Math.round((Date.parse(`${hi}T00:00:00`) - Date.parse(`${lo}T00:00:00`)) / 86_400_000);
  if (spanDays > 62) {
    const capped = new Date(Date.parse(`${hi}T00:00:00`) - 62 * 86_400_000);
    return { from: localDateString(capped), to: hi };
  }
  return { from: lo, to: hi };
}

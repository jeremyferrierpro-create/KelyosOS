/**
 * /api/voice/brief — brief proactif vocal (spec 060, T022, US2/FR-007, SC-003).
 *
 * POST → session requise + `voice:read`. Compile les faits urgents du
 * principal depuis les notifications kernel VIVANTES (déjà assainies par le
 * schéma et dérivées par `notifications/signals.ts` — aucune re-dérivation,
 * aucune donnée sensible au-delà du titre borné), puis les sert UNE fois
 * pour énonciation : la route inscrit une clé de réclamation datée
 * (`voice.brief.spoken.<tenant>.<principal>.<jour>`) avant de répondre, donc
 * deux appels concurrents ne peuvent pas doublement « parler ».
 *
 * Honnêteté :
 *   - `disabled` (réglage `voice.brief.enabled` = "0"/"false") → brief null,
 *     opt-out explicite jamais contourné ;
 *   - aucun fait urgent → brief null, et AUCUNE clé n'est consommée : le
 *     brief reste disponible si un fait apparaît plus tard dans la journée ;
 *   - `alreadySpoken` → le brief du jour a déjà été servi, rien n'est redit.
 *
 * La clé de réclamation est par JOUR : un nouveau jour = un nouveau brief
 * possible. Les anciennes clés datées sont purgées (> 8 jours) à chaque appel
 * pour ne pas accumuler une ligne par jour et par principal.
 */
import { NextRequest, NextResponse } from "next/server";
import { and, eq, lt } from "drizzle-orm";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { settings } from "@/lib/db/schema";
import { KernelError } from "@/lib/kernel/errors";
import { listNotifications, isNotificationVisible } from "@/lib/notifications/repository";
import { todayIsoUtc } from "@/lib/erp/schedule";
import { compileBrief, BRIEF_MAX_FACTS } from "@/lib/voice/brief-compiler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BRIEF_ENABLED_KEY = "voice.brief.enabled";
// `settings.key` est varchar(100) : « voice.brief.spoken.» + 2 UUID + date
// faisait 103 car. → INSERT rejeté → 500 mesuré en live le 15/11.
// « voice.brief.claim. » + UUID sans tirets (32×2) + date = 94 car. — sous la borne.
const BRIEF_CLAIM_PREFIX = "voice.brief.claim.";

/** UUID sans tirets : même unicité, 4 car. gagnés par identifiant. */
function compactId(id: string): string {
  return id.replaceAll("-", "");
}
/** Fenêtre de lecture des notifications pour le brief — même borne que le jugement de révocation. */
const BRIEF_NOTIFICATION_LIMIT = 200;
/** Rétention des clés de réclamation datées : 8 jours couvrent la semaine, pas plus. */
const CLAIM_RETENTION_DAYS = 8;

function claimKey(tenantId: string, principalId: string, dayIso: string): string {
  return `${BRIEF_CLAIM_PREFIX}${compactId(tenantId)}.${compactId(principalId)}.${dayIso}`;
}

function isBriefDisabled(value: string | undefined): boolean {
  if (value === undefined) return false;
  const v = value.trim().toLowerCase();
  return v === "0" || v === "false" || v === "off" || v === "no";
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;
    if (!isDatabaseConfigured()) throw KernelError.unavailable("Persistance du runtime indisponible.");

    const db = getDb();
    const asOf = todayIsoUtc();

    // 1. Opt-out explicite — lu AVANT toute réclamation : un brief désactivé
    //    ne consomme pas la parole du jour.
    const [flag] = await db
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.key, BRIEF_ENABLED_KEY))
      .limit(1);
    if (isBriefDisabled(flag?.value)) {
      return NextResponse.json({ ok: true, disabled: true, alreadySpoken: false, brief: null });
    }

    // 2. Réclamation atomique du jour : la clé datée n'existe qu'une fois
    //    (PK settings.key). `onConflictDoNothing` → 0 ligne = déjà servi.
    const key = claimKey(auth.tenant.id, auth.principal.id, asOf);
    const claimed = await db
      .insert(settings)
      .values({ key, value: new Date().toISOString() })
      .onConflictDoNothing()
      .returning({ key: settings.key });
    if (claimed.length === 0) {
      return NextResponse.json({ ok: true, disabled: false, alreadySpoken: true, brief: null });
    }

    // 3. Purge bornée des anciennes réclamations (même préfixe tenant/principal).
    const cutoff = new Date(Date.now() - CLAIM_RETENTION_DAYS * 24 * 3600 * 1000)
      .toISOString()
      .slice(0, 10);
    await db
      .delete(settings)
      .where(
        and(
          lt(settings.key, `${BRIEF_CLAIM_PREFIX}${compactId(auth.tenant.id)}.${compactId(auth.principal.id)}.${cutoff}`),
        ),
      )
      .catch(() => undefined); // la purge est hygiène, jamais bloquante pour le brief

    // 4. Faits urgents : notifications vivantes et visibles du principal.
    const { notifications } = await listNotifications({
      tenantId: auth.tenant.id,
      principalId: auth.principal.id,
      limit: BRIEF_NOTIFICATION_LIMIT,
    });
    const facts = notifications
      .filter((n) => isNotificationVisible(n.state))
      .map((n) => ({ severity: n.severity, kind: n.kind, title: n.title }));

    const brief = compileBrief(facts, asOf, { enabled: true, maxFacts: BRIEF_MAX_FACTS });
    if (!brief) {
      // Aucun fait : le brief n'a rien dit — la réclamation est REMBOURSÉE
      // pour que la prochaine demande du jour puisse encore parler si un
      // fait apparaît (zéro brief n'est pas une énonciation consommée).
      await db.delete(settings).where(eq(settings.key, key)).catch(() => undefined);
      return NextResponse.json({ ok: true, disabled: false, alreadySpoken: false, brief: null });
    }

    return NextResponse.json({ ok: true, disabled: false, alreadySpoken: false, brief });
  });
}

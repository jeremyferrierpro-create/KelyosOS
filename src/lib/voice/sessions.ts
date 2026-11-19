/**
 * KelyOS — registre des sessions vocales actives (spec 060, US1/FR-002).
 *
 * État BORNÉ EN MÉMOIRE, par conception (plan.md §Stockage) : une session
 * vocale est éphémère — elle vit le temps d'une conversation audio. La
 * persistance utile (audit, missions) passe par le kernel ; ce registre ne
 * sert qu'à autoriser le bridge WS à valider `?session=<id>` auprès de
 * l'API, et à borner les ressources (une session = une connexion amont).
 *
 * Garanties :
 *  - isolation tenant+principal : une session n'est valide QUE pour le
 *    couple qui l'a créée (vérifié par la route, jamais par le bridge) ;
 *  - TTL strict : `expiresAt` impossible à dépasser, balayage paresseux ;
 *  - borne dure : `MAX_SESSIONS` — au-delà, la plus ancienne est refusée
 *    à la création (fail-closed, pas d'éviction silencieuse d'une session
 *    vivante) ;
 *  - `end()` est idempotent ; une session terminée n'est jamais réutilisable.
 */
import { randomUUID } from "node:crypto";

export interface VoiceSession {
  id: string;
  tenantId: string;
  principalId: string;
  createdAt: string;
  expiresAt: string;
  endedAt: string | null;
}

const TTL_MS = 15 * 60 * 1000; // 15 min — une conversation vocale, pas une session kernel
const MAX_SESSIONS = 8; // borne dure : 1 opérateur, quelques appareils max

const sessions = new Map<string, VoiceSession>();

function sweep(now: number): void {
  for (const [id, s] of sessions) {
    if (s.endedAt || Date.parse(s.expiresAt) <= now) sessions.delete(id);
  }
}

export interface CreateVoiceSessionInput {
  tenantId: string;
  principalId: string;
  now?: number;
}

/** Crée une session vocale ou refuse (trop de sessions actives). */
export function createVoiceSession(input: CreateVoiceSessionInput): VoiceSession | null {
  const now = input.now ?? Date.now();
  sweep(now);
  if (sessions.size >= MAX_SESSIONS) return null;
  const session: VoiceSession = {
    id: randomUUID(),
    tenantId: input.tenantId,
    principalId: input.principalId,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + TTL_MS).toISOString(),
    endedAt: null,
  };
  sessions.set(session.id, session);
  return session;
}

/** Session vivante (non terminée, non expirée) ou null. */
export function getVoiceSession(id: string, now: number = Date.now()): VoiceSession | null {
  const s = sessions.get(id);
  if (!s) return null;
  if (s.endedAt || Date.parse(s.expiresAt) <= now) {
    sessions.delete(id);
    return null;
  }
  return s;
}

/**
 * Session vivante DÉJÀ détenue par un couple tenant+principal, ou null.
 * La création est idempotente par principal : un utilisateur qui rouvre la
 * console vocale récupère SA session au lieu d'en consommer une nouvelle —
 * sinon quelques clics suffisaient à saturer la borne et à produire un 503
 * (défaut mesuré le 13/11 : 5 POST → 503).
 */
export function findLiveSessionForPrincipal(
  tenantId: string,
  principalId: string,
  now: number = Date.now(),
): VoiceSession | null {
  sweep(now);
  for (const s of sessions.values()) {
    if (s.tenantId === tenantId && s.principalId === principalId && !s.endedAt) return s;
  }
  return null;
}

/**
 * Vérifie qu'une session appartient au couple tenant+principal donnés.
 * C'est LE garde d'isolation : le bridge ne fait que relayer, c'est la
 * route `/api/voice/session` qui tranche avec l'AuthContext résolu.
 */
export function voiceSessionBelongsTo(
  session: VoiceSession,
  tenantId: string,
  principalId: string,
): boolean {
  return session.tenantId === tenantId && session.principalId === principalId;
}

/** Termine une session (idempotent). Retourne la session clôturée ou null. */
export function endVoiceSession(id: string, now: number = Date.now()): VoiceSession | null {
  const s = sessions.get(id);
  if (!s) return null;
  if (!s.endedAt) s.endedAt = new Date(now).toISOString();
  sessions.delete(id);
  return s;
}

/** Test uniquement : vide le registre. */
export function _resetVoiceSessionsForTests(): void {
  sessions.clear();
}

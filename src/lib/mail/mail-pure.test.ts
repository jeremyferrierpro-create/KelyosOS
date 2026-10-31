/**
 * Feature 022 (P057) — tests des modules PURS du mail gouverné.
 *
 * Ce que ces tests défendent, dans l'ordre des cinq modules :
 *  1. `limits` : une seule source des bornes, et un refus TYPÉ hors bornes (jamais un rognage muet) ;
 *  2. `recipients` : l'injection d'en-têtes est refusée AVANT tout écriture, et aucune adresse
 *     douteuse n'est « corrigée » en silence ;
 *  3. `message` : deux compositions du même état rendent le MÊME texte, et aucun montant n'est
 *     inventé (formatage pur, sans `Intl`) ;
 *  4. `transport` : le contrat isolé rend un verdict DISCRIMINANT, ne divulgue aucun secret, et
 *     refuse une configuration « à moitié faite » ;
 *  5. `outbox` : rien ne part sans décision, la péremption est dérivée, et un refus est une fin.
 *
 * Aucun test ici ne touche la base ni le réseau : c'est la définition de « pur » (NFR-001).
 */
import { describe, expect, it } from 'vitest';
import {
  DECISION_WINDOW_DEFAULT_MS,
  DECISION_WINDOW_MAX_MS,
  DECISION_WINDOW_MIN_MS,
  MAIL_ACTIONS,
  MAIL_STATES,
  MAIL_STATE_LABELS,
  SMTP_NOT_CONFIGURED,
  isMailAction,
  isMailState,
  resolveDecisionWindowMs,
} from './limits';
import { parseAddress, sanitizeDisplayName } from './recipients';
import { composeQuoteMessage, formatAmountCents } from './message';
import { SMTP_ENV_KEYS, resolveTransportConfig } from './transport';
import { blockedAttempt, canDispatch, decide, dedupeKey, deriveState } from './outbox';

// --- 1. Bornes ---------------------------------------------------------------

describe('mail/limits — les bornes sont un seul juge', () => {
  it('les états sont la liste FERMÉE des états atteignables (ni sent, ni failed)', () => {
    expect([...MAIL_STATES]).toEqual(['approval_required', 'approved', 'rejected', 'blocked']);
    // `sent` est explicitement ABSENT : aucun fournisseur n'existe (décision D1 du spec).
    expect((MAIL_STATES as readonly string[]).includes('sent')).toBe(false);
    expect((MAIL_STATES as readonly string[]).includes('failed')).toBe(false);
  });

  it('chaque état a un libellé, et « bloqué » dit le motif', () => {
    for (const state of MAIL_STATES) expect(MAIL_STATE_LABELS[state].length).toBeGreaterThan(0);
    expect(MAIL_STATE_LABELS.blocked).toContain('aucun fournisseur');
    // `expired` a un mot aussi : sans lui, un écran afficherait « en attente » sur une demande morte.
    expect(MAIL_STATE_LABELS.expired).toContain('fenêtre');
  });

  it('les décisions sont deux, fermées', () => {
    expect([...MAIL_ACTIONS]).toEqual(['approve', 'reject']);
    expect(isMailAction('approve')).toBe(true);
    expect(isMailAction('cancel')).toBe(false);
    expect(isMailState('expired')).toBe(false); // `expired` est DÉRIVÉ, jamais persisté
  });

  it('la fenêtre par défaut est d’une heure, et une absence de demande est licite', () => {
    const verdict = resolveDecisionWindowMs();
    expect(verdict).toEqual({ ok: true, ms: DECISION_WINDOW_DEFAULT_MS, source: 'default' });
    expect(resolveDecisionWindowMs(null).ok).toBe(true);
  });

  it('une fenêtre hors bornes est REFUSÉE, jamais rognée en silence', () => {
    expect(resolveDecisionWindowMs(DECISION_WINDOW_MIN_MS - 1)).toEqual({ ok: false, reason: 'invalid_input' });
    expect(resolveDecisionWindowMs(DECISION_WINDOW_MAX_MS + 1)).toEqual({ ok: false, reason: 'invalid_input' });
    expect(resolveDecisionWindowMs(1_500.5)).toEqual({ ok: false, reason: 'invalid_input' });
    expect(resolveDecisionWindowMs(DECISION_WINDOW_MIN_MS)).toEqual({
      ok: true,
      ms: DECISION_WINDOW_MIN_MS,
      source: 'requested',
    });
  });

  it('la fenêtre du mail n’emprunte pas celle du noyau (15 min) : un acte commercial a son propre temps', () => {
    expect(DECISION_WINDOW_DEFAULT_MS).toBe(60 * 60 * 1000);
    expect(DECISION_WINDOW_DEFAULT_MS).not.toBe(15 * 60 * 1000);
  });
});

// --- 2. Adresses et noms -----------------------------------------------------

describe('mail/recipients — l’injection d’en-têtes est refusée AVANT écriture', () => {
  it('accepte une adresse simple et abaisse le DOMAINE seulement', () => {
    expect(parseAddress('  Jean.Dupont@Exemple.FR ')).toEqual({
      ok: true,
      email: 'Jean.Dupont@exemple.fr',
      local: 'Jean.Dupont',
      domain: 'exemple.fr',
    });
  });

  it('refuse un CR ou un LF (injection d’en-tête)', () => {
    expect(parseAddress('a@b.fr\r\nBcc: pirate@evil.test')).toEqual({ ok: false, reason: 'control_chars' });
    expect(parseAddress('a@b.fr\nX: y')).toEqual({ ok: false, reason: 'control_chars' });
    expect(parseAddress('a\u0000@b.fr')).toEqual({ ok: false, reason: 'control_chars' });
  });

  it('refuse des formes incomplètes sans les inventer', () => {
    expect(parseAddress('')).toEqual({ ok: false, reason: 'empty' });
    expect(parseAddress('   ')).toEqual({ ok: false, reason: 'empty' });
    expect(parseAddress(null)).toEqual({ ok: false, reason: 'shape' });
    expect(parseAddress('pasuneadresse')).toEqual({ ok: false, reason: 'shape' });
    expect(parseAddress('a@@b.fr')).toEqual({ ok: false, reason: 'shape' });
    expect(parseAddress('.a@b.fr')).toEqual({ ok: false, reason: 'local' });
    expect(parseAddress('a..b@b.fr')).toEqual({ ok: false, reason: 'local' });
    expect(parseAddress('a@b')).toEqual({ ok: false, reason: 'domain' });
    expect(parseAddress('a@-b.fr')).toEqual({ ok: false, reason: 'domain' });
    expect(parseAddress('a@b.f1')).toEqual({ ok: false, reason: 'tld' });
    expect(parseAddress(`${'a'.repeat(321)}@b.fr`)).toEqual({ ok: false, reason: 'too_long' });
  });

  it('le nom d’affichage : vide = null, contrôle = refus, longueur bornée', () => {
    expect(sanitizeDisplayName('  ')).toEqual({ ok: true, value: null });
    expect(sanitizeDisplayName(undefined)).toEqual({ ok: true, value: null });
    expect(sanitizeDisplayName('Client\r\nBcc: x')).toEqual({ ok: false, reason: 'control_chars' });
    expect(sanitizeDisplayName('a'.repeat(500))).toEqual({ ok: true, value: 'a'.repeat(200) });
  });
});

// --- 3. Composition ----------------------------------------------------------

describe('mail/message — deux compositions du même état rendent le MÊME texte', () => {
  const facts = {
    kind: 'quote',
    number: 'DE-2026-0007',
    contactName: 'Client Épreuve',
    currency: 'EUR',
    totalCents: 123_456,
    issuedOn: '2026-10-27',
    dueOn: '2026-11-26',
  };

  it('compose un récapitulatif déterministe', () => {
    const first = composeQuoteMessage(facts);
    const second = composeQuoteMessage({ ...facts });
    expect(first.ok).toBe(true);
    expect(second).toEqual(first);
    if (!first.ok) return;
    expect(first.message.subject).toBe('Devis DE-2026-0007 — récapitulatif (1\u202f234,56 EUR)');
    expect(first.message.body.startsWith('Bonjour Client Épreuve,')).toBe(true);
    expect(first.message.body).toContain('Montant total : 1\u202f234,56 EUR');
    expect(first.message.body).toContain('Échéance indiquée sur le devis : 2026-11-26.');
    // Aucune promesse de pièce jointe : le corps dit ce qu'il est.
    expect(first.message.body).not.toMatch(/ci-joint|attachment/i);
  });

  it('sans échéance, le corps le DIT au lieu de laisser un vide', () => {
    const verdict = composeQuoteMessage({ ...facts, dueOn: null });
    expect(verdict.ok).toBe(true);
    if (verdict.ok) expect(verdict.message.body).toContain("Aucune date d'échéance n'est fixée");
  });

  it('une FACTURE n’est pas « envoyée comme un devis »', () => {
    expect(composeQuoteMessage({ ...facts, kind: 'invoice' })).toEqual({ ok: false, reason: 'not_a_quote' });
  });

  it('refuse des faits incomplets ou hors bornes', () => {
    expect(composeQuoteMessage({ ...facts, number: '  ' })).toEqual({ ok: false, reason: 'invalid_facts' });
    expect(composeQuoteMessage({ ...facts, issuedOn: '27/10/2026' })).toEqual({ ok: false, reason: 'invalid_facts' });
    expect(composeQuoteMessage({ ...facts, totalCents: -1 })).toEqual({ ok: false, reason: 'invalid_facts' });
    expect(composeQuoteMessage({ ...facts, totalCents: 1.5 })).toEqual({ ok: false, reason: 'invalid_facts' });
    expect(composeQuoteMessage({ ...facts, currency: 'eur' })).toEqual({ ok: false, reason: 'invalid_facts' });
  });

  it('refuse un caractère de contrôle dans le numéro (injection par les données)', () => {
    expect(composeQuoteMessage({ ...facts, number: 'DE-1\r\nBcc: x@y.test' })).toEqual({
      ok: false,
      reason: 'control_chars',
    });
  });

  it('formate les centimes sans Intl (déterminisme inter-hôtes)', () => {
    expect(formatAmountCents(0, 'EUR')).toBe('0,00 EUR');
    expect(formatAmountCents(5, 'EUR')).toBe('0,05 EUR');
    expect(formatAmountCents(100_000, 'EUR')).toBe('1\u202f000,00 EUR');
    expect(formatAmountCents(1_000_000_000, 'EUR')).toBe('10\u202f000\u202f000,00 EUR');
    expect(formatAmountCents(1_000_000_001, 'EUR')).toBeNull();
    expect(formatAmountCents(100, 'EURO')).toBeNull();
    expect(formatAmountCents(100, '')).toBeNull();
  });
});

// --- 4. Contrat isolé --------------------------------------------------------

describe('mail/transport — le contrat isolé (§11.2)', () => {
  const empty = {};

  it('sans configuration, le verdict est BLOQUÉ et nomme les clés manquantes', () => {
    const verdict = resolveTransportConfig(empty);
    expect(verdict.status).toBe('blocked');
    if (verdict.status !== 'blocked') return;
    expect(verdict.reason).toBe('smtp_not_configured');
    expect(verdict.missing).toEqual([SMTP_ENV_KEYS.host, SMTP_ENV_KEYS.port, SMTP_ENV_KEYS.from]);
  });

  it('une configuration complète est validée, et le secret reste un BOOLÉEN', () => {
    const verdict = resolveTransportConfig({
      [SMTP_ENV_KEYS.host]: 'smtp.exemple.fr',
      [SMTP_ENV_KEYS.port]: '465',
      [SMTP_ENV_KEYS.from]: 'contact@exemple.fr',
      [SMTP_ENV_KEYS.user]: 'contact@exemple.fr',
      [SMTP_ENV_KEYS.password]: 'secret-en-clair-qui-ne-doit-jamais-sortir',
      [SMTP_ENV_KEYS.secure]: 'true',
    });
    expect(verdict.status).toBe('configured');
    if (verdict.status !== 'configured') return;
    expect(verdict.config).toEqual({
      host: 'smtp.exemple.fr',
      port: 465,
      secure: true,
      from: 'contact@exemple.fr',
      user: 'contact@exemple.fr',
      hasPassword: true,
    });
    expect(JSON.stringify(verdict)).not.toContain('secret-en-clair');
  });

  it('un utilisateur sans mot de passe est une configuration INCOMPLÈTE', () => {
    const verdict = resolveTransportConfig({
      [SMTP_ENV_KEYS.host]: 'smtp.exemple.fr',
      [SMTP_ENV_KEYS.port]: '587',
      [SMTP_ENV_KEYS.from]: 'contact@exemple.fr',
      [SMTP_ENV_KEYS.user]: 'contact@exemple.fr',
    });
    expect(verdict).toEqual({
      status: 'blocked',
      reason: 'smtp_not_configured',
      missing: [SMTP_ENV_KEYS.password],
    });
  });

  it('un relais anonyme (sans utilisateur) est ACCEPTÉ, un secret seul ne suffit pas à le refuser', () => {
    const verdict = resolveTransportConfig({
      [SMTP_ENV_KEYS.host]: 'relais.exemple.fr',
      [SMTP_ENV_KEYS.port]: '25',
      [SMTP_ENV_KEYS.from]: 'contact@exemple.fr',
      [SMTP_ENV_KEYS.password]: 'orphelin',
    });
    expect(verdict.status).toBe('configured');
    if (verdict.status === 'configured') {
      expect(verdict.config.user).toBeNull();
      expect(verdict.config.secure).toBe(false);
    }
  });

  it('refuse un hôte mal formé, un port hors bornes, un expéditeur invalide', () => {
    const base = {
      [SMTP_ENV_KEYS.from]: 'contact@exemple.fr',
      [SMTP_ENV_KEYS.port]: '587',
    };
    const badHost = resolveTransportConfig({ ...base, [SMTP_ENV_KEYS.host]: 'smtp' });
    expect(badHost.status === 'blocked' && badHost.missing).toEqual([SMTP_ENV_KEYS.host]);

    const crlfHost = resolveTransportConfig({ ...base, [SMTP_ENV_KEYS.host]: 'smtp.exemple.fr\r\nX: y' });
    expect(crlfHost.status === 'blocked' && crlfHost.missing).toEqual([SMTP_ENV_KEYS.host]);

    for (const port of ['0', '65536', 'abc', '58.5', '']) {
      const verdict = resolveTransportConfig({ ...base, [SMTP_ENV_KEYS.host]: 'smtp.exemple.fr', [SMTP_ENV_KEYS.port]: port });
      expect(verdict.status === 'blocked' && verdict.missing, `port=${port}`).toEqual([SMTP_ENV_KEYS.port]);
    }

    const badFrom = resolveTransportConfig({
      [SMTP_ENV_KEYS.host]: 'smtp.exemple.fr',
      [SMTP_ENV_KEYS.port]: '587',
      [SMTP_ENV_KEYS.from]: 'pas-une-adresse',
    });
    expect(badFrom.status === 'blocked' && badFrom.missing).toEqual([SMTP_ENV_KEYS.from]);
  });
});

// --- 5. Machine à états ------------------------------------------------------

describe('mail/outbox — rien ne part sans décision, la péremption est dérivée', () => {
  const now = new Date('2026-10-29T12:00:00.000Z');
  const later = new Date('2026-10-29T13:00:00.000Z');

  it('un état en attente non périmé reste en attente', () => {
    expect(deriveState({ state: 'approval_required', expiresAt: later, now })).toBe('approval_required');
  });

  it('un état en attente PÉRIMÉ est rendu `expired` sans être stocké', () => {
    expect(deriveState({ state: 'approval_required', expiresAt: now, now: later })).toBe('expired');
    // Une APPROBATION périmée aussi : FR-007 exige qu'une décision hors fenêtre ne s'expédie pas,
    // et laisser `approved` vivant pour toujours autoriserait l'envoi d'un devis approuvé il y a
    // six mois, sur des montants qui ont pu bouger. Une FIN, elle, ne périme pas.
    expect(deriveState({ state: 'approved', expiresAt: now, now: later })).toBe('expired');
    expect(deriveState({ state: 'rejected', expiresAt: now, now: later })).toBe('rejected');
    expect(deriveState({ state: 'blocked', expiresAt: now, now: later })).toBe('blocked');
  });

  it('décider n’est possible qu’en attente et non périmé', () => {
    expect(decide({ state: 'approval_required', expiresAt: later, now }, 'approve')).toEqual({
      ok: true,
      state: 'approved',
    });
    expect(decide({ state: 'approval_required', expiresAt: later, now }, 'reject')).toEqual({
      ok: true,
      state: 'rejected',
    });
    expect(decide({ state: 'approved', expiresAt: later, now }, 'reject')).toEqual({
      ok: false,
      reason: 'already_decided',
    });
    expect(decide({ state: 'approval_required', expiresAt: now, now: later }, 'approve')).toEqual({
      ok: false,
      reason: 'approval_expired',
    });
  });

  it('expédier refuse tout ce qui n’est pas approuvé — et le dit précisément', () => {
    expect(canDispatch({ state: 'approval_required', expiresAt: later, now })).toEqual({
      ok: false,
      reason: 'approval_required',
    });
    expect(canDispatch({ state: 'approval_required', expiresAt: now, now: later })).toEqual({
      ok: false,
      reason: 'approval_expired',
    });
    expect(canDispatch({ state: 'rejected', expiresAt: later, now })).toEqual({ ok: false, reason: 'rejected' });
    expect(canDispatch({ state: 'blocked', expiresAt: later, now })).toEqual({ ok: false, reason: 'already_blocked' });
    expect(canDispatch({ state: 'approved', expiresAt: later, now })).toEqual({ ok: true });
    // FR-007 : une approbation PÉRIMÉE ne part pas, même si la décision a été prise jadis.
    expect(canDispatch({ state: 'approved', expiresAt: now, now: later })).toEqual({
      ok: false,
      reason: 'approval_expired',
    });
  });

  it('la clé de déduplication est stable, insensible à la casse du destinataire, sans jour', () => {
    const key = dedupeKey('00000000-0000-4000-8000-000000000001', 'Client@Exemple.FR');
    expect(key).toBe('00000000-0000-4000-8000-000000000001:client@exemple.fr');
    expect(dedupeKey('00000000-0000-4000-8000-000000000001', ' client@exemple.fr ')).toBe(key);
  });

  it('le plan d’un blocage : état bloqué, une tentative, motif, AUCUN identifiant de fournisseur', () => {
    expect(blockedAttempt()).toEqual({
      state: 'blocked',
      attemptsDelta: 1,
      errorCode: SMTP_NOT_CONFIGURED,
      providerMessageId: null,
    });
  });
});

/**
 * Feature 022 (P057) — LE CONTRAT ISOLÉ (§11.2 du mandat).
 *
 * Le mandat demande, quand une dépendance externe n'est pas disponible, de l'isoler **derrière un
 * contrat explicite** plutôt que de la simuler. C'est exactement le cas ici, et la mesure le dit :
 * `smtp` = 0 occurrence de code dans `src/`, aucune dépendance d'envoi dans `package.json`, aucune
 * clé de configuration dans l'environnement.
 *
 * CE MODULE CONTIENT DONC :
 *   * l'INTERFACE `MailTransport` — le point d'insertion unique d'un futur fournisseur ;
 *   * la RÉSOLUTION de configuration, PURE : elle prend l'environnement en paramètre et rend un
 *     verdict discriminant (`blocked` avec la liste des clés manquantes, ou `configured` validé).
 *
 * CE QU'IL NE CONTIENT PAS, ET POURQUOI : aucune implémentation réseau. Écrire un client SMTP qui
 * ne pourrait parler à personne serait du code mort déguisé en capacité — le mensonge que le
 * §11.3 interdit. Le jour où un fournisseur existe, on écrit `createSmtpTransport(config)` ICI, et
 * rien d'autre dans le produit ne bouge : c'est tout l'intérêt de l'isolement.
 *
 * Aucune valeur secrète ne sort de ce module : le verdict `configured` dit `hasPassword: true` ou
 * `false`, jamais le mot de passe. Un verdict se journalise, donc il ne doit rien contenir de secret.
 */
import { parseAddress } from './recipients';

export interface OutboundMessage {
  to: string;
  toName: string | null;
  subject: string;
  body: string;
}

/** Ce qu'un fournisseur rend quand il a réellement accepté un message. Aucune ligne n'en porte ici. */
export interface ProviderReceipt {
  providerMessageId: string;
  accepted: string[];
}

/** Le point d'insertion unique. Aucun appelant du produit ne connaît SMTP au-delà de ce type. */
export interface MailTransport {
  readonly provider: string;
  send(message: OutboundMessage): Promise<ProviderReceipt>;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  /** Adresse d'expédition, validée par `recipients.ts`. */
  from: string;
  user: string | null;
  /** Booléen, JAMAIS le secret : un verdict peut être journalisé. */
  hasPassword: boolean;
}

export type TransportVerdict =
  | {
      status: 'blocked';
      reason: 'smtp_not_configured';
      /** Les clés absentes ou invalides, dans l'ordre de vérification. Jamais leurs valeurs. */
      missing: string[];
    }
  | { status: 'configured'; config: SmtpConfig };

/** Les clés attendues. Nommées ici et NULLE PART ailleurs : une clé oubliée se verrait. */
export const SMTP_ENV_KEYS = {
  host: 'KELYOS_SMTP_HOST',
  port: 'KELYOS_SMTP_PORT',
  from: 'KELYOS_SMTP_FROM',
  user: 'KELYOS_SMTP_USER',
  password: 'KELYOS_SMTP_PASSWORD',
  secure: 'KELYOS_SMTP_SECURE',
} as const;

const CONTROL_RE = /[\u0000-\u001f\u007f\s]/;

/**
 * Résout la configuration de transport. PURE : `env` est injecté, rien n'est lu implicitement.
 *
 * Règles de refus (toutes testées) : hôte absent ou mal formé, port non entier ou hors 1..65535,
 * expéditeur invalide au sens de `parseAddress`, utilisateur sans mot de passe. Dès qu'une seule
 * manque, le verdict est `blocked` — un transport « à moitié configuré » n'existe pas.
 */
export function resolveTransportConfig(env: Record<string, string | undefined>): TransportVerdict {
  const missing: string[] = [];

  const host = (env[SMTP_ENV_KEYS.host] ?? '').trim();
  if (host.length === 0 || CONTROL_RE.test(host) || !host.includes('.')) missing.push(SMTP_ENV_KEYS.host);

  const rawPort = (env[SMTP_ENV_KEYS.port] ?? '').trim();
  const port = Number(rawPort);
  if (rawPort.length === 0 || !Number.isInteger(port) || port < 1 || port > 65535) missing.push(SMTP_ENV_KEYS.port);

  const rawFrom = (env[SMTP_ENV_KEYS.from] ?? '').trim();
  const from = parseAddress(rawFrom);
  if (!from.ok) missing.push(SMTP_ENV_KEYS.from);

  const user = (env[SMTP_ENV_KEYS.user] ?? '').trim();
  const password = (env[SMTP_ENV_KEYS.password] ?? '').trim();
  // Un utilisateur sans mot de passe est une configuration INCOMPLÈTE, pas une configuration
  // anonyme : sur un relais authentifié, envoyer sans mot de passe échoue à l'exécution.
  if (user.length > 0 && password.length === 0) missing.push(SMTP_ENV_KEYS.password);

  const rawSecure = (env[SMTP_ENV_KEYS.secure] ?? '').trim().toLowerCase();
  const secure = rawSecure === '1' || rawSecure === 'true' || rawSecure === 'yes';

  if (missing.length > 0) return { status: 'blocked', reason: 'smtp_not_configured', missing };

  return {
    status: 'configured',
    config: {
      host,
      port,
      secure,
      from: from.ok ? from.email : rawFrom,
      user: user.length > 0 ? user : null,
      hasPassword: password.length > 0,
    },
  };
}

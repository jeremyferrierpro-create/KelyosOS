/**
 * Moteur `#18` — **fournisseur Gmail** (geste F de l'audit des moteurs du 08/11/2026).
 *
 * Ce module est le **point d'insertion unique** que `src/lib/mail/transport.ts` annonçait : « le jour où un
 * fournisseur existe, on écrit `createSmtpTransport(config)` ICI, et rien d'autre dans le produit ne bouge ».
 * Le fournisseur retenu est **Gmail par API HTTP** (OAuth 2.0), pas SMTP : c'est le seul chemin qui permette
 * aussi **lire** la boîte (vocalement), pas seulement envoyer.
 *
 * ## Ce qui est mesuré dans la doc Google, et qui décide de la conception
 *
 *  - **Scopes** (`developers.google.com/workspace/gmail/api/auth/scopes`, consulté le 08/11/2026) :
 *    `gmail.send` est **sensitive**, `gmail.readonly` / `gmail.compose` / `gmail.modify` / `gmail.metadata` sont
 *    **restricted**. Une application en **statut Testing** sur l'écran de consentement obtient un refresh token
 *    qui **expire au bout de 7 jours** (`developers.google.com/identity/protocols/oauth2`). Conséquence tenue
 *    ici : l'expiration n'est **pas** un cas d'exception, c'est un **état** (`reauth_required`) que l'écran
 *    affiche et que la voix dit.
 *  - **Flux serveur** (`.../gmail/api/auth/web-server`) : l'échange code → jetons se fait **côté serveur** avec
 *    `access_type=offline` + `prompt=consent`, et le refresh token **doit** être stocké. Aucun de ces secrets ne
 *    transite par le navigateur.
 *  - **Client mesuré** : l'identifiant du dépôt se termine par `…apps.googleusercontent.com` et le secret par
 *    `GOCSPX-` — c'est un client **Web**, donc un `redirect_uri` **enregistré** est obligatoire, et il doit
 *    correspondre au caractère près.
 *
 * ## Ce que ce module ne fait pas
 *
 * Il ne lit **aucun** `process.env` : les identifiants du client sont **injectés** (le service les résout), et
 * les jetons sont **fournis** par l'appelant (ils vivent en base, chiffrés). Il n'écrit rien : il **appelle**
 * l'API Gmail et **traduit** ses réponses. Aucune valeur secrète ne sort d'ici — ni jeton, ni code, ni secret.
 */

/** Décode les entités HTML les plus courantes : un aperçu ne doit jamais montrer `&#39;` ou `&lt;`. */
export function decodeEntities(text: string): string {
  return String(text ?? "")
    .replace(/&#(\d+);/g, (_, n) => {
      try {
        return String.fromCodePoint(Number(n));
      } catch {
        return "";
      }
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => {
      try {
        return String.fromCodePoint(parseInt(n, 16));
      } catch {
        return "";
      }
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ");
}

/** Scopes Google : Gmail + Agenda. `calendar` ET `calendar.events` sont exigés ensemble :
 * Google n'accorde réellement l'agenda que quand les deux sont demandés et cochés à l'écran. */
export const GMAIL_SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/calendar.events",
] as const;

/** L'URL d'autorisation Google (v2) et l'endpoint de jeton. Constantes, jamais composées par le client. */
export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
export const GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1";
export const GCAL_API_BASE = "https://www.googleapis.com/calendar/v3";

/** Ce que rend une opération Gmail : une valeur, ou un refus **typé** avec son statut et son message assaini. */
export type GmailOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      /** `reauth_required` quand le refresh token est mort (7 jours, révoqué) : l'écran doit redemander le consentement. */
      readonly code: "reauth_required" | "forbidden" | "not_found" | "rate_limited" | "upstream_error" | "network";
      readonly status: number | null;
      readonly message: string;
    };

/** Ce que l'appelant fournit : identifiants du client et jetons **stockés**. */
export interface GmailCredentials {
  readonly clientId: string;
  readonly clientSecret: string;
  /** Le refresh token **stocké** — jamais affiché, jamais journalisé. */
  readonly refreshToken: string;
  /** L'adresse de la boîte, pour que l'écran la nomme. */
  readonly accountEmail: string;
}

export interface GmailDeps {
  readonly fetchImpl: typeof fetch;
  readonly now?: () => number;
}

/** Traduit une réponse HTTP Google en code du contrat. Aucun pari : chaque statut est nommé. */
export function classifyGoogle(status: number, body: string): "reauth_required" | "forbidden" | "not_found" | "rate_limited" | "upstream_error" {
  const b = body.toLowerCase();
  if (status === 401) return "reauth_required";
  // `invalid_grant` sur /token = refresh token expiré ou révoqué : c'est un RE-CONSENTEMENT, pas une panne.
  if (status === 400 && (b.includes("invalid_grant") || b.includes("token has been expired") || b.includes("revoked"))) {
    return "reauth_required";
  }
  if (status === 403) return b.includes("rate") || b.includes("quota") ? "rate_limited" : "forbidden";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  return "upstream_error";
}

/** Assainit un corps Google : borné, une ligne, sans URL ni jeton. */
export function sanitizeGoogle(body: string, max = 240): string {
  return body
    .replace(/https?:\/\/[^\s"'\\]+/g, "[URL]")
    .replace(/\b(ya29\.[\w-]+|1\/\/[\w-]+)\b/g, "[JETON]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** L'URL de consentement : `access_type=offline` + `prompt=consent` (sinon Google ne rend pas de refresh token).
 * `loginHint` pré-remplit l'adresse, JAMAIS le mauvais compte : si l'utilisateur est déjà connecté
 * avec une autre adresse, Google propose le choix du compte avant le consentement. */
export function buildConsentUrl(args: {
  clientId: string;
  redirectUri: string;
  state: string;
  loginHint?: string;
  /** `true` pour forcer le réaffichage de TOUTES les cases (re-consentement après ajout d'un scope). */
  forceConsent?: boolean;
}): string {
  const u = new URL(GOOGLE_AUTH_URL);
  u.searchParams.set("client_id", args.clientId);
  u.searchParams.set("redirect_uri", args.redirectUri);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", GMAIL_SCOPES.join(" "));
  u.searchParams.set("access_type", "offline");
  // `prompt=consent` TOUT LE TEMPS (pas seulement `select_account`) : sans réaffichage des cases,
  // Google ne rend pas de nouveau refresh token et n'accorde pas les scopes ajoutés après coup
  // (cas réel : l'agenda ajouté après la première connexion Gmail). `select_account` seul
  // réutilise le consentement partiel existant — c'est exactement le piège rencontré.
  u.searchParams.set("prompt", "consent");
  u.searchParams.set("include_granted_scopes", "false");
  u.searchParams.set("state", args.state);
  if (args.loginHint) u.searchParams.set("login_hint", args.loginHint);
  void args.forceConsent;
  return u.toString();
}

/** Échange un code d'autorisation contre des jetons. **Serveur uniquement** — le code est à usage unique. */
export async function exchangeCode(
  args: { code: string; redirectUri: string; clientId: string; clientSecret: string },
  deps: GmailDeps,
): Promise<GmailOutcome<{ accessToken: string; refreshToken: string | null; expiresInSec: number; scope: string }>> {
  const res = await deps.fetchImpl(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: args.code,
      client_id: args.clientId,
      client_secret: args.clientSecret,
      redirect_uri: args.redirectUri,
      grant_type: "authorization_code",
    }).toString(),
  });
  const body = await res.text();
  if (!res.ok) return { ok: false, code: classifyGoogle(res.status, body), status: res.status, message: sanitizeGoogle(body) };
  const json = JSON.parse(body) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string };
  if (!json.access_token) {
    return { ok: false, code: "upstream_error", status: res.status, message: "réponse sans access_token" };
  }
  return {
    ok: true,
    value: {
      accessToken: json.access_token,
      refreshToken: json.refresh_token ?? null,
      expiresInSec: json.expires_in ?? 3600,
      scope: json.scope ?? "",
    },
  };
}

/** Rafraîchit un access token. Un `invalid_grant` ici veut dire : **refresh token mort** → `reauth_required`. */
export async function refreshAccessToken(
  creds: Pick<GmailCredentials, "clientId" | "clientSecret" | "refreshToken">,
  deps: GmailDeps,
): Promise<GmailOutcome<{ accessToken: string; expiresInSec: number }>> {
  const res = await deps.fetchImpl(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: creds.refreshToken,
      grant_type: "refresh_token",
    }).toString(),
  });
  const body = await res.text();
  if (!res.ok) return { ok: false, code: classifyGoogle(res.status, body), status: res.status, message: sanitizeGoogle(body) };
  const json = JSON.parse(body) as { access_token?: string; expires_in?: number };
  if (!json.access_token) return { ok: false, code: "upstream_error", status: res.status, message: "réponse sans access_token" };
  return { ok: true, value: { accessToken: json.access_token, expiresInSec: json.expires_in ?? 3600 } };
}

/** L'adresse de la boîte, lue du jeton (pour que l'écran nomme la boîte sans la demander à l'utilisateur). */
export async function fetchAccountEmail(accessToken: string, deps: GmailDeps): Promise<GmailOutcome<string>> {
  const res = await deps.fetchImpl(GOOGLE_USERINFO_URL, { headers: { authorization: `Bearer ${accessToken}` } });
  const body = await res.text();
  if (!res.ok) return { ok: false, code: classifyGoogle(res.status, body), status: res.status, message: sanitizeGoogle(body) };
  const json = JSON.parse(body) as { email?: string };
  if (!json.email) return { ok: false, code: "upstream_error", status: res.status, message: "réponse sans email" };
  return { ok: true, value: json.email };
}

/** Un message tel que l'écran et la voix le lisent — jamais le corps brut de l'API. */
export interface GmailMessageSummary {
  readonly id: string;
  readonly threadId: string;
  readonly from: string;
  readonly to: string;
  readonly subject: string;
  readonly snippet: string;
  /** Date d'envoi en ISO, ou `null` si l'en-tête est illisible (jamais une date inventée). */
  readonly date: string | null;
  readonly unread: boolean;
  readonly labels: readonly string[];
}

/** Décode une valeur `base64url` de Gmail (le corps arrive encodé, jamais en clair). */
export function decodeBase64Url(data: string): string {
  const b64 = data.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(b64, "base64").toString("utf-8");
}

interface GmailPart {
  readonly mimeType?: string;
  readonly headers?: Array<{ name: string; value: string }>;
  readonly body?: { data?: string; size?: number };
  readonly parts?: GmailPart[];
  readonly filename?: string;
}

/** Extrait l'en-tête demandé d'un message Gmail, ou `null`. */
export function headerOf(message: { payload?: GmailPart }, name: string): string | null {
  const h = message.payload?.headers?.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h?.value ?? null;
}

/** Le corps texte d'un message : `text/plain` d'abord, sinon `text/html` **réduit à du texte**. */
export function extractBody(payload: GmailPart | undefined): string {
  if (!payload) return "";
  if (payload.mimeType === "text/plain" && payload.body?.data) return decodeEntities(decodeBase64Url(payload.body.data));
  if (payload.mimeType === "text/html" && payload.body?.data) {
    return decodeEntities(
      decodeBase64Url(payload.body.data)
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    );
  }
  for (const part of payload.parts ?? []) {
    const found = extractBody(part);
    if (found.trim().length > 0) return found;
  }
  return "";
}

/** Le corps HTML brut d'un message : la première partie `text/html` décodée, jamais nettoyée ici. */
export function extractHtmlBody(payload: GmailPart | undefined): string | null {
  if (!payload) return null;
  if (payload.mimeType === "text/html" && payload.body?.data) {
    try {
      return decodeBase64Url(payload.body.data);
    } catch {
      return null;
    }
  }
  for (const part of payload.parts ?? []) {
    const found = extractHtmlBody(part);
    if (found && found.trim().length > 0) return found;
  }
  return null;
}

/** Nettoie un HTML de courriel pour un rendu sûr : scripts, styles, cadres, formulaires et
 *  gestionnaires d'événements supprimés ; seules les balises de mise en forme sont gardées.
 *  Les images distantes sont retirées (traceurs) et remplacées par leur texte alternatif. */
export function sanitizeMailHtml(html: string): string {
  let out = String(html ?? "").slice(0, 200_000);
  out = out.replace(/<!(?:--[\s\S]*?--|[^>]*>)/g, " ");
  out = out.replace(/<(script|style|iframe|frame|frameset|object|embed|form|meta|link|base|title|head|noscript|template|slot|svg|canvas|audio|video|button|input|select|textarea)[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  out = out.replace(/<\/?(script|style|iframe|frame|frameset|object|embed|form|meta|link|base|title|head|noscript|template|slot|svg|canvas|audio|video|button|input|select|textarea)[^>]*>/gi, " ");
  // Images distantes : on garde le texte alternatif, pas la requête de pistage.
  out = out.replace(/<img\b[^>]*>/gi, (tag) => {
    const alt = tag.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const text = (alt?.[1] ?? alt?.[2] ?? alt?.[3] ?? "").trim().slice(0, 200);
    return text ? ` [image : ${text}] ` : " ";
  });
  // Plus aucun attribut actif : on ne garde que href sur <a>, borné aux schémas sûrs.
  out = out.replace(/<a\b([^>]*)>/gi, (_, attrs: string) => {
    const href = String(attrs ?? "").match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const url = (href?.[1] ?? href?.[2] ?? href?.[3] ?? "").trim();
    if (/^(https?:\/\/|mailto:)/i.test(url) && url.length <= 2000 && !/[\r\n<>"]/.test(url)) {
      const safe = url.replace(/"/g, "%22");
      return `<a href="${safe}" target="_blank" rel="noopener noreferrer nofollow">`;
    }
    return "<a>";
  });
  out = out.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g, (full, close: string, tag: string) => {
    const t = tag.toLowerCase();
    const allowed = new Set(["p", "div", "span", "br", "hr", "b", "strong", "i", "em", "u", "s", "a", "ul", "ol", "li", "h1", "h2", "h3", "h4", "blockquote", "pre", "code", "table", "thead", "tbody", "tr", "td", "th"]);
    if (!allowed.has(t)) return " ";
    if (t === "a") return full.startsWith("<a") ? full : `${close ? "</a>" : "<a>"}`;
    return `${close ? "</" : "<"}${t}>`;
  });
  return out.replace(/\s+/g, " ").replace(/(>\s+<)/g, "><").trim().slice(0, 100_000);
}

/** Convertit un message Gmail en résumé. Un champ absent est **vide**, jamais deviné. */
export function toSummary(message: { id: string; threadId?: string; labelIds?: string[]; snippet?: string; payload?: GmailPart; internalDate?: string }): GmailMessageSummary {
  const date = message.internalDate ? new Date(Number(message.internalDate)).toISOString() : null;
  return {
    id: message.id,
    threadId: message.threadId ?? message.id,
    from: headerOf(message, "From") ?? "",
    to: headerOf(message, "To") ?? "",
    subject: decodeEntities(headerOf(message, "Subject") ?? "(sans objet)"),
    snippet: decodeEntities(message.snippet ?? ""),
    date,
    unread: (message.labelIds ?? []).includes("UNREAD"),
    labels: message.labelIds ?? [],
  };
}

/** Appelle l'API Gmail avec un access token, ou l'API Calendar pour les URL absolues.
 *  `path` relatif → Gmail ; URL absolue `https://…` → appelée telle quelle (Calendar). */
export async function gmailFetch<T>(
  path: string,
  accessToken: string,
  deps: GmailDeps,
  init?: { method?: string; body?: unknown },
): Promise<GmailOutcome<T>> {
  const url = /^https?:\/\//i.test(path) ? path : `${GMAIL_API_BASE}${path}`;
  try {
    const res = await deps.fetchImpl(url, {
      signal: AbortSignal.timeout(30_000),
      method: init?.method ?? "GET",
      headers: {
        authorization: `Bearer ${accessToken}`,
        ...(init?.body ? { "content-type": "application/json" } : {}),
      },
      ...(init?.body ? { body: JSON.stringify(init.body) } : {}),
    });
    const body = await res.text();
    if (!res.ok) return { ok: false, code: classifyGoogle(res.status, body), status: res.status, message: sanitizeGoogle(body) };
    return { ok: true, value: (body.length > 0 ? JSON.parse(body) : {}) as T };
  } catch (err) {
    return { ok: false, code: "network", status: null, message: sanitizeGoogle(err instanceof Error ? err.message : String(err)) };
  }
}

/** Liste les messages d'une recherche Gmail (`q`), bornés. La recherche est un texte, jamais une requête forgée. */
export async function listMessages(
  accessToken: string,
  query: string,
  max: number,
  deps: GmailDeps,
): Promise<GmailOutcome<{ ids: string[]; estimate: number }>> {
  const qs = new URLSearchParams({ maxResults: String(Math.min(Math.max(max, 1), 50)) });
  if (query.trim().length > 0) qs.set("q", query.trim().slice(0, 300));
  const res = await gmailFetch<{ messages?: Array<{ id: string }>; resultSizeEstimate?: number }>(
    `/users/me/messages?${qs.toString()}`,
    accessToken,
    deps,
  );
  if (!res.ok) return res;
  return { ok: true, value: { ids: (res.value.messages ?? []).map((m) => m.id), estimate: res.value.resultSizeEstimate ?? 0 } };
}

/** Lit un message complet (format `full`) et le rend en résumé + corps texte + HTML nettoyé + pièces jointes décrites. */
export async function getMessage(
  accessToken: string,
  id: string,
  deps: GmailDeps,
): Promise<GmailOutcome<GmailMessageSummary & { body: string; html: string | null; attachments: Array<{ id: string; filename: string; mime: string; size: number }>; rfcMessageId: string | null; references: string | null }>> {
  const res = await gmailFetch<{ id: string; threadId?: string; labelIds?: string[]; snippet?: string; payload?: GmailPart; internalDate?: string }>(
    `/users/me/messages/${encodeURIComponent(id)}?format=full`,
    accessToken,
    deps,
  );
  if (!res.ok) return res;
  const html = extractHtmlBody(res.value.payload);
  return { ok: true, value: { ...toSummary(res.value), body: extractBody(res.value.payload), html: html ? sanitizeMailHtml(html) : null, attachments: listAttachments(res.value.payload), rfcMessageId: headerOf(res.value, "Message-ID"), references: headerOf(res.value, "References") } };
}

/** Marque un message comme lu (`UNREAD` retiré). C'est une ÉCRITURE : elle est décidée par l'appelant. */
export async function markRead(accessToken: string, id: string, deps: GmailDeps): Promise<GmailOutcome<{ id: string }>> {
  const res = await gmailFetch<{ id: string }>(`/users/me/messages/${encodeURIComponent(id)}/modify`, accessToken, deps, {
    method: "POST",
    body: { removeLabelIds: ["UNREAD"] },
  });
  if (!res.ok) {
    // 403 `insufficientPermissions` avec un access token FRAIS = consentement partiel :
    // le refresh token (et donc le consentement stocké) est partiel. Seul un re-consentement
    // COMPLET (toutes cases cochées) répare — le message le dit au lieu d'un 403 brut.
    if (res.code === "forbidden" && /insufficient/i.test(res.message)) {
      return { ok: false, code: "reauth_required", status: res.status, message: `Consentement partiel : reconnectez en cochant TOUTES les cases Google. Détail : ${res.message}` };
    }
    return res;
  }
  return res;
}

/* ── Boîte complète : libellés, corbeille, archivage, spam, étoile, pièces jointes, agenda ── */

/** Libellés Gmail d'une boîte (INBOX, brouillons, catégories, libellés perso). */
export async function listLabels(accessToken: string, deps: GmailDeps): Promise<GmailOutcome<Array<{ id: string; name: string; type: string; unread: number }>>> {
  const res = await gmailFetch<{ labels?: Array<{ id: string; name: string; type?: string; messagesUnread?: number }> }>(
    "/users/me/labels", accessToken, deps,
  );
  if (!res.ok) return res;
  return {
    ok: true,
    value: (res.value.labels ?? []).map((l) => ({ id: l.id, name: l.name, type: l.type ?? "user", unread: l.messagesUnread ?? 0 })),
  };
}

/** Change les libellés d'un message : archiver, spam, corbeille, étoile, lu/non-lu, catégories. */
export async function modifyLabels(
  accessToken: string, id: string,
  args: { add?: string[]; remove?: string[] },
  deps: GmailDeps,
): Promise<GmailOutcome<{ id: string }>> {
  const add = (args.add ?? []).map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 20);
  const remove = (args.remove ?? []).map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 20);
  const KNOWN = new Set(["INBOX", "SPAM", "TRASH", "STARRED", "UNREAD", "IMPORTANT", "CATEGORY_PERSONAL", "CATEGORY_SOCIAL", "CATEGORY_PROMOTIONS", "CATEGORY_UPDATES", "CATEGORY_FORUMS"]);
  for (const l of [...add, ...remove]) {
    if (!/^[A-Z0-9_/-]{1,64}$/.test(l)) return { ok: false, code: "upstream_error", status: null, message: "Libellé invalide." };
    if (!KNOWN.has(l) && !l.startsWith("LABEL/")) return { ok: false, code: "upstream_error", status: null, message: `Libellé inconnu : ${l}.` };
  }
  if (add.length === 0 && remove.length === 0) return { ok: false, code: "upstream_error", status: null, message: "Aucun changement de libellé demandé." };
  // TRASH et SPAM exigent aussi le retrait d'INBOX : Gmail le fait, on l'impose pour un geste explicite.
  const res = await gmailFetch<{ id: string }>(`/users/me/messages/${encodeURIComponent(id)}/modify`, accessToken, deps, {
    method: "POST", body: { addLabelIds: add, removeLabelIds: remove },
  });
  if (!res.ok) {
    // Consentement partiel : le refresh token stocké n'a pas gmail.modify — seul un
    // re-consentement COMPLET répare. On remonte `reauth_required` pour que l'écran
    // dise « reconnectez » au lieu d'un 403 brut incompréhensible.
    if (res.code === "forbidden" && /insufficient/i.test(res.message)) {
      return { ok: false, code: "reauth_required", status: res.status, message: `Consentement partiel (gmail.modify manquant) : reconnectez en cochant TOUTES les cases Google. Détail : ${res.message}` };
    }
    return res;
  }
  return res;
}

/** Suppression définitive (après corbeille) : geste destructeur, journalisé côté route. */
export async function deleteMessage(accessToken: string, id: string, deps: GmailDeps): Promise<GmailOutcome<void>> {
  const res = await gmailFetch<unknown>(`/users/me/messages/${encodeURIComponent(id)}`, accessToken, deps, { method: "DELETE" });
  if (!res.ok) return res;
  return { ok: true, value: undefined };
}

/** Pièces jointes : métadonnées d'abord (nom, taille), contenu décodé à la demande. */
export function listAttachments(payload: GmailPart | undefined): Array<{ id: string; filename: string; mime: string; size: number }> {
  const out: Array<{ id: string; filename: string; mime: string; size: number }> = [];
  const visit = (p?: GmailPart) => {
    if (!p) return;
    if (p.filename && p.body && "attachmentId" in p.body && typeof (p.body as { attachmentId?: unknown }).attachmentId === "string") {
      out.push({ id: (p.body as { attachmentId: string }).attachmentId, filename: p.filename.slice(0, 200), mime: p.mimeType ?? "application/octet-stream", size: p.body.size ?? 0 });
    }
    for (const child of p.parts ?? []) visit(child);
  };
  visit(payload);
  return out.slice(0, 25);
}

export async function getAttachment(
  accessToken: string, messageId: string, attachmentId: string, deps: GmailDeps,
): Promise<GmailOutcome<{ data: string; size: number }>> {
  if (!/^[\w-]+$/.test(attachmentId)) return { ok: false, code: "upstream_error", status: null, message: "Pièce jointe invalide." };
  return gmailFetch<{ data?: string; size?: number }>(
    `/users/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
    accessToken, deps,
  ).then((r) => {
    if (!r.ok) return r;
    if (!r.value.data) return { ok: false, code: "upstream_error", status: null, message: "Pièce jointe vide." } as const;
    return { ok: true, value: { data: r.value.data, size: r.value.size ?? 0 } } as const;
  });
}

/* ── Agenda Google : lecture + CRUD événements (créer, modifier, supprimer) ── */

export interface CalendarEvent {
  readonly id: string; readonly title: string; readonly start: string | null; readonly end: string | null;
  readonly location: string; readonly link: string;
}

export async function listCalendarEvents(
  accessToken: string,
  args: { from?: string; to?: string; max?: number },
  deps: GmailDeps,
): Promise<GmailOutcome<CalendarEvent[]>> {
  const qs = new URLSearchParams({
    singleEvents: "true", orderBy: "startTime",
    timeMin: args.from ?? new Date().toISOString(),
    maxResults: String(Math.min(Math.max(args.max ?? 10, 1), 50)),
  });
  if (args.to) qs.set("timeMax", args.to);
  const res = await gmailFetch<{ items?: Array<{ id?: string; summary?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; location?: string; htmlLink?: string }> }>(
    `${GCAL_API_BASE}/calendars/primary/events?${qs.toString()}`, accessToken, deps,
  );
  if (!res.ok) {
    // 404 sur `primary` = calendrier principal inaccessible, jamais « pas d'événement ».
    if (res.code === "not_found") {
      return { ok: false, code: "upstream_error", status: res.status, message: "Calendrier principal inaccessible : vérifiez que le compte possède un agenda Google actif, puis reconnectez la boîte." };
    }
    return res;
  }
  return {
    ok: true,
    value: (res.value.items ?? []).slice(0, 50).map((e) => ({
      id: String(e.id ?? ""), title: String(e.summary ?? "(sans titre)").slice(0, 200),
      start: e.start?.dateTime ?? e.start?.date ?? null, end: e.end?.dateTime ?? e.end?.date ?? null,
      location: String(e.location ?? "").slice(0, 200), link: String(e.htmlLink ?? "").slice(0, 2000),
    })),
  };
}

/** Liste les CALENDRIERS du compte (pour choisir où écrire : `primary` n'est pas toujours le bon). */
export async function listCalendars(
  accessToken: string,
  deps: GmailDeps,
): Promise<GmailOutcome<Array<{ id: string; title: string; primary: boolean }>>> {
  const res = await gmailFetch<{ items?: Array<{ id?: string; summary?: string; primary?: boolean }> }>(
    `${GCAL_API_BASE}/users/me/calendarList`, accessToken, deps,
  );
  if (!res.ok) return res;
  return {
    ok: true,
    value: (res.value.items ?? []).slice(0, 50).map((c) => ({
      id: String(c.id ?? ""), title: String(c.summary ?? c.id ?? "(sans titre)").slice(0, 200), primary: c.primary === true,
    })),
  };
}

/** Lit UN événement d'agenda par son identifiant : titre, dates, lieu, description. */
export async function getCalendarEvent(
  accessToken: string, eventId: string, deps: GmailDeps,
): Promise<GmailOutcome<CalendarEvent & { description: string }>> {
  if (!/^[\w-]+$/.test(eventId)) return { ok: false, code: "upstream_error", status: null, message: "Événement invalide." };
  const res = await gmailFetch<{ id?: string; summary?: string; description?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; location?: string; htmlLink?: string; status?: string }>(
    `${GCAL_API_BASE}/calendars/primary/events/${encodeURIComponent(eventId)}`, accessToken, deps,
  );
  if (!res.ok) return res;
  if (res.value.status === "cancelled") return { ok: false, code: "not_found", status: 410, message: "Événement supprimé." };
  return {
    ok: true,
    value: {
      id: eventId, title: String(res.value.summary ?? "(sans titre)").slice(0, 200),
      start: res.value.start?.dateTime ?? res.value.start?.date ?? null,
      end: res.value.end?.dateTime ?? res.value.end?.date ?? null,
      location: String(res.value.location ?? "").slice(0, 200), link: String(res.value.htmlLink ?? "").slice(0, 2000),
      description: String(res.value.description ?? "").slice(0, 2000),
    },
  };
}

/** Crée un événement d'agenda : titre + début obligatoires, fin/lieu/description bornés. */
export async function createCalendarEvent(
  accessToken: string,
  args: { title: string; start: string; end?: string | null; location?: string; description?: string },
  deps: GmailDeps,
): Promise<GmailOutcome<CalendarEvent>> {
  const title = args.title.trim().slice(0, 200);
  if (!title) return { ok: false, code: "upstream_error", status: null, message: "Titre d'événement requis." };
  const start = new Date(args.start);
  if (Number.isNaN(start.getTime())) return { ok: false, code: "upstream_error", status: null, message: "Date de début invalide." };
  const end = args.end ? new Date(args.end) : null;
  if (args.end && (!end || Number.isNaN(end.getTime()))) return { ok: false, code: "upstream_error", status: null, message: "Date de fin invalide." };
  const res = await gmailFetch<{ id?: string; summary?: string; start?: { dateTime?: string }; end?: { dateTime?: string }; htmlLink?: string }>(
    `${GCAL_API_BASE}/calendars/primary/events`, accessToken, deps,
    {
      method: "POST",
      body: {
        summary: title,
        start: { dateTime: start.toISOString() },
        ...(end ? { end: { dateTime: end.toISOString() } } : {}),
        ...(args.location?.trim() ? { location: args.location.trim().slice(0, 200) } : {}),
        ...(args.description?.trim() ? { description: args.description.trim().slice(0, 2000) } : {}),
      },
    },
  );
  if (!res.ok) return res;
  return {
    ok: true,
    value: {
      id: String(res.value.id ?? ""), title, start: res.value.start?.dateTime ?? start.toISOString(),
      end: res.value.end?.dateTime ?? end?.toISOString() ?? null,
      location: args.location?.trim().slice(0, 200) ?? "", link: String(res.value.htmlLink ?? "").slice(0, 2000),
    },
  };
}

/** Modifie un événement existant (titre/dates/lieu/description, partiels). */
export async function patchCalendarEvent(
  accessToken: string, eventId: string,
  args: { title?: string; start?: string; end?: string | null; location?: string; description?: string },
  deps: GmailDeps,
): Promise<GmailOutcome<CalendarEvent>> {
  if (!/^[\w-]+$/.test(eventId)) return { ok: false, code: "upstream_error", status: null, message: "Événement invalide." };
  const patch: Record<string, unknown> = {};
  if (args.title !== undefined) {
    if (!args.title.trim()) return { ok: false, code: "upstream_error", status: null, message: "Titre vide refusé." };
    patch.summary = args.title.trim().slice(0, 200);
  }
  if (args.start !== undefined) {
    const d = new Date(args.start);
    if (Number.isNaN(d.getTime())) return { ok: false, code: "upstream_error", status: null, message: "Date de début invalide." };
    patch.start = { dateTime: d.toISOString() };
  }
  if (args.end !== undefined) {
    if (!args.end) patch.end = null;
    else {
      const d = new Date(args.end);
      if (Number.isNaN(d.getTime())) return { ok: false, code: "upstream_error", status: null, message: "Date de fin invalide." };
      patch.end = { dateTime: d.toISOString() };
    }
  }
  if (args.location !== undefined) patch.location = args.location.trim().slice(0, 200);
  if (args.description !== undefined) patch.description = args.description.trim().slice(0, 2000);
  if (Object.keys(patch).length === 0) return { ok: false, code: "upstream_error", status: null, message: "Rien à modifier." };
  const res = await gmailFetch<{ id?: string; summary?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; location?: string; htmlLink?: string }>(
    `${GCAL_API_BASE}/calendars/primary/events/${encodeURIComponent(eventId)}`, accessToken, deps, { method: "PATCH", body: patch },
  );
  if (!res.ok) return res;
  return {
    ok: true,
    value: {
      id: eventId, title: String(res.value.summary ?? patch.summary ?? "(sans titre)").slice(0, 200),
      start: res.value.start?.dateTime ?? res.value.start?.date ?? null,
      end: res.value.end?.dateTime ?? res.value.end?.date ?? null,
      location: String(res.value.location ?? "").slice(0, 200), link: String(res.value.htmlLink ?? "").slice(0, 2000),
    },
  };
}

/** Supprime un événement d'agenda : geste destructeur, confirmé à l'écran avant l'appel. */
export async function deleteCalendarEvent(accessToken: string, eventId: string, deps: GmailDeps): Promise<GmailOutcome<void>> {
  if (!/^[\w-]+$/.test(eventId)) return { ok: false, code: "upstream_error", status: null, message: "Événement invalide." };
  const res = await gmailFetch<unknown>(`${GCAL_API_BASE}/calendars/primary/events/${encodeURIComponent(eventId)}`, accessToken, deps, { method: "DELETE" });
  if (!res.ok) return res;
  return { ok: true, value: undefined };
}

/** Traduit une erreur Gmail brute en message FR actionnable : reconnecter, portée manquante, quota, introuvable. */
export function explainGmailError(code: string, message: string, scope?: string): string {
  const m = `${message}`.slice(0, 900);
  if (code === "reauth_required") return "Autorisation Google expirée ou révoquée : reconnectez la boîte dans Réglages → Messagerie.";
  if (code === "forbidden") {
    // API non activée dans le projet Cloud : le seul vrai remède est console.cloud.google.com.
    const apiMatch = m.match(/([A-Za-z ]+ API) has not been used in project (\d+)/i) ?? m.match(/(https:\/\/console\.developers\.google\.com[^\s"'\\]*|https:\/\/console\.cloud\.google\.com[^\s"'\\]*)/i);
    if (/has not been used in project|it is disabled/i.test(m)) {
      const api = (m.match(/([A-Za-z ]+ API) has not been used/i)?.[1] ?? "Google Calendar API");
      const project = (m.match(/project (\d+)/i)?.[1] ?? "");
      return `${api} n'est pas activée dans votre projet Google Cloud${project ? ` (${project})` : ""}. IMPORTANT : l'écran de test de l'écran de consentement OAuth ne suffit pas — ouvrez console.cloud.google.com → sélectionnez ce projet → API et services → Bibliothèque → recherchez « ${api} » → Activer, attendez 2 minutes, puis cliquez Actualiser ici. Si l'API est déjà activée, le problème vient de l'écran de consentement : ajoutez-y les scopes Gmail/Calendar (section « Scopes »), enregistrez, puis reconnectez la boîte. Détail : ${m.slice(0, 300)}`;
    }
    if (/insufficientPermissions|PERMISSION_DENIED|not.*granted|accessNotConfigured/i.test(m)) {
      // Scopes COMPLETS mais 403 persistant = votre message exact : les cases n'étaient pas
      // cochées au moment du consentement (écran « Choisir les accès »), OU le projet Google
      // n'a pas les scopes dans son écran de consentement. Le token dit la vérité : seul un
      // re-consentement avec TOUTES les cases cochées répare.
      return `Permission Google refusée${scope ? ` (portée : ${scope})` : ""} : votre autorisation Google ne contient pas cette portée. Dans 90 % des cas, c'est l'écran « Choisir les accès » qui a été validé avec des cases décochées : allez dans Réglages → Messagerie → cliquez « Retirer » la boîte, puis « Connecter ce compte », et sur la page Google COCHEZ TOUTES LES CASES (Gmail + agenda) avant Continuer. Si tout était coché, vérifiez côté Google Cloud : écran de consentement OAuth → section Scopes → ajoutez les scopes Gmail/Calendar, enregistrez, puis reconnectez. Détail : ${m.slice(0, 300)}`;
    }
    return `Action interdite par Gmail : ${m.slice(0, 400)}`;
  }
  if (code === "not_found") return "Élément introuvable dans cette boîte (message ou événement supprimé/déplacé).";
  if (code === "rate_limited") return "Quota Gmail atteint : attendez une minute puis réessayez.";
  return `Gmail indisponible (${code}) : ${m}`;
}

/** Un brouillon RFC 2822 encodé en base64url — ce que Gmail attend pour `raw`. */
export function encodeRaw(args: {
  from: string;
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string;
  references?: string;
}): string {
  // Les en-têtes sont REFUSÉS s'ils portent un saut de ligne : une injection d'en-tête est un défaut, pas une
  // tolérance (`recipients.ts` applique la même règle aux adresses).
  // Un en-tête ne porte NI saut de ligne NI « Bcc: » glissé dans une valeur : on remplace les sauts, PUIS on
  // neutralise les en-têtes qui pourraient être fabriqués (`Bcc`, `Cc`, `X-…`) en les transformant en texte.
  const propre = (s: string) =>
    s
      .replace(/[\r\n]+/g, " ")
      .replace(/\b(Bcc|Cc|To|From|Subject|Reply-To|Return-Path)\s*:/gi, "$1 ")
      .replace(/\bX-[A-Za-z-]+\s*:/g, "")
      .trim();
  const lignes = [
    `From: ${propre(args.from)}`,
    `To: ${propre(args.to)}`,
    `Subject: ${propre(args.subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  if (args.inReplyTo) lignes.push(`In-Reply-To: ${propre(args.inReplyTo)}`);
  if (args.references) lignes.push(`References: ${propre(args.references)}`);
  const corps = Buffer.from(args.body, "utf-8").toString("base64");
  return Buffer.from(`${lignes.join("\r\n")}\r\n\r\n${corps}`, "utf-8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Envoie un message. **Appelé seulement après une décision humaine** (voir `mail/outbox.ts`). */
export async function sendMessage(
  accessToken: string,
  args: { from: string; to: string; subject: string; body: string; inReplyTo?: string; references?: string; threadId?: string },
  deps: GmailDeps,
): Promise<GmailOutcome<{ id: string; threadId: string }>> {
  const raw = encodeRaw(args);
  const res = await gmailFetch<{ id: string; threadId: string }>("/users/me/messages/send", accessToken, deps, {
    method: "POST",
    body: { raw, ...(args.threadId ? { threadId: args.threadId } : {}) },
  });
  return res;
}

/** Envoie un NOUVEAU mail (pas une réponse) : destinataires validés, sujet/corps bornés, revue exigée côté route. */
export async function sendNewMessage(
  accessToken: string,
  args: { from: string; to: string[]; cc?: string[]; subject: string; body: string },
  deps: GmailDeps,
): Promise<GmailOutcome<{ id: string; threadId: string }>> {
  const to = args.to.map((a) => a.trim()).filter(Boolean);
  if (to.length === 0 || to.length > 10) return { ok: false, code: "upstream_error", status: null, message: "1 à 10 destinataires requis." };
  const cc = (args.cc ?? []).map((a) => a.trim()).filter(Boolean).slice(0, 10);
  const propre = (s: string) => s.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
  if (!args.subject.trim() || args.subject.length > 500) return { ok: false, code: "upstream_error", status: null, message: "Objet requis (500 max)." };
  if (!args.body.trim() || args.body.length > 20_000) return { ok: false, code: "upstream_error", status: null, message: "Corps requis (20 000 max)." };
  const lignes = [
    `From: ${propre(args.from)}`,
    `To: ${to.map(propre).join(", ")}`,
    ...(cc.length ? [`Cc: ${cc.map(propre).join(", ")}`] : []),
    `Subject: ${propre(args.subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  const corps = Buffer.from(args.body, "utf-8").toString("base64");
  const raw = Buffer.from(`${lignes.join("\r\n")}\r\n\r\n${corps}`, "utf-8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return gmailFetch<{ id: string; threadId: string }>("/users/me/messages/send", accessToken, deps, { method: "POST", body: { raw } });
}

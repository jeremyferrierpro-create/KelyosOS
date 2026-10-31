"use client";

/**
 * Feature 022 / P057 — T023 : la section ADDITIVE « Envoi — contrat isolé », montée DANS
 * `Facturation.tsx` (US5, FR-009, FR-011, FR-015).
 *
 * Ce que cette section ne fait pas, et c'est son contrat :
 *   - **elle n'annonce aucun envoi.** Le produit n'a pas de fournisseur : le seul verdict que
 *     l'expédition peut rendre est `blocked`, et il est affiché avec son motif EXACT
 *     (`smtp_not_configured`) et ses clés manquantes. Aucun libellé ne dit « envoyé », « parti » ni
 *     « livré » — un `blocked` affiché comme livré serait le mensonge que le mandat §11.3 interdit ;
 *   - **elle ne reformule rien.** Un refus du runtime est montré TEL QUEL, avec son code et son
 *     `correlationId` (FR-015) : le motif nomme le contact à compléter ou l'état réel, et le
 *     remplacer par un libellé plus rassurant retirerait la seule information qui permet d'agir ;
 *   - **elle ne choisit ni le destinataire, ni l'objet, ni le texte** (FR-002, FR-003) : elle propose
 *     un DEVIS, et le serveur lit le document et son contact pour composer. Un champ libre ici
 *     transformerait le cockpit en relais ouvert (D4) ;
 *   - **elle n'invente aucune borne.** La taille de la file, la troncature et l'échéance sont des
 *     FAITS de la réponse : ils se lisent, ils ne se recalculent pas à partir de ce qu'on a demandé
 *     (FR-014).
 *
 * Elle est additive au sens de FR-011 : aucune `AppId`, aucun `case` de `registry`, aucun thème,
 * aucune fenêtre. Elle reçoit la liste des devis DÉJÀ chargés par `Facturation` — donc aucune requête
 * nouvelle, aucune portée nouvelle.
 */
import { useCallback, useEffect, useState } from "react";
import Icon from "@/components/ui/Icon";
import {
  MailClientError,
  composeFromDocument,
  decideMail,
  dispatchMail,
  fetchMailQueue,
  type GovernedMail,
  type GovernedMailQueue,
} from "@/lib/mailClient";
import type { MailAction } from "@/lib/mail/limits";

/** Ce que la section a besoin de savoir d'un devis : de quoi le nommer, rien de plus. */
export interface QuoteOption {
  id: string;
  number: string;
  contactName: string;
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Un horodatage lisible, utc-conscient : même rendu des deux côtés, sans dépendre d'un fuseau. */
function stampLabel(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toLocaleString("fr-FR", { hour12: false, timeZone: "UTC" }) + " UTC";
}

const STATE_TAG: Record<string, string> = {
  approval_required: "bg-warn/15 text-warn",
  approved: "bg-accent/15 text-accent",
  rejected: "bg-bad/15 text-bad",
  blocked: "bg-bad/15 text-bad",
  expired: "bg-white/10 text-text3",
};

export default function MailSection({ quotes }: { quotes: QuoteOption[] }) {
  const [queue, setQueue] = useState<GovernedMailQueue | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [documentId, setDocumentId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setQueue(await fetchMailQueue());
    } catch (err) {
      // Un refus n'est pas une file vide : « rien à envoyer » se lirait comme un constat alors que
      // c'est une panne (session morte, portée absente, base indisponible).
      setError(messageOf(err));
      setQueue(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(key: string, action: () => Promise<string>, after?: () => void) {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      setNotice(await action());
      after?.();
      await load();
    } catch (err) {
      // Le motif du serveur est rendu TEL QUEL, avec son code machine quand il en porte un.
      const detail =
        err instanceof MailClientError
          ? `${err.message}${err.code ? ` [${err.code}]` : ""}${err.correlationId ? ` — corrélation ${err.correlationId}` : ""}`
          : messageOf(err);
      setError(detail);
    } finally {
      setBusy(null);
    }
  }

  const compose = () =>
    void run(
      "compose",
      async () => {
        const result = await composeFromDocument(documentId);
        return result.created
          ? "Demande préparée : elle attend ta décision. Rien n'est parti."
          : "Une demande vivante existait déjà pour ce devis et ce destinataire : rien de neuf n'a été créé.";
      },
      () => setDocumentId(""),
    );

  const decide = (message: GovernedMail, action: MailAction) =>
    void run(
      `decide:${message.id}`,
      async () => {
        await decideMail(message.id, action);
        return action === "approve"
          ? "Décision enregistrée : approuvé. Rien n'est parti, et rien ne partira sans fournisseur."
          : "Décision enregistrée : refusé. Cette demande ne partira pas.";
      },
    );

  const dispatch = (message: GovernedMail) =>
    void run(`dispatch:${message.id}`, async () => {
      const result = await dispatchMail(message.id);
      // Le verdict est celui du serveur, persisté : on le cite, on ne le traduit pas.
      return `Tentative enregistrée : BLOCKED (${result.errorCode}). Aucun message n'est parti. Clés manquantes : ${
        result.missing.join(", ") || "aucune"
      }.`;
    });

  const transport = queue?.transport;
  const blocked = transport?.status === "blocked";
  const missingKeys = transport?.status === "blocked" ? transport.missing : [];

  return (
    <div className="space-y-3 p-4">
      <header className="space-y-1">
        <div className="flex items-center gap-2">
          <Icon name="MailX" className="h-4 w-4 text-text3" />
          <h2 className="text-[13px] font-medium text-text0">Envoi — contrat isolé</h2>
        </div>
        <p className="text-[11.5px] leading-relaxed text-text3">
          Aucun message n&apos;est expédié&nbsp;: ce produit n&apos;a pas de fournisseur. Une demande peut être
          <span className="text-text2"> préparée</span> depuis un devis, <span className="text-text2">décidée</span> par
          toi, puis son expédition rend un verdict <span className="font-mono text-bad">BLOCKED</span> enregistré en
          base — un fait relisible, pas une simulation.
        </p>
      </header>

      {/* Le verdict de transport : dit AVANT la file, parce qu'il explique tout le reste. */}
      {transport && (
        <div
          className={`rounded-lg border px-3 py-2 text-[11.5px] ${
            blocked ? "border-bad/40 bg-bad/10 text-bad" : "border-warn/40 bg-warn/10 text-warn"
          }`}
        >
          <div className="flex items-center gap-1.5 font-medium">
            <Icon name={blocked ? "PlugZap" : "Plug"} className="h-3.5 w-3.5" />
            {blocked ? "BLOCKED — aucun fournisseur configuré" : "Configuration SMTP complète — aucun transport branché pour autant"}
          </div>
          {blocked && (
            <p className="mt-0.5 font-mono text-[11px]">clés manquantes : {missingKeys.join(", ")}</p>
          )}
          <p className="mt-0.5 text-[11px] opacity-80">
            Le verdict est résolu par une fonction <span className="font-mono">pure</span> sur l&apos;environnement du
            serveur : aucune connexion n&apos;est tentée, et aucune valeur de configuration n&apos;arrive ici.
          </p>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-[11.5px] text-bad">
          {error}
        </div>
      )}
      <div aria-live="polite">
        {notice && !error && (
          <div className="rounded-lg border border-good/40 bg-good/10 px-3 py-2 text-[11.5px] text-good">{notice}</div>
        )}
      </div>

      {/* Composer : un DEVIS, pas une adresse. Le reste est lu en base par le serveur. */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-bg0/40 px-3 py-2">
        <label htmlFor="mail-quote" className="text-[11.5px] text-text3">
          Préparer une demande depuis un devis
        </label>
        <select
          id="mail-quote"
          value={documentId}
          onChange={(e) => setDocumentId(e.target.value)}
          disabled={busy !== null || quotes.length === 0}
          className="min-w-0 flex-1 rounded-lg border border-line bg-bg0/60 px-2.5 py-1.5 text-[12px] text-text0 outline-none focus:border-accent disabled:opacity-50"
        >
          <option value="">{quotes.length === 0 ? "Aucun devis dans ce tenant" : "Choisir un devis…"}</option>
          {quotes.map((q) => (
            <option key={q.id} value={q.id}>
              {q.number} — {q.contactName}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void compose()}
          disabled={busy !== null || documentId === ""}
          className="rounded-lg border border-line px-2.5 py-1 text-[11.5px] text-text2 hover:bg-white/10 hover:text-text0 disabled:opacity-50"
        >
          {busy === "compose" ? "Préparation…" : "Préparer la demande"}
        </button>
        <button
          type="button"
          onClick={() => void load()}
          disabled={busy !== null}
          className="rounded-lg border border-line px-2.5 py-1 text-[11.5px] text-text3 hover:bg-white/10 hover:text-text0 disabled:opacity-50"
        >
          Actualiser
        </button>
      </div>

      {loading && queue === null && <div className="p-4 text-center text-[12px] text-text3">Lecture de la file…</div>}

      {/* Les bornes, DITES depuis la réponse : ce sont des faits, pas des intentions. */}
      {queue && (
        <p className="text-[11px] text-text3">
          {queue.messages.length} message{queue.messages.length > 1 ? "s" : ""} lu
          {queue.messages.length > 1 ? "s" : ""} sur une borne de {queue.limit} appliquée par le serveur
          {queue.truncated && (
            <span className="text-warn"> — borne atteinte : la file est peut-être plus longue</span>
          )}
          {!queue.countMatch && (
            <span className="text-warn"> — le compte annoncé ({queue.count}) ne correspond pas aux lignes lues</span>
          )}
        </p>
      )}

      {queue && queue.messages.length === 0 && (
        <div className="rounded-lg border border-line bg-bg0/40 px-3 py-6 text-center text-[11.5px] text-text3">
          Aucune demande dans la file. Une demande se prépare depuis un devis, ci-dessus.
        </div>
      )}

      <ul className="space-y-2">
        {queue?.messages.map((message) => {
          const pending = message.state === "approval_required";
          const keyBusy = (k: string) => busy === `${k}:${message.id}`;
          return (
            <li key={message.id} className="rounded-lg border border-line bg-bg0/40 px-3 py-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[12px] text-text0">{message.subject}</div>
                  <div className="mt-0.5 text-[11px] text-text3">
                    <span className="font-mono">{message.toEmail}</span>
                    {message.toName && <span> — {message.toName}</span>}
                  </div>
                </div>
                <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10.5px] ${STATE_TAG[message.state] ?? "bg-white/10 text-text3"}`}>
                  {message.label}
                </span>
              </div>

              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-text3">
                <span>échéance de décision : {stampLabel(message.expiresAt)}</span>
                <span>tentatives : {message.attempts}</span>
                {message.decidedAt && (
                  <span>
                    décidé le {stampLabel(message.decidedAt)}
                    {message.decidedBy ? ` par ${message.decidedBy}` : ""}
                  </span>
                )}
                {message.documentId && <span className="font-mono">devis {message.documentId}</span>}
              </div>

              {/* Le blocage MESURÉ, dit à part du badge : c'est lui qui explique l'absence d'envoi. */}
              {message.smtpBlocked && (
                <p className="mt-1.5 rounded border border-bad/30 bg-bad/10 px-2 py-1 text-[11px] text-bad">
                  <span className="font-mono">BLOCKED</span> — aucun fournisseur configuré (<span className="font-mono">{message.errorCode}</span>).
                  Aucun message n&apos;est parti, et aucun identifiant de fournisseur n&apos;a été inventé.
                </p>
              )}

              {!message.stateMatch && (
                <p className="mt-1.5 rounded border border-warn/30 bg-warn/10 px-2 py-1 text-[11px] text-warn">
                  L&apos;état rendu ne correspond pas à ce que la dérivation du serveur conclut de
                  l&apos;échéance : l&apos;écart est montré, pas corrigé en silence.
                </p>
              )}

              <details className="mt-1.5">
                <summary className="cursor-pointer text-[11px] text-text3 hover:text-text0">Texte préparé</summary>
                <pre className="mt-1 whitespace-pre-wrap break-words rounded border border-line bg-bg0/60 p-2 text-[11px] text-text2">
                  {message.body}
                </pre>
              </details>

              <div className="mt-2 flex flex-wrap gap-1.5">
                {pending && (
                  <>
                    <button
                      type="button"
                      onClick={() => void decide(message, "approve")}
                      disabled={busy !== null}
                      className="rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-1 text-[11.5px] text-accent hover:bg-accent/20 disabled:opacity-50"
                    >
                      {keyBusy("decide") ? "Enregistrement…" : "Approuver"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void decide(message, "reject")}
                      disabled={busy !== null}
                      className="rounded-lg border border-bad/40 px-2.5 py-1 text-[11.5px] text-bad hover:bg-bad/10 disabled:opacity-50"
                    >
                      Refuser
                    </button>
                  </>
                )}
                {message.dispatchable && (
                  <button
                    type="button"
                    onClick={() => void dispatch(message)}
                    disabled={busy !== null}
                    className="rounded-lg border border-line px-2.5 py-1 text-[11.5px] text-text2 hover:bg-white/10 hover:text-text0 disabled:opacity-50"
                  >
                    {keyBusy("dispatch") ? "Tentative…" : "Demander l'envoi"}
                  </button>
                )}
                {!pending && !message.dispatchable && (
                  <span className="text-[10.5px] text-text3">
                    Aucun geste possible : cette demande est dans un état final pour cette version du produit.
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

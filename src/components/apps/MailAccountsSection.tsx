"use client";

/**
 * Moteur `#18` — **section « Messagerie » des Réglages** (geste F du 08/11/2026).
 *
 * Ce que cet écran fait, et ce qu'il ne fait PAS — écrit ici plutôt que laissé implicite :
 *
 *  - il **lit** les boîtes du tenant (`GET /api/mail/accounts`, portée `mail:read`) et **n'invente aucun état** :
 *    `connected` / `reauth_required` / `disabled` viennent du serveur, dérivés de faits stockés ;
 *  - il n'affiche **aucun jeton** : la vue serveur n'en porte pas, et le parseur client **refuserait** un champ
 *    `refreshToken` s'il apparaissait ;
 *  - il **ne demande aucun mot de passe** : Gmail se connecte par **consentement OAuth**, et un champ mot de passe
 *    serait un mensonge affiché. Le bouton ouvre la page Google, l'utilisateur y consent, et le retour écrit la
 *    boîte côté serveur ;
 *  - il **dit pourquoi** le bouton ne marche pas quand les identifiants Google manquent (le serveur rend
 *    `oauth.configured = false` et le **nom** de la clé absente) ;
 *  - un appel au montage a lieu **uniquement** quand l'écran Réglages est ouvert (la section est montée par
 *    l'écran) : aucun sondeur périodique, aucun appel en arrière-plan ;
 *  - il ne supprime **jamais** une boîte sans confirmation explicite, et la suppression retire le jeton chiffré.
 */

import { useCallback, useEffect, useState } from "react";
import Icon from "@/components/ui/Icon";
import { IS_STATIC } from "@/lib/env";
import {
  accountBadge,
  hasAgendaScope,
  parseAccountsResponse,
  parseConsentResponse,
  type ClientMailAccount,
  type ClientMailAccounts,
} from "@/lib/mailAccountsClient";

type Status = "loading" | "ready" | "error" | "static";

interface Failure {
  title: string;
  detail: string;
}

/** Les refus sont TRADUITS, pas recopiés : chaque statut a une phrase qui dit quoi faire. */
function describeError(status: number): Failure {
  if (status === 401) return { title: "Session expirée", detail: "Reconnecte-toi pour voir tes boîtes de messagerie." };
  if (status === 403) {
    return {
      title: "Droit insuffisant",
      detail: "Ce compte ne porte pas la portée mail:read — la liste des boîtes ne lui est pas ouverte.",
    };
  }
  if (status === 503) return { title: "Base indisponible", detail: "Le serveur ne peut pas lire les boîtes pour l'instant." };
  return { title: `Erreur ${status}`, detail: "Le serveur n'a pas pu rendre la liste des boîtes." };
}

const TONE: Record<"good" | "warn" | "muted", string> = {
  good: "border-good/40 bg-good/10 text-good",
  warn: "border-warn/40 bg-warn/10 text-warn",
  muted: "border-line bg-bg2 text-text3",
};

export default function MailAccountsSection() {
  const [status, setStatus] = useState<Status>("loading");
  const [data, setData] = useState<ClientMailAccounts | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [email, setEmail] = useState("jeremy.ferrierpro@gmail.com");
  const [label, setLabel] = useState("");

  const load = useCallback(async () => {
    setStatus("loading");
    setFailure(null);
    try {
      const res = await fetch("/api/mail/accounts", { headers: { accept: "application/json" } });
      if (!res.ok) {
        setFailure(describeError(res.status));
        setStatus("error");
        return;
      }
      const json: unknown = await res.json();
      const body = (json as { data?: unknown }).data ?? json;
      const reading = parseAccountsResponse(body);
      if (!reading.ok) {
        setFailure({ title: "Réponse illisible", detail: reading.message });
        setStatus("error");
        return;
      }
      setData(reading.value);
      setStatus("ready");
      // Diagnostic utile à l'écran : une boîte connectée SANS le scope agenda = agenda KO garanti.
      const sansAgenda = reading.value.accounts.filter((a) => a.state === "connected" && !hasAgendaScope(a));
      if (sansAgenda.length > 0) {
        setNotice(`Attention : ${sansAgenda.map((a) => a.email).join(", ")} n'a pas accordé l'agenda Google. Cliquez Reconnecter en cochant toutes les cases, sinon l'agenda restera vide.`);
      }
    } catch (err) {
      setFailure({ title: "Réseau", detail: err instanceof Error ? err.message : String(err) });
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    if (IS_STATIC) {
      setStatus("static");
      return;
    }
    void load();
  }, [load]);

  /** Le consentement Google s'ouvre DANS LE MÊME ONGLET : le retour OAuth doit retrouver la session.
   *  `window.open(..., "_blank")` isole les cookies (partition / tiers bloqués) et Google revient
   *  sur un onglet sans session → le callback redirige vers une erreur « session requise ».
   *  Rien n'est automatisé : l'utilisateur consent chez Google, puis revient par la redirection. */
  const connecter = useCallback(async (targetEmail = email, targetLabel = label) => {
    setBusy("authorize");
    setNotice(null);
    try {
      const res = await fetch("/api/mail/accounts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "authorize", email: targetEmail, label: targetLabel || undefined }),
      });
      const json: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = (json as { error?: { message?: string } }).error?.message ?? `refus ${res.status}`;
        // 403 mail:write sur le compte démo : c'est un CHANGEMENT DE COMPTE qui manque, pas un bug.
        // Le compte à utiliser est celui qui porte mail:write (jeremy.ferrierpro@gmail.com).
        setNotice(res.status === 403 || res.status === 401
          ? `Connexion impossible avec la session actuelle (${message}). Cliquez sur l'avatar en haut à droite → déconnexion, puis reconnectez-vous avec jeremy.ferrierpro@gmail.com et son mot de passe Kelyos, puis revenez ici cliquer « Connecter ce compte ».`
          : `Connexion impossible : ${message}`);
        return;
      }
      const body = (json as { data?: unknown }).data ?? json;
      const reading = parseConsentResponse(body);
      if (!reading.ok) {
        setNotice(reading.message);
        return;
      }
      setNotice("Redirection vers Google — autorisez l'accès (boîte + agenda cochés), vous reviendrez automatiquement ici.");
      window.location.href = reading.consentUrl;
    } catch (err) {
      setNotice(`Connexion impossible : ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(null);
    }
  }, [email, label]);

  const agir = useCallback(
    async (id: string, patch: { isDefault?: boolean; disabled?: boolean }) => {
      setBusy(id);
      try {
        const res = await fetch("/api/mail/accounts", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id, ...patch }),
        });
        if (!res.ok) {
          const json: unknown = await res.json().catch(() => ({}));
          setNotice((json as { error?: { message?: string } }).error?.message ?? `refus ${res.status}`);
          return;
        }
        await load();
      } finally {
        setBusy(null);
      }
    },
    [load],
  );

  const supprimer = useCallback(
    async (account: ClientMailAccount) => {
      // Confirmation explicite : retirer une boîte retire son jeton, ce n'est pas un geste anodin.
      if (!window.confirm(`Retirer la boîte ${account.email} ? Son autorisation sera oubliée.`)) return;
      setBusy(account.id);
      try {
        const res = await fetch(`/api/mail/accounts?id=${encodeURIComponent(account.id)}`, { method: "DELETE" });
        if (!res.ok) {
          setNotice(`Suppression refusée (${res.status}).`);
          return;
        }
        await load();
      } finally {
        setBusy(null);
      }
    },
    [load],
  );

  if (status === "static") {
    return (
      <p className="text-[11px] text-text3">
        Version statique : la messagerie n&apos;est pas branchée. Elle exige un serveur avec base de données.
      </p>
    );
  }

  if (status === "loading") {
    return <p className="text-[11px] text-text3">Lecture des boîtes…</p>;
  }

  if (status === "error" && failure) {
    const sessionRequise = failure.title === "Session expirée";
    return (
      <div role="alert" className="rounded-lg border border-bad/40 bg-bad/10 p-2 text-[11px]">
        <p className="font-medium text-bad">{failure.title}</p>
        <p className="text-text2">{failure.detail}</p>
        {sessionRequise ? (
          <p className="mt-1.5 text-[11px] text-text2">
            Pour connecter Gmail + Agenda : cliquez sur l&apos;avatar en haut à droite → connectez-vous avec{" "}
            <strong>jeremy.ferrierpro@gmail.com</strong> et votre mot de passe Kelyos (pas le compte démo :
            il n&apos;a pas <code>mail:write</code>), puis revenez ici : le bouton « Connecter ce compte »
            apparaîtra avec l&apos;adresse pré-remplie.
          </p>
        ) : null}
        <button
          type="button"
          onClick={() => void load()}
          className="mt-1.5 rounded-md border border-line px-2 py-1 text-[11px] text-text1 hover:bg-white/5"
        >
          Réessayer
        </button>
      </div>
    );
  }

  const accounts = data?.accounts ?? [];
  const oauth = data?.oauth;

  return (
    <div className="flex flex-col gap-2 text-[12px]">
      {oauth && !oauth.configured ? (
        <p role="status" className="rounded-lg border border-warn/40 bg-warn/10 p-2 text-[11px] text-warn">
          Google n&apos;est pas encore configuré côté serveur : {oauth.reason}. Ajoute les clés dans
          <code className="mx-1">.env.local</code> ou dans Réglages → clés, puis recharge.
        </p>
      ) : null}

      {notice ? (
        <p role="status" className="rounded-lg border border-line bg-bg2 p-2 text-[11px] text-text2">
          {notice}
        </p>
      ) : null}

      <div className="flex flex-col gap-1.5">
        {accounts.length === 0 ? (
          <p className="text-[11px] text-text3">
            Aucune boîte connectée. Kelyos lit et envoie avec <strong>ton</strong> compte Gmail, après ton
            consentement — il ne demande jamais ton mot de passe.
          </p>
        ) : null}
        {accounts.map((a) => {
          const badge = accountBadge(a.state);
          return (
            <div key={a.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-bg1 p-2">
              <Icon name="Mail" size={14} />
              <span className="font-medium text-text0">{a.email}</span>
              {a.label ? <span className="text-text3">· {a.label}</span> : null}
              <span className={`rounded-full border px-1.5 py-0.5 text-[10px] ${TONE[badge.tone]}`}>{badge.label}</span>
              {a.isDefault ? <span className="text-[10px] text-accent">par défaut</span> : null}
              {a.lastAuthError ? (
                <span className="text-[10px] text-warn" title={a.lastAuthError}>
                  {a.lastAuthError.slice(0, 60)}
                </span>
              ) : null}
              <div className="ml-auto flex gap-1">
                {!a.isDefault ? (
                  <button
                    type="button"
                    disabled={busy === a.id}
                    onClick={() => void agir(a.id, { isDefault: true })}
                    className="rounded border border-line px-1.5 py-0.5 text-[10px] text-text1 hover:bg-white/5 disabled:opacity-50"
                  >
                    Par défaut
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={busy === a.id}
                  onClick={() => void agir(a.id, { disabled: a.state !== "disabled" })}
                  className="rounded border border-line px-1.5 py-0.5 text-[10px] text-text1 hover:bg-white/5 disabled:opacity-50"
                >
                  {a.state === "disabled" ? "Réactiver" : "Désactiver"}
                </button>
                {a.state === "reauth_required" ? (
                  <button
                    type="button"
                    disabled={busy === a.id}
                    onClick={() => {
                      setEmail(a.email);
                      void connecter(a.email, a.label ?? "");
                    }}
                    className="rounded border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-[10px] text-warn hover:brightness-110"
                  >
                    Reconnecter
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={busy === a.id}
                  onClick={() => void supprimer(a)}
                  className="rounded border border-bad/40 px-1.5 py-0.5 text-[10px] text-bad hover:bg-bad/10 disabled:opacity-50"
                >
                  Retirer
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-end gap-1.5 rounded-lg border border-line bg-bg1 p-2">
        <label className="flex flex-col gap-0.5 text-[10px] text-text3">
          Adresse Gmail
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="toi@gmail.com"
            className="w-56 rounded border border-line bg-bg2 px-1.5 py-1 text-[11px] text-text0"
          />
        </label>
        <label className="flex flex-col gap-0.5 text-[10px] text-text3">
          Libellé (facultatif)
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Pro, Perso…"
            className="w-32 rounded border border-line bg-bg2 px-1.5 py-1 text-[11px] text-text0"
          />
        </label>
        <button
          type="button"
          onClick={() => void connecter()}
          disabled={busy === "authorize" || email.trim().length === 0 || oauth?.configured === false}
          className="rounded-md border border-accent/40 bg-accent-soft px-2 py-1 text-[11px] text-text0 hover:brightness-110 disabled:opacity-50"
        >
          {busy === "authorize" ? "Préparation…" : "Connecter ce compte"}
        </button>
      </div>

      <p className="text-[10px] text-text3">
        Le consentement Google expire au bout de 7 jours tant que l&apos;application reste en statut
        « Testing » : la boîte passe alors en « à reconnecter », et un clic suffit. Aucun jeton n&apos;est
        affiché, aucun mot de passe n&apos;est demandé. La connexion ouvre Google <strong>dans cet onglet</strong> :
        autorisez, vous reviendrez automatiquement ici.
        {oauth ? (
          <>
            {" "}
            URI de redirection à déclarer chez Google : <code>{oauth.redirectUri}</code> — elle doit être
            enregistrée <strong>à l’identique</strong> dans Google Cloud → Identifiants → URI de redirection
            autorisés (client « theo » / projet theo-502207).
          </>
        ) : null}
      </p>
    </div>
  );
}

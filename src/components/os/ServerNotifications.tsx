"use client";

/**
 * Feature 021 / P056 — T026 : la section ADDITIVE du réveil borné, dans le centre de notifications
 * déjà existant (`Notifications.tsx`).
 *
 * Additive au sens strict (FR-013) : **aucune `AppId` nouvelle, aucun `case` de registry, aucune
 * fenêtre, aucun thème** — elle s'accroche au panneau déjà ouvert par le menu. Et les deux origines
 * restent **étiquetées et non fusionnées** (FR-014) : ce bloc est le relevé **persisté du serveur**,
 * le bloc d'en-dessous est le toast **local de session**, en mémoire. Les réunir sous un seul libellé
 * ferait croire qu'un rafraîchissement d'onglet garde trace de ce qui attend une décision.
 *
 * Rien ici ne calcule ce que le domaine calcule :
 *   - l'état affiché vient du **client pur**, qui recalcule déjà avec la **fonction du serveur**
 *     (`stateOf`) et dit lui-même si les deux chemins divergent (`stateMatch`) — un écran qui
 *     dériverait son propre cycle serait une seconde autorité, et elle mentirait avant l'autre ;
 *   - les bornes sont **dites** (`limit`, `defaultHorizonDays`, `asOf`, `horizonDays` du scan) et
 *     viennent de la réponse, jamais d'un littéral d'écran ;
 *   - les **sources non lues avec leur motif**, les **sources tronquées** et la **révocation qui n'a
 *     pas pu être jugée** sont rendues tels quels : un centre qui ne montre que ce qu'il a trouvé
 *     cache ce qu'il n'a pas eu le droit de regarder (FR-010, SC-006, SC-007) ;
 *   - un refus serveur s'affiche **tel quel**, `409` de transition et nom du `CHECK` compris
 *     (FR-008, FR-016) — reformuler « Session expirée » en « aucune alerte » serait le mensonge que
 *     ce feature est venu corriger.
 *
 * Aucun bouton d'approbation, de relance ni d'exécution : `read` et `dismiss` portent sur L'ALERTE,
 * jamais sur l'objet (FR-007, gouvernance « la relance appartient à l'humain »).
 */
import { useCallback, useEffect, useState } from "react";
import Icon from "@/components/ui/Icon";
import {
  dismiss as dismissAlert,
  fetchNotifications,
  markRead,
  runScan,
  type GovernedNotification,
  type GovernedListResult,
  type GovernedScanResult,
} from "@/lib/notificationClient";
import { NOTIFICATION_KINDS, type NotificationKind } from "@/lib/notifications/limits";

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Libellés d'écran. Ils sont ICI parce qu'un libellé est une affaire d'interface ; la VALEUR, elle,
 * vient de la liste fermée du domaine (`limits.ts`, vérifiée contre le CHECK de base). Aucun de ces
 * textes ne prétend décrire un état que le code ne connaît pas : la table est indexée sur les treize
 * `kind` exacts, donc un `kind` nouveau serait une erreur de compilation, pas une chaîne vide.
 *
 * Les deux derniers sont ceux de la feature 044 et ne seront **visibles** qu'après l'acte D-1
 * (`drizzle/0032` § 5 applied) : tant que la borne de base reste à onze valeurs, le scan ne peut pas
 * persister une relance ni une échéance — `23514` le refuserait. Rien ici ne simule leur apparition.
 */
const KIND_LABELS: Record<NotificationKind, string> = {
  invoice_overdue: "Facture en retard",
  invoice_due_soon: "Facture à venir",
  deliverable_overdue: "Livrable en retard",
  deliverable_due_soon: "Livrable à venir",
  deliverable_blocked: "Livrable bloqué",
  approval_pending: "Approbation en attente",
  approval_expiring: "Approbation sur le point d'expirer",
  mission_awaiting_approval: "Mission en attente de décision",
  orchestrated_blocked: "Mission orchestrée bloquée",
  orchestrated_timed_out: "Mission orchestrée expirée",
  deal_expected_close: "Affaire à clôturer",
  followup_due: "Relance à faire",
  installment_due: "Échéance à rappeler",
};

const STATE_LABELS: Record<string, string> = {
  unread: "à traiter",
  read: "lue",
  dismissed: "écartée",
  revoked: "éteinte",
};

const SEVERITY_COLORS: Record<string, string> = {
  info: "#7c6cff",
  warning: "#f0b34c",
  urgent: "#ff6b6b",
};

const ICON_BY_SEVERITY: Record<string, string> = {
  info: "Info",
  warning: "AlertTriangle",
  urgent: "AlarmClock",
};

/** La table de libellés couvre-t-elle exactement la liste fermée du domaine ? (contrôle écrit) */
const KINDS_MISSING_LABEL = NOTIFICATION_KINDS.filter((k) => !KIND_LABELS[k]);

export default function ServerNotifications() {
  const [list, setList] = useState<GovernedListResult | null>(null);
  const [scan, setScan] = useState<GovernedScanResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setList(await fetchNotifications());
    } catch (err) {
      // Le message du runtime est rendu TEL QUEL : un 401 se lit « session expirée », pas
      // « aucune alerte » — c'est précisément le défaut que ce feature répare.
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, []);

  // Le centre s'ouvre sur une lecture relue de la base (US4.1) : pas de rechargement manuel.
  useEffect(() => {
    void load();
  }, [load]);

  const wake = async () => {
    setScanning(true);
    setError(null);
    try {
      // Aucun horizon envoyé : LE DÉFAUT EST CELUI DU SERVEUR (`resolveHorizonDays`). Un écran qui
      // enverrait le sien aurait sa propre frontière, et elles finiraient par se contredire.
      const result = await runScan();
      setScan(result);
      setList(await fetchNotifications());
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setScanning(false);
    }
  };

  const gesture = async (id: string, action: "read" | "dismiss") => {
    setBusyId(id);
    setError(null);
    try {
      const next = action === "read" ? await markRead(id) : await dismissAlert(id);
      setList((prev) =>
        prev
          ? {
              ...prev,
              notifications: prev.notifications.map((n) => (n.id === next.id ? next : n)),
            }
          : prev,
      );
    } catch (err) {
      // 409 du dépôt : motif et nom du `CHECK` traversent, l'écran ne reformule pas un refus de cycle.
      setError(messageOf(err));
    } finally {
      setBusyId(null);
    }
  };

  const alerts = list?.notifications ?? [];
  const parityIssues: string[] = [];
  if (list && !list.unreadMatch) {
    parityIssues.push(
      `Désaccord de comptage : le serveur annonce ${list.unread} alerte(s) à traiter, l'écran en recompte ${list.pending} avec la fonction du domaine.`,
    );
  }
  if (list && !list.countMatch) {
    parityIssues.push(`Désaccord de liste : ${list.count} ligne(s) annoncée(s), ${alerts.length} servie(s).`);
  }
  if (list && alerts.some((a) => !a.stateMatch)) {
    parityIssues.push(
      "Désaccord de cycle : au moins une alerte rendue n'est pas cohérente avec ses propres horodatages — ne citez pas son état.",
    );
  }
  if (scan && !scan.countersCoherent) {
    parityIssues.push(
      `Désaccord de relevé : ${scan.signals} signal(aux) annoncé(s), ${scan.counters.created + scan.counters.refreshed + scan.counters.alreadyPresent} réparti(s) entre création, redite et rafraîchissement.`,
    );
  }

  return (
    <section aria-label="Alertes dérivées du serveur" className="mb-2 rounded-2xl bg-white/[0.03] p-2">
      <div className="mb-1 flex items-center justify-between gap-2 px-1">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-text2">
          <Icon name="Radio" size={12} />
          Serveur — persisté
        </span>
        <button
          onClick={() => void wake()}
          disabled={scanning || loading}
          className="rounded-lg bg-white/[0.06] px-2 py-1 text-[11px] text-text1 transition hover:bg-white/[0.12] disabled:opacity-50"
          title="Relit l'état déjà écrit par le noyau et en dérive des alertes. N'exécute, ne relance et n'approuve rien."
        >
          {scanning ? "Relevé…" : "Réveiller"}
        </button>
      </div>

      {/* Bornes dites — elles viennent de la réponse, jamais d'un littéral d'écran (FR-006). */}
      {list && (
        <p className="px-1 text-[10px] leading-relaxed text-text3">
          Liste bornée à {list.limit} ligne{list.limit > 1 ? "s" : ""}
          {list.truncated ? " (fenêtre pleine — d'autres lignes existent)" : ""}, horizon par défaut{" "}
          {list.defaultHorizonDays} j, relevé du {list.asOf}.
        </p>
      )}

      {error && (
        <p role="alert" aria-live="assertive" className="mt-1 rounded-lg bg-bad/10 px-2 py-1 text-[11px] text-bad">
          {error}
        </p>
      )}

      {parityIssues.length > 0 && (
        <p role="status" className="mt-1 rounded-lg bg-warn/10 px-2 py-1 text-[11px] text-warn">
          {parityIssues.join(" ")}
        </p>
      )}

      {/* Transparence du dernier scan : ce qui n'a PAS été regardé est dit, pas tu (FR-010). */}
      {scan && (
        <div className="mt-1 space-y-1 px-1 text-[10px] leading-relaxed text-text3">
          <p>
            Scan du {scan.asOf} sur {scan.horizonDays} j : {scan.counters.read} ligne(s) lue(s),{" "}
            {scan.counters.created} née(s), {scan.counters.refreshed} rafraîchie(s),{" "}
            {scan.counters.alreadyPresent} déjà là, {scan.counters.revoked} éteinte(s),{" "}
            {scan.counters.undatable} non lisible(s).
          </p>
          {scan.skippedSources.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-4">
              {scan.skippedSources.map((s) => (
                <li key={s.source}>
                  source non lue « {s.source} » — {s.reason}
                </li>
              ))}
            </ul>
          )}
          {scan.truncatedSources.length > 0 && (
            <p>source(s) tronquée(s) : {scan.truncatedSources.join(", ")} — aucune révocation jugée dessus.</p>
          )}
          {scan.revocationSkipped && <p>{scan.revocationSkipped}.</p>}
        </div>
      )}

      <div className="mt-1 space-y-1.5">
        {loading && <p className="px-1 text-[11px] text-text3">Lecture du relevé…</p>}
        {!loading && alerts.length === 0 && !error && (
          <p className="px-1 text-[11px] text-text3">
            Aucune alerte dérivée. « Rien à signaler » ne veut pas dire « rien à lire » : voyez les sources non
            lues ci-dessus après un réveil.
          </p>
        )}
        {alerts.map((a) => (
          <AlertRow key={a.id} alert={a} busy={busyId === a.id} onGesture={gesture} />
        ))}
      </div>

      {KINDS_MISSING_LABEL.length > 0 && (
        <p role="alert" className="mt-1 px-1 text-[10px] text-bad">
          Nature d&apos;alerte sans libellé d&apos;écran : {KINDS_MISSING_LABEL.join(", ")} — le code et la base ont divergé.
        </p>
      )}

      <p className="mt-1 px-1 text-[10px] text-text3">
        Une alerte signale, elle ne décide rien : approbation, exécution et relance restent à la main de
        l&apos;opérateur.
      </p>
    </section>
  );
}

/**
 * Une ligne d'alerte, avec ses deux gestes humains — et rien d'autre.
 *
 * `export` pour T032 (rendu jugé **hors navigateur**, patron `C-122`/`C-123`) : c'est la seule pièce
 * de ce panneau qui rende un `kind`, donc la seule où l'on peut montrer que « Relance à faire » et
 * « Échéance à rappeler » s'affichent **sans** qu'un bouton d'exécution ou de relance les accompagne.
 * Deux gestes, `Marquer lu` et `Écarter`, portent sur L'ALERTE : rien d'autre ne sort de cette
 * fonction, et un test le garde.
 */
export function AlertRow({
  alert,
  busy,
  onGesture,
}: {
  alert: GovernedNotification;
  busy: boolean;
  onGesture: (id: string, action: "read" | "dismiss") => void;
}) {
  const color = SEVERITY_COLORS[alert.severity] ?? "#7c6cff";
  const showRead = alert.state === "unread";
  const showDismiss = alert.state !== "dismissed";
  return (
    <article
      className="flex items-start gap-2 rounded-xl bg-white/[0.04] p-2"
      aria-label={`${KIND_LABELS[alert.kind]} — ${STATE_LABELS[alert.state] ?? alert.state}`}
    >
      <span
        className="grid h-7 w-7 shrink-0 place-items-center rounded-lg"
        style={{ background: `${color}22` }}
        aria-hidden
      >
        <Icon name={ICON_BY_SEVERITY[alert.severity] ?? "Bell"} size={14} color={color} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[12px] font-medium text-text0">{alert.title}</div>
        {/* Le corps est LU de la ligne source (FR-015) : l'écran n'en écrit et n'en complète aucun mot. */}
        {alert.body && <div className="text-[11px] leading-snug text-text2">{alert.body}</div>}
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-text3">
          <span>{KIND_LABELS[alert.kind]}</span>
          <span>
            {alert.entityKind} {alert.entityId.slice(0, 8)}
          </span>
          <span>jugé le {alert.asOf}</span>
          <span>{STATE_LABELS[alert.state] ?? alert.state}</span>
          {/* Un désaccord entre l'état rendu et les horodatages servis se montre, pas se répare. */}
          {!alert.stateMatch && <span className="text-warn">cycle incohérent — ne pas citer</span>}
        </div>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {showRead && (
          <button
            onClick={() => void onGesture(alert.id, "read")}
            disabled={busy}
            className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-text2 transition hover:bg-white/[0.14] disabled:opacity-50"
          >
            Marquer lu
          </button>
        )}
        {showDismiss && (
          <button
            onClick={() => void onGesture(alert.id, "dismiss")}
            disabled={busy}
            className="rounded-md px-1.5 py-0.5 text-[10px] text-text3 transition hover:text-text0 disabled:opacity-50"
          >
            Écarter
          </button>
        )}
        {busy && <span className="text-[10px] text-text3">…</span>}
      </div>
    </article>
  );
}

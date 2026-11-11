"use client";

/**
 * specs/043 T023 (FR-007) — les prestations de l'atelier et le chiffrage au cas par cas.
 *
 * Deux choses que cet écran ne fait pas, et c'est tout son sujet :
 *
 *  1. **Il ne fixe pas un prix.** Une prestation (`erp_services`) porte une unité et une famille,
 *     jamais un montant : le tarif est une carte de taux, posée sous « Paramétrage tarifaire ».
 *     Un champ « prix » ici serait un second endroit où le prix est écrit.
 *  2. **Il ne calcule pas le devis.** Le chiffrage envoie `{ at, taxBps, items }` — trois intentions,
 *     aucun total — et affiche ce que `/api/erp/services/estimate` a rendu : sous-total, TVA, total,
 *     lignes gelées et digest. `services-estimate-total` lit `version.totalCents` **du serveur**, par
 *     `eurosLabel`, une fonction de découpage de chaîne. La preuve de cette discipline est la sonde
 *     `log/v6-probe-nocalcul.mjs`, qui compte les arithmétiques de montants dans ce fichier : 0.
 *
 * Un refus du moteur (TJM absent à cette date, TVA hors pack, FX manquant) arrive avec son code et
 * ses champs nommés : c'est l'écran qui dit à l'atelier **quelle donnée manque**, pas un message
 * d'erreur brut — et il ne rend jamais un devis à 0 parce que la lecture a échoué.
 */

import { useCallback, useEffect, useState } from "react";

import Icon from "@/components/ui/Icon";
import { RATE_UNITS, SERVICE_FAMILY_CODES } from "@/lib/pricing/refs";
import { SERVICE_FAMILY_LABELS } from "@/lib/services/services-input";
import {
  bpsLabel,
  createService,
  dateLabel,
  eurosLabel,
  estimate,
  listServices,
  refusLignes,
  type EstimateResult,
  type ServiceView,
} from "@/lib/pricingClient";

const inputCls =
  "rounded-lg border border-line bg-white/[0.04] px-2 py-1 text-[12px] text-text0 outline-none focus:border-accent/60";

/** Le bloc de résultat, isolé pour être rendu et testé sans réseau. */
export function ChiffrageResultat({ resultat }: { resultat: EstimateResult }) {
  const { version } = resultat;
  return (
    <div data-testid="services-estimate-result" className="rounded-xl border border-accent/40 bg-accent/[0.07] px-3 py-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-[12.5px] font-medium text-text0">{version.number}</span>
        <span className="rounded bg-black/40 px-1.5 py-0.5 text-[10px] text-text3">{version.status}</span>
        <span className="text-[11px] text-text3">moteur {version.engineVersion}</span>
      </div>
      <dl className="mt-1.5 grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-[12px]">
        <dt className="text-text3">Sous-total</dt>
        <dd>{eurosLabel(version.subtotalCents, version.currency)}</dd>
        <dt className="text-text3">TVA ({bpsLabel(version.taxBps)})</dt>
        <dd>{eurosLabel(version.taxCents, version.currency)}</dd>
        <dt className="text-text2 font-medium">Total</dt>
        <dd data-testid="services-estimate-total" className="font-medium text-text0">
          {eurosLabel(version.totalCents, version.currency)}
        </dd>
      </dl>
      <ul className="mt-2 space-y-1">
        {resultat.lines.map((l) => (
          <li key={l.position} data-testid="services-estimate-line" className="flex flex-wrap items-baseline gap-x-2 text-[11.5px]">
            <span className="text-text1">{l.description}</span>
            <span className="text-text3">
              {l.quantityHundredths} centièmes × {eurosLabel(l.rateCents, version.currency)} / {l.rateUnit}
            </span>
            <span className="text-text0">{eurosLabel(l.lineTotalCents, version.currency)}</span>
            {l.cardValidFrom && <span className="text-text3">carte du {dateLabel(l.cardValidFrom)}</span>}
          </li>
        ))}
      </ul>
      <p data-testid="services-estimate-digest" className="mt-1.5 break-all text-[10.5px] text-text3">
        digest {resultat.digest}
      </p>
    </div>
  );
}

export default function ServicesSection() {
  const [services, setServices] = useState<ServiceView[]>([]);
  const [refus, setRefus] = useState<string[]>([]);
  const [occupé, setOccupé] = useState(false);
  const [resultat, setResultat] = useState<EstimateResult | null>(null);

  const [nouvelle, setNouvelle] = useState({ code: "", title: "", familyCode: "web_build", unit: "day", recurrenceYears: "" });
  const [chiffrage, setChiffrage] = useState({ serviceId: "", at: "", taxBps: "2000", quantityHundredths: "100" });

  const recharge = useCallback(async () => {
    setOccupé(true);
    try {
      setServices(await listServices());
      setRefus([]);
    } catch (e) {
      setRefus(refusLignes(e));
    } finally {
      setOccupé(false);
    }
  }, []);

  useEffect(() => {
    void recharge();
  }, [recharge]);

  const cree = useCallback(async () => {
    setOccupé(true);
    try {
      await createService({
        code: nouvelle.code,
        title: nouvelle.title,
        familyCode: nouvelle.familyCode,
        unit: nouvelle.unit,
        active: true,
        recurrenceYears: nouvelle.recurrenceYears === "" ? null : Number(nouvelle.recurrenceYears),
      });
      setNouvelle((n) => ({ ...n, code: "", title: "", recurrenceYears: "" }));
      setRefus([]);
      setServices(await listServices());
    } catch (e) {
      setRefus(refusLignes(e));
    } finally {
      setOccupé(false);
    }
  }, [nouvelle]);

  const chiffre = useCallback(async () => {
    setOccupé(true);
    try {
      setResultat(
        await estimate({
          at: chiffrage.at,
          taxBps: Number(chiffrage.taxBps),
          items: [{ kind: "service", serviceId: chiffrage.serviceId, quantityHundredths: Number(chiffrage.quantityHundredths) }],
        }),
      );
      setRefus([]);
    } catch (e) {
      setResultat(null);
      setRefus(refusLignes(e));
    } finally {
      setOccupé(false);
    }
  }, [chiffrage]);

  return (
    <div data-testid="services-section" className="flex h-full flex-col overflow-y-auto px-4 py-3">
      <div className="flex items-center gap-2">
        <Icon name="Package" size={15} color="#22d3ee" />
        <span className="text-[13px] font-medium text-text0">Prestations et chiffrage</span>
        {occupé && <span className="text-[11px] text-text3">lecture…</span>}
        <button
          type="button"
          data-testid="services-reload"
          onClick={() => void recharge()}
          className="ml-auto rounded-lg border border-line px-2 py-1 text-[11px] text-text1 hover:bg-white/10"
        >
          Recharger
        </button>
      </div>
      <p className="mt-1 text-[11.5px] text-text3">
        Une prestation ne porte <strong>pas de prix</strong> : le tarif est une carte de taux
        (Réglages → Paramétrage tarifaire). Le chiffrage, lui, est rendu par le moteur.
      </p>

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <section className="rounded-xl border border-line bg-white/[0.03] px-3 py-2">
          <div className="text-[11px] font-medium uppercase tracking-wide text-text3">Catalogue</div>
          <ul data-testid="services-list" className="mt-1 space-y-1">
            {services.length === 0 && (
              <li data-testid="services-empty" className="text-[12px] text-text3">
                Aucune prestation dans cet atelier — ou le serveur a refusé la lecture : le refus est
                affiché sous les panneaux, jamais remplacé par une liste vide.
              </li>
            )}
            {services.map((s) => (
              <li key={s.id} data-testid="services-service-row" className="flex flex-wrap items-baseline gap-x-2 text-[12px]">
                <span className="font-medium text-text0">{s.title}</span>
                <span className="text-text3">{s.code}</span>
                <span className="text-text2">{s.familyCode}</span>
                <span className="text-text3">/ {s.unit}</span>
                {s.recurrenceYears !== null && <span className="text-text3">récurrence {s.recurrenceYears} an(s)</span>}
                {!s.active && <span className="rounded bg-black/40 px-1 text-[10px] text-text3">inactive</span>}
              </li>
            ))}
          </ul>

          <form
            data-testid="services-new"
            className="mt-2 space-y-1.5 border-t border-line pt-2"
            onSubmit={(e) => {
              e.preventDefault();
              void cree();
            }}
          >
            <div className="text-[11px] font-medium uppercase tracking-wide text-text3">Nouvelle prestation</div>
            <div className="flex flex-wrap gap-2">
              <input
                required
                maxLength={60}
                placeholder="code"
                value={nouvelle.code}
                onChange={(e) => setNouvelle((n) => ({ ...n, code: e.target.value }))}
                className={`${inputCls} w-32`}
              />
              <input
                required
                maxLength={200}
                placeholder="libellé"
                value={nouvelle.title}
                onChange={(e) => setNouvelle((n) => ({ ...n, title: e.target.value }))}
                className={`${inputCls} min-w-40 flex-1`}
              />
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-[11px] text-text3">
                famille
                <select
                  value={nouvelle.familyCode}
                  onChange={(e) => setNouvelle((n) => ({ ...n, familyCode: e.target.value }))}
                  className={`${inputCls} mt-0.5 block`}
                >
                  {SERVICE_FAMILY_CODES.map((code) => (
                    <option key={code} value={code}>
                      {SERVICE_FAMILY_LABELS[code]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-[11px] text-text3">
                unité
                <select
                  value={nouvelle.unit}
                  onChange={(e) => setNouvelle((n) => ({ ...n, unit: e.target.value }))}
                  className={`${inputCls} mt-0.5 block`}
                >
                  {RATE_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-[11px] text-text3">
                récurrence (ans)
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={nouvelle.recurrenceYears}
                  onChange={(e) => setNouvelle((n) => ({ ...n, recurrenceYears: e.target.value }))}
                  className={`${inputCls} mt-0.5 block w-20`}
                />
              </label>
              <button type="submit" className="rounded-lg bg-accent/20 px-2.5 py-1 text-[11.5px] text-accent">
                Créer
              </button>
            </div>
            <p className="text-[10.5px] text-text3">
              La récurrence n’existe que pour l’unité `year` : le serveur refuse le reste
              (`erp_services_recurrence_chk`).
            </p>
          </form>
        </section>

        <section className="rounded-xl border border-line bg-white/[0.03] px-3 py-2">
          <div className="text-[11px] font-medium uppercase tracking-wide text-text3">Chiffrage au cas par cas</div>
          <form
            data-testid="services-estimate-form"
            className="mt-1.5 space-y-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              void chiffre();
            }}
          >
            <label className="block text-[11px] text-text3">
              prestation
              <select
                required
                value={chiffrage.serviceId}
                onChange={(e) => setChiffrage((c) => ({ ...c, serviceId: e.target.value }))}
                className={`${inputCls} mt-0.5 block w-full`}
              >
                <option value="">— choisir —</option>
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title} ({s.unit})
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-[11px] text-text3">
                à la date du
                <input
                  type="date"
                  required
                  value={chiffrage.at}
                  onChange={(e) => setChiffrage((c) => ({ ...c, at: e.target.value }))}
                  className={`${inputCls} mt-0.5 block`}
                />
              </label>
              <label className="text-[11px] text-text3">
                TVA (points de base)
                <input
                  type="number"
                  required
                  min={0}
                  max={10000}
                  step={1}
                  value={chiffrage.taxBps}
                  onChange={(e) => setChiffrage((c) => ({ ...c, taxBps: e.target.value }))}
                  className={`${inputCls} mt-0.5 block w-28`}
                />
              </label>
              <label className="text-[11px] text-text3">
                quantité (centièmes d’unité, 100 = 1)
                <input
                  type="number"
                  required
                  min={1}
                  step={1}
                  value={chiffrage.quantityHundredths}
                  onChange={(e) => setChiffrage((c) => ({ ...c, quantityHundredths: e.target.value }))}
                  className={`${inputCls} mt-0.5 block w-28`}
                />
              </label>
              <button
                type="submit"
                data-testid="services-estimate-run"
                className="rounded-lg bg-accent/20 px-2.5 py-1 text-[11.5px] text-accent"
              >
                Chiffrer
              </button>
            </div>
          </form>

          <div className="mt-2">
            {resultat ? (
              <ChiffrageResultat resultat={resultat} />
            ) : (
              <p data-testid="services-estimate-empty" className="text-[11.5px] text-text3">
                Aucun chiffrage rendu. Le total n’est pas deviné : il vient du moteur.
              </p>
            )}
          </div>
        </section>
      </div>

      <div data-testid="services-refusals" {...(refus.length > 0 ? { role: "alert" } : {})}>
        {refus.map((l, i) => (
          <div key={i} className="mt-2 text-[11.5px] text-bad">
            {l}
          </div>
        ))}
      </div>
    </div>
  );
}

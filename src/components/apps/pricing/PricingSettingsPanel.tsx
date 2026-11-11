"use client";

/**
 * specs/043 T022 (FR-006, D14) — le paramétrage tarifaire de l'atelier.
 *
 * Ce composant **rend des états et envoie des intentions**. Il ne calcule rien : pas de TVA, pas de
 * marge, pas de total. Tout montant affiché sort de `pricingClient` tel que la route l'a rendu, et
 * `pricingClient` ne fait que découper un entier pour la lecture. La raison tient en une phrase :
 * un écran qui refait le calcul est un écran qui peut être faux sans que le devis le soit.
 *
 * D14 est la règle qui commande la mise en page. Une carte de taux n'est pas « le tarif en cours »,
 * c'est une **période** : l'écran affiche donc des **dates de départ** (`periodeLabel`) et propose
 * les deux seuls gestes légaux — clôturer (`PATCH { id, validTo }`) et insérer la suivante
 * (`POST { validFrom }`). Il n'existe aucun champ « modifier le taux » : la route le refuserait
 * (`RATE_CARD_IMMUTABLE`), et un écran qui le proposerait mentrait sur ce que le serveur autorise.
 *
 * Un refus n'est jamais un écran vide. `pricing-refusals` rend le message du serveur **et** les
 * champs que `details` nomme — un 403 lu comme « aucune carte » ferait saisir des dates à un compte
 * qui n'a pas le droit de les écrire.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import Icon from "@/components/ui/Icon";
import { RATE_KINDS, RATE_ROLE_CODES, RATE_UNITS, SERVICE_FAMILY_CODES } from "@/lib/pricing/refs";
import { SERVICE_FAMILY_LABELS } from "@/lib/services/services-input";
import { parseEuroAmount } from "@/lib/company/capital";
import { reseedOnReload } from "@/lib/company/form-reload";
import {
  addRateCard,
  bpsLabel,
  closeRateCard,
  eurosLabel,
  listRateCards,
  loadPricingSettings,
  periodeLabel,
  refusLignes,
  savePricingSettings,
  type PricingSettingsView,
  type RateCardView,
} from "@/lib/pricingClient";

const inputCls =
  "rounded-lg border border-line bg-white/[0.04] px-2 py-1 text-[12px] text-text0 outline-none focus:border-accent/60";

/**
 * La monnaie et les marges partagent une seule forme (`Record<string, string>`) parce que c'est la
 * forme du module PUR de fusion (`form-reload`) : deux zones de saisie séparées, c'est deux règles de
 * fusion séparées, donc deux occasions de diverger.
 */
const MONNAIE = "__monnaie";

/** La forme telle que le serveur la sert : la référence de « ce que l'humain a touché ». */
function enForme(reglages: PricingSettingsView): Record<string, string> {
  return {
    [MONNAIE]: reglages.defaultCurrency,
    ...Object.fromEntries(reglages.families.map((f) => [f.code, String(f.targetMarginBps)])),
  };
}

/**
 * Un tarif saisi en euros devient des centimes — ou le motif du refus est dit. La borne haute
 * n'est PAS redéclarée ici : `rateCents` est borné par le serveur (`mustParse`, 400 nommé) et une
 * seconde borne à l'écran finirait par diverger de la colonne.
 */
function centsDepuisEuros(euros: string): { cents: number } | { motif: string } {
  const montant = parseEuroAmount(euros);
  if (!montant.ok) return { motif: montant.error };
  if (montant.cents === null) return { motif: "un tarif est attendu" };
  return { cents: montant.cents };
}

function Refusals({ lignes, testid }: { lignes: string[]; testid: string }) {
  // La surface existe TOUJOURS : un écran qui n'a pas d'endroit où loger un refus est un écran qui
  // perdra le prochain. Vide, il ne revend rien ; plein, il porte `role="alert"`.
  return (
    <div
      data-testid={testid}
      {...(lignes.length > 0 ? { role: "alert" } : {})}
      className={
        lignes.length > 0
          ? "mt-2 space-y-0.5 rounded-lg border border-bad/40 bg-bad/10 px-2 py-1.5"
          : "mt-2"
      }
    >
      {lignes.map((l, i) => (
        <div key={i} className="text-[11.5px] text-bad">
          {l}
        </div>
      ))}
    </div>
  );
}

/**
 * Les cartes du scope « facturé », par famille. Une ligne = une **période**. Les deux gestes de la
 * ligne sont les deux écritures que la route accepte ; `prix` et `à compter du` sont relus du serveur.
 */
export function CartesDeTaux({
  cartes,
  familles,
  onClose,
  onReplace,
}: {
  cartes: RateCardView[];
  familles: PricingSettingsView["families"];
  onClose: (carte: RateCardView, validTo: string) => void;
  onReplace: (carte: RateCardView, aCompterDu: string, nouveauxEuros: string) => void;
}) {
  const [dateParCarte, setDateParCarte] = useState<Record<string, string>>({});
  const [remplacement, setRemplacement] = useState<string | null>(null);

  if (cartes.length === 0) {
    return (
      <p className="text-[12px] text-text3">
        Aucune carte de taux facturée pour cet atelier. Une carte se pose par une <strong>date de
        départ</strong> — le formulaire ci-dessous.
      </p>
    );
  }

  const libelleFamille = (familyId: string | null) =>
    familles.find((f) => f.id === familyId)?.label ?? "global (toutes familles)";

  return (
    <ul className="space-y-2">
      {cartes.map((c) => {
        const date = dateParCarte[c.id] ?? "";
        return (
          <li
            key={c.id}
            data-testid="pricing-card-row"
            className="rounded-xl border border-line bg-white/[0.03] px-3 py-2"
          >
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-[12.5px] font-medium text-text0">
                {eurosLabel(c.rateCents, c.currency)} / {c.unit}
              </span>
              <span className="text-[11.5px] text-text2">{libelleFamille(c.familyId)}</span>
              {c.roleCode && <span className="text-[11.5px] text-text3">rôle {c.roleCode}</span>}
              <span data-testid="pricing-card-period" className="text-[11.5px] text-accent">
                {periodeLabel(c)}
              </span>
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1 text-[11px] text-text3">
                clôturer au
                <input
                  type="date"
                  data-testid="pricing-card-close-date"
                  value={date}
                  onChange={(e) => setDateParCarte((s) => ({ ...s, [c.id]: e.target.value }))}
                  className={inputCls}
                />
              </label>
              <button
                type="button"
                data-testid="pricing-card-close"
                disabled={c.validTo !== null || date.length === 0}
                onClick={() => onClose(c, date)}
                className="rounded-lg border border-line px-2 py-1 text-[11px] text-text1 enabled:hover:bg-white/10 disabled:opacity-40"
              >
                {c.validTo === null ? "Fermer la période" : "Période fermée"}
              </button>
              <button
                type="button"
                data-testid="pricing-card-replace"
                disabled={c.validTo !== null}
                onClick={() => setRemplacement(remplacement === c.id ? null : c.id)}
                className="flex items-center gap-1 rounded-lg border border-accent/40 px-2 py-1 text-[11px] text-accent disabled:opacity-40"
              >
                <Icon name="ArrowRightLeft" size={11} />
                Remplacer à compter du
              </button>

              {remplacement === c.id && (
                <form
                  className="flex flex-wrap items-center gap-2 rounded-lg bg-white/[0.04] px-2 py-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    setRemplacement(null);
                    onReplace(c, String(f.get("aCompterDu") ?? ""), String(f.get("euros") ?? ""));
                  }}
                >
                  <input type="date" name="aCompterDu" required data-testid="pricing-card-replace-from" className={inputCls} />
                  <input
                    name="euros"
                    inputMode="decimal"
                    placeholder="nouveau tarif en euros"
                    required
                    data-testid="pricing-card-replace-rate"
                    className={inputCls}
                  />
                  <button type="submit" className="rounded-lg bg-accent/20 px-2 py-1 text-[11px] text-accent">
                    Clôturer l’ancienne puis insérer la suivante
                  </button>
                </form>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export default function PricingSettingsPanel() {
  const [reglages, setReglages] = useState<PricingSettingsView | null>(null);
  const [cartes, setCartes] = useState<RateCardView[]>([]);
  const [refus, setRefus] = useState<string[]>([]);
  const [occupé, setOccupé] = useState(false);

  /**
   * Monnaie + marges tiennent dans UNE forme (`Record<string, string>`) et `seed` garde la trace de ce
   * qui a été SERVÉ. Sans cette référence, la seconde relecture du montage — mesurée sur le serveur de
   * développement : DEUX `GET /api/settings/pricing` (`log/v8-probe-pricing-strictmode.log`) —
   * resservait une forme vide par-dessus la marge en cours de frappe et désactivait « Poser les
   * marges » sous les doigts de l'opérateur. Même défaut, même remède que le formulaire Entreprise.
   */
  const [forme, setForme] = useState<Record<string, string>>({});
  const seed = useRef<Record<string, string> | null>(null);
  const [nouvelle, setNouvelle] = useState({ familyCode: "web_build", roleCode: "", unit: "day", euros: "", validFrom: "" });

  /** Saisie locale : seule `forme` bouge ; `seed` reste la référence de ce qui a été servi. */
  const ecrire = useCallback((fn: (f: Record<string, string>) => Record<string, string>) => {
    setForme((f) => fn(f));
  }, []);

  const relire = useCallback((r: PricingSettingsView) => {
    const next = enForme(r);
    setReglages(r);
    // Toute relecture fusionne : ce que l'humain a touché reste, le reste suit ce qui vient d'être
    // servi. Le chiffre de la base n'est pas caché pour autant — la mention « — actuellement … » se
    // lit sur `reglages`, c'est-à-dire sur la relecture, jamais sur la saisie.
    setForme((current) => (seed.current === null ? next : reseedOnReload({ seeded: seed.current, current, next })));
    seed.current = next;
  }, []);

  const recharge = useCallback(async () => {
    setOccupé(true);
    try {
      const [r, c] = await Promise.all([loadPricingSettings(), listRateCards({ rateKind: "bill" })]);
      setCartes(c);
      relire(r);
      setRefus([]);
    } catch (e) {
      setRefus(refusLignes(e));
    } finally {
      setOccupé(false);
    }
  }, [relire]);

  useEffect(() => {
    void recharge();
  }, [recharge]);

  /** Échec d'écriture : le refus du serveur, avec ses champs — la liste à l'écran reste celle qui a été relue. */
  const apres = useCallback(
    async (action: () => Promise<unknown>, puis?: () => void) => {
      setOccupé(true);
      try {
        await action();
        puis?.();
        await recharge();
      } catch (e) {
        setRefus(refusLignes(e));
      } finally {
        setOccupé(false);
      }
    },
    [recharge],
  );

  const monnaie = forme[MONNAIE] ?? "";
  const margesAposer = Object.entries(forme).filter(([cle]) => cle !== MONNAIE);

  const familles = reglages?.families ?? [];

  return (
    <div data-testid="pricing-panel" className="px-1 py-3">
      <div className="flex items-center gap-2">
        <Icon name="Calculator" size={14} color="#c084fc" />
        <span className="text-[12px] font-medium text-text0">Paramétrage tarifaire</span>
        {reglages && (
          <span className="rounded bg-black/40 px-1.5 py-0.5 text-[10px] text-text3">
            moteur {reglages.engineVersion}
          </span>
        )}
        {occupé && <span className="text-[11px] text-text3">lecture…</span>}
      </div>
      <p className="mt-1 text-[11.5px] text-text3">
        Les montants affichés sont relus du serveur. Une carte de taux est une <strong>période</strong>,
        pas une valeur que l’on écrase.
      </p>

      <div className="mt-3 space-y-3">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-[11px] text-text3">
            Monnaie par défaut
            <div>
              <input
                data-testid="pricing-currency"
                value={monnaie}
                maxLength={3}
                onChange={(e) => ecrire((f) => ({ ...f, [MONNAIE]: e.target.value.toUpperCase() }))}
                className={`${inputCls} mt-0.5 w-24`}
              />
            </div>
          </label>
          <button
            type="button"
            disabled={occupé || monnaie.length !== 3}
            onClick={() => void apres(() => savePricingSettings({ defaultCurrency: monnaie }))}
            className="rounded-lg border border-line px-2.5 py-1 text-[11.5px] text-text1 enabled:hover:bg-white/10 disabled:opacity-40"
          >
            Enregistrer
          </button>
        </div>

        <div>
          <div className="text-[11px] font-medium uppercase tracking-wide text-text3">
            Marges cibles par famille (points de base — 3000 = 30 %)
          </div>
          <ul className="mt-1 space-y-1">
            {SERVICE_FAMILY_CODES.map((code) => (
              <li key={code} className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={9999}
                  step={1}
                  data-testid="pricing-family-margin"
                  value={forme[code] ?? ""}
                  onChange={(e) => ecrire((f) => ({ ...f, [code]: e.target.value }))}
                  className={`${inputCls} w-24`}
                />
                <span className="text-[11.5px] text-text1">
                  {SERVICE_FAMILY_LABELS[code]}
                  {familles.some((f) => f.code === code) && (
                    <span className="ml-1 text-text3">
                      — actuellement {bpsLabel(familles.find((f) => f.code === code)!.targetMarginBps)}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={occupé || margesAposer.length === 0}
            onClick={() =>
              void apres(() =>
                savePricingSettings({
                  familyMargins: margesAposer.map(([code, bps]) => ({
                    code,
                    targetMarginBps: Number(bps),
                  })),
                }),
              )
            }
            className="mt-1 rounded-lg border border-line px-2.5 py-1 text-[11.5px] text-text1 enabled:hover:bg-white/10 disabled:opacity-40"
          >
            Poser les marges
          </button>
        </div>

        <div>
          <div className="text-[11px] font-medium uppercase tracking-wide text-text3">
            Cartes de taux facturées — par date de départ
          </div>
          <CartesDeTaux
            cartes={cartes}
            familles={familles}
            onClose={(c, validTo) => void apres(() => closeRateCard(c.id, validTo))}
            onReplace={(c, aCompterDu, euros) => {
              const tarif = centsDepuisEuros(euros);
              if ("motif" in tarif) {
                setRefus(["nouveau tarif refusé : " + tarif.motif]);
                return;
              }
              void apres(
                () =>
                  closeRateCard(c.id, aCompterDu)
                    .then(() =>
                      addRateCard({
                        rateKind: "bill",
                        familyCode:
                          familles.find((f) => f.id === c.familyId)?.code ?? SERVICE_FAMILY_CODES[0],
                        roleCode: c.roleCode,
                        rateCents: tarif.cents,
                        currency: c.currency,
                        unit: c.unit,
                        validFrom: aCompterDu,
                      }),
                    ),
                () => setRefus([]),
              );
            }}
          />

          <form
            data-testid="pricing-card-new"
            className="mt-2 flex flex-wrap items-end gap-2 rounded-xl border border-line bg-white/[0.03] px-3 py-2"
            onSubmit={(e) => {
              e.preventDefault();
              const tarif = centsDepuisEuros(nouvelle.euros);
              if ("motif" in tarif) {
                setRefus(["tarif refusé : " + tarif.motif]);
                return;
              }
              void apres(
                () =>
                  addRateCard({
                    rateKind: RATE_KINDS[0],
                    familyCode: nouvelle.familyCode,
                    roleCode: nouvelle.roleCode === "" ? null : nouvelle.roleCode,
                    rateCents: tarif.cents,
                    currency: reglages?.defaultCurrency ?? "",
                    unit: nouvelle.unit,
                    validFrom: nouvelle.validFrom,
                  }),
                () => setNouvelle((n) => ({ ...n, euros: "", validFrom: "" })),
              );
            }}
          >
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
              rôle
              <select
                value={nouvelle.roleCode}
                onChange={(e) => setNouvelle((n) => ({ ...n, roleCode: e.target.value }))}
                className={`${inputCls} mt-0.5 block`}
              >
                <option value="">global</option>
                {RATE_ROLE_CODES.map((code) => (
                  <option key={code} value={code}>
                    {code}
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
              tarif (euros)
              <input
                value={nouvelle.euros}
                onChange={(e) => setNouvelle((n) => ({ ...n, euros: e.target.value }))}
                inputMode="decimal"
                className={`${inputCls} mt-0.5 block w-28`}
              />
            </label>
            <label className="text-[11px] text-text3">
              à compter du
              <input
                type="date"
                required
                value={nouvelle.validFrom}
                onChange={(e) => setNouvelle((n) => ({ ...n, validFrom: e.target.value }))}
                className={`${inputCls} mt-0.5 block`}
              />
            </label>
            <button type="submit" className="rounded-lg bg-accent/20 px-2.5 py-1 text-[11.5px] text-accent">
              Insérer la période
            </button>
          </form>
        </div>
      </div>

      <Refusals lignes={refus} testid="pricing-refusals" />
    </div>
  );
}

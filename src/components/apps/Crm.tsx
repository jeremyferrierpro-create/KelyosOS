"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Icon from "@/components/ui/Icon";
import CrmRelances from "@/components/apps/CrmRelances";
import {
  createCrmContact,
  createCrmDeal,
  deleteCrmContact,
  deleteCrmDeal,
  getCrmPipeline,
  getPartyIdentity,
  listCrmContacts,
  listCrmDeals,
  updateCrmContact,
  updateCrmDeal,
  updatePartyIdentity,
  type GovernedContact,
  type GovernedDeal,
} from "@/lib/crmClient";
import {
  CONTACT_STATUSES,
  allowedStagesFrom,
  buildPipelineView,
  contactStatusLabel,
  dealStageLabel,
  formatDealAmount,
  formatIsoDateFr,
  parseAmountToCents,
  validateContactName,
  type ContactStatus,
  type DealStage,
  type PipelineView,
} from "@/lib/crm/pipeline";
import { useNav } from "@/lib/navigation/useNav";
import { NAV_KIND_LABEL, type NavTargetKind } from "@/lib/navigation/target";
import { displayServerMessage } from "@/lib/session/auth-display";
import { useSession } from "@/lib/session/useSession";
// Complétude acheteur : la MÊME fonction pure que le serveur d'émission. L'écran ne juge pas
// une seconde fois — il relit le même regard, donc il ne peut pas annoncer une conformité que
// l'émission refuserait (précédent : `buildPipelineView` partagé client/serveur).
import { partyCompleteness, partyFieldLabel, type PartyLike, type PartyAddressLike, type PartyTaxIdLike } from "@/lib/crm/party";

// Libellé produit sur un échec d'authentification connu ; les autres messages serveur passent TEL QUELS.
const messageOf = (err: unknown) => displayServerMessage(err instanceof Error ? err.message : String(err));

const CONTACT_STATUS_TAG: Record<string, string> = {
  lead: "bg-white/10 text-text3",
  prospect: "bg-accent/20 text-accent",
  client: "bg-good/15 text-good",
  archived: "bg-white/10 text-text3",
};

type Tab = "contacts" | "pipeline";

/** Repère visuel reçu d'une autre application (feature 023) — il souligne, il ne filtre pas. */
interface Focus {
  kind: Extract<NavTargetKind, "contact" | "deal">;
  id: string;
  label: string;
}

/**
 * CRM — le moteur métier #14 rendu VISIBLE et ÉDITABLE.
 *
 * Toutes les opérations passent par les routes gouvernées `/api/crm/*` : la session
 * vient du cookie HttpOnly et le tenant de la session, jamais de cette interface.
 *
 * Ce que l'écran ne fait PAS, et c'est volontaire :
 *   - il ne calcule ni ne devine un total : `buildPipelineView` est la seule source ;
 *   - il ne propose que les étapes que `allowedStagesFrom` autorise : un recul d'étape
 *     ou la réouverture d'une affaire gagnée n'apparaissent pas comme des choix ;
 *   - il affiche le refus du serveur TEL QUEL (contact occupé par des affaires,
 *     e-mail déjà pris) au lieu de le présenter comme un succès silencieux ;
 *   - depuis la feature 044 : il ne **dériverait** pas l'état d'une relance (le bloc
 *     `CrmRelances` n'affiche que le `dueState` rendu par `GET`) et ne présente **aucun
 *     bouton d'envoi** — programmer une relance n'envoie rien (invariant 4).
 *
 * Le pipeline présente **sept** colonnes ouvertes (trois paliers de veille de plus) et
 * **trois** issues (`won`, `lost`, `dead`) — la liste est LUE de `pipeline.ts`, ce fichier
 * n'en tient aucune en dur.
 */
export default function Crm() {
  const [tab, setTab] = useState<Tab>("contacts");
  const [contacts, setContacts] = useState<GovernedContact[]>([]);
  const [deals, setDeals] = useState<GovernedDeal[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const mode = useSession((s) => s.state?.mode ?? "none");
  // FR-014 : si la liste servie est tronquée, l'écran le DIT — un total partiellement
  // calculé qui s'affiche comme exhaustif est un mensonge.
  const [notice, setNotice] = useState<string | null>(null);

  // Formulaire contact (création)
  const [name, setName] = useState("");
  const [company, setCompany] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [status, setStatus] = useState<ContactStatus>("lead");
  // Feuille « Nouveau client » : les champs obligatoires de l'e-facture sont PRÉSENTS à la
  // création, pas cachés derrière une bascule sur une ligne déjà créée. Dépliée par défaut.
  const [ncOpen, setNcOpen] = useState(false);

  // Édition d'un contact
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editCompany, setEditCompany] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editPhone, setEditPhone] = useState("");

  // Formulaire affaire
  const [dealContactId, setDealContactId] = useState("");
  const [dealTitle, setDealTitle] = useState("");
  const [dealAmount, setDealAmount] = useState("");
  const [dealCloseDate, setDealCloseDate] = useState("");

  const [confirmKey, setConfirmKey] = useState<string | null>(null);

  // Feature 044 — bloc « Relances » ouvert sur UNE affaire à la fois (même discipline que le
  // panneau d'identité). Le contenu est chargé par `CrmRelances`, qui ne fait que relire la route.
  const [relancesOuvertId, setRelancesOuvertId] = useState<string | null>(null);

  // Identité acheteuse (feature 027) — panneau dépliable par contact, rechargé paresseusement.
  // Ces champs ne sont PAS une copie du contact : ce sont les lignes `crm_party_addresses` /
  // `crm_party_tax_ids` que le gel d'émission ira lire. Un champ vide = « pas de valeur », la
  // complétude se juge à l'ÉMISSION, jamais ici.
  const [identityOpenId, setIdentityOpenId] = useState<string | null>(null);
  const [identityLoading, setIdentityLoading] = useState(false);
  const [idPartyType, setIdPartyType] = useState(""); // "" (non qualifié) | individual | company
  const [idLegalForm, setIdLegalForm] = useState("");
  const [idFirstName, setIdFirstName] = useState("");
  const [idLastName, setIdLastName] = useState("");
  const [idLine1, setIdLine1] = useState("");
  const [idLine2, setIdLine2] = useState("");
  const [idPostal, setIdPostal] = useState("");
  const [idCity, setIdCity] = useState("");
  const [idCountry, setIdCountry] = useState("FR");
  const [idVat, setIdVat] = useState("");
  const [idSiren, setIdSiren] = useState("");
  // Additif EN 16931 (0025) : adresse de livraison (BG-14), adresse électronique (BT-34/49), contact (BG-5).
  const [dLine1, setDLine1] = useState("");
  const [dLine2, setDLine2] = useState("");
  const [dPostal, setDPostal] = useState("");
  const [dCity, setDCity] = useState("");
  const [dCountry, setDCountry] = useState("");
  const [idElectronicScheme, setIdElectronicScheme] = useState("");
  const [idElectronicValue, setIdElectronicValue] = useState("");
  const [idContactName, setIdContactName] = useState("");
  const [idContactPhone, setIdContactPhone] = useState("");
  const [idContactEmail, setIdContactEmail] = useState("");

  // Feature 023 (P058) — une cible reçue souligne une ligne et préremplit un formulaire :
  // elle ne filtre pas la liste et n'écrit rien (FR-013).
  const { epoch, navTarget, go, take } = useNav();
  const [focus, setFocus] = useState<Focus | null>(null);
  const [navNotice, setNavNotice] = useState<string | null>(null);
  // Dernière epoch PURGÉE : la purge ne se rejoue pas sur un simple remontage d'effet.
  const purgedEpochRef = useRef(epoch);

  const pipeline: PipelineView = useMemo(
    () =>
      buildPipelineView(
        deals.map((d) => ({
          id: d.id,
          title: d.title,
          amountCents: d.amountCents,
          currency: d.currency,
          stage: d.stage,
          contactName: d.contactName,
          expectedCloseDate: d.expectedCloseDate,
        })),
      ),
    [deals],
  );

  const activeContacts = useMemo(
    () => contacts.filter((c) => c.status !== "archived"),
    [contacts],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      // Le pipeline est lu par sa route gouvernée ; les contacts et affaires par les leurs.
      // Les limites viennent de `CRM_FETCH_LIMIT` : la route refuse au-delà de sa propre
      // borne, et un test compare les deux (défaut mesuré feature 018).
      const [nextContacts, nextDeals, serverPipeline] = await Promise.all([
        listCrmContacts(),
        listCrmDeals(),
        getCrmPipeline(),
      ]);
      setContacts(nextContacts.items);
      setDeals(nextDeals.items);
      // `serverPipeline` est décodée (donc prouvée lisible) ; l'affichage recalcule la
      // même vue en local sur les mêmes affaires — une seule fonction, deux chemins.
      const truncated = nextContacts.truncated || nextDeals.truncated || serverPipeline.truncated;
      if (truncated) {
        setNotice(
          `Liste tronquée à ${nextContacts.limit} lignes par demande : les totaux affichés ne couvrent que cette portion.`,
        );
      }
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // `epoch` dans les dépendances : au changement d'identité, la liste est RELUE — jamais de
    // contact d'une session précédente à l'écran (FR-011).
    void load();
    // La purge, elle, n'agit qu'à un VRAI changement d'epoch, jamais au montage : sous React
    // StrictMode (dev) les effets rejouent une seconde fois, et une purge de montage
    // effacerait le repère que la consommation de la cible vient de poser — une intention ne
    // se consomme qu'UNE fois, rien ne pourrait la restaurer.
    if (purgedEpochRef.current === epoch) return;
    purgedEpochRef.current = epoch;
    setEditingId(null);
    setConfirmKey(null);
    setFocus(null);
    setNavNotice(null);
    // Une relance ouverte sur l'identité précédente se ferme, et son contenu part avec elle :
    // le bloc est remonté sur une nouvelle epoch (clé ci-dessous), jamais recyclé.
    setRelancesOuvertId(null);
  }, [load, epoch]);

  useEffect(() => {
    if (!navTarget) return;
    const target = take("crm");
    if (!target) return;
    if (target.kind === "contact" || target.kind === "deal") {
      setTab(target.kind === "contact" ? "contacts" : "pipeline");
      if (target.kind === "contact") setDealContactId(target.id);
      setFocus({ kind: target.kind, id: target.id, label: target.label });
      setNavNotice(`Ciblé depuis une autre application : ${target.label}.`);
      return;
    }
    // Une nature que le CRM ne sait pas honorer est DITE, jamais appliquée au hasard.
    setFocus(null);
    setNavNotice(
      `Cible reçue (${NAV_KIND_LABEL[target.kind]}) : le CRM ne sait pas l'afficher — aucune donnée n'a été modifiée.`,
    );
  }, [navTarget, take]);

  const resetFeedback = () => {
    setError(null);
    setFeedback(null);
  };
  const submitContact = async () => {
    const check = validateContactName(name, contacts);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setBusy(true);
    resetFeedback();
    try {
      const contact = await createCrmContact({
        name: check.value,
        company: company.trim() || null,
        email: email.trim() || null,
        phone: phone.trim() || null,
        status,
      });
      setContacts((prev) => [contact, ...prev]);
      // L'identité acheteuse est posée dans la MÊME action guidée : créer un client « e-facture »
      // ne doit plus imposer d'ouvrir une ligne puis un panneau. Un refus d'identité laisse le
      // contact CRÉÉ (leCreate a réussi) et le refus arrive TEL QUEL — jamais un faux « tout va bien ».
      const patch = buildIdentityPatch();
      let note = `Client « ${contact.name} » créé.`;
      if (Object.keys(patch).length > 0) {
        try {
          await updatePartyIdentity(contact.id, patch);
          note += " Identité acheteuse enregistrée.";
        } catch (identityErr) {
          note += ` Contact créé, mais identité refusée : ${messageOf(identityErr)}`;
        }
      }
      // Reset complet de la feuille (core + brouillon d'identité partagé).
      setName("");
      setCompany("");
      setEmail("");
      setPhone("");
      setStatus("lead");
      resetIdentityDraft();
      setFeedback(note);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  /** Ouvre la feuille « Nouveau client » : ferme toute identité de ligne et remet le brouillon à zéro. */
  const openCreate = () => {
    setIdentityOpenId(null);
    resetFeedback();
    setName("");
    setCompany("");
    setEmail("");
    setPhone("");
    setStatus("lead");
    resetIdentityDraft();
    setNcOpen(true);
  };

  const startEdit = (c: GovernedContact) => {
    setEditingId(c.id);
    setEditName(c.name);
    setEditCompany(c.company ?? "");
    setEditEmail(c.email ?? "");
    setEditPhone(c.phone ?? "");
    setConfirmKey(null);
    resetFeedback();
  };

  const saveContact = async (id: string) => {
    const check = validateContactName(editName, contacts, id);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setBusy(true);
    resetFeedback();
    try {
      const updated = await updateCrmContact(id, {
        name: check.value,
        company: editCompany.trim() || null,
        email: editEmail.trim() || null,
        phone: editPhone.trim() || null,
      });
      setContacts((prev) => prev.map((c) => (c.id === id ? updated : c)));
      setEditingId(null);
      setFeedback("Contact mis à jour.");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const setContactStatus = async (c: GovernedContact, next: ContactStatus) => {
    setBusy(true);
    resetFeedback();
    try {
      const updated = await updateCrmContact(c.id, { status: next });
      setContacts((prev) => prev.map((x) => (x.id === c.id ? updated : x)));
      setFeedback(`« ${updated.name} » : ${contactStatusLabel(updated.status)}.`);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const removeContact = async (id: string) => {
    setBusy(true);
    resetFeedback();
    try {
      await deleteCrmContact(id);
      setContacts((prev) => prev.filter((c) => c.id !== id));
      setConfirmKey(null);
      setFeedback("Contact supprimé.");
    } catch (err) {
      // Un contact porteur d'affaires répond 409 : le message arrive du serveur.
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  /** Déplie (ou replie) le panneau d'identité et recharge la partie depuis la route gouvernée. */
  const openIdentity = async (c: GovernedContact) => {
    if (identityOpenId === c.id) {
      setIdentityOpenId(null);
      return;
    }
    // L'identité de ligne et la feuille « Nouveau client » partagent le même brouillon (`id*`/`d*`) :
    // ouvrir l'un ferme l'autre, pour qu'un formulaire ne écrase jamais les valeurs de l'autre.
    setNcOpen(false);
    setIdentityOpenId(c.id);
    setIdentityLoading(true);
    resetFeedback();
    setError(null);
    try {
      const p = await getPartyIdentity(c.id);
      setIdPartyType(p.partyType ?? "");
      setIdLegalForm(p.legalForm ?? "");
      setIdFirstName(p.firstName ?? "");
      setIdLastName(p.lastName ?? "");
      setIdLine1(p.billingAddress?.line1 ?? "");
      setIdLine2(p.billingAddress?.line2 ?? "");
      setIdPostal(p.billingAddress?.postalCode ?? "");
      setIdCity(p.billingAddress?.city ?? "");
      setIdCountry(p.billingAddress?.countryCode ?? "FR");
      setIdVat(p.taxIds.find((t) => t.scheme === "EU_VAT")?.value ?? "");
      setIdSiren(p.taxIds.find((t) => t.scheme === "FR_SIREN")?.value ?? "");
      setDLine1(p.deliveryAddress?.line1 ?? "");
      setDLine2(p.deliveryAddress?.line2 ?? "");
      setDPostal(p.deliveryAddress?.postalCode ?? "");
      setDCity(p.deliveryAddress?.city ?? "");
      setDCountry(p.deliveryAddress?.countryCode ?? "");
      setIdElectronicScheme(p.electronicAddress?.scheme ?? "");
      setIdElectronicValue(p.electronicAddress?.value ?? "");
      setIdContactName(p.contactName ?? "");
      setIdContactPhone(p.contactPhone ?? "");
      setIdContactEmail(p.contactEmail ?? "");
    } catch (err) {
      setError(messageOf(err));
      setIdentityOpenId(null);
    } finally {
      setIdentityLoading(false);
    }
  };

  /** Enregistre l'identité. Seuls les champs remplis partent au serveur (upsert, non-effacement). */
  const saveIdentity = async (id: string) => {
    setBusy(true);
    resetFeedback();
    setError(null);
    try {
      const patch = buildIdentityPatch();
      if (Object.keys(patch).length === 0) {
        setError("Rien à enregistrer : renseignez au moins un champ d'identité.");
        return;
      }
      await updatePartyIdentity(id, patch);
      setFeedback("Identité acheteuse enregistrée.");
    } catch (err) {
      // Le serveur juge la FORME (SIREN hors Luhn, pays sur deux lettres) : le refus arrive TEL QUEL.
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  /**
   * Construit le patch d'identité à partir des champs partagés (`id*` / `d*`). Un `null` efface,
   * une valeur pose, un champ laissé blanc ne part pas (jamais d'écrasement involontaire).
   * Une identité PARTIELLE reste un succès légitime : la complétude se juge à l'ÉMISSION.
   */
  function buildIdentityPatch(): Parameters<typeof updatePartyIdentity>[1] {
    const patch: Parameters<typeof updatePartyIdentity>[1] = {};
    if (idPartyType === "individual" || idPartyType === "company") patch.partyType = idPartyType;
    if (idLegalForm.trim()) patch.legalForm = idLegalForm.trim();
    if (idFirstName.trim()) patch.firstName = idFirstName.trim();
    if (idLastName.trim()) patch.lastName = idLastName.trim();
    // Une adresse n'est envoyée que si sa ligne 1 existe : sinon on ne touche pas à l'existante.
    if (idLine1.trim()) {
      patch.billingAddress = {
        line1: idLine1.trim(),
        line2: idLine2.trim() || null,
        postalCode: idPostal.trim() || null,
        city: idCity.trim() || null,
        countryCode: (idCountry.trim().toUpperCase() || "FR").slice(0, 2),
      };
    }
    const taxIds: NonNullable<Parameters<typeof updatePartyIdentity>[1]["taxIds"]> = [];
    if (idVat.trim()) taxIds.push({ scheme: "EU_VAT", value: idVat.trim().toUpperCase() });
    if (idSiren.trim()) taxIds.push({ scheme: "FR_SIREN", value: idSiren.trim() });
    if (taxIds.length > 0) patch.taxIds = taxIds;
    // Adresse de livraison : même règle que la facturation — envoyée seulement si ligne 1 posée.
    if (dLine1.trim()) {
      patch.deliveryAddress = {
        line1: dLine1.trim(),
        line2: dLine2.trim() || null,
        postalCode: dPostal.trim() || null,
        city: dCity.trim() || null,
        countryCode: (dCountry.trim().toUpperCase() || "FR").slice(0, 2),
      };
    }
    // Adresse électronique (BT-34/49) : la paire exige un schéma ; défaut « EM » si seul le
    // destinataire est saisi. On n'envoie rien si la valeur est vide (jamais de paire à moitié vide).
    if (idElectronicValue.trim()) {
      patch.electronicAddress = {
        scheme: idElectronicScheme.trim().toUpperCase() || "EM",
        value: idElectronicValue.trim(),
      };
    }
    // Contact de la partie (BG-5) : seulement les champs remplis partent (non-effacement).
    if (idContactName.trim()) patch.contactName = idContactName.trim();
    if (idContactPhone.trim()) patch.contactPhone = idContactPhone.trim();
    if (idContactEmail.trim()) patch.contactEmail = idContactEmail.trim();
    return patch;
  }

  /** Remet à zéro le brouillon d'identité partagé (ouverture de la feuille « Nouveau client »). */
  function resetIdentityDraft() {
    setIdPartyType("");
    setIdLegalForm("");
    setIdFirstName("");
    setIdLastName("");
    setIdLine1("");
    setIdLine2("");
    setIdPostal("");
    setIdCity("");
    setIdCountry("FR");
    setIdVat("");
    setIdSiren("");
    setDLine1("");
    setDLine2("");
    setDPostal("");
    setDCity("");
    setDCountry("");
    setIdElectronicScheme("");
    setIdElectronicValue("");
    setIdContactName("");
    setIdContactPhone("");
    setIdContactEmail("");
  }

  /**
   * Le brouillon d'acheteur courant, assemblé en `PartyLike` pour que la checklist LIVE utilise
   * exactement `partyCompleteness` (le regard d'émission). Rien n'est inventé : une adresse ne
   * compte que si sa ligne 1 existe, un pays se déduit de l'adresse comme le fait le serveur.
   */
  function draftParty(displayName: string): PartyLike {
    const addresses: PartyAddressLike[] = [];
    if (idLine1.trim()) {
      addresses.push({
        role: "billing",
        line1: idLine1.trim(),
        line2: idLine2.trim() || null,
        postalCode: idPostal.trim() || null,
        city: idCity.trim() || null,
        countryCode: (idCountry.trim().toUpperCase() || "FR").slice(0, 2),
      });
    }
    if (dLine1.trim()) {
      addresses.push({
        role: "delivery",
        line1: dLine1.trim(),
        line2: dLine2.trim() || null,
        postalCode: dPostal.trim() || null,
        city: dCity.trim() || null,
        countryCode: (dCountry.trim().toUpperCase() || "FR").slice(0, 2),
      });
    }
    const taxIds: PartyTaxIdLike[] = [];
    if (idVat.trim()) taxIds.push({ scheme: "EU_VAT", value: idVat.trim().toUpperCase() });
    if (idSiren.trim()) taxIds.push({ scheme: "FR_SIREN", value: idSiren.trim() });
    return {
      partyType: idPartyType || null,
      name: displayName.trim() || null,
      legalForm: idLegalForm.trim() || null,
      firstName: idFirstName.trim() || null,
      lastName: idLastName.trim() || null,
      countryCode: null,
      taxIds,
      addresses,
    };
  }

  const submitDeal = async () => {
    if (!dealContactId) {
      setError("Choisissez le contact de l'affaire.");
      return;
    }
    const title = dealTitle.trim();
    if (!title) {
      setError("Le titre de l'affaire est requis.");
      return;
    }
    let amountCents = 0;
    if (dealAmount.trim().length > 0) {
      const parsed = parseAmountToCents(dealAmount);
      if (parsed === null) {
        setError("Montant illisible. Exemple attendu : 12 500,00");
        return;
      }
      amountCents = parsed;
    }
    setBusy(true);
    resetFeedback();
    try {
      const deal = await createCrmDeal({
        contactId: dealContactId,
        title,
        amountCents,
        expectedCloseDate: dealCloseDate.trim() || null,
      });
      setDeals((prev) => [deal, ...prev]);
      setDealTitle("");
      setDealAmount("");
      setDealCloseDate("");
      setFeedback(`Affaire « ${deal.title} » créée.`);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const moveDeal = async (deal: GovernedDeal, nextStage: DealStage) => {
    setBusy(true);
    resetFeedback();
    try {
      const updated = await updateCrmDeal(deal.id, { stage: nextStage });
      setDeals((prev) => prev.map((d) => (d.id === deal.id ? updated : d)));
      setFeedback(`« ${updated.title} » : ${dealStageLabel(updated.stage)}.`);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const removeDeal = async (id: string) => {
    setBusy(true);
    resetFeedback();
    try {
      await deleteCrmDeal(id);
      setDeals((prev) => prev.filter((d) => d.id !== id));
      setConfirmKey(null);
      setFeedback("Affaire supprimée.");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const inputClass =
    "min-w-0 rounded-lg border border-line bg-bg0/60 px-2.5 py-1.5 text-[12px] text-text0 outline-none placeholder:text-text3 focus:border-accent";

  /** Les champs d'identité acheteuse, partagés entre la création et l'édition d'une ligne. */
  const renderIdentityFields = () => (
    <div className="space-y-3">
      <div>
        <div className="mb-1 text-[10.5px] text-text3">
          Type de partie <span className="text-warn">(obligatoire pour l&apos;e-facture)</span>
        </div>
        <select
          value={idPartyType}
          onChange={(e) => setIdPartyType(e.target.value)}
          aria-label="Type de partie"
          className="rounded-md border border-line bg-bg0/60 px-2 py-1 text-[11.5px] text-text0 outline-none focus:border-accent"
        >
          <option value="">Non qualifié</option>
          <option value="individual">Particulier</option>
          <option value="company">Entreprise</option>
        </select>
      </div>

      {idPartyType === "company" && (
        <div className="flex flex-wrap gap-2">
          <input value={idLegalForm} onChange={(e) => setIdLegalForm(e.target.value)} placeholder="Forme juridique (SAS, SARL…)" maxLength={80} className={`${inputClass} w-56`} aria-label="Forme juridique" />
        </div>
      )}
      {idPartyType === "individual" && (
        <div className="flex flex-wrap gap-2">
          <input value={idFirstName} onChange={(e) => setIdFirstName(e.target.value)} placeholder="Prénom" maxLength={80} className={`${inputClass} w-40`} aria-label="Prénom" />
          <input value={idLastName} onChange={(e) => setIdLastName(e.target.value)} placeholder="Nom" maxLength={80} className={`${inputClass} w-40`} aria-label="Nom" />
        </div>
      )}

      <div className="text-[10.5px] text-text3">
        Adresse de facturation <span className="text-warn">(obligatoire pour l&apos;e-facture)</span>
      </div>
      <div className="space-y-2">
        <input value={idLine1} onChange={(e) => setIdLine1(e.target.value)} placeholder="Adresse (ligne 1)" maxLength={200} className={`${inputClass} w-full`} aria-label="Adresse ligne 1" />
        <div className="flex flex-wrap gap-2">
          <input value={idLine2} onChange={(e) => setIdLine2(e.target.value)} placeholder="Ligne 2 (facultatif)" maxLength={200} className={`${inputClass} w-56`} aria-label="Adresse ligne 2" />
          <input value={idPostal} onChange={(e) => setIdPostal(e.target.value)} placeholder="Code postal" maxLength={20} className={`${inputClass} w-28`} aria-label="Code postal" />
          <input value={idCity} onChange={(e) => setIdCity(e.target.value)} placeholder="Ville" maxLength={120} className={`${inputClass} w-40`} aria-label="Ville" />
          <input value={idCountry} onChange={(e) => setIdCountry(e.target.value)} placeholder="Pays" maxLength={2} className={`${inputClass} w-20`} aria-label="Code pays" />
        </div>
      </div>

      <div className="text-[10.5px] text-text3">
        Identifiants fiscaux <span className="text-warn">(SIREN exigé pour un client entreprise en France)</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <input value={idVat} onChange={(e) => setIdVat(e.target.value)} placeholder="N° TVA intracom. (FR..)" maxLength={40} className={`${inputClass} w-52`} aria-label="Numéro de TVA intracommunautaire" />
        <input value={idSiren} onChange={(e) => setIdSiren(e.target.value)} placeholder="SIREN (9 chiffres)" maxLength={40} className={`${inputClass} w-40`} aria-label="Numéro SIREN" />
      </div>

      <div className="text-[10.5px] text-text3">Adresse de livraison (si différente)</div>
      <div className="space-y-2">
        <input value={dLine1} onChange={(e) => setDLine1(e.target.value)} placeholder="Adresse livraison (ligne 1)" maxLength={200} className={`${inputClass} w-full`} aria-label="Adresse de livraison ligne 1" />
        <div className="flex flex-wrap gap-2">
          <input value={dLine2} onChange={(e) => setDLine2(e.target.value)} placeholder="Ligne 2 (facultatif)" maxLength={200} className={`${inputClass} w-56`} aria-label="Adresse de livraison ligne 2" />
          <input value={dPostal} onChange={(e) => setDPostal(e.target.value)} placeholder="Code postal" maxLength={20} className={`${inputClass} w-28`} aria-label="Code postal de livraison" />
          <input value={dCity} onChange={(e) => setDCity(e.target.value)} placeholder="Ville" maxLength={120} className={`${inputClass} w-40`} aria-label="Ville de livraison" />
          <input value={dCountry} onChange={(e) => setDCountry(e.target.value)} placeholder="Pays" maxLength={2} className={`${inputClass} w-20`} aria-label="Code pays de livraison" />
        </div>
      </div>

      <div className="text-[10.5px] text-text3">Adresse électronique (point d&apos;échange)</div>
      <div className="flex flex-wrap gap-2">
        <input value={idElectronicScheme} onChange={(e) => setIdElectronicScheme(e.target.value)} placeholder="Schéma (ex. EM, 0202)" maxLength={20} className={`${inputClass} w-40`} aria-label="Schéma de l&apos;adresse électronique" />
        <input value={idElectronicValue} onChange={(e) => setIdElectronicValue(e.target.value)} placeholder="Adresse électronique (ex. euid/…)" maxLength={255} className={`${inputClass} w-full`} aria-label="Valeur de l&apos;adresse électronique" />
      </div>

      <div className="text-[10.5px] text-text3">Contact de la partie</div>
      <div className="flex flex-wrap gap-2">
        <input value={idContactName} onChange={(e) => setIdContactName(e.target.value)} placeholder="Nom du contact" maxLength={150} className={`${inputClass} w-40`} aria-label="Nom du contact" />
        <input value={idContactPhone} onChange={(e) => setIdContactPhone(e.target.value)} placeholder="Téléphone" maxLength={40} className={`${inputClass} w-40`} aria-label="Téléphone du contact" />
        <input value={idContactEmail} onChange={(e) => setIdContactEmail(e.target.value)} placeholder="Courriel" maxLength={200} className={`${inputClass} w-52`} aria-label="Courriel du contact" />
      </div>
    </div>
  );

  /**
   * Checklist LIVE de l'e-facture, calculée par `partyCompleteness` — le MÊME regard que
   * l'émission. Elle ne bloque pas la création (une fiche partielle est un état légitime) ;
   * elle dit, en direct, ce qui manque encore pour qu'une facture à cet acheteur passe.
   */
  const renderEfactureChecklist = (displayName: string) => {
    const guard = partyCompleteness(draftParty(displayName));
    if (guard.ok) {
      return (
        <div data-testid="crm-efacture-ok" className="rounded-lg bg-good/10 px-3 py-2 text-[11px] text-good">
          Acheteur complet : cette fiche satisfait le regard d&apos;émission d&apos;une facture.
        </div>
      );
    }
    const missing = guard.missing.map((m) => partyFieldLabel(m));
    const invalid = guard.invalid;
    return (
      <div data-testid="crm-efacture-checklist" className="rounded-lg bg-warn/10 px-3 py-2 text-[11px] text-warn">
        <div className="mb-1 font-medium">Pour émettre une facture, il manque encore&nbsp;:</div>
        {missing.length > 0 && <div>• {missing.join(" · ")}</div>}
        {invalid.length > 0 && <div className="mt-1">À corriger : {invalid.join(" · ")}</div>}
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col bg-bg1/40">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <Icon name="Users" size={16} color="#38bdf8" />
        <span className="text-[13px] font-medium text-text0">CRM</span>
        <span className="text-[11px] text-text3">{pipeline.headline}</span>
        {mode === "demo" && (
          <span className="ml-2 rounded bg-warn/15 px-1.5 py-0.5 text-[10px] text-warn">
            Compte démo — créez un opérateur
          </span>
        )}
        <button
          onClick={() => void load()}
          disabled={loading || busy}
          aria-label="Recharger le CRM"
          className="ml-auto rounded-lg p-1.5 text-text3 hover:bg-white/10 hover:text-text0 disabled:opacity-40"
        >
          <Icon name="RefreshCw" size={14} />
        </button>
      </div>

      <div role="tablist" aria-label="Sections du CRM" className="flex gap-1 border-b border-line px-3 py-1.5">
        {(
          [
            ["contacts", "Contacts"],
            ["pipeline", "Pipeline"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => {
              setTab(id);
              resetFeedback();
            }}
            className={`rounded-lg px-2.5 py-1 text-[11.5px] ${
              tab === id ? "bg-accent/20 text-accent" : "text-text3 hover:bg-white/10 hover:text-text0"
            }`}
          >
            {label}
            <span className="ml-1.5 text-[10px] text-text3">
              {id === "contacts" ? contacts.length : pipeline.openCount}
            </span>
          </button>
        ))}
      </div>

      {error && (
        <div role="alert" className="border-b border-line bg-bad/10 px-4 py-2 text-[11.5px] text-bad">
          {error}
        </div>
      )}
      <div aria-live="polite" className="min-h-0">
        {notice && !error && (
          <div className="border-b border-line bg-warn/10 px-4 py-2 text-[11.5px] text-warn">
            {notice}
          </div>
        )}
        {navNotice && !error && (
          <div
            data-testid="crm-nav-banner"
            className="flex flex-wrap items-center gap-2 border-b border-line bg-accent/10 px-4 py-2 text-[11.5px] text-accent"
          >
            <span>{navNotice}</span>
            <button
              type="button"
              onClick={() => {
                setFocus(null);
                setNavNotice(null);
              }}
              className="rounded px-1.5 py-0.5 underline hover:bg-white/10"
            >
              Retirer le repère
            </button>
          </div>
        )}
        {feedback && !error && (
          <div className="border-b border-line bg-good/10 px-4 py-2 text-[11.5px] text-good">
            {feedback}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        {loading && contacts.length === 0 && deals.length === 0 && (
          <div className="p-6 text-center text-[12px] text-text3">Chargement du CRM…</div>
        )}

        {tab === "contacts" && (
          <>
            <div className="border-b border-line px-4 py-3">
              {!ncOpen ? (
                <button
                  type="button"
                  onClick={openCreate}
                  data-testid="crm-new-client"
                  className="flex items-center gap-1.5 rounded-lg bg-accent/20 px-3 py-1.5 text-[12px] font-medium text-accent hover:bg-accent/30"
                >
                  <Icon name="Plus" size={14} />
                  Nouveau client
                </button>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submitContact();
                  }}
                  data-testid="crm-new-client-sheet"
                  className="space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-medium text-text0">Nouveau client</span>
                    <button
                      type="button"
                      onClick={() => setNcOpen(false)}
                      className="rounded-lg px-2 py-0.5 text-[11px] text-text3 hover:bg-white/10"
                    >
                      Annuler
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label htmlFor="crm-name" className="sr-only">
                      Nom du contact
                    </label>
                    <input
                      id="crm-name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Nom du contact *"
                      maxLength={150}
                      className={`${inputClass} flex-1`}
                    />
                    <label htmlFor="crm-company" className="sr-only">
                      Société
                    </label>
                    <input
                      id="crm-company"
                      value={company}
                      onChange={(e) => setCompany(e.target.value)}
                      placeholder="Société"
                      maxLength={150}
                      className={`${inputClass} w-36`}
                    />
                    <label htmlFor="crm-email" className="sr-only">
                      Adresse e-mail
                    </label>
                    <input
                      id="crm-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="contact@exemple.fr"
                      maxLength={200}
                      className={`${inputClass} w-52`}
                    />
                    <label htmlFor="crm-phone" className="sr-only">
                      Téléphone
                    </label>
                    <input
                      id="crm-phone"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="Téléphone"
                      maxLength={40}
                      className={`${inputClass} w-32`}
                    />
                    <label htmlFor="crm-status" className="sr-only">
                      État du contact
                    </label>
                    <select
                      id="crm-status"
                      value={status}
                      onChange={(e) => setStatus(e.target.value as ContactStatus)}
                      className={inputClass}
                    >
                      {CONTACT_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {contactStatusLabel(s)}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Identité acheteuse : les champs obligatoires de l'e-facture sont PRÉSENTS à la
                      création, plus cachés derrière une bascule sur une ligne déjà créée. */}
                  <div className="rounded-lg border border-line bg-bg0/30 p-3">
                    <div className="mb-2 text-[11px] font-medium text-text2">
                      Identité acheteuse (e-facture EN&nbsp;16931)
                    </div>
                    {renderIdentityFields()}
                  </div>

                  {/* Checklist LIVE : le MÊME regard que l&apos;émission, pour que l&apos;écran ne promise
                      jamais une conformité que le runtime refuserait. */}
                  {renderEfactureChecklist(name)}

                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={busy || loading}
                      className="flex items-center gap-1.5 rounded-lg bg-accent/20 px-3 py-1.5 text-[12px] font-medium text-accent hover:bg-accent/30 disabled:opacity-40"
                    >
                      <Icon name="Plus" size={14} />
                      {busy ? "…" : "Créer le client"}
                    </button>
                  </div>
                  <p className="text-[10.5px] text-text3">
                    Une fiche partielle peut être créée : la conformité e-facture se juge à
                    l&apos;émission. L&apos;état « Archivé » retire le contact des listes actives sans
                    effacer son historique.
                  </p>
                </form>
              )}
            </div>

            {!loading && contacts.length === 0 && !error && (
              <div className="grid h-full place-items-center text-center text-text3">
                <div>
                  <Icon name="Users" size={26} className="mx-auto mb-2 opacity-50" />
                  <div className="text-[12px]">Aucun contact pour l&apos;instant.</div>
                  <div className="mt-1 text-[11px]">Créez le premier ci-dessus.</div>
                </div>
              </div>
            )}

            <ul className="divide-y divide-line">
              {contacts.map((c) => {
                const isEditing = editingId === c.id;
                return (
                  <li
                    key={c.id}
                    data-testid={`crm-contact-${c.id}`}
                    className={`px-4 py-3 ${
                      focus?.kind === "contact" && focus.id === c.id ? "bg-accent/5 ring-1 ring-inset ring-accent/40" : ""
                    }`}
                  >
                    {isEditing ? (
                      <div className="space-y-2">
                        <label htmlFor={`crm-e-name-${c.id}`} className="sr-only">
                          Nom du contact
                        </label>
                        <input
                          id={`crm-e-name-${c.id}`}
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          maxLength={150}
                          className={`${inputClass} w-full`}
                        />
                        <div className="flex flex-wrap gap-2">
                          <label htmlFor={`crm-e-company-${c.id}`} className="sr-only">
                            Société
                          </label>
                          <input
                            id={`crm-e-company-${c.id}`}
                            value={editCompany}
                            onChange={(e) => setEditCompany(e.target.value)}
                            placeholder="Société"
                            maxLength={150}
                            className={`${inputClass} w-40`}
                          />
                          <label htmlFor={`crm-e-email-${c.id}`} className="sr-only">
                            Adresse e-mail
                          </label>
                          <input
                            id={`crm-e-email-${c.id}`}
                            type="email"
                            value={editEmail}
                            onChange={(e) => setEditEmail(e.target.value)}
                            placeholder="contact@exemple.fr"
                            maxLength={200}
                            className={`${inputClass} w-56`}
                          />
                          <label htmlFor={`crm-e-phone-${c.id}`} className="sr-only">
                            Téléphone
                          </label>
                          <input
                            id={`crm-e-phone-${c.id}`}
                            value={editPhone}
                            onChange={(e) => setEditPhone(e.target.value)}
                            placeholder="Téléphone"
                            maxLength={40}
                            className={`${inputClass} w-32`}
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => void saveContact(c.id)}
                            disabled={busy}
                            className="rounded-lg bg-accent/20 px-3 py-1 text-[11.5px] text-accent hover:bg-accent/30 disabled:opacity-40"
                          >
                            Enregistrer
                          </button>
                          <button
                            onClick={() => setEditingId(null)}
                            className="rounded-lg px-3 py-1 text-[11.5px] text-text2 hover:bg-white/10"
                          >
                            Annuler
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-[13px] font-medium text-text0">{c.name}</span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] ${
                                CONTACT_STATUS_TAG[c.status] ?? "bg-white/10 text-text3"
                              }`}
                            >
                              {contactStatusLabel(c.status)}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate text-[11.5px] text-text2">
                            {[c.company, c.email, c.phone].filter(Boolean).join(" · ") || "—"}
                          </div>
                          <div className="mt-1 text-[10.5px] text-text3">
                            {deals.filter((d) => d.contactId === c.id).length} affaire(s) rattachée(s)
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <label htmlFor={`crm-status-${c.id}`} className="sr-only">
                            Changer l&apos;état de {c.name}
                          </label>
                          <select
                            id={`crm-status-${c.id}`}
                            value={c.status}
                            disabled={busy}
                            onChange={(e) => void setContactStatus(c, e.target.value as ContactStatus)}
                            className="rounded-lg border border-line bg-bg0/60 px-1.5 py-1 text-[10.5px] text-text2 outline-none focus:border-accent disabled:opacity-40"
                          >
                            {CONTACT_STATUSES.map((s) => (
                              <option key={s} value={s}>
                                {contactStatusLabel(s)}
                              </option>
                            ))}
                          </select>
                          <button
                            onClick={() => go("erp", "contact", c.id, c.name)}
                            aria-label={`Ouvrir la facturation pour ${c.name}`}
                            title="Ouvrir la facturation pour ce contact"
                            className="rounded-lg p-1.5 text-text3 hover:bg-white/10 hover:text-accent"
                          >
                            <Icon name="Receipt" size={14} />
                          </button>
                          <button
                            onClick={() => startEdit(c)}
                            aria-label={`Modifier ${c.name}`}
                            className="rounded-lg p-1.5 text-text3 hover:bg-white/10 hover:text-text0"
                          >
                            <Icon name="Pencil" size={14} />
                          </button>
                          <button
                            onClick={() => void openIdentity(c)}
                            aria-label={`Identité acheteuse de ${c.name}`}
                            title="Renseigner l'identité acheteuse (type, adresse de facturation, identifiants)"
                            className={`rounded-lg px-2 py-1 text-[10.5px] hover:bg-white/10 ${
                              identityOpenId === c.id ? "text-accent" : "text-text3"
                            }`}
                          >
                            Identité
                          </button>
                          {confirmKey === `contact:${c.id}` ? (
                            <button
                              onClick={() => void removeContact(c.id)}
                              disabled={busy}
                              className="rounded-lg bg-bad/20 px-2 py-1 text-[11px] text-bad hover:bg-bad/30 disabled:opacity-40"
                            >
                              Confirmer
                            </button>
                          ) : (
                            <button
                              onClick={() => setConfirmKey(`contact:${c.id}`)}
                              aria-label={`Supprimer ${c.name}`}
                              className="rounded-lg p-1.5 text-text3 hover:bg-bad/20 hover:text-bad"
                            >
                              <Icon name="Trash2" size={14} />
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {!isEditing && identityOpenId === c.id && (
                      <div className="mt-3 rounded-lg border border-line bg-bg0/40 p-3 text-[11.5px]">
                        <div className="mb-2 text-[11px] font-medium text-text2">Identité acheteuse — {c.name}</div>
                        {identityLoading ? (
                          <div className="text-text3">Chargement…</div>
                        ) : (
                          <div className="space-y-3">
                            {renderIdentityFields()}
                            {renderEfactureChecklist(c.name)}

                            <div className="flex items-center gap-2 pt-1">
                              <button
                                onClick={() => void saveIdentity(c.id)}
                                disabled={busy}
                                className="rounded-lg bg-accent/20 px-3 py-1 text-[11.5px] text-accent hover:bg-accent/30 disabled:opacity-40"
                              >
                                Enregistrer l’identité
                              </button>
                              <button
                                onClick={() => setIdentityOpenId(null)}
                                className="rounded-lg px-3 py-1 text-[11.5px] text-text2 hover:bg-white/10"
                              >
                                Fermer
                              </button>
                            </div>
                            <div className="text-[10px] text-text3">
                              Les champs laissés vides ne modifient pas l&apos;existant. Un identifiant mal formé (ex. SIREN hors Luhn) est refusé à l&apos;enregistrement.
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {tab === "pipeline" && (
          <>
            <div className="border-b border-line px-4 py-3">
              {activeContacts.length === 0 ? (
                <p className="text-[11.5px] text-text3">
                  Créez d&apos;abord un contact : une affaire est toujours rattachée à quelqu&apos;un.
                </p>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submitDeal();
                  }}
                  className="flex flex-wrap items-center gap-2"
                >
                  <label htmlFor="crm-deal-contact" className="sr-only">
                    Contact de l&apos;affaire
                  </label>
                  <select
                    id="crm-deal-contact"
                    value={dealContactId}
                    onChange={(e) => setDealContactId(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">Contact…</option>
                    {activeContacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <label htmlFor="crm-deal-title" className="sr-only">
                    Titre de l&apos;affaire
                  </label>
                  <input
                    id="crm-deal-title"
                    value={dealTitle}
                    onChange={(e) => setDealTitle(e.target.value)}
                    placeholder="Titre de l'affaire"
                    maxLength={200}
                    className={`${inputClass} flex-1`}
                  />
                  <label htmlFor="crm-deal-amount" className="sr-only">
                    Montant en euros
                  </label>
                  <input
                    id="crm-deal-amount"
                    value={dealAmount}
                    onChange={(e) => setDealAmount(e.target.value)}
                    placeholder="Montant (ex. 12 500,00)"
                    className={`${inputClass} w-44`}
                  />
                  <label htmlFor="crm-deal-close" className="sr-only">
                    Date de clôture prévue
                  </label>
                  <input
                    id="crm-deal-close"
                    type="date"
                    value={dealCloseDate}
                    onChange={(e) => setDealCloseDate(e.target.value)}
                    className={inputClass}
                  />
                  <button
                    type="submit"
                    disabled={busy || loading}
                    className="flex items-center gap-1.5 rounded-lg bg-accent/20 px-3 py-1.5 text-[12px] font-medium text-accent hover:bg-accent/30 disabled:opacity-40"
                  >
                    <Icon name="Plus" size={14} />
                    Créer
                  </button>
                </form>
              )}
              <p className="mt-1.5 text-[10.5px] text-text3">
                Le montant est stocké en centimes entiers : {formatDealAmount(0, pipeline.currency)} se
                saisit <span className="font-mono">0,00</span>.
              </p>
            </div>

            {pipeline.openCount === 0 && !loading && !error && (
              <div className="p-6 text-center text-[12px] text-text3">
                Pipeline vide : aucune affaire ouverte.
              </div>
            )}

            <div
              data-testid="crm-pipeline-board"
              className="grid gap-3 px-4 py-3 md:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-7"
            >
              {pipeline.columns.map((col) => (
                <section
                  key={col.stage}
                  data-testid={`crm-column-${col.stage}`}
                  aria-label={col.label}
                  className="rounded-xl border border-line bg-bg0/40"
                >
                  <header className="flex items-center justify-between border-b border-line px-2.5 py-1.5">
                    <span className="text-[11.5px] font-medium text-text1">{col.label}</span>
                    <span className="text-[10px] text-text3">{col.probability}%</span>
                  </header>
                  <div className="px-2.5 py-1.5 text-[10.5px] text-text3">
                    {formatDealAmount(col.totalCents, pipeline.currency)} · pondéré{" "}
                    {formatDealAmount(col.weightedCents, pipeline.currency)}
                  </div>
                  <ul className="space-y-1.5 px-2 pb-2">
                    {col.deals.length === 0 && (
                      <li className="py-2 text-center text-[10.5px] text-text3">—</li>
                    )}
                    {col.deals.map((deal) => {
                      const full = deals.find((d) => d.id === deal.id);
                      return (
                        <li
                          key={deal.id}
                          data-testid={`crm-deal-${deal.id}`}
                          className={`rounded-lg border border-line bg-bg1/60 p-2 ${
                            focus?.kind === "deal" && focus.id === deal.id ? "ring-1 ring-accent/50" : ""
                          }`}
                        >
                          <div className="truncate text-[11.5px] font-medium text-text0">{deal.title}</div>
                          <div className="truncate text-[10.5px] text-text2">{deal.contactName}</div>
                          <div className="mt-0.5 text-[10.5px] text-text3">
                            {formatDealAmount(deal.amountCents, deal.currency)}
                            {deal.expectedCloseDate ? ` · ${formatIsoDateFr(deal.expectedCloseDate)}` : ""}
                          </div>
                          {full && (
                            <div className="mt-1 flex items-center gap-1">
                              <button
                                onClick={() => go("erp", "contact", full.contactId, full.contactName)}
                                aria-label={`Ouvrir la facturation de ${full.contactName}`}
                                title="Facturation du contact de cette affaire"
                                className="rounded p-1 text-text3 hover:bg-white/10 hover:text-accent"
                              >
                                <Icon name="Receipt" size={12} />
                              </button>
                              <label htmlFor={`crm-stage-${deal.id}`} className="sr-only">
                                Étape de {deal.title}
                              </label>
                              <select
                                id={`crm-stage-${deal.id}`}
                                value={full.stage}
                                disabled={busy}
                                onChange={(e) => void moveDeal(full, e.target.value as DealStage)}
                                className="min-w-0 flex-1 rounded border border-line bg-bg0/60 px-1 py-0.5 text-[10px] text-text2 outline-none focus:border-accent disabled:opacity-40"
                              >
                                {allowedStagesFrom(full.stage as DealStage).map((s) => (
                                  <option key={s} value={s}>
                                    {dealStageLabel(s)}
                                  </option>
                                ))}
                              </select>
                              {confirmKey === `deal:${deal.id}` ? (
                                <button
                                  onClick={() => void removeDeal(deal.id)}
                                  disabled={busy}
                                  className="rounded bg-bad/20 px-1.5 py-0.5 text-[10px] text-bad hover:bg-bad/30 disabled:opacity-40"
                                >
                                  Confirmer
                                </button>
                              ) : (
                                <button
                                  onClick={() => setConfirmKey(`deal:${deal.id}`)}
                                  aria-label={`Supprimer ${deal.title}`}
                                  className="rounded p-1 text-text3 hover:bg-bad/20 hover:text-bad"
                                >
                                  <Icon name="Trash2" size={12} />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setRelancesOuvertId((actuel) => (actuel === deal.id ? null : deal.id))
                                }
                                aria-label={`Relances de ${deal.title}`}
                                title="Voir et programmer les relances de cette affaire"
                                data-testid={`crm-relances-toggle-${deal.id}`}
                                className={`rounded px-1.5 py-0.5 text-[10px] hover:bg-white/10 ${
                                  relancesOuvertId === deal.id ? "text-accent" : "text-text3"
                                }`}
                              >
                                Relances
                              </button>
                            </div>
                          )}

                          {/* Feature 044 — la fiche d'affaire ouvre sa file de relances. La clé porte
                              l'`epoch` : un bloc monté sous une identité précédente ne se recycle pas. */}
                          {full && relancesOuvertId === deal.id && (
                            <CrmRelances
                              key={`${deal.id}:${epoch}`}
                              dealId={deal.id}
                              dealTitle={full.title}
                              stage={full.stage}
                            />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>

            <div className="flex flex-wrap gap-3 border-t border-line px-4 py-2.5">
              {pipeline.outcomes.map((o) => (
                <div key={o.stage} data-testid={`crm-outcome-${o.stage}`} className="text-[11px] text-text2">
                  <span className={o.stage === "won" ? "text-good" : "text-bad"}>{o.label}</span>
                  <span className="ml-1.5 text-text3">
                    {o.deals.length} · {formatDealAmount(o.totalCents, pipeline.currency)}
                  </span>
                </div>
              ))}
              <div className="ml-auto text-[11px] text-text3">
                Pondéré total : {formatDealAmount(pipeline.weightedTotalCents, pipeline.currency)}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

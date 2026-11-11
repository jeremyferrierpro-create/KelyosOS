"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Icon from "@/components/ui/Icon";
import MailSection from "@/components/apps/MailSection";
import ErpEcheancier from "@/components/apps/ErpEcheancier";
import {
  addPayment,
  convertQuote,
  createDocument,
  deleteDocument,
  getDocumentDetail,
  getFinance,
  listDocuments,
  listPayments,
  updateDocument,
  financeViewFromDocuments,
  ERP_FETCH_LIMIT,
  type DocumentDetail,
  type DocumentLineDraftInput,
  type FinanceResult,
  type GovernedDocument,
  type GovernedPayment,
} from "@/lib/erpClient";
import { listCrmContacts } from "@/lib/crmClient";
import { listWorkspaceProjects } from "@/lib/projectsClient";
import { useNav } from "@/lib/navigation/useNav";
import { NAV_KIND_LABEL } from "@/lib/navigation/target";
import { displayServerMessage } from "@/lib/session/auth-display";
import { useSession } from "@/lib/session/useSession";
import { lineageOf } from "@/lib/erp/lineage";
import { DOC_KINDS, docKindLabel, type DocKind } from "@/lib/erp/numbering";
import { docStatusLabel, allowedTransitions, type DocStatus } from "@/lib/erp/transitions";
import { settlementLabel, settlementOf, isOverdue, overdueDays, todayIsoUtc } from "@/lib/erp/schedule";
import type { CurrencyBucket } from "@/lib/erp/finance-view";
import { formatQuantityHundredths, parseQuantityToHundredths } from "@/lib/erp/money";
import { taxRateOptions } from "@/lib/erp/tax";
import { formatAmountCents, parseAmountToCents, formatIsoDateFr } from "@/lib/crm/pipeline";

/**
 * Facturation — le moteur commercial #15 rendu VISIBLE et ÉDITABLE dans ARIA (FR-013, US6).
 *
 * Additif : cette vue se monte dans l'`AppId`/`registry` existants, ne crée ni coquille ni thème.
 * Tout passe par les routes gouvernées `/api/erp/*` : la session vient du cookie HttpOnly et le
 * tenant de la session, JAMAIS de cette interface (le client n'émet aucun `tenantId`).
 *
 * Ce que l'écran ne fait PAS, et c'est voulu :
 *   - il ne calcule pas sa propre arithmétique : les totaux viennent de `computeDocumentTotals`
 *     et l'agrégat de `buildFinanceView` — les MÊMES fonctions pures que le serveur ;
 *   - il ne propose que les transitions que `allowedTransitions` autorise, et laisse encore le
 *     serveur trancher sur l'état réellement en base ;
 *   - il affiche le refus du serveur TEL QUEL (numéro pris, transition interdite, règlement trop
 *     élevé) — US6.2 : pas de reformulation qui masquerait la raison vraie du refus.
 *
 * Les listes peuvent être TRONQUÉES (borne de pagination) : quand elles le sont, l'encours affiché
 * est annoncé comme ne couvrant que la portion lue (FR-014) — un total partiel présenté comme
 * exhaustif serait un mensonge comptable.
 *
 * Feature 023 (P058) — l'écran peut être OUVERT SUR UNE CIBLE (contact ou espace) par une autre
 * application. Le filtre qui en découle part au SERVEUR (`contactId`/`projectId`) : filtrer
 * localement une liste tronquée présentée comme exhaustive serait la même faute (D3). Tant
 * qu'un filtre est actif, l'encours est ANNONCÉ partiel — il ne couvre que la portion lue.
 */

/** Le libellé de l'interface ne doit pas dépendre d'un module serveur (zod) : liste miroir. */
const CURRENCY_OPTIONS = ["EUR", "USD", "GBP", "CHF", "CAD"] as const;
/** Valeurs validées par le serveur (`erp-input.PAYMENT_METHODS`) ; l'interface ne fait que les proposer. */
const PAYMENT_METHODS: Array<{ value: string; label: string }> = [
  { value: "transfer", label: "Virement" },
  { value: "card", label: "Carte" },
  { value: "cheque", label: "Chèque" },
  { value: "cash", label: "Espèce" },
  { value: "other", label: "Autre" },
];

/**
 * Types de référence document (miroir client de `erp-input.REFERENCE_KINDS`, validé serveur).
 * L'interface ne fait que les proposer ; un type inconnu reste refusé au dépôt.
 */
const REFERENCE_KIND_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "order", label: "Commande (BT-17)" },
  { value: "sales_order", label: "Commande interne (BT-23)" },
  { value: "contract", label: "Contrat (BT-1)" },
  { value: "project", label: "Projet (BT-11)" },
  { value: "tender", label: "Appel d'offres" },
  { value: "delivery_note", label: "Bon de livraison" },
  { value: "previous_invoice", label: "Facture antérieure" },
];

const KIND_TAG: Record<DocKind, string> = {
  quote: "bg-accent/20 text-accent",
  invoice: "bg-good/15 text-good",
};

// Libellé produit sur un échec d'authentification connu ; les 409/403 et motifs
// comptables du serveur restent rendus TEL QUELS (contractuel).
const messageOf = (err: unknown) => displayServerMessage(err instanceof Error ? err.message : String(err));

type Tab = "documents" | "nouveau" | "encours" | "envois";

interface LineDraft {
  key: number;
  description: string;
  quantity: string;
  unitPrice: string;
  taxBps: number;
  // Additif EN 16931 (0025) : unité (BT-130) + article (BT-153/156/171/185/186). Vides = non émis.
  unitCode: string;
  itemName: string;
  sellerItemId: string;
  buyerItemId: string;
  gtin: string;
  originCountryCode: string;
}

const emptyLine = (key: number): LineDraft => ({
  key,
  description: "",
  quantity: "1",
  unitPrice: "",
  taxBps: 2000,
  unitCode: "",
  itemName: "",
  sellerItemId: "",
  buyerItemId: "",
  gtin: "",
  originCountryCode: "",
});

/** Filtre imposé par une cible de navigation : le contact ou l'espace dont on vient. */
interface Scope {
  kind: "contact" | "project";
  id: string;
  label: string;
}

/** Nom d'un espace tel que la liste chargée le permet ; `null` si la pièce n'en porte pas. */
function projectLabelOf(projects: Array<{ id: string; name: string }>, id: string | null): string | null {
  if (!id) return null;
  return projects.find((p) => p.id === id)?.name ?? "Espace non lu";
}

/** Le filtre de lecture correspondant au périmètre courant — une seule définition, donc pas d'oubli. */
function filterOf(scope: Scope | null): { contactId?: string; projectId?: string } {
  if (scope?.kind === "contact") return { contactId: scope.id };
  if (scope?.kind === "project") return { projectId: scope.id };
  return {};
}

/**
 * Télécharge le livrable Factur-X d'une facture.
 * `format = "pdf"` (défaut) : le conteneur **hybride** — PDF lisible + XML CII embarqué.
 * `format = "xml"` : le XML CII seul. Retourne le message d'erreur en cas de refus (422).
 */
async function fetchFacturX(id: string, format: "pdf" | "xml" = "pdf"): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const res = await fetch(`/api/erp/documents/${id}/factur-x?format=${format}`, { credentials: "include" });
    if (res.ok) {
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? (format === "pdf" ? "factur-x.pdf" : "factur-x_CII.xml");
      a.click();
      URL.revokeObjectURL(url);
      return { ok: true };
    }
    const body = await res.json().catch(() => null);
    // Refus de garde affiché TEL QUEL : le message du serveur, puis la liste des manques et des
    // valeurs invalides qu'il nomme (US6.2 — aucune reformulation qui masquerait la raison vraie).
    const base = body?.message ?? `Échec (${res.status}).`;
    const missing = Array.isArray(body?.missing) ? body.missing.filter((m: unknown) => typeof m === "string") : [];
    const invalid = Array.isArray(body?.invalid) ? body.invalid.filter((m: unknown) => typeof m === "string") : [];
    const parts: string[] = [base];
    if (missing.length > 0) parts.push(`Manque : ${missing.join(", ")}.`);
    if (invalid.length > 0) parts.push(`Invalide : ${invalid.join(", ")}.`);
    return { ok: false, message: parts.join(" ") };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Erreur réseau." };
  }
}

export default function Facturation({ embedded = false }: { embedded?: boolean } = {}) {
  const [tab, setTab] = useState<Tab>("documents");
  const [documents, setDocuments] = useState<GovernedDocument[]>([]);
  const [contacts, setContacts] = useState<Array<{ id: string; name: string }>>([]);
  const [finance, setFinance] = useState<FinanceResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const mode = useSession((s) => s.state?.mode ?? "none");

  // Feature 023 (P058) — la cible reçue d'une autre application, et le filtre qu'elle impose.
  const { epoch, navTarget, go, take } = useNav();
  const [scope, setScope] = useState<Scope | null>(null);
  const [navNotice, setNavNotice] = useState<string | null>(null);
  // Espaces proposés au rattachement : lus SÉPARÉMENT pour qu'un refus de lecture ne casse pas
  // la facturation — il est dit, jamais masqué.
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState("");
  // Jeton de requête : une réponse d'un chargement périmé ne remplace jamais la plus récente.
  const requestRef = useRef(0);
  // Dernière epoch PURGÉE : la purge ne doit pas se rejouer sur un simple remontage d'effet.
  const purgedEpochRef = useRef(epoch);

  // Document déplié : détail (lignes + état dérivé + contrôle des totaux) et règlements.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [payments, setPayments] = useState<GovernedPayment[]>([]);

  // Formulaire de création.
  const [kind, setKind] = useState<DocKind>("quote");
  const [contactId, setContactId] = useState("");
  const [currency, setCurrency] = useState<string>("EUR");
  const [termDays, setTermDays] = useState<string>("30");
  const [issuedOn, setIssuedOn] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<LineDraft[]>([emptyLine(1)]);
  // Enrichissement EN 16931 (0025) — livraison, conditions/pénalités, références. Facultatifs à la
  // saisie ; c'est l'ÉMISSION qui juge la complétude et refuse nommément le manque (garde du modèle).
  const [deliveryDate, setDeliveryDate] = useState("");
  const [deliveryPeriodStart, setDeliveryPeriodStart] = useState("");
  const [deliveryPeriodEnd, setDeliveryPeriodEnd] = useState("");
  const [paymentTerms, setPaymentTerms] = useState("");
  const [discountTermsPct, setDiscountTermsPct] = useState("");
  const [lateInterestPct, setLateInterestPct] = useState("");
  const [paymentReference, setPaymentReference] = useState("");
  const [refs, setRefs] = useState<Array<{ key: number; kind: string; value: string }>>([]);

  // Formulaire d'encaissement (sur le document déplié).
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("transfer");

  const inputClass =
    "min-w-0 rounded-lg border border-line bg-bg0/60 px-2.5 py-1.5 text-[12px] text-text0 outline-none placeholder:text-text3 focus:border-accent";

  // Vue financière recalculée LOCALEMENT sur les documents lus, avec le `asOf` DU SERVEUR :
  // la même fonction pure, le même jour, donc aucun deuxième décompte qui divergerait d'un centime.
  const localView = useMemo(
    () => financeViewFromDocuments(documents, finance?.asOf ?? todayIsoUtc()),
    [documents, finance?.asOf],
  );

  // Feature 022 — la file d'envoi ne reçoit QUE des devis, et seulement ceux DÉJÀ chargés ici :
  // la section additive n'ouvre aucune requête nouvelle et ne gagne aucune portée.
  const quoteOptions = useMemo(
    () =>
      documents
        .filter((d) => d.kind === "quote")
        .map((d) => ({ id: d.id, number: d.number, contactName: d.contactName })),
    [documents],
  );

  const load = useCallback(async () => {
    const token = ++requestRef.current;
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      // Le filtre part au SERVEUR : filtrer localement une liste tronquée mentirait sur l'encours (D3).
      const filter = filterOf(scope);
      const [docs, crm, serverFinance] = await Promise.all([
        listDocuments(ERP_FETCH_LIMIT, filter),
        listCrmContacts(),
        getFinance(),
      ]);
      if (token !== requestRef.current) return;
      setDocuments(docs.items);
      setContacts(crm.items.filter((c) => c.status !== "archived").map((c) => ({ id: c.id, name: c.name })));
      setFinance(serverFinance);
      const truncated = docs.truncated || serverFinance.truncated;
      if (truncated) {
        setNotice(
          `Liste tronquée à ${docs.limit} lignes par demande : l'encours affiché ne couvre que cette portion.`,
        );
      }
    } catch (err) {
      if (token === requestRef.current) setError(messageOf(err));
    } finally {
      if (token === requestRef.current) setLoading(false);
    }
  }, [scope]);

  // L'epoch est une dépendance du CHARGEMENT (pas de la requête) : changer d'identité relit
  // sans transformer le filtre courant.
  useEffect(() => {
    void load();
  }, [load, epoch]);

  useEffect(() => {
    // Changement d'identité : rien de ce qui a été LU sous la précédente ne reste à l'écran
    // (FR-011) — y compris le filtre de navigation et le document déplié.
    //
    // La purge n'agit qu'à un VRAI changement d'epoch, jamais au montage : sous React
    // StrictMode (dev), les effets rejouent une seconde fois et une purge de montage
    // effacerait la cible de navigation que la consommation vient de poser — une intention
    // ne se consomme qu'UNE fois, rien ne pourrait la restaurer.
    if (purgedEpochRef.current === epoch) return;
    purgedEpochRef.current = epoch;
    setDocuments([]);
    setContacts([]);
    setFinance(null);
    setExpandedId(null);
    setDetail(null);
    setPayments([]);
    setScope(null);
    setNavNotice(null);
    setContactId("");
    setProjectId("");
    setError(null);
    setFeedback(null);
  }, [epoch]);

  // Espaces rattachables : lecture séparée, refus DIT (un espace non lu ne doit pas casser la facturation).
  useEffect(() => {
    let cancelled = false;
    setProjectsError(null);
    listWorkspaceProjects(50)
      .then((list) => {
        if (!cancelled) setProjects(list.map((p) => ({ id: p.id, name: p.name })));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setProjects([]);
        setProjectsError(`Espaces illisibles : ${messageOf(err)}`);
      });
    return () => {
      cancelled = true;
    };
  }, [epoch]);

  /** Ouvre le détail d'une pièce sans jamais le replier (la navigation, elle, veut l'OUVRIR). */
  const revealDocument = useCallback(async (id: string) => {
    setBusy(true);
    try {
      const [d, p] = await Promise.all([getDocumentDetail(id), listPayments(ERP_FETCH_LIMIT, id)]);
      // Une pièce ciblée hors du filtre courant est AJOUTÉE en tête, et le bandeau dit qu'elle vient
      // d'ailleurs : la cacher laisserait l'intention sans effet, la glisser en silence mentirait.
      setDocuments((prev) => (prev.some((x) => x.id === d.document.id) ? prev : [d.document, ...prev]));
      setDetail(d);
      setPayments(p.items);
      setExpandedId(id);
      setPayAmount("");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }, []);

  const resetFeedback = () => {
    setError(null);
    setFeedback(null);
  };

  const openDocument = async (id: string) => {
    resetFeedback();
    if (expandedId === id) {
      setExpandedId(null);
      setDetail(null);
      setPayments([]);
      return;
    }
    await revealDocument(id);
  };

  // Consommation de la cible : UNE fois, et seulement sous la même identité (epoch).
  useEffect(() => {
    if (!navTarget) return;
    const target = take("erp");
    if (!target) return;
    setError(null);
    setFeedback(null);
    if (target.kind === "contact" || target.kind === "project") {
      setScope({ kind: target.kind, id: target.id, label: target.label });
      setNavNotice(
        target.kind === "contact"
          ? `Documents du contact « ${target.label} » — filtre appliqué par le serveur.`
          : `Documents de l'espace « ${target.label} » — filtre appliqué par le serveur.`,
      );
      setTab("documents");
      setExpandedId(null);
      setDetail(null);
      setPayments([]);
      if (target.kind === "contact") {
        setContactId(target.id);
        setProjectId("");
      } else {
        setProjectId(target.id);
      }
      return;
    }
    if (target.kind === "document") {
      setScope(null);
      setTab("documents");
      setNavNotice(`Document « ${target.label} » ouvert depuis une autre application.`);
      void revealDocument(target.id);
      return;
    }
    setNavNotice(
      `Cible reçue (${NAV_KIND_LABEL[target.kind]}) : la facturation ne sait pas l'afficher — aucune donnée n'a été modifiée.`,
    );
  }, [navTarget, take, revealDocument]);

  const transition = async (doc: GovernedDocument, to: DocStatus) => {
    setBusy(true);
    resetFeedback();
    try {
      const updated = await updateDocument(doc.id, { status: to });
      setDocuments((prev) => prev.map((x) => (x.id === doc.id ? updated : x)));
      if (expandedId === doc.id) setDetail((d) => (d ? { ...d, document: updated } : d));
      setFeedback(`« ${updated.number} » : ${docStatusLabel(updated.status)}.`);
    } catch (err) {
      // Le 409 du serveur nomme l'état réel qui s'oppose à la transition : affiché tel quel.
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const convert = async (doc: GovernedDocument) => {
    setBusy(true);
    resetFeedback();
    try {
      const invoice = await convertQuote({ quoteId: doc.id });
      setDocuments((prev) => [invoice, ...prev]);
      setFeedback(`${docKindLabel(doc.kind)} « ${doc.number} » converti en facture ${invoice.number}.`);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const handleFacturX = async (doc: GovernedDocument) => {
    resetFeedback();
    const result = await fetchFacturX(doc.id);
    if (result.ok) {
      setFeedback(`Conteneur Factur-X (PDF+XML) de « ${doc.number} » téléchargé.`);
    } else {
      setError(result.message);
    }
  };

  const remove = async (doc: GovernedDocument) => {
    setBusy(true);
    resetFeedback();
    try {
      await deleteDocument(doc.id);
      setDocuments((prev) => prev.filter((x) => x.id !== doc.id));
      if (expandedId === doc.id) {
        setExpandedId(null);
        setDetail(null);
        setPayments([]);
      }
      setFeedback(`« ${doc.number} » supprimé.`);
    } catch (err) {
      // Un document porteur de règlements répond 409 : c'est le serveur qui le dit.
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const submitPayment = async (doc: GovernedDocument) => {
    const cents = parseAmountToCents(payAmount);
    if (cents === null || cents <= 0) {
      setError("Montant du règlement illisible. Exemple attendu : 1 200,00");
      return;
    }
    setBusy(true);
    resetFeedback();
    try {
      const payment = await addPayment({ documentId: doc.id, amountCents: cents, method: payMethod });
      setPayments((prev) => [payment, ...prev]);
      const updated = await updateDocumentReadAhead(doc.id);
      setPayAmount("");
      setFeedback(`Règlement de ${formatAmountCents(payment.amountCents)} ${doc.currency} enregistré.`);
      void updated;
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  /** Replit le document + son état dérivé après un encaissement (l'état est DÉRIVÉ, pas stocké). */
  const updateDocumentReadAhead = async (id: string) => {
    // MÊME filtre qu'au chargement : relire sans lui ferait réapparaître des pièces hors périmètre.
    const [d, docs] = await Promise.all([getDocumentDetail(id), listDocuments(ERP_FETCH_LIMIT, filterOf(scope))]);
    setDetail(d);
    setDocuments(docs.items);
    return d;
  };

  const setLine = (key: number, patch: Partial<LineDraft>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  // Références document : lignes (type, valeur) ajoutées/retirées à la main, aucune n'est devinée.
  const addRef = () => setRefs((prev) => [...prev, { key: Date.now() + prev.length, kind: "order", value: "" }]);
  const setRef = (key: number, patch: Partial<{ kind: string; value: string }>) =>
    setRefs((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const removeRef = (key: number) => setRefs((prev) => prev.filter((r) => r.key !== key));

  const submitCreate = async () => {
    if (!contactId) {
      setError("Choisissez le contact du document (parmi vos contacts CRM).");
      return;
    }
    // Une saisie en pourcents (« 2 ») devient des points de base entiers (200). `null` = non renseigné.
    const pctToBps = (raw: string): number | null => {
      const t = raw.trim();
      if (!t) return null;
      const n = Number(t.replace(",", "."));
      if (!Number.isFinite(n) || n < 0 || n > 100) return Number.NaN;
      return Math.round(n * 100);
    };
    const discountBps = pctToBps(discountTermsPct);
    if (discountBps === Number.NaN) {
      setError("Escompte invalide : un pourcentage entre 0 et 100 (ex. 2).");
      return;
    }
    const interestBps = pctToBps(lateInterestPct);
    if (interestBps === Number.NaN) {
      setError("Intérêt de retard invalide : un pourcentage entre 0 et 100 (ex. 3).");
      return;
    }

    const references = refs
      .map((r) => ({ kind: r.kind, value: r.value.trim() }))
      .filter((r) => r.value.length > 0);
    if (references.length < refs.filter((r) => r.value.trim()).length) {
      // Ne peut arriver qu'avec une référence sans type : le serveur la refuserait, on la nomme ici.
      setError("Chaque référence doit porter un type.");
      return;
    }

    const parsedLines: DocumentLineDraftInput[] = [];
    for (const l of lines) {
      const desc = l.description.trim();
      const hasAnything = desc || l.unitPrice.trim() || l.quantity.trim();
      if (!hasAnything) continue;
      if (!desc) {
        setError("Chaque ligne doit avoir une description.");
        return;
      }
      const qty = parseQuantityToHundredths(l.quantity);
      if (qty === null) {
        setError(`Quantité invalide sur la ligne « ${desc} ». Exemple attendu : 1,5`);
        return;
      }
      const price = parseAmountToCents(l.unitPrice || "0");
      if (price === null) {
        setError(`Prix unitaire invalide sur la ligne « ${desc} ». Exemple attendu : 120,00`);
        return;
      }
      // Champs d'article : seulement ce qui est rempli part (`undefined` = absent, jamais une vide chaîne
      // qu'un `CHECK` de la base trouverait illisible). Le serveur juge la FORME (GTIN, code unité, pays).
      parsedLines.push({
        description: desc,
        quantityHundredths: qty,
        unitPriceCents: price,
        taxBps: l.taxBps,
        unitCode: l.unitCode.trim().toUpperCase() || undefined,
        itemName: l.itemName.trim() || undefined,
        sellerItemId: l.sellerItemId.trim() || undefined,
        buyerItemId: l.buyerItemId.trim() || undefined,
        gtin: l.gtin.trim() || undefined,
        originCountryCode: l.originCountryCode.trim().toUpperCase() || undefined,
      });
    }
    setBusy(true);
    resetFeedback();
    try {
      const doc = await createDocument({
        kind,
        contactId,
        currency,
        paymentTermDays: termDays.trim() ? Number(termDays) : undefined,
        issuedOn: issuedOn.trim() || null,
        notes: notes.trim() || null,
        // L'espace est FACULTATIF : `null` explicite plutôt qu'un `undefined` qui laisserait croire à un oubli.
        projectId: projectId || null,
        lines: parsedLines,
        deliveryDate: deliveryDate.trim() || null,
        deliveryPeriodStart: deliveryPeriodStart.trim() || null,
        deliveryPeriodEnd: deliveryPeriodEnd.trim() || null,
        paymentTerms: paymentTerms.trim() || null,
        discountTermsBps: discountBps ?? null,
        latePaymentInterestBps: interestBps ?? null,
        paymentReference: paymentReference.trim() || null,
        references,
      });
      setLines([emptyLine(Date.now())]);
      setNotes("");
      setDeliveryDate("");
      setDeliveryPeriodStart("");
      setDeliveryPeriodEnd("");
      setPaymentTerms("");
      setDiscountTermsPct("");
      setLateInterestPct("");
      setPaymentReference("");
      setRefs([]);
      setFeedback(`${docKindLabel(doc.kind)} « ${doc.number} » créé.`);
      setTab("documents");
      // La liste est RELUE avec le filtre courant : une pièce créée hors du filtre n'a pas à y apparaître.
      await load();
    } catch (err) {
      // Un taux hors du pack du vendeur, une forme d'article invalide : le refus serveur arrive TEL QUEL.
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-bg1/40">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        {!embedded && (
          <>
            <Icon name="Receipt" size={16} color="#c084fc" />
            <span className="text-[13px] font-medium text-text0">Facturation</span>
          </>
        )}
        {embedded && (
          <span className="text-[12px] font-medium text-text2">Facturation</span>
        )}
        <span className="text-[11px] text-text3">
          {documents.length} document(s) · au {formatIsoDateFr(finance?.asOf ?? null)}
        </span>
        {mode === "demo" && (
          <span className="ml-2 rounded bg-warn/15 px-1.5 py-0.5 text-[10px] text-warn">
            Compte démo — créez un opérateur
          </span>
        )}
        <button
          onClick={() => void load()}
          disabled={loading || busy}
          aria-label="Recharger la facturation"
          className="ml-auto rounded-lg p-1.5 text-text3 hover:bg-white/10 hover:text-text0 disabled:opacity-40"
        >
          <Icon name="RefreshCw" size={14} />
        </button>
      </div>

      <div role="tablist" aria-label="Sections de la facturation" className="flex gap-1 border-b border-line px-3 py-1.5">
        {(
          [
            ["documents", "Documents"],
            ["nouveau", "Nouveau"],
            ["encours", "Encours"],
            ["envois", "Envois"],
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
          </button>
        ))}
      </div>

      {(scope || navNotice) && (
        <div
          data-testid="erp-nav-banner"
          className="flex flex-wrap items-center gap-2 border-b border-line bg-accent/10 px-4 py-2 text-[11.5px] text-accent"
        >
          <Icon name="Link2" size={13} />
          <span>{navNotice ?? `Documents de « ${scope?.label} ».`}</span>
          {scope && (
            <button
              type="button"
              onClick={() => {
                setTab("nouveau");
                if (scope.kind === "contact") setContactId(scope.id);
                else setProjectId(scope.id);
                setError(null);
                setFeedback(null);
              }}
              className="rounded-lg border border-accent/40 px-2 py-0.5 text-[11px] hover:bg-accent/10"
            >
              Nouveau document pour {scope.label}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setScope(null);
              setNavNotice(null);
            }}
            className="ml-auto rounded-lg px-2 py-0.5 text-[11px] underline hover:bg-accent/10"
          >
            Tout afficher
          </button>
        </div>
      )}

      {error && (
        <div role="alert" className="border-b border-line bg-bad/10 px-4 py-2 text-[11.5px] text-bad">
          {error}
        </div>
      )}
      <div aria-live="polite">
        {notice && !error && (
          <div className="border-b border-line bg-warn/10 px-4 py-2 text-[11.5px] text-warn">{notice}</div>
        )}
        {feedback && !error && (
          <div className="border-b border-line bg-good/10 px-4 py-2 text-[11.5px] text-good">{feedback}</div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        {loading && documents.length === 0 && (
          <div className="p-6 text-center text-[12px] text-text3">Chargement de la facturation…</div>
        )}

        {tab === "documents" && <DocumentsTab
          documents={documents}
          expandedId={expandedId}
          detail={detail}
          payments={payments}
          busy={busy}
          projects={projects}
          filteredLabel={scope ? scope.label : null}
          onGoContact={(id, label) => {
            void go("crm", "contact", id, label);
          }}
          onGoProject={(id, label) => {
            void go("workspaces", "project", id, label);
          }}
          onOpen={(id) => void openDocument(id)}
          onTransition={(d, to) => void transition(d, to)}
          onConvert={(d) => void convert(d)}
          onRemove={(d) => void remove(d)}
          payAmount={payAmount}
          payMethod={payMethod}
          setPayAmount={setPayAmount}
          setPayMethod={setPayMethod}
          onPay={(d) => void submitPayment(d)}
          onFacturX={(d) => void handleFacturX(d)}
        />}

        {tab === "nouveau" && (
          <NewDocumentTab
            kind={kind}
            setKind={setKind}
            contacts={contacts}
            contactId={contactId}
            setContactId={setContactId}
            projects={projects}
            projectsError={projectsError}
            projectId={projectId}
            setProjectId={setProjectId}
            currency={currency}
            setCurrency={setCurrency}
            termDays={termDays}
            setTermDays={setTermDays}
            issuedOn={issuedOn}
            setIssuedOn={setIssuedOn}
            notes={notes}
            setNotes={setNotes}
            lines={lines}
            setLine={setLine}
            addLine={() => setLines((prev) => [...prev, emptyLine(prev.length + 1)])}
            removeLine={(key) => setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== key) : prev))}
            deliveryDate={deliveryDate}
            setDeliveryDate={setDeliveryDate}
            deliveryPeriodStart={deliveryPeriodStart}
            setDeliveryPeriodStart={setDeliveryPeriodStart}
            deliveryPeriodEnd={deliveryPeriodEnd}
            setDeliveryPeriodEnd={setDeliveryPeriodEnd}
            paymentTerms={paymentTerms}
            setPaymentTerms={setPaymentTerms}
            discountTermsPct={discountTermsPct}
            setDiscountTermsPct={setDiscountTermsPct}
            lateInterestPct={lateInterestPct}
            setLateInterestPct={setLateInterestPct}
            paymentReference={paymentReference}
            setPaymentReference={setPaymentReference}
            refs={refs}
            addRef={addRef}
            setRef={setRef}
            removeRef={removeRef}
            busy={busy}
            inputClass={inputClass}
            onSubmit={() => void submitCreate()}
          />
        )}

        {tab === "encours" && (
          <EncoursTab
            view={localView}
            documents={documents}
            inputClass={inputClass}
            filteredLabel={scope ? scope.label : null}
          />
        )}

        {tab === "envois" && <MailSection quotes={quoteOptions} />}
      </div>
    </div>
  );
}

// --- Sous-vues ---------------------------------------------------------------

function settlementTag(s: string): string {
  if (s === "paid") return "bg-good/15 text-good";
  if (s === "partial") return "bg-warn/15 text-warn";
  if (s === "unpaid") return "bg-bad/15 text-bad";
  return "bg-white/10 text-text3";
}

function DocumentsTab(props: {
  documents: GovernedDocument[];
  expandedId: string | null;
  detail: DocumentDetail | null;
  payments: GovernedPayment[];
  busy: boolean;
  projects: Array<{ id: string; name: string }>;
  /** Libellé du filtre actif, `null` si la liste n'est pas filtrée. */
  filteredLabel: string | null;
  onGoContact: (id: string, label: string) => void;
  onGoProject: (id: string, label: string) => void;
  onOpen: (id: string) => void;
  onTransition: (doc: GovernedDocument, to: DocStatus) => void;
  onConvert: (doc: GovernedDocument) => void;
  onRemove: (doc: GovernedDocument) => void;
  payAmount: string;
  payMethod: string;
  setPayAmount: (v: string) => void;
  setPayMethod: (v: string) => void;
  onPay: (doc: GovernedDocument) => void;
  onFacturX: (doc: GovernedDocument) => void;
}) {
  const { documents, expandedId, detail, payments, busy } = props;
  const asOf = detail?.state.asOf ?? todayIsoUtc();

  if (documents.length === 0) {
    return (
      <div className="grid h-full place-items-center text-center text-[12px] text-text3">
        {props.filteredLabel ? `Aucun document pour « ${props.filteredLabel} ».` : "Aucun document."}
      </div>
    );
  }

  return (
    <div className="divide-y divide-line">
      {documents.map((doc) => {
        const settlement = settlementOf(doc);
        const overdue = isOverdue({ ...doc, todayIso: asOf });
        const targets = allowedTransitions(doc.kind, doc.status);
        const canConvert = doc.kind === "quote" && doc.status === "accepted";
        const expanded = expandedId === doc.id;
        // Lignée et rattachements : uniquement ce que la liste lue permet d'affirmer (FR-008).
        const lineage = lineageOf(documents, doc);
        const quote = lineage.quote;
        const invoices = lineage.invoices;
        const projectId = doc.projectId;
        const projectLabel = projectLabelOf(props.projects, projectId);
        return (
          <div key={doc.id} data-testid={`erp-doc-${doc.id}`}>
            <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
              <button
                onClick={() => props.onOpen(doc.id)}
                aria-expanded={expanded}
                className="flex items-center gap-1.5 text-left"
              >
                <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={13} color="#9aa3b8" />
                <span className="font-mono text-[12px] text-text0">{doc.number}</span>
              </button>
              <span className={`rounded px-1.5 py-0.5 text-[10px] ${KIND_TAG[doc.kind]}`}>{docKindLabel(doc.kind)}</span>
              <span className="text-[11px] text-text3">{doc.contactName}</span>
              <span className={`rounded px-1.5 py-0.5 text-[10px] ${settlementTag(settlement)}`}>
                {settlement === "none" ? docStatusLabel(doc.status) : settlementLabel(settlement)}
              </span>
              {overdue && (
                <span className="rounded bg-bad/15 px-1.5 py-0.5 text-[10px] text-bad">
                  Retard {overdueDays({ ...doc, todayIso: asOf })} j
                </span>
              )}
              <span className="ml-auto font-mono text-[12px] text-text0">
                {formatAmountCents(doc.totalCents)} {doc.currency}
              </span>
            </div>

            {expanded && (
              <div className="space-y-2 bg-bg0/30 px-4 py-3">
                {/* Contrôle des totaux : si le serveur et le navigateur ne racontent pas la même pièce, on le MONTRE. */}
                {detail && !detail.totalsMatch && (
                  <div role="alert" className="rounded bg-bad/15 px-2 py-1.5 text-[11px] text-bad">
                    Écart de totaux entre le serveur et le recalcul local — à vérifier.
                  </div>
                )}

                {detail && (
                  <table className="w-full text-[11.5px]">
                    <thead>
                      <tr className="text-left text-text3">
                        <th className="py-1 font-normal">Désignation</th>
                        <th className="py-1 text-right font-normal">Qté</th>
                        <th className="py-1 text-right font-normal">P.U.</th>
                        <th className="py-1 text-right font-normal">TVA</th>
                        <th className="py-1 text-right font-normal">Total HT</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.lines.map((l) => (
                        <tr key={l.id} className="text-text0">
                          <td className="py-1 pr-2">{l.description}</td>
                          <td className="py-1 text-right font-mono">{formatQuantityHundredths(l.quantityHundredths)}</td>
                          <td className="py-1 text-right font-mono">{formatAmountCents(l.unitPriceCents)}</td>
                          <td className="py-1 text-right font-mono">{(l.taxBps / 100).toFixed(1)} %</td>
                          <td className="py-1 text-right font-mono">{formatAmountCents(l.lineTotalCents)}</td>
                        </tr>
                      ))}
                      {detail.lines.length === 0 && (
                        <tr>
                          <td colSpan={5} className="py-1 text-text3">
                            Aucune ligne (brouillon).
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}

                {detail && (
                  <div className="flex gap-4 text-[11px] text-text3">
                    <span>HT {formatAmountCents(detail.totals.subtotalCents)}</span>
                    <span>TVA {formatAmountCents(detail.totals.taxCents)}</span>
                    <span className="text-text0">TTC {formatAmountCents(detail.totals.totalCents)}</span>
                    <span>Encaissé {formatAmountCents(doc.paidCents)}</span>
                    <span>Reste {formatAmountCents(detail.state.outstandingCents)}</span>
                  </div>
                )}

                {/* Rattachements : chaque bouton est un VRAI saut vers l'écran qui détient l'objet (P058). */}
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    data-testid="erp-contact-link"
                    onClick={() => props.onGoContact(doc.contactId, doc.contactName)}
                    aria-label={`Ouvrir le CRM sur ${doc.contactName}`}
                    className="flex items-center gap-1 rounded-lg border border-line px-2 py-0.5 text-text0 hover:bg-white/10"
                  >
                    <Icon name="User" size={11} /> {doc.contactName} · CRM
                  </button>
                  {projectId && projectLabel && (
                    <button
                      type="button"
                      onClick={() => props.onGoProject(projectId, projectLabel)}
                      aria-label={`Ouvrir l'espace ${projectLabel}`}
                      className="flex items-center gap-1 rounded-lg border border-line px-2 py-0.5 text-text0 hover:bg-white/10"
                    >
                      <Icon name="Building2" size={11} /> {projectLabel} · Espaces
                    </button>
                  )}
                  {!doc.projectId && <span className="text-text3">Aucun espace rattaché.</span>}
                </div>

                {/* Lignée : le devis d'origine et les factures issues, dits seulement s'ils sont LUS. */}
                {(doc.sourceQuoteId || invoices.length > 0) && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-text3">
                    <Icon name="GitBranch" size={11} />
                    {doc.sourceQuoteId && quote && (
                      <button
                        type="button"
                        onClick={() => props.onOpen(quote.id)}
                        className="rounded-lg border border-line px-2 py-0.5 text-text0 hover:bg-white/10"
                      >
                        Devis d&apos;origine {quote.number}
                      </button>
                    )}
                    {doc.sourceQuoteId && !quote && (
                      <span>Devis d&apos;origine hors de la liste chargée — non affichable ici.</span>
                    )}
                    {invoices.length > 0 && (
                      <span className="flex flex-wrap items-center gap-1">
                        Facture(s) issue(s) :
                        {invoices.map((inv) => (
                          <button
                            key={inv.id}
                            type="button"
                            onClick={() => props.onOpen(inv.id)}
                            className="rounded-lg border border-line px-2 py-0.5 font-mono text-text0 hover:bg-white/10"
                          >
                            {inv.number}
                          </button>
                        ))}
                      </span>
                    )}
                  </div>
                )}

                {payments.length > 0 && (
                  <div className="text-[11px] text-text3">
                    {payments.map((p) => (
                      <div key={p.id} className="flex gap-2">
                        <span className="font-mono text-text0">{formatAmountCents(p.amountCents)}</span>
                        <span>{formatIsoDateFr(p.paidOn)}</span>
                        <span>{PAYMENT_METHODS.find((m) => m.value === p.method)?.label ?? p.method}</span>
                      </div>
                    ))}
                  </div>
                )}

                {/* specs/044 T031 — l'échéancier du document : lignes, promesse (part OU montant),
                    déclencheur, jour, état dérivé et sommes, tous LUS de `/api/erp/installments`. Ce bloc
                    ne calcule rien et n'encaisse rien (voir son en-tête). */}
                <ErpEcheancier key={doc.id} documentId={doc.id} documentLabel={doc.number} />

                {targets.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {targets.map((to) => (
                      <button
                        key={to}
                        disabled={busy}
                        onClick={() => props.onTransition(doc, to)}
                        className="rounded-lg border border-line px-2 py-1 text-[11px] text-text0 hover:bg-white/10 disabled:opacity-40"
                      >
                        {docStatusLabel(to)}
                      </button>
                    ))}
                  </div>
                )}

                {canConvert && (
                  <button
                    disabled={busy}
                    onClick={() => props.onConvert(doc)}
                    className="rounded-lg bg-accent/20 px-2.5 py-1 text-[11px] text-accent hover:bg-accent/30 disabled:opacity-40"
                  >
                    Convertir en facture
                  </button>
                )}

                {doc.kind === "invoice" && (
                  <button
                    onClick={() => props.onFacturX(doc)}
                    className="rounded-lg border border-line px-2.5 py-1 text-[11px] text-text1 hover:bg-white/10"
                    title="Télécharger le conteneur Factur-X (PDF lisible + XML CII embarqué, EN 16931)"
                  >
                    Factur-X (PDF+XML)
                  </button>
                )}

                {settlement === "unpaid" || settlement === "partial" ? (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <input
                      value={props.payAmount}
                      onChange={(e) => props.setPayAmount(e.target.value)}
                      placeholder="Montant encaissé"
                      className={`${inputClassSm} w-32`}
                      aria-label="Montant du règlement"
                    />
                    <select
                      value={props.payMethod}
                      onChange={(e) => props.setPayMethod(e.target.value)}
                      className={inputClassSm}
                      aria-label="Moyen de paiement"
                    >
                      {PAYMENT_METHODS.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                    <button
                      disabled={busy}
                      onClick={() => props.onPay(doc)}
                      className="rounded-lg bg-good/20 px-2.5 py-1 text-[11px] text-good hover:bg-good/30 disabled:opacity-40"
                    >
                      Encaisser
                    </button>
                  </div>
                ) : null}

                {doc.status === "draft" && (
                  <button
                    disabled={busy}
                    onClick={() => props.onRemove(doc)}
                    className="rounded-lg px-2 py-1 text-[11px] text-bad hover:bg-bad/10 disabled:opacity-40"
                  >
                    Supprimer le brouillon
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

const inputClassSm =
  "min-w-0 rounded-md border border-line bg-bg0/60 px-2 py-1 text-[11.5px] text-text0 outline-none placeholder:text-text3 focus:border-accent";

function NewDocumentTab(props: {
  kind: DocKind;
  setKind: (v: DocKind) => void;
  contacts: Array<{ id: string; name: string }>;
  contactId: string;
  setContactId: (v: string) => void;
  projects: Array<{ id: string; name: string }>;
  /** Refus de lecture des espaces, affiché tel quel : un sélecteur vide sans raison serait un piège. */
  projectsError: string | null;
  projectId: string;
  setProjectId: (v: string) => void;
  currency: string;
  setCurrency: (v: string) => void;
  termDays: string;
  setTermDays: (v: string) => void;
  issuedOn: string;
  setIssuedOn: (v: string) => void;
  notes: string;
  setNotes: (v: string) => void;
  lines: LineDraft[];
  setLine: (key: number, patch: Partial<LineDraft>) => void;
  addLine: () => void;
  removeLine: (key: number) => void;
  deliveryDate: string;
  setDeliveryDate: (v: string) => void;
  deliveryPeriodStart: string;
  setDeliveryPeriodStart: (v: string) => void;
  deliveryPeriodEnd: string;
  setDeliveryPeriodEnd: (v: string) => void;
  paymentTerms: string;
  setPaymentTerms: (v: string) => void;
  discountTermsPct: string;
  setDiscountTermsPct: (v: string) => void;
  lateInterestPct: string;
  setLateInterestPct: (v: string) => void;
  paymentReference: string;
  setPaymentReference: (v: string) => void;
  refs: Array<{ key: number; kind: string; value: string }>;
  addRef: () => void;
  setRef: (key: number, patch: Partial<{ kind: string; value: string }>) => void;
  removeRef: (key: number) => void;
  busy: boolean;
  inputClass: string;
  onSubmit: () => void;
}) {
  const taxOptions = taxRateOptions();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        props.onSubmit();
      }}
      className="space-y-3 px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={props.kind}
          onChange={(e) => props.setKind(e.target.value as DocKind)}
          className={props.inputClass}
          aria-label="Type de document"
        >
          {DOC_KINDS.map((k) => (
            <option key={k} value={k}>
              {docKindLabel(k)}
            </option>
          ))}
        </select>

        <select
          value={props.contactId}
          onChange={(e) => props.setContactId(e.target.value)}
          className={`${props.inputClass} flex-1`}
          aria-label="Contact"
        >
          <option value="">— Choisir un contact —</option>
          {props.contacts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <select
          value={props.projectId}
          onChange={(e) => props.setProjectId(e.target.value)}
          className={props.inputClass}
          aria-label="Espace rattaché"
        >
          <option value="">— Aucun espace —</option>
          {props.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        <select
          value={props.currency}
          onChange={(e) => props.setCurrency(e.target.value)}
          className={props.inputClass}
          aria-label="Devise"
        >
          {CURRENCY_OPTIONS.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <input
          type="number"
          min={0}
          max={365}
          value={props.termDays}
          onChange={(e) => props.setTermDays(e.target.value)}
          placeholder="Délai (j)"
          className={`${props.inputClass} w-24`}
          aria-label="Délai de paiement en jours"
        />

        <input
          type="date"
          value={props.issuedOn}
          onChange={(e) => props.setIssuedOn(e.target.value)}
          className={props.inputClass}
          aria-label="Date d'émission"
        />
      </div>

      {props.contacts.length === 0 && (
        <p className="text-[11px] text-warn">
          Aucun contact CRM disponible : créez d&apos;abord un contact dans l&apos;application CRM.
        </p>
      )}

      {props.projectsError && (
        <p className="text-[11px] text-warn">
          {props.projectsError} — aucun espace ne peut être rattaché pour l&apos;instant ; le document
          sera créé sans espace.
        </p>
      )}

      <div className="space-y-2">
        {props.lines.map((l) => (
          <div key={l.key} className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={l.description}
                onChange={(e) => props.setLine(l.key, { description: e.target.value })}
                placeholder="Désignation de la ligne"
                maxLength={200}
                className={`${props.inputClass} min-w-[10rem] flex-1`}
                aria-label="Désignation"
              />
              <input
                value={l.quantity}
                onChange={(e) => props.setLine(l.key, { quantity: e.target.value })}
                placeholder="Qté"
                className={`${props.inputClass} w-16`}
                aria-label="Quantité"
              />
              <input
                value={l.unitPrice}
                onChange={(e) => props.setLine(l.key, { unitPrice: e.target.value })}
                placeholder="P.U. (120,00)"
                className={`${props.inputClass} w-28`}
                aria-label="Prix unitaire"
              />
              <select
                value={l.taxBps}
                onChange={(e) => props.setLine(l.key, { taxBps: Number(e.target.value) })}
                className={props.inputClass}
                aria-label="Taux de TVA"
              >
                {taxOptions.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => props.removeLine(l.key)}
                disabled={props.lines.length <= 1}
                aria-label="Retirer la ligne"
                className="rounded-lg p-1.5 text-text3 hover:bg-white/10 hover:text-bad disabled:opacity-30"
              >
                <Icon name="Trash2" size={13} />
              </button>
            </div>
            {/* Article normé (BG-23/BG-25) : unité + désignation + ids + GTIN + origine. Facultatif, jamais deviné. */}
            <div className="flex flex-wrap items-center gap-2 pl-1 text-[11px]">
              <input
                value={l.unitCode}
                onChange={(e) => props.setLine(l.key, { unitCode: e.target.value })}
                placeholder="Unité (H87)"
                maxLength={3}
                className={`${inputClassSm} w-24`}
                aria-label="Code unité de mesure"
              />
              <input
                value={l.itemName}
                onChange={(e) => props.setLine(l.key, { itemName: e.target.value })}
                placeholder="Désignation article"
                maxLength={200}
                className={`${inputClassSm} min-w-[8rem] flex-1`}
                aria-label="Nom de l'article"
              />
              <input
                value={l.sellerItemId}
                onChange={(e) => props.setLine(l.key, { sellerItemId: e.target.value })}
                placeholder="Réf. vendeur"
                maxLength={80}
                className={`${inputClassSm} w-28`}
                aria-label="Identifiant article vendeur"
              />
              <input
                value={l.buyerItemId}
                onChange={(e) => props.setLine(l.key, { buyerItemId: e.target.value })}
                placeholder="Réf. acheteur"
                maxLength={80}
                className={`${inputClassSm} w-28`}
                aria-label="Identifiant article acheteur"
              />
              <input
                value={l.gtin}
                onChange={(e) => props.setLine(l.key, { gtin: e.target.value })}
                placeholder="GTIN"
                maxLength={14}
                className={`${inputClassSm} w-28`}
                aria-label="GTIN"
              />
              <input
                value={l.originCountryCode}
                onChange={(e) => props.setLine(l.key, { originCountryCode: e.target.value })}
                placeholder="Origine (FR)"
                maxLength={2}
                className={`${inputClassSm} w-24`}
                aria-label="Pays d'origine"
              />
            </div>
          </div>
        ))}
        <button
          type="button"
          onClick={props.addLine}
          className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px] text-accent hover:bg-accent/10"
        >
          <Icon name="Plus" size={13} /> Ajouter une ligne
        </button>
      </div>

      {/* Livraison (BG-13) + conditions/escompte/pénalités (BG-18/19/20) — faits déclarés, jugés à l'émission. */}
      <div className="rounded-lg border border-line bg-bg0/30 p-2.5 space-y-2">
        <div className="text-[10.5px] font-medium text-text2">Livraison &amp; conditions (facultatif)</div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-[10.5px] text-text3">Date de livraison</label>
          <input type="date" value={props.deliveryDate} onChange={(e) => props.setDeliveryDate(e.target.value)} className={inputClassSm} aria-label="Date de livraison" />
          <label className="text-[10.5px] text-text3">Période</label>
          <input type="date" value={props.deliveryPeriodStart} onChange={(e) => props.setDeliveryPeriodStart(e.target.value)} className={inputClassSm} aria-label="Début de période de livraison" />
          <input type="date" value={props.deliveryPeriodEnd} onChange={(e) => props.setDeliveryPeriodEnd(e.target.value)} className={inputClassSm} aria-label="Fin de période de livraison" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={props.discountTermsPct}
            onChange={(e) => props.setDiscountTermsPct(e.target.value)}
            placeholder="Escompte % (ex. 2)"
            className={`${inputClassSm} w-32`}
            aria-label="Escompte pour règlement anticipé en pourcentage"
          />
          <input
            value={props.lateInterestPct}
            onChange={(e) => props.setLateInterestPct(e.target.value)}
            placeholder="Intérêt retard %"
            className={`${inputClassSm} w-32`}
            aria-label="Taux d'intérêt pour retard de paiement en pourcentage"
          />
          <input
            value={props.paymentReference}
            onChange={(e) => props.setPaymentReference(e.target.value)}
            placeholder="Référence de paiement (BT-83)"
            maxLength={120}
            className={`${inputClassSm} min-w-[10rem] flex-1`}
            aria-label="Référence à rappeler lors du paiement"
          />
        </div>
        <input
          value={props.paymentTerms}
          onChange={(e) => props.setPaymentTerms(e.target.value)}
          placeholder="Conditions de paiement (texte libre, BT-20)"
          maxLength={2000}
          className={`${inputClassSm} w-full`}
          aria-label="Conditions de paiement"
        />
      </div>

      {/* Références document (BG-13..24) : commande, contrat, projet… ajoutées une par une. */}
      <div className="rounded-lg border border-line bg-bg0/30 p-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[10.5px] font-medium text-text2">Références document</span>
          <button type="button" onClick={props.addRef} className="flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] text-accent hover:bg-accent/10">
            <Icon name="Plus" size={12} /> Ajouter
          </button>
        </div>
        {props.refs.length === 0 && (
          <p className="text-[10.5px] text-text3">Aucune référence (commande, contrat, projet…) — facultatif.</p>
        )}
        {props.refs.map((r) => (
          <div key={r.key} className="flex flex-wrap items-center gap-2">
            <select
              value={r.kind}
              onChange={(e) => props.setRef(r.key, { kind: e.target.value })}
              className={inputClassSm}
              aria-label="Type de référence"
            >
              {REFERENCE_KIND_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <input
              value={r.value}
              onChange={(e) => props.setRef(r.key, { value: e.target.value })}
              placeholder="Valeur de la référence"
              maxLength={150}
              className={`${inputClassSm} min-w-[8rem] flex-1`}
              aria-label="Valeur de la référence"
            />
            <button
              type="button"
              onClick={() => props.removeRef(r.key)}
              aria-label="Retirer la référence"
              className="rounded-lg p-1 text-text3 hover:bg-white/10 hover:text-bad"
            >
              <Icon name="Trash2" size={12} />
            </button>
          </div>
        ))}
      </div>

      <textarea
        value={props.notes}
        onChange={(e) => props.setNotes(e.target.value)}
        placeholder="Notes / conditions (facultatif)"
        maxLength={2000}
        rows={2}
        className={`${props.inputClass} w-full`}
        aria-label="Notes"
      />

      <button
        type="submit"
        disabled={props.busy}
        className="flex items-center gap-1.5 rounded-lg bg-accent/20 px-3 py-1.5 text-[12px] font-medium text-accent hover:bg-accent/30 disabled:opacity-40"
      >
        <Icon name="Plus" size={14} />
        {props.busy ? "…" : "Créer le document"}
      </button>
      <p className="text-[10.5px] text-text3">
        Le numéro, les totaux et le statut sont calculés par le serveur : cette interface n&apos;envoie
        aucune de ces valeurs.
      </p>
    </form>
  );
}

function EncoursTab(props: {
  view: ReturnType<typeof financeViewFromDocuments>;
  documents: GovernedDocument[];
  inputClass: string;
  /** Espace ou contact filtré : l'encours ne couvre alors QUE ce périmètre (jamais un total). */
  filteredLabel: string | null;
}) {
  const asOf = props.view.asOf;
  const overdueDocs = props.documents.filter((d) => isOverdue({ ...d, todayIso: asOf }));
  return (
    <div className="space-y-4 px-4 py-3">
      {props.filteredLabel && (
        <p role="status" className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-[11.5px] text-warn">
          Encours PARTIEL : seuls les documents de « {props.filteredLabel} » sont lus — ce n&apos;est pas
          le total du tenant.
        </p>
      )}
      {props.view.currencies.length === 0 && (
        <p className="text-[12px] text-text3">Aucun montant à agréger.</p>
      )}
      {props.view.currencies.map((b: CurrencyBucket) => (
        <div key={b.currency} className="rounded-xl border border-line bg-bg0/40 p-3">
          <div className="mb-2 flex items-center gap-2">
            <span className="font-mono text-[13px] font-medium text-text0">{b.currency}</span>
            <span className="text-[10.5px] text-text3">jugé au {formatIsoDateFr(asOf)}</span>
          </div>
          <div className="grid grid-cols-2 gap-3 text-[11.5px] sm:grid-cols-4">
            <Stat label="Facturé" value={formatAmountCents(b.invoicedCents)} sub={`${b.invoicedCount} facture(s)`} />
            <Stat label="Encaissé" value={formatAmountCents(b.collectedCents)} tone="good" />
            <Stat label="Encours" value={formatAmountCents(b.outstandingCents)} tone="warn" />
            <Stat label="Dont en retard" value={formatAmountCents(b.overdueCents)} sub={`${b.overdueCount} en retard`} tone="bad" />
          </div>
          <div className="mt-2 text-[11px] text-text3">
            Devis en cours : {formatAmountCents(b.quotesCents)} ({b.quotesCount})
          </div>
        </div>
      ))}

      <div>
        <h3 className="mb-1.5 text-[12px] font-medium text-text0">Factures en retard</h3>
        {overdueDocs.length === 0 && <p className="text-[11.5px] text-text3">Aucune facture en retard.</p>}
        <div className="divide-y divide-line">
          {overdueDocs.map((d) => (
            <div key={d.id} className="flex items-center gap-2 py-1.5 text-[11.5px]">
              <span className="font-mono text-text0">{d.number}</span>
              <span className="text-text3">{d.contactName}</span>
              <span className="ml-auto text-bad">
                {formatAmountCents(d.totalCents - d.paidCents)} {d.currency} · {overdueDays({ ...d, todayIso: asOf })} j
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "good" | "warn" | "bad" }) {
  const color = tone === "good" ? "text-good" : tone === "warn" ? "text-warn" : tone === "bad" ? "text-bad" : "text-text0";
  return (
    <div>
      <div className="text-[10.5px] text-text3">{label}</div>
      <div className={`font-mono text-[13px] ${color}`}>{value}</div>
      {sub && <div className="text-[10px] text-text3">{sub}</div>}
    </div>
  );
}

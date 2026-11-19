/* eslint-disable @next/next/no-img-element */
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BRAIN_MODEL_ROLES, KNOWN_OLLAMA_MODELS, useOS, type BrainModelRole } from "@/store/useOS";
import { useKelyos } from "@/store/useKelyos";
import { api, apiKeySettingKey, type ApiError } from "@/lib/api";
import { WALLPAPERS } from "@/lib/apps";
import Icon from "@/components/ui/Icon";
import {
  CompanyClientError,
  emissionReasonLabel,
  loadCompanyProfile,
  requestCompanyLookup,
  saveCompanyProfile,
  type CompanyProfileView,
  type EmissionVerdict,
} from "@/lib/companyClient";
import { centsToEuroInput, parseEuroAmount } from "@/lib/company/capital";
import { reseedOnReload } from "@/lib/company/form-reload";
import ConnectorsSection from "@/components/apps/ConnectorsSection";
import AppConnectorsSection from "@/components/apps/AppConnectorsSection";
// 08/11/2026 — moteur `#18` (geste F) : la section « Messagerie » monte ici et nulle part ailleurs.
import MailAccountsSection from "@/components/apps/MailAccountsSection";
import MemorySection from "@/components/apps/MemorySection";
import PricingSettingsPanel from "@/components/apps/pricing/PricingSettingsPanel";
import OrbsSection from "@/components/apps/OrbsSection";
import VoiceSettings from "@/components/apps/VoiceSettings";
import {
  LOCAL_MODELS,
  loadLocalModel,
  localReady,
  webgpuAvailable,
  type LoadProgress,
} from "@/lib/runtime/localBrain";
import { IS_STATIC, asset } from "@/lib/env";

const ACCENTS = ["#7c6cff", "#22d3ee", "#34d399", "#f472b6", "#f59e0b", "#fb7185"];

function LocalBrainPanel() {
  const localModel = useOS((s) => s.settings.localModel);
  const set = useOS((s) => s.setSettings);
  const [prog, setProg] = useState<LoadProgress | null>(null);
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [err, setErr] = useState("");
  const gpu = webgpuAvailable();

  useEffect(() => setReady(localReady(localModel)), [localModel]);

  const load = async () => {
    setErr("");
    setLoading(true);
    setProg({ progress: 0, text: "Starting…" });
    try {
      await loadLocalModel(localModel, setProg);
      setReady(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const model = LOCAL_MODELS.find((m) => m.id === localModel);

  return (
    <>
      {!gpu && (
        <Row title="WebGPU" desc="Required to run a model in the browser">
          <span className="text-[11px] text-bad">Use Chrome / Edge desktop</span>
        </Row>
      )}
      <Row title="Model" desc="Runs fully on your machine — nothing ever leaves the browser">
        <select
          value={localModel}
          onChange={(e) => {
            set({ localModel: e.target.value });
            setReady(localReady(e.target.value));
          }}
          className="w-52 rounded-lg border border-line bg-black/30 px-2.5 py-1.5 text-[12px] text-text0 outline-none focus:border-accent"
        >
          {LOCAL_MODELS.map((m) => (
            <option key={m.id} value={m.id} className="bg-bg2">
              {m.label} · {m.size}
            </option>
          ))}
        </select>
      </Row>
      <Row
        title={ready ? "Brain ready" : "Download a brain"}
        desc={ready ? "Loaded & private — agents run on it now" : model?.note}
      >
        {ready ? (
          <span className="flex items-center gap-1.5 text-[12px] text-good">
            <Icon name="Check" size={14} /> Loaded
          </span>
        ) : (
          <button
            onClick={load}
            disabled={loading || !gpu}
            className="flex items-center gap-1.5 rounded-lg accent-grad px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
          >
            {loading ? (
              <Icon name="Loader" size={13} className="animate-spin-slow" />
            ) : (
              <Icon name="Download" size={13} />
            )}
            {loading ? "Downloading" : "Download"}
          </button>
        )}
      </Row>
      {loading && prog && (
        <div className="px-1 pb-2 pt-1">
          <div className="h-1 overflow-hidden rounded-full bg-white/8">
            <div
              className="h-full accent-grad transition-all"
              style={{ width: `${Math.round((prog.progress || 0) * 100)}%` }}
            />
          </div>
          <div className="mt-1.5 text-[10px] text-text3">{prog.text}</div>
        </div>
      )}
      {err && <div className="px-1 pb-2 text-[11px] text-bad">{err}</div>}
    </>
  );
}

/**
 * 051 T026 — panneau Brain Ollama (serveur local) : liste fermée des modèles installés.
 * Ollama injoignable = refus nommé à l'écran, aucun repli silencieux (FR-009).
 * La vérification est unifiée dans <BrainVerify/> — elle prouve le modèle
 * réellement sélectionné, pas un défaut de rôle.
 */
function OllamaBrainPanel() {
  const brainModels = useOS((s) => s.settings.brainModels);
  const set = useOS((s) => s.setSettings);

  return (
    <>
      {(Object.keys(BRAIN_MODEL_ROLES) as BrainModelRole[]).map((role) => (
        <Row key={role} title={`Modèle ${BRAIN_MODEL_ROLES[role].label} (Ollama)`} desc={`${BRAIN_MODEL_ROLES[role].description} — serveur local 127.0.0.1:11434, liste fermée. Embeddings (nomic-embed-text) exclus.`}>
          <select
            value={brainModels[role]}
            onChange={(e) => set({ brainModels: { ...brainModels, [role]: e.target.value } })}
            className="w-52 rounded-lg border border-line bg-black/30 px-2.5 py-1.5 text-[12px] text-text0 outline-none focus:border-accent"
            data-testid={`brain-ollama-model-${role}`}
          >
            {KNOWN_OLLAMA_MODELS.map((m) => (
              <option key={m} value={m} className="bg-bg2">
                {m}
              </option>
            ))}
          </select>
        </Row>
      ))}
    </>
  );
}

/**
 * Vérification du cerveau selon le mode RÉELLEMENT sélectionné — chaque
 * toggle a sa propre preuve, jamais un « opérationnel » générique :
 *  - ollama    → appel réel /api/brain/ollama avec le modèle choisi (résolu nommé) ;
 *  - local     → WebGPU + modèle navigateur chargé (sondes réelles) ;
 *  - api       → présence de la clé côté serveur (valeur JAMAIS affichée) ;
 *  - simulated → moteur déterministe, toujours disponible par construction.
 */
function BrainVerify() {
  const s = useOS((st) => st.settings);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const verify = async () => {
    setBusy(true);
    setStatus("Vérification…");
    try {
      if (s.brain === "ollama") {
        const res = await fetch("/api/brain/ollama", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            system: "ping",
            prompt: "ping",
            role: "converse",
            model: s.brainModels?.converse || undefined,
          }),
        });
        const body = (await res.json().catch(() => null)) as
          | { model?: string; text?: string; error?: { message?: string } }
          | null;
        const demanded = s.brainModels?.converse || "(défaut rôle)";
        setStatus(
          res.ok
            ? `Ollama OK — demandé : ${demanded} · résolu : ${body?.model ?? "?"} · « ${(body?.text ?? "").slice(0, 60)} »`
            : `Refus nommé : ${body?.error?.message ?? res.status}.`,
        );
      } else if (s.brain === "local") {
        const gpu = webgpuAvailable();
        const ready = localReady(s.localModel);
        setStatus(
          gpu
            ? ready
              ? `WebGPU OK — modèle « ${s.localModel} » chargé et prêt.`
              : `WebGPU OK — modèle « ${s.localModel} » pas encore chargé (bouton Charger ci-dessous).`
            : "WebGPU indisponible — le cerveau navigateur exige un GPU compatible (Chrome/Edge récent).",
        );
      } else if (s.brain === "api") {
        const hasKey = Boolean(s.apiKey) || Boolean(s.useServerKey);
        setStatus(
          hasKey
            ? "Clé API configurée côté serveur — valeur jamais affichée. Le prochain appel la valide réellement."
            : "Aucune clé API configurée — renseignez-la ci-dessous avant le premier appel.",
        );
      } else {
        setStatus(
          "Moteur simulé actif : agents déterministes + vrais outils locaux — disponible par construction, aucun service externe.",
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const labels: Record<string, string> = {
    simulated: "Simulé",
    local: "Navigateur (WebLLM)",
    ollama: "Ollama (serveur local)",
    api: "API externe",
  };
  return (
    <>
      <Row
        title="État du cerveau"
        desc={`Mode actif : ${labels[s.brain] ?? s.brain} — la vérification prouve ce mode, pas un autre.`}
      >
        <button
          onClick={() => void verify()}
          disabled={busy}
          className="flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-[12px] text-text1 hover:bg-white/20 disabled:opacity-50"
          data-testid="brain-ollama-check"
        >
          {busy ? "Vérification…" : "Vérifier"}
        </button>
      </Row>
      {status && (
        <div className="px-1 pb-2 text-[11px] text-text2" data-testid="brain-ollama-status">
          {status}
        </div>
      )}
    </>
  );
}

/**
 * T033 — section « Entreprise » : l'identité légale du VENDEUR, gouvernée.
 *
 * Ce que cet écran ne fait PAS, et pourquoi c'est écrit ici plutôt que laissé implicite :
 *   - il n'écrit **jamais** dans `/api/settings`. Cette surface rend un inventaire de paires
 *     `{key, value}` sans garde ni isolation par tenant : une identité légale y lirait les
 *     factures de tous les espaces, ou serait modifiable par un compte sans droit. Le profil
 *     vient de `kernel_tenants`, par la session, sous `company:read` / `company:write`.
 *   - il ne bloque **pas** l'enregistrement d'un profil incomplet : un manque refuse l'ÉMISSION,
 *     une valeur mal formée refuse l'ÉCRITURE. Les deux listes sont affichées séparément.
 *   - le bouton « Pré-remplir par annuaire » **propose** : il remplit le formulaire, jamais la
 *     base. `written: false` est rappelé à l'utilisateur, qui doit relire avant d'enregistrer.
 *   - il n'affiche **aucun** champ qu'il ne peut pas enregistrer. La taille d'entreprise
 *     (GE/ETI vs PME/micro) n'a aucune colonne gouvernée : elle est dite absente, pas simulée.
 * Les libellés sont en français parce qu'une mention légale s'écrit dans la langue du document.
 */

/** Les 18 mentions textuelles saisissables (les 20 écritables moins le capital et l'option TVA). */
type CompanyTextKey =
  | "legalName"
  | "legalForm"
  | "addressLine1"
  | "addressLine2"
  | "postalCode"
  | "city"
  | "countryCode"
  | "siren"
  | "siret"
  | "vatNumber"
  | "rcs"
  | "capitalCurrency"
  | "iban"
  | "bic"
  | "locale"
  | "email"
  | "phone"
  | "website";

/** `Record` complet : oublier un champ ici est une erreur de compilation, pas un oubli d'écran. */
const COMPANY_FIELD_LABELS: Record<CompanyTextKey, { label: string; hint?: string }> = {
  legalName: { label: "Dénomination légale", hint: "Telle qu'au registre" },
  legalForm: { label: "Forme juridique", hint: "SAS, SARL, micro-entreprise…" },
  siren: { label: "SIREN", hint: "9 chiffres" },
  siret: { label: "SIRET du siège", hint: "14 chiffres, commence par le SIREN" },
  vatNumber: { label: "N° de TVA intracommunautaire", hint: "FR + clé + SIREN" },
  rcs: { label: "RCS", hint: "Ville + numéro d'immatriculation" },
  capitalCurrency: { label: "Devise du capital", hint: "Code ISO à 3 lettres" },
  addressLine1: { label: "Adresse", hint: "Numéro, voie" },
  addressLine2: { label: "Complément d'adresse" },
  postalCode: { label: "Code postal" },
  city: { label: "Ville" },
  countryCode: { label: "Pays", hint: "ISO 2 lettres — clé de toutes les règles fiscales" },
  email: { label: "E-mail de facturation" },
  phone: { label: "Téléphone" },
  website: { label: "Site web" },
  locale: { label: "Langue", hint: "fr-FR" },
  iban: { label: "IBAN", hint: "Facultatif : quand il est posé, il devient le compte du bénéficiaire (BG-17) au gel d'émission" },
  bic: { label: "BIC", hint: "8 ou 11 caractères" },
};

const COMPANY_GROUPS: { title: string; keys: CompanyTextKey[] }[] = [
  {
    title: "Identité légale",
    keys: ["legalName", "legalForm", "siren", "siret", "vatNumber", "rcs", "capitalCurrency"],
  },
  {
    title: "Coordonnées du siège",
    keys: ["addressLine1", "addressLine2", "postalCode", "city", "countryCode", "email", "phone", "website", "locale"],
  },
  { title: "Coordonnées bancaires", keys: ["iban", "bic"] },
];

/**
 * Trois états, pas deux. « Non déclaré » n'est PAS « non » : la première valeur bloque
 * l'émission (`vat_on_debits_undeclared`), la seconde la déclare expressément. Rendre le choix
 * binaire serait faire décider l'option fiscale par le formulaire.
 */
const VAT_CHOICES = ["unset", "false", "true"] as const;
type VatChoice = (typeof VAT_CHOICES)[number];
const VAT_CHOICE_LABELS: Record<VatChoice, string> = {
  unset: "Non déclaré",
  false: "Non appliquée",
  true: "Sur les débits",
};

type CompanyForm = Record<CompanyTextKey, string> & { capital: string; vat: VatChoice };

/**
 * La forme saisie ET la forme servie par le serveur, dans un seul état. Le second terme n'est
 * pas un luxe : c'est le seul qui permette, au moment où une relecture arrive, de dire quels
 * champs l'opérateur a touchés. Les stocker séparément laisserait les deux états diverger — et
 * c'est exactement la fenêtre dans laquelle une réponse en retard écrase une saisie.
 */
type ServedForm = { served: CompanyForm; current: CompanyForm };

function vatChoiceOf(value: boolean | null): VatChoice {
  if (value === null) return "unset";
  return value ? "true" : "false";
}

/** Le profil relu devient l'état du formulaire. Les `null` rendent une zone vide, pas un repli. */
function formFromProfile(profile: CompanyProfileView): CompanyForm {
  const texts = Object.fromEntries(
    (Object.keys(COMPANY_FIELD_LABELS) as CompanyTextKey[]).map((key) => [key, profile[key] ?? ""]),
  ) as Record<CompanyTextKey, string>;
  return { ...texts, capital: centsToEuroInput(profile.capitalCents), vat: vatChoiceOf(profile.vatOnDebits) };
}

const COMPANY_INPUT_CLASS =
  "w-56 rounded-lg border border-line bg-black/30 px-2.5 py-1.5 text-[12px] text-text0 outline-none focus:border-accent";

const UNKNOWN_CLIENT_ERROR = new CompanyClientError("unknown", "Échec inattendu.", 0);

function CompanyIdentityPanel() {
  const [profile, setProfile] = useState<CompanyProfileView | null>(null);
  const [emission, setEmission] = useState<EmissionVerdict | null>(null);
  const [formState, setFormState] = useState<ServedForm | null>(null);
  const form = formState?.current ?? null;
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [failure, setFailure] = useState<CompanyClientError | null>(null);
  const [refusals, setRefusals] = useState<string[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [lookupQuery, setLookupQuery] = useState("");
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupNote, setLookupNote] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  /** Saisie locale : seule `current` bouge. `served` reste la référence de ce qui a été servi. */
  const editForm = useCallback((fn: (f: CompanyForm) => CompanyForm) => {
    setFormState((s) => (s ? { served: s.served, current: fn(s.current) } : s));
  }, []);

  /**
   * Relecture serveur : elle remplace ce que l'opérateur n'a pas touché, jamais le reste.
   * Sans ce filtre, le rejouement StrictMode (DEUX `GET /api/company` mesurés sur le serveur de
   * développement) resservait la forme sur un profil vide et effaçait la dénomination et la forme
   * juridiques en cours de frappe — le PATCH partait ensuite SANS ces mentions.
   */
  const seedFromRead = useCallback((read: CompanyProfileView, verdict: EmissionVerdict) => {
    const seed = formFromProfile(read);
    setProfile(read);
    setEmission(verdict);
    setFormState((s) =>
      s === null
        ? { served: seed, current: seed }
        : { served: seed, current: reseedOnReload({ seeded: s.served, current: s.current, next: seed }) },
    );
  }, []);

  /**
   * ÉCRITURE confirmée : la forme devient exactement ce que la base contient. Ici l'annulation
   * de la saisie est voulue — afficher « fr » alors que la base garde « FR » serait montrer une
   * valeur qu'aucun document ne reprendra.
   */
  const seedFromWrite = useCallback((read: CompanyProfileView, verdict: EmissionVerdict) => {
    const seed = formFromProfile(read);
    setProfile(read);
    setEmission(verdict);
    setFormState({ served: seed, current: seed });
  }, []);

  const load = useCallback(async () => {
    // Un rechargement ne vide pas l'écran : retirer les champs sous les doigts de l'opérateur
    // est la seconde moitié du même défaut que `reseedOnReload` répare.
    setStatus((s) => (s === "ready" ? "ready" : "loading"));
    setFailure(null);
    try {
      const res = await loadCompanyProfile();
      seedFromRead(res.profile, res.emission);
      setStatus("ready");
    } catch (e) {
      setFailure(e instanceof CompanyClientError ? e : UNKNOWN_CLIENT_ERROR);
      setStatus("error");
    }
  }, [seedFromRead]);

  useEffect(() => {
    if (!IS_STATIC) void load();
  }, [load]);

  /**
   * Le parsing du capital est DÉRIVÉ, pas stocké : une erreur de saisie doit disparaître dès
   * que l'utilisateur corrige, sans effet de bord ni remise à zéro manuelle.
   */
  const capitalParse = useMemo(() => parseEuroAmount(form?.capital ?? ""), [form]);
  const capitalError = capitalParse.ok ? null : capitalParse.error;

  /**
   * Seules les clés QUI ONT CHANGÉ partent dans le PATCH. C'est ce qui préserve la distinction
   * absent / effacement : une zone vidée envoie `null` (effacement volontaire), une zone
   * jamais touchée n'est pas soumise du tout.
   */
  const patch = useMemo(() => {
    const next: Partial<Record<keyof CompanyProfileView, string | number | boolean | null>> = {};
    if (!profile || !form) return next;
    for (const key of Object.keys(COMPANY_FIELD_LABELS) as CompanyTextKey[]) {
      const value = form[key];
      if (value === (profile[key] ?? "")) continue;
      next[key] = value.trim().length === 0 ? null : value;
    }
    if (form.vat !== vatChoiceOf(profile.vatOnDebits)) {
      next.vatOnDebits = form.vat === "unset" ? null : form.vat === "true";
    }
    if (capitalParse.ok && capitalParse.cents !== profile.capitalCents) {
      next.capitalCents = capitalParse.cents;
    }
    return next;
  }, [profile, form, capitalParse]);

  const dirtyCount = Object.keys(patch).length;

  const save = async () => {
    if (dirtyCount === 0 || capitalError !== null) return;
    setSaving(true);
    setRefusals([]);
    setSaveError(null);
    setSavedNote(null);
    try {
      const res = await saveCompanyProfile(patch);
      seedFromWrite(res.profile, res.emission);
      setSavedNote(
        res.updated.length > 0
          ? `${res.updated.length} mention(s) enregistrée(s) : ${res.updated.join(", ")}.`
          : "Aucune différence à enregistrer.",
      );
    } catch (e) {
      const err = e instanceof CompanyClientError ? e : UNKNOWN_CLIENT_ERROR;
      const invalid = (err.details as { invalid?: unknown } | undefined)?.invalid;
      if (err.code === "invalid_input" && Array.isArray(invalid)) {
        setRefusals(invalid.filter((x): x is string => typeof x === "string"));
      } else {
        setSaveError(`${err.message} (code ${err.code}${err.status ? `, HTTP ${err.status}` : ""})`);
      }
    } finally {
      setSaving(false);
    }
  };

  const lookup = async () => {
    const q = lookupQuery.trim();
    setLookupNote(null);
    setLookupError(null);
    if (q.length === 0) {
      setLookupError("Saisis un SIREN (9 chiffres) ou un SIRET (14 chiffres).");
      return;
    }
    setLookupBusy(true);
    try {
      const res = await requestCompanyLookup(q);
      editForm((current) => {
        const next = { ...current };
        for (const [key, value] of Object.entries(res.proposal)) {
          // Deux filtres, pas un : seulement les mentions TEXTE saisissables, et seulement
          // celles que la source a réellement rendues. Une proposition muette ne remplit rien.
          if (typeof value !== "string") continue;
          if (!(key in COMPANY_FIELD_LABELS)) continue;
          next[key as CompanyTextKey] = value;
        }
        return next;
      });
      const etat = res.etatLabel ? ` · statut : ${res.etatLabel}` : "";
      setLookupNote(
        `Proposition de ${res.source}${etat} — rien n'est enregistré. Relis, corrige, puis Enregistre.`,
      );
    } catch (e) {
      const err = e instanceof CompanyClientError ? e : UNKNOWN_CLIENT_ERROR;
      setLookupError(
        err.code === "not_found"
          ? "Aucun établissement pour ce numéro dans l'annuaire — rien n'est proposé, rien n'est deviné."
          : err.code === "unavailable"
            ? "Annuaire injoignable : aucune proposition. Le formulaire reste remplissable à la main."
            : `${err.message} (code ${err.code})`,
      );
    } finally {
      setLookupBusy(false);
    }
  };

  if (IS_STATIC) {
    return (
      <Row
        title="Identité légale du vendeur"
        desc="Version statique (GitHub Pages) : le serveur est absent, rien ne peut être lu ni enregistré."
      >
        <span className="text-[11px] text-text3">Indisponible</span>
      </Row>
    );
  }

  if (status === "loading") {
    return (
      <Row title="Identité légale du vendeur" desc="Lecture du profil gouverné…">
        <span className="flex items-center gap-1.5 text-[11px] text-text3">
          <Icon name="Loader" size={13} className="animate-spin-slow" /> Chargement…
        </span>
      </Row>
    );
  }

  if (status === "error" && failure) {
    // Un 401 n'est PAS « ce vendeur n'a pas d'identité ». Les deux se lisent différemment.
    return (
      <Row
        title="Identité légale du vendeur"
        desc={
          failure.code === "unauthorized"
            ? "Session expirée : ouvre une session pour lire et enregistrer cette identité."
            : failure.code === "forbidden"
              ? "Portée insuffisante : ce compte n'a pas le droit de lire l'identité légale."
              : failure.message
        }
      >
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-text3">
            {failure.code}
            {failure.correlationId ? ` · ${failure.correlationId}` : ""}
          </span>
          <button
            onClick={() => void load()}
            className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-[12px] text-text1 hover:bg-white/5"
          >
            <Icon name="RotateCcw" size={12} /> Réessayer
          </button>
        </div>
      </Row>
    );
  }

  if (!profile || !form) return null;

  return (
    <>
      {profile.isTestData !== false && (
        <div
          data-testid="company-test-banner"
          className="border-l-2 border-warn/60 bg-warn/10 px-3 py-2 text-[11px] text-warn"
        >
          <span className="font-medium">Données de test.</span>{" "}
          {profile.isTestData === null
            ? "Le serveur n'a pas précisé si cette identité est réelle : considère-la comme non opposable."
            : "KelyOS n'est pas immatriculé : ce vendeur est semé pour prouver la chaîne, ses mentions (SIREN 000000000, code postal 00000) ne peuvent pas être celles d'une entreprise réelle."}
        </div>
      )}

      {emission && (
        <div
          data-testid="company-emission"
          className={`border-l-2 px-3 py-2 text-[11px] ${
            emission.ready ? "border-good/60 bg-good/10 text-good" : "border-bad/60 bg-bad/10 text-bad"
          }`}
        >
          {emission.ready ? (
            "Identité complète pour le vendeur : l'émission d'un document ne sera pas refusée de ce fait."
          ) : (
            <>
              <span className="font-medium">
                Émission refusée : {emissionReasonLabel(emission.reason) ?? "motif inconnu"}.
              </span>
              {emission.missing.length > 0 && (
                <div className="mt-1 text-text2">
                  À saisir : {emission.missing.map((f) => COMPANY_MISSING_LABEL[f] ?? f).join(", ")}.
                </div>
              )}
              {emission.invalid.length > 0 && (
                <div className="mt-1 text-text2">
                  Mal formé : {emission.invalid.join(" · ")} — ces valeurs ne sont pas acceptées.
                </div>
              )}
            </>
          )}
        </div>
      )}

      <div className="py-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-[220px]">
            <div className="text-[13px] text-text0">Pré-remplir depuis l&apos;annuaire officiel</div>
            <div className="text-[11px] text-text3">
              SIREN ou SIRET. Une proposition, pas une écriture : l&apos;annuaire ne fournit jamais de
              numéro de TVA, il reste à saisir.
            </div>
          </div>
          <input
            value={lookupQuery}
            onChange={(e) => setLookupQuery(e.target.value)}
            placeholder="552100554"
            aria-label="SIREN ou SIRET à rechercher dans l'annuaire des entreprises"
            className={COMPANY_INPUT_CLASS}
          />
          <button
            data-testid="company-lookup"
            onClick={() => void lookup()}
            disabled={lookupBusy}
            className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[12px] text-text1 hover:bg-white/5 disabled:opacity-50"
          >
            <Icon name={lookupBusy ? "Loader" : "Search"} size={13} className={lookupBusy ? "animate-spin-slow" : ""} />
            {lookupBusy ? "Recherche…" : "Rechercher"}
          </button>
        </div>
        {lookupNote && (
          <div data-testid="company-lookup-note" className="mt-2 text-[11px] text-accent2">
            {lookupNote}
          </div>
        )}
        {lookupError && (
          <div data-testid="company-lookup-error" className="mt-2 text-[11px] text-bad">
            {lookupError}
          </div>
        )}
      </div>

      {COMPANY_GROUPS.map((group) => (
        <div key={group.title}>
          <div className="pt-3 text-[10px] font-semibold uppercase tracking-wide text-text3">
            {group.title}
          </div>
          {group.keys.map((key) => (
            <Row key={key} title={COMPANY_FIELD_LABELS[key].label} desc={COMPANY_FIELD_LABELS[key].hint}>
              <input
                value={form[key]}
                onChange={(e) => editForm((f) => ({ ...f, [key]: e.target.value }))}
                aria-label={COMPANY_FIELD_LABELS[key].label}
                className={COMPANY_INPUT_CLASS}
              />
            </Row>
          ))}
        </div>
      ))}

      <Row title="Capital social" desc="En euros, deux décimales. Stocké en centimes, sans arrondi.">
        <div>
          <input
            value={form.capital}
            onChange={(e) => editForm((f) => ({ ...f, capital: e.target.value }))}
            aria-label="Capital social en euros"
            placeholder="1 000,00"
            className={COMPANY_INPUT_CLASS}
          />
          {capitalError && <div className="mt-1 text-right text-[10px] text-bad">{capitalError}</div>}
        </div>
      </Row>

      <Row
        title="Option TVA sur les débits"
        desc="Non déclaré = l'émission est refusée. Ce n'est pas un « non »."
      >
        <div className="flex gap-1 rounded-lg bg-white/5 p-0.5">
          {VAT_CHOICES.map((choice) => (
            <button
              key={choice}
              onClick={() => editForm((f) => ({ ...f, vat: choice }))}
              aria-pressed={form.vat === choice}
              className={`rounded-md px-2.5 py-1 text-[12px] ${
                form.vat === choice ? "bg-accent text-white" : "text-text2 hover:text-text0"
              }`}
            >
              {VAT_CHOICE_LABELS[choice]}
            </button>
          ))}
        </div>
      </Row>

      <div className="flex flex-wrap items-center gap-2 py-3">
        <button
          data-testid="company-save"
          onClick={() => void save()}
          disabled={saving || dirtyCount === 0 || capitalError !== null}
          className="flex items-center gap-1.5 rounded-lg accent-grad px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
        >
          <Icon name={saving ? "Loader" : "Check"} size={13} className={saving ? "animate-spin-slow" : ""} />
          {saving ? "Enregistrement…" : dirtyCount > 0 ? `Enregistrer (${dirtyCount})` : "Enregistrer"}
        </button>
        {dirtyCount === 0 && !savedNote && (
          <span className="text-[11px] text-text3">Aucune modification en attente.</span>
        )}
        <button
          data-testid="company-cancel"
          onClick={() => {
            // Annuler = revenir à la dernière forme SERVIE, pas à une valeur inventée.
            setFormState((s) => (s ? { served: s.served, current: s.served } : s));
            setRefusals([]);
            setSavedNote(null);
          }}
          disabled={dirtyCount === 0}
          className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[12px] text-text1 hover:bg-white/5 disabled:opacity-40"
        >
          <Icon name="RotateCcw" size={12} /> Annuler les changements
        </button>
      </div>

      {savedNote && (
        <div data-testid="company-saved" className="pb-2 text-[11px] text-good">
          {savedNote}
        </div>
      )}
      {saveError && <div className="pb-2 text-[11px] text-bad">{saveError}</div>}
      {refusals.length > 0 && (
        <div
          data-testid="company-refusals"
          className="mb-2 border-l-2 border-bad/60 bg-bad/10 px-3 py-2 text-[11px] text-bad"
        >
          <span className="font-medium">Écriture refusée — rien n&apos;a été enregistré.</span>
          <div className="mt-1 text-text2">{refusals.join(" · ")}</div>
        </div>
      )}

      <div className="pb-2 text-[10px] leading-relaxed text-text3">
        Non enregistré ici, et pour cause : la <span className="text-text2">taille d&apos;entreprise</span>{" "}
        (GE/ETI, PME/micro) n&apos;a aucune colonne gouvernée — elle n&apos;affecte qu&apos;un texte d&apos;échéance.
        La <span className="text-text2">marque « données de test »</span> n&apos;est pas saisissable : un
        formulaire ne peut pas blanchir une identité fabriquée.
      </div>
    </>
  );
}

/** Le serveur nomme les champs en camelCase ; l'écran doit les dire en français. */
const COMPANY_MISSING_LABEL: Record<string, string> = {
  countryCode: "pays",
  legalName: "dénomination légale",
  legalForm: "forme juridique",
  addressLine1: "adresse",
  postalCode: "code postal",
  city: "ville",
  vatOnDebits: "option TVA sur les débits",
  "identifiant fiscal (SIREN, SIRET ou TVA)": "identifiant fiscal (SIREN, SIRET ou TVA)",
};

function Row({
  title,
  desc,
  children,
}: {
  title: string;
  desc?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <div className="text-[13px] text-text0">{title}</div>
        {desc && <div className="text-[11px] text-text3">{desc}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Switch({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`relative h-6 w-11 rounded-full transition ${on ? "bg-accent" : "bg-white/15"}`}
    >
      <span
        className="absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all"
        style={{ left: on ? 22 : 2 }}
      />
    </button>
  );
}

/** Huit onglets : seules les sections de l'onglet actif sont montées. */
const SETTINGS_TABS = [
  { id: "general", label: "Général" },
  { id: "voix", label: "Voix" },
  { id: "memoire", label: "Mémoire" },
  { id: "orbe", label: "Orbe" },
  { id: "entreprise", label: "Entreprise" },
  { id: "tarifaire", label: "Tarifaire" },
  { id: "connecteurs", label: "Connecteurs" },
  { id: "messagerie", label: "Messagerie" },
  { id: "danger", label: "Danger" },
] as const;
type SettingsTabId = (typeof SETTINGS_TABS)[number]["id"];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-white/[0.03] p-4">
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-text3">
        {title}
      </div>
      <div className="divide-y divide-line">{children}</div>
    </div>
  );
}

export default function Settings() {
  const s = useOS((st) => st.settings);
  const set = useOS((st) => st.setSettings);
  const notify = useOS((st) => st.notify);
  const reset = useKelyos((st) => st.reset);
  const missions = useKelyos((st) => st.missions.length);

  /** `null` = le serveur n'a pas rendu d'inventaire (refus ou indisponibilité) : on ne le DEVINE pas vide. */
  const [serverHas, setServerHas] = useState<boolean | null>(false);
  const [busy, setBusy] = useState(false);
  const [serverStatus, setServerStatus] = useState<"" | "stored">("");
  const [serverFailure, setServerFailure] = useState<ApiError | null>(null);
  const [tab, setTab] = useState<SettingsTabId>(() => {
    if (typeof window === "undefined") return "general";
    const section = new URLSearchParams(window.location.search).get("section");
    return SETTINGS_TABS.some(t => t.id === section) ? section as SettingsTabId : "general";
  });
  useEffect(() => {
    const select = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (SETTINGS_TABS.some(t => t.id === id)) setTab(id as SettingsTabId);
    };
    window.addEventListener("kelyos:settings-tab", select);
    return () => window.removeEventListener("kelyos:settings-tab", select);
  }, []);

  // À l'ouverture / changement de provider : le serveur détient-il déjà une clé chiffrée ?
  // Feature 046 (D-9, R8) : la réponse est une DÉCISION, plus jamais un `null` lisible comme
  // « 0 clé ». Un 401/403 est AFFICHÉ comme un refus, avec le message du serveur.
  useEffect(() => {
    if (IS_STATIC) return;
    let alive = true;
    setServerStatus("");
    api.fetchSettingsStatus().then((res) => {
      if (!alive) return;
      if (res.ok) {
        setServerFailure(null);
        setServerHas(res.data.some((r) => r.key === apiKeySettingKey(s.apiProvider)));
      } else {
        setServerHas(null);
        setServerFailure(res.error);
      }
    });
    return () => {
      alive = false;
    };
  }, [s.apiProvider]);

  const storeKeyOnServer = async () => {
    const k = s.apiKey.trim();
    if (!k) {
      notify({ title: "Clé manquante", body: "Saisis la clé API avant de la stocker sur le serveur." });
      return;
    }
    setBusy(true);
    const res = await api.saveSecret(apiKeySettingKey(s.apiProvider), k);
    setBusy(false);
    if (res.ok) {
      setServerStatus("stored");
      setServerFailure(null);
      setServerHas(true);
      set({ apiKey: "", useServerKey: true }); // jamais conservée en clair dans le navigateur
      notify({
        title: "Clé sécurisée",
        body: "Stockée chiffrée (AES-256-GCM) sur ton serveur Neon et retirée du navigateur.",
      });
    } else {
      // Le refus n'EST PAS une indisponibilité : le texte « DATABASE_URL + ENCRYPTION_KEY »
      // était le seul affiché auparavant, et il faisait porter à l'opérateur la faute d'une
      // portée manquante sur son compte.
      setServerHas(null);
      setServerFailure(res.error);
      notify({
        title: res.error.kind === "refusal" ? "Écriture refusée" : "Stockage indisponible",
        body:
          res.error.kind === "refusal"
            ? res.error.message
            : "Renseigne DATABASE_URL + ENCRYPTION_KEY puis relance (npm run launch).",
      });
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-bg1/40 p-4 scroll-thin">
      {/* hero */}
      <div className="mb-4 flex items-center gap-3 rounded-2xl border border-line bg-white/[0.03] p-4">
        <div className="grid h-14 w-14 place-items-center overflow-hidden rounded-2xl accent-grad text-2xl font-bold text-white">
          <img src={asset("/logo.png")} alt="Kelyos" className="h-9 w-9 object-contain" draggable={false} />
        </div>
        <div>
          <div className="text-[16px] font-semibold">Kelyos</div>
          <div className="text-[12px] text-text2">
            your AI operating system · v1.0 · {missions} missions this session
          </div>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Sections des réglages"
        data-testid="settings-tabs"
        className="mb-3 flex flex-wrap gap-1"
      >
        {SETTINGS_TABS.map((o) => (
          <button
            key={o.id}
            role="tab"
            id={`settings-tab-${o.id}`}
            aria-controls={`settings-panel-${o.id}`}
            aria-selected={tab === o.id}
            data-testid={`settings-tab-${o.id}`}
            onClick={() => setTab(o.id)}
            className={`rounded-lg px-2.5 py-1.5 text-[12px] ${
              tab === o.id ? "bg-accent text-white" : "text-text2 hover:bg-white/5 hover:text-text0"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>

      <div className="space-y-3" role="tabpanel" id={`settings-panel-${tab}`} aria-labelledby={`settings-tab-${tab}`} data-testid={`settings-panel-${tab}`}>
        {tab === "general" && (
          <>
            <Section title="Appearance">
          <Row title="Accent color">
            <div className="flex gap-2">
              {ACCENTS.map((c) => (
                <button
                  key={c}
                  onClick={() => set({ accent: c })}
                  className={`h-6 w-6 rounded-full border-2 ${
                    s.accent === c ? "border-white" : "border-transparent"
                  }`}
                  style={{ background: c }}
                />
              ))}
            </div>
          </Row>
          <Row title="Wallpaper">
            <div className="flex gap-1.5">
              {WALLPAPERS.map((w) => (
                <button
                  key={w.id}
                  onClick={() => set({ wallpaper: w.id })}
                  className={`h-8 w-12 rounded-md border-2 ${
                    s.wallpaper === w.id ? "border-white" : "border-transparent"
                  }`}
                  style={{ background: w.css }}
                  title={w.name}
                />
              ))}
            </div>
          </Row>
          <Row title="Reduce motion" desc="Calms animations across the OS">
            <Switch on={s.reduceMotion} onClick={() => set({ reduceMotion: !s.reduceMotion })} />
          </Row>
        </Section>

        <Section title="AI Engine">
          <Row title="Brain" desc="Where your agents' intelligence comes from">
            <div className="flex gap-1 rounded-lg bg-white/5 p-0.5">
              {(
                [
                  ["simulated", "Simulated"],
                  // 051 T026 — « Local » = WebLLM navigateur (renommé, pas supprimé) ;
                  // « Ollama » = serveur local 127.0.0.1:11434, liste fermée (FR-009).
                  ["local", "Local (navigateur)"],
                  ["ollama", "Ollama (serveur local)"],
                  ["api", "API key"],
                ] as const
              )
                .filter(([k]) => !IS_STATIC || k !== "api")
                .map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => set({ brain: k, useReal: k === "api" })}
                  className={`rounded-md px-2.5 py-1 text-[12px] ${
                    s.brain === k ? "bg-accent text-white" : "text-text2 hover:text-text0"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </Row>
          {/* Vérification par mode réel — visible quel que soit le toggle. */}
          <BrainVerify />
          {s.brain === "simulated" && (
            <Row
              title="Offline engine"
              desc="Deterministic agents that still use real tools (web search, code execution). No key, no cost."
            >
              <span className="text-[11px] text-good">Active</span>
            </Row>
          )}
          {s.brain === "local" && <LocalBrainPanel />}
          {/* 051 T026 — Brain Ollama : liste fermée des modèles installés, refus nommé si injoignable. */}
          {s.brain === "ollama" && <OllamaBrainPanel />}
          {s.brain === "api" && !IS_STATIC && (
            <>
              <Row title="Provider">
                <div className="flex gap-1 rounded-lg bg-white/5 p-0.5">
                  {(["openai", "anthropic"] as const).map((p) => (
                    <button
                      key={p}
                      onClick={() => set({ apiProvider: p })}
                      className={`rounded-md px-2.5 py-1 text-[12px] capitalize ${
                        s.apiProvider === p ? "bg-accent text-white" : "text-text2"
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </Row>
              <Row title="API key" desc="Stored only in this browser. Never sent to Kelyos's servers.">
                <input
                  type="password"
                  value={s.apiKey}
                  onChange={(e) => set({ apiKey: e.target.value })}
                  placeholder={s.apiProvider === "anthropic" ? "sk-ant-…" : "sk-…"}
                  className="w-48 rounded-lg border border-line bg-black/30 px-2.5 py-1.5 text-[12px] text-text0 outline-none focus:border-accent"
                />
              </Row>
              <Row title="Model" desc="Optional — leave blank for a sensible default">
                <input
                  value={s.apiModel}
                  onChange={(e) => set({ apiModel: e.target.value })}
                  placeholder={s.apiProvider === "anthropic" ? "claude-3-5-haiku-latest" : "gpt-4o-mini"}
                  className="w-48 rounded-lg border border-line bg-black/30 px-2.5 py-1.5 text-[12px] text-text0 outline-none focus:border-accent"
                />
              </Row>
              <Row
                title="Server secret (encrypted)"
                desc={
                  serverHas === null
                    ? "Inventaire non rendu par le serveur — voir le message ci-dessous."
                    : serverHas
                      ? "A key is already stored encrypted on your Neon server."
                      : "Store the key on your own Neon server (AES-256-GCM); it's then wiped from this browser."
                }
              >
                <div className="flex items-center gap-2">
                  <button
                    onClick={storeKeyOnServer}
                    disabled={busy}
                    className="flex items-center gap-1.5 rounded-lg accent-grad px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
                  >
                    <Icon name="Lock" size={13} />
                    {busy ? "Storing…" : serverHas ? "Re-store" : "Store"}
                  </button>
                  <Switch on={s.useServerKey} onClick={() => set({ useServerKey: !s.useServerKey })} />
                </div>
              </Row>
              {serverStatus === "stored" && (
                <div className="px-1 pb-2 text-[11px] text-good">Stored & encrypted — the browser no longer holds the key.</div>
              )}
            </>
          )}
          {/*
            Le refus est affiché HORS du bloc « brain = api » : un compte sans `settings:read`
            est refusé dès la lecture d'inventaire, quel que soit le moteur choisi. Le rendre
            seulement dans le bloc API reviendrait à le masquer — l'autre forme du mensonge.
          */}
          {serverFailure && (
            <div
              data-testid="settings-server-refus"
              role="alert"
              className="mt-2 border-l-2 border-bad/60 bg-bad/10 px-3 py-2 text-[11px] text-bad"
            >
              <span className="font-medium">
                {serverFailure.kind === "refusal"
                  ? "Le serveur a refusé — rien n'a été lu ni écrit."
                  : "Stockage serveur indisponible."}
              </span>
              {/* Le message est CELUI DU SERVEUR (il nomme la portée ou l'entrée en cause). */}
              <div className="mt-1 text-text2">{serverFailure.message}</div>
              {serverFailure.code === "forbidden" && (
                <div className="mt-1 text-text2">
                  Portée à délivrer à ce compte par l&apos;opérateur :
                  <code
                    data-testid="settings-grant-command"
                    className="ml-1 rounded bg-black/40 px-1.5 py-0.5 text-[10px] text-text1"
                  >
                    scripts/operator-account.ts --grant settings:read,settings:write
                  </code>
                </div>
              )}
              {serverFailure.kind === "unavailable" && serverFailure.code !== "network" && (
                <div className="mt-1 text-text3">
                  Server storage unavailable — set DATABASE_URL + ENCRYPTION_KEY in .env.local, then run npm run launch.
                </div>
              )}
              {serverFailure.correlationId && (
                <div className="mt-1 text-text3">Corrélation : {serverFailure.correlationId}</div>
              )}
            </div>
          )}
            </Section>
          </>
        )}

        {tab === "entreprise" && (
          <Section title="Entreprise">
            <CompanyIdentityPanel />
          </Section>
        )}

        {tab === "voix" && (
          <Section title="Voix — configuration">
            <VoiceSettings />
          </Section>
        )}

        {tab === "memoire" && (
          <Section title="Mémoire — coffre persistant">
            <MemorySection />
          </Section>
        )}

        {tab === "orbe" && (
          /* Moteur d'orbes : catalogue, sélection, suppression logique.
             Les contrôles vocaux vivent sur la console permanente, pas ici. */
          <OrbsSection />
        )}

        {tab === "tarifaire" && (
          <Section title="Paramétrage tarifaire">
            <PricingSettingsPanel />
          </Section>
        )}

        {tab === "messagerie" && (
          <Section title="Messagerie">
            <MailAccountsSection />
          </Section>
        )}

        {tab === "connecteurs" && (
          <>
            <Section title="Connecteurs">
              <ConnectorsSection />
            </Section>

            <Section title="Applications (catalogue MCP)">
              <AppConnectorsSection />
            </Section>
          </>
        )}

        {tab === "danger" && (
          <Section title="Danger zone">
            <Row title="Clear missions & files" desc="Wipes this session's agent data">
              <button
                onClick={reset}
                className="flex items-center gap-1.5 rounded-lg border border-bad/40 px-3 py-1.5 text-[12px] text-bad hover:bg-bad/10"
              >
                <Icon name="Trash2" size={13} /> Reset
              </button>
            </Row>
            <Row title="Reboot Kelyos">
              <button
                onClick={() => useOS.getState().setBooted(false)}
                className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[12px] text-text1 hover:bg-white/5"
              >
                <Icon name="RotateCcw" size={13} /> Reboot
              </button>
            </Row>
          </Section>
        )}

        <p className="px-1 pb-2 text-center text-[11px] text-text3">
          Kelyos is open source · built with Next.js, React & Tailwind
        </p>
      </div>
    </div>
  );
}

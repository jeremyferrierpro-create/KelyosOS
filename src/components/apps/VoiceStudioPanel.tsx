"use client";

/**
 * KelyOS — gestion des voix externes VoiceStudio (specs/067, UI).
 *
 * Surface de Paramètres → Voix : inventaire des profils VoiceStudio
 * (clones + designs), état de consentement RÉEL, enregistrement dans le
 * registre KelyOS, création de voix (clone audio / design) et révocation.
 *
 * Gouvernance identique à partout : AUCUNE action sans proposition #09 —
 * le panneau propose, l'humain confirme dans la carte « En attente »,
 * puis apply consomme l'approbation une seule fois. L'audio de référence
 * et de consentement est déposé via /stage (sha256 lié à la proposition).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  applyVsAction,
  decideVsAction,
  listVoiceStudioProfiles,
  proposeVsAction,
  stageVoiceAudio,
  voiceStudioStatus,
  type VsProfile,
  type VsProposal,
  type VsStatus,
} from "@/lib/voice/voicestudio-client";

interface Pending {
  label: string;
  proposal: VsProposal;
  params: Record<string, unknown>;
}

type ConsentBasis = "own_voice" | "speaker_permission";

const CONSENT_LABEL: Record<string, string> = {
  own_voice: "voix propre",
  speaker_permission: "voix autorisée",
};

export default function VoiceStudioPanel({ onVoicesChanged }: { onVoicesChanged?: () => void }) {
  const [status, setStatus] = useState<VsStatus | null>(null);
  const [profiles, setProfiles] = useState<VsProfile[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [formKind, setFormKind] = useState<"clone" | "design" | null>(null);

  // Formulaire clone
  const [cName, setCName] = useState("");
  const [cRefText, setCRefText] = useState("");
  const [cLanguage, setCLanguage] = useState("Auto");
  const [cBasis, setCBasis] = useState<ConsentBasis | "">("");
  const [cConsentText, setCConsentText] = useState("");
  const [cRefFile, setCRefFile] = useState<File | null>(null);
  const [cConsentFile, setCConsentFile] = useState<File | null>(null);
  // Formulaire design
  const [dName, setDName] = useState("");
  const [dInstruct, setDInstruct] = useState("");
  const [dRecipe, setDRecipe] = useState("");
  const [dLanguage, setDLanguage] = useState("Auto");
  const fileRef = useRef<HTMLInputElement | null>(null);
  const consentRef = useRef<HTMLInputElement | null>(null);

  const refresh = useCallback(async () => {
    const [st, pr] = await Promise.all([voiceStudioStatus(), listVoiceStudioProfiles()]);
    setStatus(st);
    if (pr.ok && pr.profiles) {
      setProfiles(pr.profiles);
      setLoadError(null);
    } else {
      setProfiles([]);
      setLoadError(pr.reason ?? "inventaire indisponible");
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  /** Propose une action #09 — la confirmation se fait dans la carte pending. */
  const ask = async (params: Record<string, unknown>, label: string) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    const r = await proposeVsAction(params);
    setBusy(false);
    if (!r.ok || !r.proposal) {
      setNotice(`Proposition refusée : ${r.ok ? "réponse incomplète" : r.reason}`);
      return;
    }
    setPending({ label, proposal: r.proposal, params });
  };

  /** Décision humaine explicite — approve → apply à usage unique. */
  const resolve = async (approve: boolean) => {
    if (!pending || busy) return;
    setBusy(true);
    setNotice(null);
    const d = await decideVsAction(pending.proposal.missionId, pending.proposal.approvalId, approve ? "approve" : "deny");
    if (!d.ok) {
      setBusy(false);
      setNotice(`Décision impossible : ${d.reason}`);
      setPending(null);
      return;
    }
    if (!approve) {
      setBusy(false);
      setPending(null);
      setNotice(`${pending.label} — refusé.`);
      return;
    }
    const x = await applyVsAction(pending.proposal.approvalId, pending.params);
    setBusy(false);
    setNotice(x.ok ? `${pending.label} — ${x.detail ?? "appliqué"}.` : `${pending.label} — échec : ${x.reason}`);
    setPending(null);
    void refresh();
    onVoicesChanged?.();
  };

  /* ── Actions par profil ── */

  const registerClone = (p: VsProfile, basis: ConsentBasis) =>
    ask(
      { action: "register", profileId: p.id, consentBasis: basis, consentText: `Enregistrement Kelyos de « ${p.name} » — ${CONSENT_LABEL[basis]}.` },
      `Enregistrer « ${p.name} » (${CONSENT_LABEL[basis]})`,
    );

  const registerDesign = (p: VsProfile) =>
    ask({ action: "register", profileId: p.id }, `Enregistrer « ${p.name} » (design)`);

  const revoke = (p: VsProfile) =>
    ask({ action: "revoke", voiceKey: p.registered?.voiceKey ?? p.voiceKey }, `Révoquer « ${p.name} »`);

  /* ── Création ── */

  const submitClone = async () => {
    if (!cName.trim() || !cRefText.trim() || !cBasis || !cRefFile) {
      setNotice("Clone : nom, texte de référence, base de consentement et audio de référence requis.");
      return;
    }
    setBusy(true);
    setNotice(null);
    const ref = await stageVoiceAudio(cRefFile);
    if (!ref.ok) { setBusy(false); setNotice(`Audio de référence refusé : ${ref.reason}`); return; }
    let consentStagingId: string | undefined, consentSha256: string | undefined;
    if (cConsentFile) {
      const cs = await stageVoiceAudio(cConsentFile);
      if (!cs.ok) { setBusy(false); setNotice(`Audio de consentement refusé : ${cs.reason}`); return; }
      consentStagingId = cs.staged.stagingId;
      consentSha256 = cs.staged.sha256;
    }
    setBusy(false);
    await ask(
      {
        action: "clone.create",
        stagingId: ref.staged.stagingId,
        refSha256: ref.staged.sha256,
        name: cName.trim(),
        refText: cRefText.trim(),
        language: cLanguage,
        consentBasis: cBasis,
        consentText: cConsentText.trim() || `Clone « ${cName.trim()} » — ${CONSENT_LABEL[cBasis]}.`,
        ...(consentStagingId ? { consentStagingId, consentSha256 } : {}),
      },
      `Cloner la voix « ${cName.trim()} »`,
    );
  };

  const submitDesign = () =>
    ask(
      {
        action: "design.create",
        name: dName.trim(),
        language: dLanguage,
        ...(dInstruct.trim() ? { instruct: dInstruct.trim() } : {}),
        ...(dRecipe.trim() ? { designRecipe: dRecipe.trim() } : {}),
      },
      `Designer la voix « ${dName.trim()} »`,
    );

  const connected = status?.state === "connected";

  return (
    <div className="space-y-2 border-t border-line pt-2" data-testid="voicestudio-panel">
      <div className="flex items-center justify-between">
        <div className="text-[12px] text-text0">Voix externes — VoiceStudio</div>
        <div className={`text-[10px] ${connected ? "text-good" : "text-warn"}`} data-testid="voicestudio-status">
          {connected ? `● ${status?.engine ?? "connecté"}` : status?.state === "misconfigured" ? "○ URL invalide" : "○ indisponible"}
        </div>
      </div>
      <div className="text-[10px] leading-snug text-text3">
        Clonage et design de voix via le service local VoiceStudio — chaque action exige une approbation #09.
        {profiles !== null && profiles.length > 0 && ` ${profiles.length} profil(s) distant(s).`}
      </div>

      {loadError && <div className="text-[10px] text-warn">{loadError}</div>}
      {!connected && status !== null && (
        <div className="text-[10px] text-warn">VoiceStudio injoignable — démarrez l&apos;application pour créer ou utiliser des voix externes.</div>
      )}

      {/* Carte de confirmation #09 — la décision humaine se prend ici. */}
      {pending && (
        <div className="rounded-lg border border-accent/40 bg-accent/5 p-2" data-testid="voicestudio-pending">
          <div className="text-[11px] font-medium text-text0">{pending.label} ?</div>
          <div className="mt-0.5 text-[10px] leading-snug text-text3">Approbation #09 — {pending.proposal.summary}</div>
          <div className="mt-1.5 flex gap-1.5">
            <button
              data-testid="voicestudio-confirm-yes"
              onClick={() => void resolve(true)}
              disabled={busy}
              className="flex-1 rounded-md bg-emerald-500/80 px-2 py-1 text-[11px] font-medium text-black hover:bg-emerald-400 disabled:opacity-40"
            >
              {busy ? "…" : "Confirmer"}
            </button>
            <button
              data-testid="voicestudio-confirm-no"
              onClick={() => void resolve(false)}
              disabled={busy}
              className="flex-1 rounded-md bg-white/10 px-2 py-1 text-[11px] text-text0 hover:bg-white/20 disabled:opacity-40"
            >
              Refuser
            </button>
          </div>
        </div>
      )}
      {notice && <div className="text-[10px] leading-snug text-amber-300/90" data-testid="voicestudio-notice">{notice}</div>}

      {/* Inventaire des profils VoiceStudio */}
      {profiles !== null && profiles.length > 0 && (
        <div className="max-h-44 space-y-1 overflow-y-auto" data-testid="voicestudio-profiles">
          {profiles.map((p) => {
            const reg = p.registered;
            const consent = p.kind === "design"
              ? "design"
              : p.consentBasis ? CONSENT_LABEL[p.consentBasis] ?? p.consentBasis : "non attestée";
            return (
              <div key={p.id} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-black/20 px-2 py-1.5" data-testid={`vs-profile-${p.id}`}>
                <div className="min-w-0">
                  <div className="truncate text-[11px] text-text0">
                    {p.name}
                    <span className="ml-1.5 text-[9px] text-text3">{p.kind}</span>
                  </div>
                  <div className="text-[9px] text-text3">
                    {consent}
                    {reg?.status === "active" && " · ● enregistrée"}
                    {reg?.status === "revoked" && " · ○ révoquée"}
                    {!reg && " · non enregistrée"}
                  </div>
                </div>
                <div className="flex shrink-0 gap-1">
                  {reg?.status === "active" ? (
                    <button
                      onClick={() => void revoke(p)}
                      disabled={busy || !!pending}
                      className="rounded-md border border-red-400/40 px-2 py-0.5 text-[10px] text-red-300 hover:bg-red-400/10 disabled:opacity-40"
                      data-testid={`vs-revoke-${p.id}`}
                    >
                      Révoquer
                    </button>
                  ) : p.kind === "design" ? (
                    <button
                      onClick={() => void registerDesign(p)}
                      disabled={busy || !!pending || !connected}
                      className="rounded-md border border-line px-2 py-0.5 text-[10px] text-text1 hover:border-accent/60 disabled:opacity-40"
                      data-testid={`vs-register-${p.id}`}
                    >
                      Enregistrer
                    </button>
                  ) : (
                    <span className="flex gap-1">
                      <button
                        onClick={() => void registerClone(p, "own_voice")}
                        disabled={busy || !!pending || !connected}
                        className="rounded-md border border-line px-2 py-0.5 text-[10px] text-text1 hover:border-accent/60 disabled:opacity-40"
                        title="Ma propre voix"
                        data-testid={`vs-register-own-${p.id}`}
                      >
                        Ma voix
                      </button>
                      <button
                        onClick={() => void registerClone(p, "speaker_permission")}
                        disabled={busy || !!pending || !connected}
                        className="rounded-md border border-line px-2 py-0.5 text-[10px] text-text1 hover:border-accent/60 disabled:opacity-40"
                        title="Voix d'une tierce personne autorisée"
                        data-testid={`vs-register-perm-${p.id}`}
                      >
                        Autorisée
                      </button>
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Création de voix */}
      {!formKind ? (
        <button
          onClick={() => setFormKind("clone")}
          disabled={!connected || busy}
          className="rounded-lg border border-line px-2.5 py-1.5 text-[11px] text-text1 transition hover:border-accent/60 disabled:opacity-40"
          data-testid="voicestudio-new-voice"
        >
          + Nouvelle voix (clone ou design)
        </button>
      ) : (
        <div className="space-y-1.5 rounded-lg border border-line bg-black/20 p-2" data-testid="voicestudio-form">
          <div className="flex gap-1">
            {(["clone", "design"] as const).map((k) => (
              <button
                key={k}
                onClick={() => setFormKind(k)}
                className={`rounded-md px-2 py-0.5 text-[10px] ${formKind === k ? "bg-accent/20 text-accent" : "text-text2 hover:bg-white/10"}`}
              >
                {k === "clone" ? "Clone (audio)" : "Design (voix inventée)"}
              </button>
            ))}
            <button onClick={() => setFormKind(null)} className="ml-auto text-[10px] text-text3 hover:text-text1">fermer</button>
          </div>

          {formKind === "clone" ? (
            <>
              <input value={cName} onChange={(e) => setCName(e.target.value)} placeholder="Nom de la voix" className="w-full rounded-md border border-line bg-black/30 px-2 py-1 text-[11px] text-text0 outline-none focus:border-accent" data-testid="vs-clone-name" />
              <textarea value={cRefText} onChange={(e) => setCRefText(e.target.value)} placeholder="Texte exact prononcé dans l'audio de référence" rows={2} className="w-full rounded-md border border-line bg-black/30 px-2 py-1 text-[11px] text-text0 outline-none focus:border-accent" data-testid="vs-clone-reftext" />
              <div className="flex gap-2">
                <label className="flex-1 cursor-pointer rounded-md border border-dashed border-line px-2 py-1.5 text-center text-[10px] text-text2 hover:border-accent/60">
                  {cRefFile ? `Référence : ${cRefFile.name}` : "Audio de référence *"}
                  <input ref={fileRef} type="file" accept="audio/*" className="hidden" onChange={(e) => setCRefFile(e.target.files?.[0] ?? null)} data-testid="vs-clone-refaudio" />
                </label>
                <label className="flex-1 cursor-pointer rounded-md border border-dashed border-line px-2 py-1.5 text-center text-[10px] text-text2 hover:border-accent/60">
                  {cConsentFile ? `Consentement : ${cConsentFile.name}` : "Audio consentement (optionnel)"}
                  <input ref={consentRef} type="file" accept="audio/*" className="hidden" onChange={(e) => setCConsentFile(e.target.files?.[0] ?? null)} data-testid="vs-clone-consentaudio" />
                </label>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-text3">Base :</span>
                {(["own_voice", "speaker_permission"] as const).map((b) => (
                  <button key={b} onClick={() => setCBasis(b)} className={`rounded-md px-2 py-0.5 text-[10px] ${cBasis === b ? "bg-accent/20 text-accent" : "text-text2 hover:bg-white/10"}`} data-testid={`vs-clone-basis-${b}`}>
                    {CONSENT_LABEL[b]}
                  </button>
                ))}
                <select value={cLanguage} onChange={(e) => setCLanguage(e.target.value)} className="ml-auto rounded-md border border-line bg-black/30 px-1.5 py-0.5 text-[10px] text-text0" data-testid="vs-clone-lang">
                  {["Auto", "fr", "en", "es", "de", "it", "pt"].map((l) => <option key={l} value={l} className="bg-bg2">{l}</option>)}
                </select>
              </div>
              <input value={cConsentText} onChange={(e) => setCConsentText(e.target.value)} placeholder="Texte de consentement (optionnel)" className="w-full rounded-md border border-line bg-black/30 px-2 py-1 text-[11px] text-text0 outline-none focus:border-accent" />
              <button onClick={() => void submitClone()} disabled={busy || !connected} className="w-full rounded-md bg-accent/80 px-2 py-1.5 text-[11px] font-medium text-black hover:bg-accent disabled:opacity-40" data-testid="vs-clone-submit">
                {busy ? "…" : "Proposer le clone (approbation #09)"}
              </button>
            </>
          ) : (
            <>
              <input value={dName} onChange={(e) => setDName(e.target.value)} placeholder="Nom de la voix" className="w-full rounded-md border border-line bg-black/30 px-2 py-1 text-[11px] text-text0 outline-none focus:border-accent" data-testid="vs-design-name" />
              <textarea value={dInstruct} onChange={(e) => setDInstruct(e.target.value)} placeholder="Instruction de style (ex. « voix grave, posée, ») — ou recette ci-dessous" rows={2} className="w-full rounded-md border border-line bg-black/30 px-2 py-1 text-[11px] text-text0 outline-none focus:border-accent" data-testid="vs-design-instruct" />
              <input value={dRecipe} onChange={(e) => setDRecipe(e.target.value)} placeholder="Recette de design (optionnel, JSON VoiceStudio)" className="w-full rounded-md border border-line bg-black/30 px-2 py-1 text-[11px] text-text0 outline-none focus:border-accent" />
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-text3">Langue :</span>
                <select value={dLanguage} onChange={(e) => setDLanguage(e.target.value)} className="rounded-md border border-line bg-black/30 px-1.5 py-0.5 text-[10px] text-text0" data-testid="vs-design-lang">
                  {["Auto", "fr", "en", "es", "de", "it", "pt"].map((l) => <option key={l} value={l} className="bg-bg2">{l}</option>)}
                </select>
                <button onClick={() => void submitDesign()} disabled={busy || !connected || !dName.trim() || (!dInstruct.trim() && !dRecipe.trim())} className="ml-auto rounded-md bg-accent/80 px-2 py-1 text-[11px] font-medium text-black hover:bg-accent disabled:opacity-40" data-testid="vs-design-submit">
                  {busy ? "…" : "Proposer le design (approbation #09)"}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

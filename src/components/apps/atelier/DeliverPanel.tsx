"use client";

/**
 * specs/069 T040 — panneau Livraison de l'Atelier.
 *
 * Checklist mesurée sur les artefacts réels (docs, code, PDF à la
 * demande, README), bouton ZIP (téléchargement direct), formulaire
 * dépôt GitHub → PROPOSITION #09 `atelier.deliver.push` puis apply
 * explicite après décision humaine. Le statut #09 affiché vient de
 * GET …/deliver?repo= — jamais d'état inventé.
 */
import { useCallback, useEffect, useState } from "react";
import {
  atelierApi,
  AtelierApiError,
  type DeliverProposal,
  type DeliverStatus,
} from "@/lib/atelier/client";

export default function DeliverPanel({ projectId, deliveredAt, onChanged }: {
  projectId: string;
  deliveredAt: string | null;
  onChanged: () => void;
}) {
  const [status, setStatus] = useState<DeliverStatus | null>(null);
  const [repo, setRepo] = useState("");
  const [proposal, setProposal] = useState<DeliverProposal | null>(null);
  const [result, setResult] = useState<{ repo: string; htmlUrl: string; deliveredAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async (r?: string) => {
    try {
      setStatus(await atelierApi.getDeliverStatus(projectId, r));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Statut de livraison illisible.");
    }
  }, [projectId]);

  useEffect(() => { void load(); }, [load]);

  async function propose() {
    const r = repo.trim();
    if (!r) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await atelierApi.proposeDeliver(projectId, r);
      setProposal(res.proposal);
      setNotice(`Demande #09 créée — en attente de décision humaine (expire ${res.proposal.expiresAt.slice(0, 16).replace("T", " ")}).`);
      await load(r);
    } catch (e) {
      setError(e instanceof AtelierApiError ? e.message : "Proposition refusée.");
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    const r = repo.trim();
    if (!r) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await atelierApi.applyDeliver(projectId, proposal?.approvalId, r);
      setResult(res.delivery);
      setNotice(`Push GitHub effectué : ${res.delivery.htmlUrl}`);
      setProposal(null);
      await load(r);
      onChanged();
    } catch (e) {
      setError(e instanceof AtelierApiError ? e.message : "Push refusé.");
      await load(r);
    } finally {
      setBusy(false);
    }
  }

  const delivered = status?.deliveredAt ?? deliveredAt ?? result?.deliveredAt ?? null;
  const latestApproval = status?.approvals[status.approvals.length - 1];

  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <section aria-label="Contenu du livrable" className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <h3 className="mb-3 text-[13px] font-semibold">Contenu du livrable</h3>
        <ul className="grid gap-2">
          {(status?.checklist ?? []).map((c) => (
            <li key={c.label} className="flex items-center gap-2 text-[13px]">
              <span className={c.ok ? "text-emerald-300" : "text-amber-300"}>{c.ok ? "✓" : "○"}</span>
              <span className="capitalize text-text1">{c.label}</span>
              <span className="ml-auto font-mono text-[11px] text-text2">{c.measured}</span>
            </li>
          ))}
        </ul>
        {status?.stats && (
          <p className="mt-3 font-mono text-[11px] text-text2">
            {status.stats.entries} entrées · {status.stats.docs} docs · {status.stats.files} fichiers · {(status.stats.bytes / 1024).toFixed(0)} Kio
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <a
            href={atelierApi.zipUrl(projectId)}
            download
            className="rounded-full bg-gradient-to-r from-orange-400 to-amber-500 px-4 py-1.5 text-[12px] font-semibold text-white"
          >
            Télécharger le ZIP
          </a>
          {delivered && (
            <span className="rounded-full border border-emerald-400/40 px-3 py-1 text-[12px] text-emerald-200">
              Livré le {delivered.slice(0, 10)}
            </span>
          )}
        </div>
      </section>

      <section aria-label="Push GitHub" className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <h3 className="mb-1 text-[13px] font-semibold">Push GitHub — approbation #09</h3>
        <p className="mb-3 text-[12px] text-text2">
          Le push externe exige une décision humaine. La proposition crée une demande
          en attente ; l&apos;exécution n&apos;intervient qu&apos;après approbation, une seule fois.
        </p>
        <div className="flex gap-2">
          <input
            aria-label="Dépôt GitHub"
            value={repo}
            onChange={(e) => setRepo(e.target.value)}
            placeholder="nom-du-depot ou owner/nom"
            className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/50 px-3 py-1.5 font-mono text-[12px] outline-none focus:border-orange-400/60"
          />
          <button
            onClick={() => void propose()}
            disabled={busy || !repo.trim()}
            className="rounded-full border border-white/10 px-3 py-1.5 text-[12px] transition hover:bg-white/[0.09] disabled:opacity-40"
          >
            Proposer
          </button>
        </div>

        {proposal && (
          <div className="mt-3 rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-[12px]">
            <p className="text-amber-100">
              Demande <span className="font-mono">{proposal.approvalId.slice(0, 8)}…</span> — statut :{" "}
              <strong>{proposal.status}</strong>
            </p>
            <p className="mt-1 text-text2">
              Mission <span className="font-mono">{proposal.missionId.slice(0, 8)}…</span> — approuvez via
              l&apos;API des approbations, puis exécutez.
            </p>
            <button
              onClick={() => void apply()}
              disabled={busy}
              className="mt-2 rounded-full bg-gradient-to-r from-orange-400 to-amber-500 px-3 py-1 text-[12px] font-semibold text-white disabled:opacity-40"
            >
              Exécuter le push (après approbation)
            </button>
          </div>
        )}

        {!proposal && latestApproval && (
          <p className="mt-3 rounded-xl border border-white/10 bg-white/[0.04] p-2 font-mono text-[11px] text-text2">
            #09 : {latestApproval.status} · expire {latestApproval.expiresAt.slice(0, 16).replace("T", " ")}
          </p>
        )}

        {result && (
          <p className="mt-3 rounded-xl border border-emerald-400/40 bg-emerald-500/10 p-2 text-[12px] text-emerald-200">
            Dépôt : <a className="underline" href={result.htmlUrl} target="_blank" rel="noreferrer">{result.repo}</a>
          </p>
        )}
      </section>

      {error && <div role="alert" className="lg:col-span-2 rounded-xl border border-rose-400/40 bg-rose-500/10 p-2 text-[12px] text-rose-200">{error}</div>}
      {notice && <div role="status" className="lg:col-span-2 rounded-xl border border-white/10 bg-white/[0.05] p-2 text-[12px] text-text1">{notice}</div>}
    </div>
  );
}

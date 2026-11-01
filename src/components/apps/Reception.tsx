"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Icon from "@/components/ui/Icon";
import { displayServerMessage } from "@/lib/session/auth-display";
import { useSession } from "@/lib/session/useSession";

/**
 * Réception (C-106) — importer une facture RECEÇUE d'un fournisseur (CII, UBL ou Factur-X).
 *
 * Ce que l'écran envoie : les OCTETS du fichier (base64), rien d'autre. C'est le SERVEUR qui
 * analyse le fichier et extrait les champs (FR-011) — un écran qui enverrait des champs « déjà
 * lus » fabriquerait une donnée non opposable. Un fichier illisible est refusé EN NOMMANT ce qui
 * manque, et rien n'est écrit ; le serveur est seule source du libellé du refus.
 *
 * Limite honnête : le total affiché est celui LU dans le fichier, tel quel — cet écran ne
 * recalcule pas la TVA d'un document qui n'est pas le nôtre.
 */

type InboundRow = {
  id: string;
  issuerName: string;
  issuerTaxId: string | null;
  number: string;
  issuedOn: string;
  currency: string;
  totalCents: number;
  fileSha256: string;
  format: string;
  status: string;
};

const messageOf = (err: unknown) => displayServerMessage(err instanceof Error ? err.message : String(err));

const FORMAT_ICON: Record<string, string> = { cii: "FileText", ubl: "FileText", pdf: "FileWarning" };

/** Même borne que la route : un fichier plus gros serait refusé après upload — on le dit avant. */
const MAX_FILE_BYTES = 8 * 1024 * 1024;

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  let bin = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export default function Reception() {
  const [rows, setRows] = useState<InboundRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const mode = useSession((s) => s.state?.mode ?? "none");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/erp/inbound", { credentials: "same-origin" });
      const json = (await res.json().catch(() => null)) as
        | { ok?: boolean; data?: { inbound?: InboundRow[]; truncated?: boolean }; error?: { message?: string } }
        | null;
      if (!res.ok || json?.ok !== true || !json.data?.inbound) {
        throw new Error(json?.error?.message || "Le runtime a refusé la requête.");
      }
      setRows(json.data.inbound);
      setTruncated(json.data.truncated === true);
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const onPick = useCallback(async (file: File) => {
    setSending(true);
    setNotice(null);
    try {
      if (file.size > MAX_FILE_BYTES) {
        throw new Error("Fichier trop lourd (8 Mio au plus) : il serait refusé par le serveur.");
      }
      const res = await fetch("/api/erp/inbound", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fileBase64: await fileToBase64(file) }),
      });
      const json = (await res.json().catch(() => null)) as
        | { ok?: boolean; data?: { inbound?: InboundRow }; error?: { message?: string } }
        | null;
      if (!res.ok || json?.ok !== true || !json.data?.inbound) {
        // Le refus du serveur NOMME ce qui manque — affiché tel quel, jamais reformulé ici.
        throw new Error(json?.error?.message || "Le runtime a refusé le fichier.");
      }
      setNotice(`Reçu : ${json.data.inbound.number} — ${json.data.inbound.issuerName}`);
      await load();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSending(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }, [load]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <Icon name="Inbox" size={16} color="#c084fc" />
        <span className="text-[13px] font-medium text-text0">Réception — factures reçues</span>
        {mode === "demo" && (
          <span className="ml-2 rounded bg-warn/15 px-1.5 py-0.5 text-[10px] text-warn">
            Compte démo — créez un opérateur
          </span>
        )}
        <button
          onClick={() => void load()}
          disabled={loading}
          aria-label="Recharger le journal de réception"
          className="ml-auto rounded-lg p-1.5 text-text3 hover:bg-white/10 hover:text-text0 disabled:opacity-40"
        >
          <Icon name="RefreshCw" size={14} />
        </button>
      </div>

      <div aria-live="polite" className="min-h-0">
        {error && (
          <div role="alert" className="border-b border-line bg-bad/10 px-4 py-2 text-[11.5px] text-bad">
            {error}
          </div>
        )}
        {notice && (
          <div className="border-b border-line bg-good/10 px-4 py-2 text-[11.5px] text-good">{notice}</div>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto scroll-thin px-4 py-4 text-[12px]">
        <p className="rounded-lg border border-line bg-bg0/40 px-3 py-2 text-[11.5px] text-text2">
          Importez le fichier reçu d&apos;un fournisseur&nbsp;: <strong className="text-text0">CII</strong>{" "}
          (XML), <strong className="text-text0">UBL</strong> ou <strong className="text-text0">Factur-X</strong>{" "}
          (PDF embarquant le XML). Le serveur lit le fichier et enregistre les champs{" "}
          <strong>tels quels</strong> — un fichier illisible est refusé en nommant ce qui manque, sans rien
          écrire. Un même fichier (empreinte SHA-256) ne peut pas être reçu deux fois.
        </p>

        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            accept=".pdf,.xml,.ubl,application/pdf,text/xml,application/octet-stream"
            aria-label="Fichier reçu à importer"
            disabled={sending}
            data-testid="reception-file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onPick(f);
            }}
            className="rounded-lg border border-line bg-bg0/40 px-2 py-1.5 text-[11.5px] text-text1 file:mr-2 file:rounded file:border-0 file:bg-accent/20 file:px-2 file:py-1 file:text-[11px] file:text-accent"
          />
          {sending && <span className="text-[11px] text-text3">Analyse du fichier…</span>}
        </div>

        {loading && rows.length === 0 && <div className="text-text3">Chargement du journal…</div>}

        {!loading && rows.length === 0 && !error && (
          <div className="rounded-lg border border-line bg-bg0/30 px-3 py-3 text-[11.5px] text-text3">
            Rien de reçu pour l&apos;instant.
          </div>
        )}

        {rows.length > 0 && (
          <ul className="space-y-2">
            {rows.map((r) => (
              <li key={r.id} data-testid="reception-row" className="rounded-lg border border-line bg-bg0/30 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Icon name={FORMAT_ICON[r.format] ?? "FileText"} size={14} color="#c084fc" className="shrink-0" />
                  <span className="font-medium text-text0">{r.number}</span>
                  <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase text-text3">{r.format}</span>
                  <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] text-accent">{r.status}</span>
                  <span className="ml-auto text-text1">
                    {(r.totalCents / 100).toFixed(2).replace(".", ",")} {r.currency}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-text3">
                  {r.issuerName}
                  {r.issuerTaxId ? ` · ${r.issuerTaxId}` : ""} · émis le {r.issuedOn}
                </div>
                <div className="mt-0.5 truncate text-[10px] text-text3/70" title={r.fileSha256}>
                  sha256 {r.fileSha256.slice(0, 16)}…
                </div>
              </li>
            ))}
          </ul>
        )}

        {truncated && (
          <div className="text-[11px] text-warn">
            La liste est tronquée aux lectures les plus récentes — d&apos;autres pièces existent.
          </div>
        )}
      </div>
    </div>
  );
}

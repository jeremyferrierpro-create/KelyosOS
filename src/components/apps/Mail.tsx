"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useOS } from "@/store/useOS";
import { useMail } from "@/store/useMail";
import { parseAccountsResponse, type ClientMailAccount } from "@/lib/mailAccountsClient";
import { InboxSchema, MessageSchema, mailRequest, type InboxMessage } from "@/lib/mail/inbox-client";

function initialsOf(from: string): string {
  const name = from.replace(/<[^>]*>/g, "").trim();
  const parts = name.split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function hueOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return h;
}

function shortDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleString("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
}

function longDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris", timeZoneName: "short" });
}

const ghostBtn =
  "rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-2 text-[12px] text-text1 backdrop-blur transition hover:bg-white/[0.09] hover:text-text0 disabled:opacity-40";
const primaryBtn =
  "rounded-full bg-gradient-to-r from-[#7c6cff] to-[#22d3ee] px-4 py-2 text-[12px] font-semibold text-white shadow-[0_8px_24px_-8px_rgba(124,108,255,0.7)] transition hover:brightness-110 disabled:opacity-40";

export default function Mail() {
  const [accounts, setAccounts] = useState<readonly ClientMailAccount[]>([]);
  const [accountId, setAccountId] = useState("");
  const [folder, setFolder] = useState<"inbox" | "drafts">("inbox");
  const [labels, setLabels] = useState<Array<{ id: string; name: string; type: string; unread: number }>>([]);
  const [labelFilter, setLabelFilter] = useState("");
  const [query, setQuery] = useState("");
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeTo, setComposeTo] = useState("");
  const [composeCc, setComposeCc] = useState("");
  const [composeSubject, setComposeSubject] = useState("");
  const [composeBody, setComposeBody] = useState("");
  const [composeReview, setComposeReview] = useState<{ token: string; to: string; subject: string } | null>(null);
  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const [selected, setSelected] = useState<InboxMessage | null>(null);
  const [view, setView] = useState<"rich" | "text">("rich");
  const [body, setBody] = useState("");
  const [instructions, setInstructions] = useState("");
  const [composing, setComposing] = useState(false);
  const [review, setReview] = useState<{ token: string; to: string; subject: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [ready, setReady] = useState(false);
  const [accountsKnown, setAccountsKnown] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [voicePending, setVoicePending] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const readerRef = useRef<HTMLDivElement>(null);
  const epoch = useRef(0);
  const voiceRequest = useMail((s) => s.voiceRequest);
  const handled = useRef(0);
  const saving = useRef(false);

  const configure = () => {
    useOS.getState().openApp("settings");
    window.setTimeout(() => window.dispatchEvent(new CustomEvent("kelyos:settings-tab", { detail: "messagerie" })), 100);
  };

  useEffect(() => {
    const controller = new AbortController();
    mailRequest("accounts", undefined, controller.signal)
      .then((raw) => {
        const parsed = parseAccountsResponse(raw);
        if (!parsed.ok) throw new Error(parsed.message);
        setAccountsKnown(true);
        setAccounts(parsed.value.accounts);
        const usable = parsed.value.accounts.filter((a) => a.state === "connected");
        setAccountId((previous) =>
          usable.some((a) => a.id === previous) ? previous : (usable.find((a) => a.isDefault) ?? usable[0])?.id ?? "",
        );
        setReady(true);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setAccountsKnown(false);
          setError(e.message);
          setReady(true);
        }
      });
    return () => controller.abort();
  }, [refresh]);

    useEffect(() => {
    const controller = new AbortController();
    const current = ++epoch.current;
    setSelected(null);
    setMessages([]);
    setLabels([]);
    setComposing(false);
    setComposeOpen(false);
    setComposeReview(null);
    setReview(null);
    setBody("");
    setView("rich");
    setError("");
    setNotice("");
    if (!accountId) {
      setBusy("");
      return () => controller.abort();
    }
    setBusy("list");
    const q = folder === "drafts" ? "in:drafts" : `in:inbox ${labelFilter} ${query}`.trim();
    const path = `messages?${new URLSearchParams({ accountId, q, max: "25" })}`;
    mailRequest(path, undefined, controller.signal)
      .then(async (raw) => {
        if (current !== epoch.current) return;
        const parsed = InboxSchema.safeParse(raw);
        if (!parsed.success) throw new Error("Liste de messages illisible : reconnectez la boîte si l'erreur persiste.");
        setMessages(parsed.data.messages);
        try {
          const l = (await mailRequest(`messages?${new URLSearchParams({ accountId, action: "labels" })}`, undefined, controller.signal)) as { labels?: Array<{ id: string; name: string; type: string; unread: number }> };
          if (current === epoch.current && Array.isArray(l.labels)) setLabels(l.labels);
        } catch { /* libellés optionnels */ }
      })
      .catch((e) => {
        if (!controller.signal.aborted && current === epoch.current) setError(e.message);
      })
      .finally(() => {
        if (current === epoch.current) setBusy("");
      });
    return () => controller.abort();
  }, [accountId, folder, labelFilter, query, refresh]);

  const openMessage = useCallback(
    async (message: InboxMessage) => {
      const current = ++epoch.current;
      setBusy("read");
      setError("");
      setNotice("");
      setSelected(null);
      setReview(null);
      setComposing(false);
      setBody("");
      setView("rich");
      try {
        const raw = await mailRequest(`messages?${new URLSearchParams({ accountId, id: message.id })}`);
        const parsed = MessageSchema.safeParse(raw);
        if (!parsed.success) throw new Error("Message illisible.");
        if (current === epoch.current) {
          setSelected(parsed.data);
          requestAnimationFrame(() => readerRef.current?.scrollTo({ top: 0 }));
        }
      } catch (e) {
        if (current === epoch.current) setError(e instanceof Error ? e.message : "Lecture impossible.");
      } finally {
        if (current === epoch.current) setBusy("");
      }
    },
    [accountId],
  );

  useEffect(() => {
    if (!voiceRequest || handled.current === voiceRequest.seq) return;
    handled.current = voiceRequest.seq;
    if (voiceRequest.action === "reply") {
      if (selected && folder !== "drafts") {
        setComposing(true);
        setTimeout(() => textRef.current?.focus(), 0);
      } else setNotice("Sélectionnez un message reçu avant de répondre. Aucun destinataire n’est choisi automatiquement.");
    } else if (voiceRequest.action === "triage") {
      setFolder("inbox");
      setNotice("Mode tri vocal : dites « archive », « corbeille », « spam », « étoile », « lu » ou « non lu » pour le message sélectionné. Rien n’est exécuté sans votre validation à l’écran.");
    } else if (voiceRequest.action === "agenda") {
      useOS.getState().openApp("calendar");
      setNotice("Agenda ouvert dans sa propre application.");
    } else {
      setFolder("inbox");
      setVoicePending(true);
    }
  }, [voiceRequest, selected, folder]);

      useEffect(() => {
    if (!voicePending || busy || !ready) return;
    setVoicePending(false);
    if (!accountsKnown) {
      setNotice("Les comptes ne sont pas accessibles. Ouvrez une session, puis actualisez.");
      return;
    }
    if (!accountId) {
      setNotice("Choisissez d'abord une boîte connectée.");
      return;
    }
    if (!messages.length) {
      setNotice("Aucun message à lire dans la boîte chargée.");
      return;
    }    const summary = messages
      .slice(0, 5)
      .map((m, i) => `${i + 1}. De ${m.from}. Objet : ${m.subject}.`)
      .join(" ");
    setNotice(summary);
    if (useOS.getState().settings.voiceEnabled && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(summary);
      utterance.lang = "fr-FR";
      window.speechSynthesis.speak(utterance);
    }
  }, [voicePending, busy, ready, accountId, messages, accountsKnown]);

  async function act(mode: "generate" | "draft" | "review" | "send" | "read" | "unread" | "archive" | "spam" | "trash" | "star" | "unstar" | "delete") {
    if (!selected || saving.current) return;
    if (mode === "generate" || mode === "draft" || mode === "review" || mode === "send") {
      await actReply(mode);
      return;
    }
    if (mode === "delete" && !window.confirm(`Supprimer définitivement « ${selected.subject} » ? Cette action est irréversible.`)) return;
    saving.current = true;
    const current = epoch.current;
    setBusy(mode);
    setError("");
    setNotice("");
    try {
      await mailRequest("messages", { accountId, id: selected.id, op: mode === "read" ? "read" : mode === "unread" ? "unread" : mode });
      if (current !== epoch.current) return;
      setMessages((list) => list.map((m) => (m.id === selected.id
        ? { ...m, unread: mode === "unread" ? true : mode === "read" ? false : m.unread, labels: mode === "archive" ? m.labels.filter((l) => l !== "INBOX") : m.labels }
        : m)));
      setNotice(mode === "delete" ? "Message supprimé définitivement." : mode === "trash" ? "Message placé dans la corbeille." : mode === "spam" ? "Message signalé comme spam." : mode === "archive" ? "Message archivé." : mode === "star" ? "Message suivi." : mode === "unstar" ? "Suivi retiré." : mode === "unread" ? "Message marqué non lu." : "Message marqué comme lu.");
      if (mode === "delete" || mode === "trash" || mode === "spam" || mode === "archive") setSelected(null);
    } catch (e) {
      if (current === epoch.current) setError(e instanceof Error ? e.message : "Action impossible.");
    } finally {
      saving.current = false;
      if (current === epoch.current) setBusy("");
    }
  }


  async function actCompose(mode: "compose-review" | "compose-send") {
    if (saving.current || !accountId) return;
    const to = composeTo.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
    const cc = composeCc.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
    if (to.length === 0) {
      setError("Ajoutez au moins un destinataire.");
      return;
    }
    saving.current = true;
    const current = epoch.current;
    setBusy(mode);
    setError("");
    setNotice("");
    try {
      const result = (await mailRequest("reply", {
        accountId, to, cc, subject: composeSubject, body: composeBody,
        mode, confirmed: mode === "compose-send", reviewToken: composeReview?.token,
      })) as { token?: string; to?: string; subject?: string; id?: string };
      if (current !== epoch.current) return;
      if (mode === "compose-review") setComposeReview({ token: result.token!, to: result.to!, subject: result.subject! });
      else {
        setComposeReview(null);
        setComposeBody("");
        setComposeOpen(false);
        setNotice("Nouveau message envoyé : Gmail a confirmé la réception.");
      }
    } catch (e) {
      if (current === epoch.current) {
        setError(e instanceof Error ? e.message : "Envoi impossible.");
        if (mode === "compose-send") setComposeReview(null);
      }
    } finally {
      saving.current = false;
      if (current === epoch.current) setBusy("");
    }
  }

  async function actReply(mode: "generate" | "draft" | "review" | "send") {
    if (!selected || saving.current) return;
    saving.current = true;
    const current = epoch.current;
    setBusy(mode);
    setError("");
    setNotice("");
    try {
      if (mode === "generate") {
        const result = (await mailRequest("reply/suggest", { accountId, messageId: selected.id, instructions })) as { body: string };
        if (current === epoch.current) {
          setBody(result.body);
          setReview(null);
          setNotice("Proposition locale : vérifiez les faits et le destinataire avant toute validation.");
        }
      } else {
        const result = (await mailRequest("reply", {
          accountId,
          messageId: selected.id,
          body,
          mode,
          confirmed: mode === "send",
          reviewToken: review?.token,
        })) as { token?: string; to?: string; subject?: string };
        if (current !== epoch.current) return;
        if (mode === "review") setReview({ token: result.token!, to: result.to!, subject: result.subject! });
        else {
          setReview(null);
          setNotice(mode === "draft" ? "Brouillon enregistré dans Gmail. Rien n’a été envoyé." : "Réponse envoyée : Gmail a confirmé la réception.");
          if (mode === "send") {
            setBody("");
            setComposing(false);
          }
        }
      }
    } catch (e) {
      if (current === epoch.current) {
        setError(e instanceof Error ? e.message : "Action impossible.");
        if (mode === "send") setReview(null);
      }
    } finally {
      saving.current = false;
      if (current === epoch.current) setBusy("");
    }
  }

  async function downloadAttachment(att: { id: string; filename: string; mime: string }) {
    if (!selected) return;
    setBusy("attachment");
    setError("");
    try {
      const raw = (await mailRequest(`messages?${new URLSearchParams({ accountId, id: selected.id, action: "attachment", attachmentId: att.id })}`)) as { attachment?: { dataB64Url: string; filename: string; mime: string } };
      if (!raw.attachment?.dataB64Url) throw new Error("Pièce jointe vide.");
      const bin = atob(raw.attachment.dataB64Url.replace(/-/g, "+").replace(/_/g, "/"));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: raw.attachment.mime || att.mime }));
      const a = document.createElement("a");
      a.href = url;
      a.download = raw.attachment.filename || att.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setNotice(`Pièce jointe « ${att.filename} » téléchargée.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Téléchargement impossible.");
    } finally {
      setBusy("");
    }
  }

  const activeAccount = accounts.find((a) => a.id === accountId) ?? null;

  return (
    <div data-testid="mail-app" className="relative flex h-full min-h-0 flex-col overflow-hidden bg-[#05060a] text-text0">
      <style>{`
        @keyframes mailFadeUp { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes mailShimmer { 0% { background-position: -400px 0; } 100% { background-position: 400px 0; } }
        @keyframes mailPulse { 0%,100% { box-shadow: 0 0 0 0 rgba(56,189,248,.55);} 50% { box-shadow: 0 0 0 6px rgba(56,189,248,0);} }
        .mail-anim { animation: mailFadeUp .45s cubic-bezier(.22,.8,.3,1) both; }
        .mail-skeleton { background: linear-gradient(90deg, rgba(255,255,255,.05) 25%, rgba(255,255,255,.11) 37%, rgba(255,255,255,.05) 63%); background-size: 800px 100%; animation: mailShimmer 1.4s infinite linear; }
        .mail-render { color: #dbe2f1; font-size: 14px; line-height: 1.75; word-break: break-word; }
        .mail-render p, .mail-render div { margin: 0 0 .8em; }
        .mail-render h1 { font-size: 22px; font-weight: 700; margin: .4em 0 .5em; color: #fff; }
        .mail-render h2 { font-size: 18px; font-weight: 700; margin: .6em 0 .4em; color: #fff; }
        .mail-render h3, .mail-render h4 { font-size: 15px; font-weight: 700; margin: .6em 0 .35em; color: #fff; }
        .mail-render a { color: #7dd3fc; text-decoration: underline; text-underline-offset: 3px; }
        .mail-render b, .mail-render strong { color: #fff; }
        .mail-render ul, .mail-render ol { margin: 0 0 .9em 1.3em; }
        .mail-render li { margin: .25em 0; }
        .mail-render blockquote { border-left: 3px solid rgba(124,108,255,.7); margin: .8em 0; padding: .4em .9em; color: #aeb7cf; background: rgba(124,108,255,.08); border-radius: 0 12px 12px 0; }
        .mail-render pre, .mail-render code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
        .mail-render pre { background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.1); border-radius: 12px; padding: 12px 14px; overflow-x: auto; font-size: 12.5px; }
        .mail-render code { background: rgba(255,255,255,.08); border-radius: 6px; padding: 1px 6px; font-size: 12.5px; }
        .mail-render table { width: 100%; border-collapse: collapse; margin: .9em 0; font-size: 13px; overflow: hidden; border-radius: 12px; }
        .mail-render th, .mail-render td { border: 1px solid rgba(255,255,255,.12); padding: 8px 10px; text-align: left; }
        .mail-render th { background: rgba(255,255,255,.07); color: #fff; }
        .mail-render hr { border: 0; border-top: 1px solid rgba(255,255,255,.12); margin: 1.2em 0; }
      `}</style>

      {/* fond cinématographique */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -top-40 left-1/4 h-96 w-[42rem] rounded-full bg-[#7c6cff]/25 blur-[110px]" />
        <div className="absolute -bottom-48 right-[-6rem] h-[26rem] w-[30rem] rounded-full bg-[#22d3ee]/20 blur-[110px]" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,255,255,0.06),transparent_55%)]" />
      </div>

      {/* barre supérieure */}
      <header className="relative z-10 flex flex-wrap items-center gap-3 border-b border-white/10 bg-white/[0.03] px-5 py-4 backdrop-blur-xl">
        <div className="flex items-center gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-[#7c6cff] to-[#22d3ee] text-lg font-bold text-white shadow-lg">✉</div>
          <div>
            <h1 className="bg-gradient-to-r from-white via-white to-[#9fd8ff] bg-clip-text text-[19px] font-bold leading-tight text-transparent">Mail cinématique</h1>
            <p className="text-[11px] text-text2">Vos boîtes Gmail · aucune réponse sans votre validation</p>
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <select
            aria-label="Compte de messagerie"
            className="max-w-64 rounded-full border border-white/10 bg-black/40 px-3 py-2 text-[12px] backdrop-blur"
            value={accountId}
            disabled={!!busy}
            onChange={(e) => {
              ++epoch.current;
              setAccountId(e.target.value);
            }}
          >
            <option value="">Choisir un compte</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id} disabled={a.state !== "connected"}>
                {(a.label || a.email).slice(0, 40)}
                {a.state !== "connected" ? " — à reconnecter" : ""}
              </option>
            ))}
          </select>
          <button className={ghostBtn} disabled={!!busy} onClick={() => setRefresh((n) => n + 1)}>
            {busy === "list" ? "Lecture…" : "↻ Actualiser"}
          </button>
          <button className={primaryBtn} disabled={!accountId || !!busy} onClick={() => { setComposeReview(null); setComposeOpen(true); }}>
            ✎ Nouveau message
          </button>
          <button className={ghostBtn} onClick={() => useOS.getState().openApp("calendar")}>Ouvrir l’Agenda</button>
          <button className={ghostBtn} onClick={configure}>Gérer les comptes</button>
        </div>
      </header>

      {/* Courrier uniquement : l'agenda vit dans sa propre application */}
      <div className="relative z-10 flex flex-wrap items-center gap-2 px-5 pt-3">
        <div className="flex rounded-full border border-white/10 bg-black/40 p-1 backdrop-blur" role="tablist" aria-label="Courrier">
          {(["inbox", "drafts"] as const).map((f) => (
            <button
              key={f}
              aria-pressed={folder === f}
              disabled={!!busy}
              onClick={() => setFolder(f)}
              className={`rounded-full px-4 py-1.5 text-[12px] transition ${
                folder === f ? "bg-gradient-to-r from-[#7c6cff] to-[#22d3ee] font-semibold text-white shadow" : "text-text2 hover:text-text0"
              }`}
            >
              {f === "inbox" ? "Réception" : "Brouillons Gmail"}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(String(new FormData(e.currentTarget).get("search") ?? ""));
          }}
          className="flex min-w-52 flex-1 items-center gap-2 rounded-full border border-white/10 bg-black/40 px-3 py-1.5 backdrop-blur"
        >
          <span aria-hidden>⌕</span>
          <input
            name="search"
            aria-label="Rechercher dans les mails"
            placeholder="Rechercher un expéditeur, un objet…"
            className="w-full bg-transparent text-[12px] outline-none placeholder:text-text3"
          />
          <button className="rounded-full bg-white/10 px-3 py-1 text-[11px] hover:bg-white/20" disabled={!!busy}>Chercher</button>
        </form>
      </div>

      {error && <div role="alert" className="relative z-10 mx-5 mt-3 rounded-2xl border border-rose-400/40 bg-rose-500/10 p-3 text-[12px] text-rose-200">{error}</div>}
      {notice && <div role="status" className="relative z-10 mx-5 mt-3 rounded-2xl border border-white/10 bg-white/[0.05] p-3 text-[12px] text-text1 backdrop-blur">{notice}</div>}

      {composeOpen && (
        <div className="relative z-10 mx-5 mt-3 rounded-3xl border border-[#7c6cff]/50 bg-gradient-to-b from-[#7c6cff]/15 to-white/[0.02] p-5 backdrop-blur-xl" role="dialog" aria-label="Nouveau message">
          <h2 className="text-[16px] font-bold">Nouveau message</h2>
          <p className="mt-1 text-[12px] text-text2">Écriture réelle : revue puis validation explicite avant tout envoi.</p>
          <div className="mt-3 grid gap-2">
            <input aria-label="Destinataires" value={composeTo} onChange={(e) => { setComposeTo(e.target.value); setComposeReview(null); }} placeholder="À : marie@exemple.fr, paul@exemple.fr (séparés par des virgules)" className="w-full rounded-xl border border-white/10 bg-black/40 p-2.5 text-[12px] outline-none placeholder:text-text3 focus:border-[#7c6cff]/60" />
            <input aria-label="Copie Cc" value={composeCc} onChange={(e) => { setComposeCc(e.target.value); setComposeReview(null); }} placeholder="Cc (facultatif)" className="w-full rounded-xl border border-white/10 bg-black/40 p-2.5 text-[12px] outline-none placeholder:text-text3 focus:border-[#7c6cff]/60" />
            <input aria-label="Objet du nouveau message" value={composeSubject} onChange={(e) => { setComposeSubject(e.target.value); setComposeReview(null); }} placeholder="Objet" className="w-full rounded-xl border border-white/10 bg-black/40 p-2.5 text-[12px] outline-none placeholder:text-text3 focus:border-[#7c6cff]/60" />
            <textarea aria-label="Corps du nouveau message" value={composeBody} onChange={(e) => { setComposeBody(e.target.value); setComposeReview(null); }} rows={6} placeholder="Écrivez votre message…" className="w-full rounded-xl border border-white/10 bg-black/40 p-3 text-[13px] outline-none placeholder:text-text3 focus:border-[#7c6cff]/60" />
            <div className="flex flex-wrap gap-2">
              <button className={primaryBtn} disabled={!!busy || !composeTo.trim() || !composeSubject.trim() || !composeBody.trim()} onClick={() => void actCompose("compose-review")}>Relire avant envoi</button>
              <button className={ghostBtn} onClick={() => { setComposeOpen(false); setComposeReview(null); }}>Fermer</button>
            </div>
            {composeReview && (
              <div role="region" aria-label="Validation du nouvel envoi" className="space-y-3 rounded-2xl border border-amber-300/50 bg-amber-400/10 p-4">
                <h3 className="font-semibold text-amber-100">Valider cet envoi</h3>
                <p className="break-words text-[12px] text-amber-100/90">Destinataires : {composeReview.to}<br />Objet : {composeReview.subject}</p>
                <pre className="whitespace-pre-wrap break-words rounded-xl bg-black/40 p-3 font-sans text-[12px] text-text0">{composeBody}</pre>
                <div className="flex gap-2">
                  <button className={primaryBtn} disabled={!!busy} onClick={() => void actCompose("compose-send")}>Valider et envoyer ce message</button>
                  <button className={ghostBtn} onClick={() => setComposeReview(null)}>Annuler</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="relative z-10 min-h-0 flex-1 px-5 py-4">
        {!ready ? (
          <div className="grid h-full grid-cols-[360px_1fr] gap-4" aria-label="Chargement">
            <div className="space-y-2">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="mail-skeleton h-20 rounded-2xl" />)}</div>
            <div className="mail-skeleton h-full rounded-3xl" />
          </div>
        ) : !accountsKnown ? (
          <div className="grid h-full place-content-center gap-3 text-center">
            <h2 className="text-xl font-bold">Comptes non accessibles</h2>
            <p className="mx-auto max-w-md text-sm text-text2">La lecture a été refusée ou a échoué. La présence de comptes ne peut pas être vérifiée. Ouvrez une session, puis actualisez.</p>
            <p className="mx-auto max-w-md text-[12px] text-text2">Session requise : avatar en haut à droite → <strong>jeremy.ferrierpro@gmail.com</strong> + mot de passe Kelyos (le démo n&apos;a pas <code>mail:write</code>), puis Réglages → Messagerie → « Connecter ce compte ».</p>
          </div>
        ) : !accountId ? (
          <div className="grid h-full place-content-center gap-3 text-center">
            <h2 className="text-xl font-bold">{accounts.length ? "Aucune boîte utilisable" : "Connectez votre première boîte Gmail"}</h2>
            <p className="mx-auto max-w-md text-sm text-text2">L’autorisation se donne chez Google. Les messages apparaîtront ici après votre consentement.</p>
            <div><button className={primaryBtn} onClick={configure}>Ouvrir Réglages → Messagerie</button></div>
          </div>
        ) : (
          <div className="grid h-full min-h-0 grid-cols-[minmax(300px,370px)_1fr] gap-4 overflow-hidden">
            {/* liste */}
            <aside aria-label="Liste des messages" className="flex min-h-0 flex-col overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03] backdrop-blur-xl">
              <p className="border-b border-white/10 px-4 py-3 text-[11px] uppercase tracking-widest text-text3">
                {busy === "list" ? "Lecture de Gmail…" : `${messages.length} messages · 25 maximum`}
              </p>
              <div className="min-h-0 flex-1 overflow-y-auto p-2">
                {busy === "list" && <div className="space-y-2 p-1">{[0, 1, 2].map((i) => <div key={i} className="mail-skeleton h-20 rounded-2xl" />)}</div>}
                {!busy && !messages.length && <p className="p-4 text-sm text-text2">Aucun message dans cette vue.</p>}
                {messages.map((m) => {
                  const active = selected?.id === m.id;
                  return (
                    <button
                      disabled={!!busy}
                      key={m.id}
                      onClick={() => void openMessage(m)}
                      className={`mail-anim group mb-2 flex w-full gap-3 rounded-2xl border p-3 text-left transition duration-200 hover:-translate-y-0.5 hover:bg-white/[0.07] ${
                        active ? "border-[#7c6cff]/60 bg-gradient-to-r from-[#7c6cff]/20 to-[#22d3ee]/10 shadow-[0_12px_30px_-12px_rgba(124,108,255,0.6)]" : "border-transparent bg-white/[0.02]"
                      }`}
                    >
                      <span
                        aria-hidden
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[13px] font-bold text-white"
                        style={{ background: `linear-gradient(135deg, hsl(${hueOf(m.from)} 70% 50%), hsl(${(hueOf(m.from) + 50) % 360} 70% 42%))` }}
                      >
                        {initialsOf(m.from)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-[12px] text-text2">{m.from}</span>
                          {m.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-sky-400" style={{ animation: "mailPulse 2s infinite" }} />}
                          <span className="ml-auto shrink-0 text-[10px] text-text3">{shortDate(m.date)}</span>
                        </span>
                        <span className={`mt-0.5 block truncate text-[13px] ${m.unread ? "font-bold text-white" : "text-text1"}`}>{m.subject}</span>
                        <span className="mt-0.5 line-clamp-2 block text-[11.5px] leading-snug text-text2">{m.snippet}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* lecture */}
            <main aria-label="Lecture du message" className="min-h-0 overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-b from-white/[0.06] to-white/[0.02] backdrop-blur-xl">
              <div ref={readerRef} className="h-full overflow-y-auto p-6">
                {busy === "read" ? (
                  <div className="space-y-3"><div className="mail-skeleton h-8 w-2/3 rounded-xl" /><div className="mail-skeleton h-4 w-1/3 rounded-lg" /><div className="mail-skeleton h-64 rounded-2xl" /></div>
                ) : !selected ? (
                  <div className="grid h-full place-content-center text-center text-sm text-text2">
                    <div className="mail-anim">
                      <div className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-3xl bg-gradient-to-br from-[#7c6cff]/40 to-[#22d3ee]/30 text-3xl">✉</div>
                      <p className="text-[15px] font-semibold text-text0">Sélectionnez un message pour le lire</p>
                      <p className="mt-1">Écrire : « Nouveau message » en haut. Commandes vocales : « lis mes mails », « réponds », « trie mes mails ».</p>
                    </div>
                  </div>
                ) : (
                  <article key={selected.id} className="mail-anim">
                    <div className="flex flex-wrap items-start gap-3">
                      <span aria-hidden className="grid h-12 w-12 place-items-center rounded-2xl text-[15px] font-bold text-white" style={{ background: `linear-gradient(135deg, hsl(${hueOf(selected.from)} 70% 50%), hsl(${(hueOf(selected.from) + 50) % 360} 70% 42%))` }}>
                        {initialsOf(selected.from)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <h2 className="break-words text-[20px] font-bold leading-snug">{selected.subject}</h2>
                        <p className="mt-1 break-words text-[12px] text-text2">De : {selected.from} · À : {selected.to}</p>
                        {selected.date && <p className="mt-0.5 text-[11px] text-text3">{longDate(selected.date)}</p>}
                      </div>
                      {selected.html && (
                        <div className="flex rounded-full border border-white/10 bg-black/40 p-1 text-[11px]">
                          {(["rich", "text"] as const).map((v) => (
                            <button key={v} onClick={() => setView(v)} aria-pressed={view === v} className={`rounded-full px-3 py-1 ${view === v ? "bg-white/15 font-semibold text-white" : "text-text2"}`}>
                              {v === "rich" ? "Aperçu" : "Texte"}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="mt-5 rounded-2xl border border-white/10 bg-black/30 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                      {view === "rich" && selected.html ? (
                        <div className="mail-render" dangerouslySetInnerHTML={{ __html: selected.html }} />
                      ) : (
                        <pre className="whitespace-pre-wrap break-words font-sans text-[13.5px] leading-relaxed text-text1">{selected.body || selected.snippet || "(corps vide)"}</pre>
                      )}
                      {view === "text" && selected.html && <p className="mt-3 text-[11px] text-text3">Version texte : la mise en forme d’origine est masquée.</p>}
                    </div>

                    {selected.attachments?.length ? (
                      <div className="mt-4 rounded-2xl border border-white/10 bg-black/30 p-4">
                        <p className="mb-2 text-[11px] uppercase tracking-widest text-text3">Pièces jointes ({selected.attachments.length})</p>
                        <div className="flex flex-wrap gap-2">
                          {selected.attachments.map((a) => (
                            <button key={a.id} onClick={() => void downloadAttachment(a)} disabled={busy === "attachment"} className={ghostBtn} title={`${a.mime} · ${Math.round(a.size / 1024)} Ko`}>
                              ⤓ {a.filename} · {Math.round(a.size / 1024)} Ko
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {folder !== "drafts" && selected && (
                      <div className="mt-4 flex flex-wrap gap-2" role="toolbar" aria-label="Trier ce message">
                        <button className={ghostBtn} disabled={!!busy} onClick={() => void act(selected.unread ? "read" : "unread")}>{selected.unread ? "Marquer lu" : "Marquer non lu"}</button>
                        <button className={ghostBtn} disabled={!!busy} onClick={() => void act("archive")}>Archiver</button>
                        <button className={ghostBtn} disabled={!!busy} onClick={() => void act("spam")}>Spam</button>
                        <button className={ghostBtn} disabled={!!busy} onClick={() => void act("star")}>★ Suivre</button>
                        <button className={ghostBtn} disabled={!!busy} onClick={() => void act("unstar")}>☆ Retirer suivi</button>
                        <button className={ghostBtn} disabled={!!busy} onClick={() => void act("trash")}>Corbeille</button>
                        <button className={ghostBtn} disabled={!!busy} onClick={() => void act("delete")}>Supprimer définitivement</button>
                      </div>
                    )}

                    {folder !== "drafts" && !composing && (
                      <div className="mt-4"><button className={primaryBtn} onClick={() => { setComposing(true); setTimeout(() => textRef.current?.focus(), 0); }}>Répondre</button></div>
                    )}
                    {folder === "drafts" && <p className="mt-4 text-[12px] text-text3">Brouillon conservé chez Gmail. Pour le modifier ou l’envoyer, ouvrez Gmail.</p>}

                    {composing && (
                      <section aria-label="Réponse" className="mt-5 space-y-3 rounded-2xl border border-[#7c6cff]/40 bg-gradient-to-b from-[#7c6cff]/10 to-transparent p-4">
                        <p className="text-[12px] text-text2">Réponse à {selected.from} · Re : {selected.subject}</p>
                        <input
                          aria-label="Consignes de rédaction locale"
                          value={instructions}
                          onChange={(e) => setInstructions(e.target.value)}
                          maxLength={2000}
                          placeholder="Consignes pour Ollama (facultatif)"
                          className="w-full rounded-xl border border-white/10 bg-black/40 p-2.5 text-[12px] outline-none placeholder:text-text3 focus:border-[#7c6cff]/60"
                        />
                        <button className={ghostBtn} disabled={!!busy} onClick={() => void act("generate")}>
                          {busy === "generate" ? "Rédaction locale…" : "✨ Proposer une réponse avec Ollama"}
                        </button>
                        <textarea
                          ref={textRef}
                          aria-label="Texte de la réponse"
                          value={body}
                          onChange={(e) => { setBody(e.target.value); setReview(null); }}
                          disabled={!!busy}
                          maxLength={20000}
                          rows={8}
                          className="w-full rounded-xl border border-white/10 bg-black/40 p-3 text-[13px] outline-none placeholder:text-text3 focus:border-[#7c6cff]/60"
                          placeholder="Rédigez votre réponse…"
                        />
                        <div className="flex flex-wrap gap-2">
                          <button className={ghostBtn} disabled={!!busy || !body.trim()} onClick={() => void act("draft")}>Enregistrer le brouillon Gmail</button>
                          <button className={primaryBtn} disabled={!!busy || !body.trim()} onClick={() => void act("review")}>Relire avant envoi</button>
                        </div>
                        {review && (
                          <div role="region" aria-label="Validation de l’envoi" className="space-y-3 rounded-2xl border border-amber-300/50 bg-amber-400/10 p-4">
                            <h3 className="font-semibold text-amber-100">Valider cet envoi</h3>
                            <p className="break-words text-[12px] text-amber-100/90">Destinataire : {review.to}<br />Objet : {review.subject}</p>
                            <pre className="whitespace-pre-wrap break-words rounded-xl bg-black/40 p-3 font-sans text-[12px] text-text0">{body}</pre>
                            <p className="text-[11px] text-text2">Cette validation concerne ce texte uniquement. Un envoi incertain ne sera jamais relancé automatiquement.</p>
                            <div className="flex gap-2">
                              <button className={primaryBtn} disabled={!!busy} onClick={() => void act("send")}>Valider et envoyer cette réponse</button>
                              <button className={ghostBtn} onClick={() => setReview(null)}>Annuler</button>
                            </div>
                          </div>
                        )}
                      </section>
                    )}
                  </article>
                )}
              </div>
            </main>
          </div>
        )}
      </div>
    </div>
  );
}

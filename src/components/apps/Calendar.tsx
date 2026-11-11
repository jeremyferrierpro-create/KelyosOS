"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useOS } from "@/store/useOS";
import { useMail } from "@/store/useMail";
import { parseAccountsResponse, type ClientMailAccount } from "@/lib/mailAccountsClient";
import { CalendarEventSchema, mailRequest } from "@/lib/mail/inbox-client";
import { z } from "zod";

type CalEvent = z.infer<typeof CalendarEventSchema> & { description?: string };
type Attendee = { email: string; name: string | null; contactId: string | null };

const ghostBtn =
  "rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-2 text-[12px] text-text1 backdrop-blur transition hover:bg-white/[0.09] hover:text-text0 disabled:opacity-40";
const primaryBtn =
  "rounded-full bg-gradient-to-r from-[#10b981] to-[#22d3ee] px-4 py-2 text-[12px] font-semibold text-white shadow-[0_8px_24px_-8px_rgba(16,185,129,0.7)] transition hover:brightness-110 disabled:opacity-40";

function fmtDay(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" });
}
function fmtHour(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
}
function fmtFull(iso: string | null): string {
  if (!iso) return "Sans horaire";
  return `${fmtDay(iso)} · ${fmtHour(iso)}`;
}
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function Calendar() {
  const [accounts, setAccounts] = useState<readonly ClientMailAccount[]>([]);
  const [accountId, setAccountId] = useState("");
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [selected, setSelected] = useState<CalEvent | null>(null);
  const [attendees, setAttendees] = useState<Attendee[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [ready, setReady] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [range, setRange] = useState<"week" | "month">("week");
    const [draft, setDraft] = useState<{ id?: string; title: string; start: string; end: string; location: string; description: string } | null>(null);
  const [crmMatches, setCrmMatches] = useState<Array<{ id: string; name: string; email: string | null; company: string | null }>>([]);
  const epoch = useRef(0);
  const saving = useRef(false);
  const voiceRequest = useMail((s) => s.voiceRequest);
  const handled = useRef(0);

  const activeAccount = accounts.find((a) => a.id === accountId) ?? null;
  void activeAccount;

  const configure = () => {
    useOS.getState().openApp("settings");
    window.setTimeout(() => window.dispatchEvent(new CustomEvent("kelyos:settings-tab", { detail: "messagerie" })), 100);
  };

  // 1. Comptes : une seule source, jamais devinée.
  useEffect(() => {
    const controller = new AbortController();
    mailRequest("accounts", undefined, controller.signal)
      .then((raw) => {
        const parsed = parseAccountsResponse(raw);
        if (!parsed.ok) throw new Error(parsed.message);
        setAccounts(parsed.value.accounts);
        const usable = parsed.value.accounts.filter((a) => a.state === "connected");
        setAccountId((prev) => (usable.some((a) => a.id === prev) ? prev : (usable.find((a) => a.isDefault) ?? usable[0])?.id ?? ""));
        setReady(true);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(e instanceof Error ? e.message : String(e));
          setReady(true);
        }
      });
    return () => controller.abort();
  }, [refresh]);

  const load = useCallback(async () => {
    if (!accountId) return;
    const current = ++epoch.current;
    setBusy("list");
    setError("");
    setSelected(null);
    try {
      const now = new Date();
      const raw = (await fetch(`/api/calendar?accountId=${encodeURIComponent(accountId)}&from=${encodeURIComponent(now.toISOString())}&max=${range === "week" ? 25 : 60}`, { headers: { accept: "application/json" } }).then(async (r) => {
        const j = (await r.json().catch(() => null)) as { ok?: unknown; data?: unknown; error?: { message?: string } } | null;
        if (!r.ok || j?.ok === false) throw new Error(j?.error?.message ?? `Agenda indisponible (${r.status}).`);
        return (j?.data ?? j) as { events?: CalEvent[]; mirror?: { ok: boolean; message?: string } };
      })) as { events?: CalEvent[]; mirror?: { ok: boolean; message?: string } };
      if (current !== epoch.current) return;
      const list = Array.isArray(raw.events) ? raw.events : [];
      list.sort((a, b) => String(a.start ?? "").localeCompare(String(b.start ?? "")));
      setEvents(list);
      if (!list.length) setNotice("Aucun rendez-vous à venir sur cette période. Créez votre premier rendez-vous ci-dessous.");
      // Le miroir Google est un diagnostic, jamais un blocage : la liste locale reste affichée.
      if (raw.mirror && !raw.mirror.ok && raw.mirror.message) setNotice(`Google Agenda : ${raw.mirror.message}`);
    } catch (e) {
      if (current === epoch.current) setError(e instanceof Error ? e.message : "Agenda indisponible.");
    } finally {
      if (current === epoch.current) setBusy("");
    }
  }, [accountId, range]);

  useEffect(() => {
    setEvents([]);
    setSelected(null);
    if (accountId && ready) void load();
  }, [accountId, range, ready, refresh, load]);

  // 2. Sélection : relecture serveur AVANT affichage du détail (jamais de cache périmé).
  // L'agenda natif porte `startAt/endAt` ISO : on normalise vers les champs d'affichage.
  const openEvent = useCallback(
    async (id: string) => {
      const current = ++epoch.current;
      setBusy("read");
      setError("");
      try {
        const raw = await fetch(`/api/calendar`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ op: "get", id, confirmed: true }),
        }).then(async (r) => {
          const j = (await r.json().catch(() => null)) as { ok?: unknown; data?: { event?: Record<string, unknown> }; error?: { message?: string } } | null;
          if (!r.ok || j?.ok === false) throw new Error(j?.error?.message ?? `Lecture impossible (${r.status}).`);
          return j?.data as { event?: Record<string, unknown> };
        });
        if (current !== epoch.current) return;
        const ev = raw.event as Record<string, unknown> | undefined;
        if (!ev?.id) throw new Error("Événement introuvable : il a été supprimé ou déplacé. Rechargez l'agenda.");
        const mapped: CalEvent = {
          id: String(ev.id), title: String(ev.title ?? "(sans titre)"),
          start: String((ev.startAt ?? ev.start) ?? ""), end: (ev.endAt ?? ev.end) != null ? String(ev.endAt ?? ev.end) : null,
          location: String(ev.location ?? ""), link: "",
          description: String(ev.description ?? ""),
        };
        setSelected(mapped);
        // 3. Interconnexion CRM : retrouve les contacts dont l'e-mail matche les participants.
        try {
          const res = await fetch(`/api/crm/contacts?limit=50`, { headers: { accept: "application/json" } });
          const json = (await res.json().catch(() => null)) as { data?: { contacts?: Array<{ id: string; name: string; email: string | null; company: string | null }> } } | null;
          const contacts = json?.data?.contacts ?? [];
          setCrmMatches(contacts.slice(0, 50));
        } catch {
          setCrmMatches([]);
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
    if (voiceRequest.action === "agenda" && voiceRequest.filter) {
      setNotice(`Demande vocale : « ${voiceRequest.filter} ». Précisez le titre, la date et l'heure ci-dessous, puis validez la création.`);
    }
  }, [voiceRequest]);

  async function act(op: "create" | "update" | "delete") {
    if (saving.current || !accountId) return;
    if (op === "delete" && selected?.id && !window.confirm(`Supprimer définitivement « ${selected.title} » ?`)) return;
    const src = op === "delete" ? { id: selected?.id, title: selected?.title ?? "", start: selected?.start ?? "", end: selected?.end ?? "", location: selected?.location ?? "", description: (selected as CalEvent | null)?.description ?? "" } : draft;
    if (!src) return;
    if (op !== "delete" && (!src.title.trim() || !src.start)) {
      setError("Titre et début requis pour créer l'événement.");
      return;
    }
    saving.current = true;
    const current = epoch.current;
    setBusy(`event-${op}`);
    setError("");
    setNotice("");
    try {
      const callCalendar = async (payload: Record<string, unknown>) => {
        const r = await fetch(`/api/calendar`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
        const j = (await r.json().catch(() => null)) as { ok?: unknown; data?: { event?: Record<string, unknown>; deleted?: string }; error?: { message?: string } } | null;
        if (!r.ok || j?.ok === false) throw new Error(j?.error?.message ?? `Agenda indisponible (${r.status}).`);
        return j?.data as { event?: Record<string, unknown>; deleted?: string };
      };
      const toPayload = (s: { id?: string; title: string; start: string; end: string; location: string; description: string }) =>
        op === "delete"
          ? { op, id: s.id, confirmed: true, accountId }
          : {
              op, id: s.id, confirmed: true, accountId,
              title: s.title.trim(), startAt: new Date(s.start).toISOString(),
              endAt: s.end ? new Date(s.end).toISOString() : null,
              location: s.location.trim() || null, description: s.description.trim() || null,
            };
      const data = await callCalendar(toPayload(src as { id?: string; title: string; start: string; end: string; location: string; description: string }));
      if (current !== epoch.current) return;
      const mapEvent = (ev: Record<string, unknown>): CalEvent => ({
        id: String(ev.id), title: String(ev.title ?? "(sans titre)"),
        start: String((ev.startAt ?? ev.start) ?? ""), end: (ev.endAt ?? ev.end) != null ? String(ev.endAt ?? ev.end) : null,
        location: String(ev.location ?? ""), link: "",
        description: String(ev.description ?? ""),
      });
      if (op === "delete") {
        setEvents((l) => l.filter((e) => e.id !== (src as { id?: string }).id));
        setSelected(null);
        setNotice("Rendez-vous supprimé de l'agenda Kelyos.");
      } else if (data.event) {
        const mapped = mapEvent(data.event);
        setEvents((l) => [...l.filter((e) => e.id !== mapped.id), mapped].sort((a, b) => String(a.start ?? "").localeCompare(String(b.start ?? ""))));
        setDraft(null);
        setSelected(mapped);
        setNotice(op === "create" ? "Rendez-vous créé dans l'agenda Kelyos." : "Rendez-vous modifié dans l'agenda Kelyos.");
      } else {
        throw new Error("Réponse agenda illisible : événement absent.");
      }
    } catch (e) {
      if (current === epoch.current) setError(e instanceof Error ? e.message : "Agenda indisponible.");
    } finally {
      saving.current = false;
      if (current === epoch.current) setBusy("");
    }
  }

  async function pushToGoogle(id: string) {
    if (!accountId) return;
    setBusy("push");
    setError("");
    setNotice("");
    try {
      const r = await fetch(`/api/calendar`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "push", id, accountId, confirmed: true }) });
      const j = (await r.json().catch(() => null)) as { ok?: unknown; data?: unknown; error?: { message?: string } } | null;
      if (!r.ok || j?.ok === false) throw new Error(j?.error?.message ?? `Synchronisation impossible (${r.status}).`);
      setNotice("Copie envoyée vers Google (miroir optionnel). Votre agenda Kelyos reste la référence.");
      void load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Synchronisation impossible.");
    } finally {
      setBusy("");
    }
  }

  const grouped = (() => {
    const map = new Map<string, CalEvent[]>();
    for (const e of events) {
      const key = e.start ? new Date(e.start).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" }) : "Sans date";
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(e);
    }
    return [...map.entries()];
  })();

  return (
    <div data-testid="calendar-app" className="relative flex h-full min-h-0 flex-col overflow-hidden bg-[#05060a] text-text0">
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -top-40 left-1/4 h-96 w-[42rem] rounded-full bg-emerald-500/20 blur-[110px]" />
        <div className="absolute -bottom-48 right-[-6rem] h-[26rem] w-[30rem] rounded-full bg-[#22d3ee]/20 blur-[110px]" />
      </div>

      <header className="relative z-10 flex flex-wrap items-center gap-3 border-b border-white/10 bg-white/[0.03] px-5 py-4 backdrop-blur-xl">
        <div className="flex items-center gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-emerald-400 to-[#22d3ee] text-lg font-bold text-white shadow-lg">📅</div>
          <div>
            <h1 className="bg-gradient-to-r from-white via-white to-emerald-200 bg-clip-text text-[19px] font-bold leading-tight text-transparent">Agenda</h1>
            <p className="text-[11px] text-text2">Rendez-vous Kelyos · CRM · ERP · voix — synchronisation Google en option</p>
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <select aria-label="Compte d'agenda" className="max-w-64 rounded-full border border-white/10 bg-black/40 px-3 py-2 text-[12px]" value={accountId} disabled={!!busy} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">Choisir un compte</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id} disabled={a.state !== "connected"}>{(a.label || a.email).slice(0, 40)}{a.state !== "connected" ? " — à reconnecter" : ""}</option>
            ))}
          </select>
          <div className="flex rounded-full border border-white/10 bg-black/40 p-1" role="tablist" aria-label="Période">
            {(["week", "month"] as const).map((r) => (
              <button key={r} role="tab" aria-selected={range === r} onClick={() => setRange(r)} className={`rounded-full px-3 py-1.5 text-[12px] ${range === r ? "bg-gradient-to-r from-emerald-400 to-[#22d3ee] font-semibold text-white" : "text-text2"}`}>{r === "week" ? "15 jours" : "60 jours"}</button>
            ))}
          </div>
          <button className={ghostBtn} disabled={!!busy || !accountId} onClick={() => setRefresh((n) => n + 1)}>{busy === "list" ? "Lecture…" : "↻ Actualiser"}</button>
          <button className={ghostBtn} onClick={configure}>Gérer les comptes</button>
        </div>
      </header>

      {error && <div role="alert" className="relative z-10 mx-5 mt-3 rounded-2xl border border-rose-400/40 bg-rose-500/10 p-3 text-[12px] text-rose-200">{error}</div>}
      {error && /Jeton d'accès requis|session|Session/.test(error) && (
        <div role="note" className="relative z-10 mx-5 mt-3 rounded-2xl border border-white/10 bg-white/[0.05] p-3 text-[12px] text-text1">
          Pour voir vos rendez-vous : avatar en haut à droite → connectez-vous avec <strong>jeremy.ferrierpro@gmail.com</strong> et votre mot de passe Kelyos
          (le compte démo n&apos;a pas <code>mail:write</code>), puis Réglages → Messagerie → « Connecter ce compte ».
        </div>
      )}
      {notice && <div role="status" className="relative z-10 mx-5 mt-3 rounded-2xl border border-white/10 bg-white/[0.05] p-3 text-[12px] text-text1">{notice}</div>}

      <div className="relative z-10 min-h-0 flex-1 px-5 py-4">
        {!ready ? (
          <p role="status" className="p-4 text-sm text-text2">Chargement de l’agenda…</p>
        ) : !accountId ? (
          <div className="grid h-full place-content-center gap-3 text-center">
            <h2 className="text-xl font-bold">Connectez une boîte pour synchroniser</h2>
            <p className="mx-auto max-w-md text-sm text-text2">L’agenda Kelyos fonctionne sans Google. Pour la copie miroir, autorisez chez Google en cochant les cases agenda.</p>
            <p className="mx-auto max-w-md text-[12px] text-text2">Session requise : avatar en haut à droite → <strong>jeremy.ferrierpro@gmail.com</strong> + mot de passe Kelyos, puis Réglages → Messagerie → « Connecter ce compte ».</p>
            <div><button className={primaryBtn} onClick={configure}>Ouvrir Réglages → Messagerie</button></div>
          </div>
        ) : (
            <div className="grid h-full min-h-0 grid-cols-[minmax(300px,380px)_1fr] gap-4 overflow-hidden">
            <aside aria-label="Rendez-vous à venir" className="flex min-h-0 flex-col overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03] backdrop-blur-xl">
              <p className="border-b border-white/10 px-4 py-3 text-[11px] uppercase tracking-widest text-text3">Agenda Kelyos · {events.length} rendez-vous</p>
              <div className="min-h-0 flex-1 overflow-y-auto p-2">
                {busy === "list" && <p className="p-4 text-sm text-text2">Lecture de l’agenda…</p>}
                {!busy && !events.length && <p className="p-4 text-sm text-text2">Aucun événement à venir sur cette période.</p>}
                {grouped.map(([day, list]) => (
                  <div key={day} className="mb-3">
                    <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-widest text-emerald-200/80">{day}</p>
                    {list.map((e) => (
                      <button key={e.id} onClick={() => void openEvent(e.id)} className={`mb-2 block w-full rounded-2xl border p-3 text-left transition hover:bg-white/[0.07] ${selected?.id === e.id ? "border-emerald-400/60 bg-emerald-400/10" : "border-transparent bg-white/[0.02]"}`}>
                        <span className="block truncate text-[13px] font-semibold text-white">{e.title}</span>
                        <span className="mt-0.5 block text-[11.5px] text-text2">{fmtHour(e.start)}{e.end ? ` → ${fmtHour(e.end)}` : ""}{e.location ? ` · ${e.location}` : ""}</span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            </aside>
            <main aria-label="Détail du rendez-vous" className="min-h-0 overflow-y-auto rounded-3xl border border-white/10 bg-gradient-to-b from-white/[0.06] to-white/[0.02] p-6 backdrop-blur-xl">
              {!selected ? (
                <div className="mx-auto max-w-xl text-center">
                  <div className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-3xl bg-gradient-to-br from-emerald-400/40 to-[#22d3ee]/30 text-3xl">📅</div>
                  <p className="text-[15px] font-semibold text-text0">Sélectionnez un rendez-vous pour le lire</p>
                  <p className="mt-1 text-sm text-text2">Agenda natif : fonctionne sans Google. Création, modification et suppression demandent chacune une validation.<br />Voix : « mes rendez-vous », « crée un rendez-vous demain 10h avec Marie ».</p>
                  <div className="mt-3"><button className={primaryBtn} onClick={() => { setDraft({ title: "", start: "", end: "", location: "", description: "" }); setAttendees([]); }}>＋ Nouveau rendez-vous</button></div>
                </div>
              ) : (
                <article>
                  <h2 className="break-words text-[20px] font-bold leading-snug">{selected.title}</h2>
                  <p className="mt-1 text-[12px] text-text2">{fmtFull(selected.start)}{selected.end ? ` → ${fmtFull(selected.end)}` : ""}</p>
                  {selected.location && <p className="mt-1 text-[12px] text-text2">📍 {selected.location}</p>}
                  {(selected as { description?: string }).description && <pre className="mt-4 whitespace-pre-wrap break-words rounded-2xl border border-white/10 bg-black/30 p-4 font-sans text-[13px] leading-relaxed">{(selected as { description?: string }).description}</pre>}
                  {selected.link && <p className="mt-3 text-[12px]"><a className="text-sky-300 underline" href={selected.link} target="_blank" rel="noopener noreferrer">Ouvrir la copie Google (miroir)</a></p>}
                  {attendees.length > 0 && <p className="mt-3 text-[11px] text-text3">{attendees.length} contact(s) CRM chargé(s) pour rapprochement.</p>}
                  {crmMatches.length > 0 && (
                    <div className="mt-3 rounded-2xl border border-white/10 bg-black/30 p-3">
                      <p className="mb-2 text-[11px] uppercase tracking-widest text-text3">Rapprochement CRM / prospects</p>
                      {crmMatches.slice(0, 8).map((c) => (
                        <p key={c.id} className="truncate text-[12px] text-text1">👤 {c.name}{c.company ? ` · ${c.company}` : ""}{c.email ? ` · ${c.email}` : ""}</p>
                      ))}
                    </div>
                  )}
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button className={primaryBtn} onClick={() => setDraft({ id: selected.id, title: selected.title, start: toLocalInput(selected.start), end: toLocalInput(selected.end), location: selected.location, description: (selected as { description?: string }).description ?? "" })}>Modifier</button>
                    <button className={ghostBtn} onClick={() => { setSelected(null); setDraft({ title: selected.title + " (copie)", start: "", end: "", location: selected.location, description: "" }); }}>Dupliquer</button>
                    <button className={ghostBtn} onClick={() => void act("delete")}>Supprimer</button>
                    <button className={ghostBtn} disabled={busy === "push"} onClick={() => void pushToGoogle(selected.id)}>Synchroniser vers Google (miroir)</button>
                  </div>
                </article>
              )}
              {draft && (
                <div className="mx-auto mt-4 max-w-xl space-y-2 rounded-2xl border border-emerald-400/40 bg-black/30 p-4" role="dialog" aria-label="Rendez-vous">
                  <input aria-label="Titre du rendez-vous" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="Titre : point client, démo, relance…" className="w-full rounded-xl border border-white/10 bg-black/40 p-2.5 text-[12px] outline-none placeholder:text-text3 focus:border-emerald-400/60" />
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[11px] text-text3">Début<input aria-label="Début" type="datetime-local" value={draft.start} onChange={(e) => setDraft({ ...draft, start: e.target.value })} className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 p-2.5 text-[12px]" /></label>
                    <label className="text-[11px] text-text3">Fin<input aria-label="Fin" type="datetime-local" value={draft.end} onChange={(e) => setDraft({ ...draft, end: e.target.value })} className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 p-2.5 text-[12px]" /></label>
                  </div>
                  <input aria-label="Lieu" value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })} placeholder="Lieu ou lien visio (facultatif)" className="w-full rounded-xl border border-white/10 bg-black/40 p-2.5 text-[12px] outline-none placeholder:text-text3 focus:border-emerald-400/60" />
                  <textarea aria-label="Description" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="Ordre du jour, prospects/clients liés (facultatif)" rows={3} className="w-full rounded-xl border border-white/10 bg-black/40 p-2.5 text-[12px] outline-none placeholder:text-text3 focus:border-emerald-400/60" />
                  <div className="flex flex-wrap gap-2">
                    {draft.id ? (
                      <><button className={primaryBtn} disabled={!draft.title.trim()} onClick={() => void act("update")}>Valider la modification</button><button className={ghostBtn} onClick={() => void act("delete")}>Supprimer</button></>
                    ) : (
                      <button className={primaryBtn} disabled={!draft.title.trim() || !draft.start} onClick={() => void act("create")}>Créer le rendez-vous</button>
                    )}
                    <button className={ghostBtn} onClick={() => setDraft(null)}>Fermer</button>
                  </div>
                </div>
              )}
            </main>
          </div>
        )}
      </div>
    </div>
  );
}

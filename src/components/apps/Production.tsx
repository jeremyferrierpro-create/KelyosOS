"use client";

/**
 * 042 — Production web : hub en LECTURE SEULE agrégée.
 *
 * Le hub ne possède aucune table et n'écrit jamais : il relit le deal via
 * `GET /api/production/deal?id=` (CRM, ERP, agenda natif, relances, outbox),
 * dans le tenant de la session. Chaque écriture part vers l'app de son domaine
 * (boutons d'ouverture, jamais d'écriture directe).
 * La voix prépare (« crée un rendez-vous… »), l'écran valide.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useOS } from "@/store/useOS";
import { useMail } from "@/store/useMail";

interface Block<T = unknown> {
  ok: boolean;
  code?: string;
  message?: string;
  data?: T;
}

interface DealHub {
  dealId: string;
  deal: Block;
  contact: Block;
  documents: Block;
  events: Block;
  followups: Block;
  outbox: Block;
}

function Section({ title, block, children, action }: { title: string; block: Block; children?: React.ReactNode; action?: { label: string; onClick: () => void } }) {
  return (
    <section aria-label={title} className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-[12px] font-semibold uppercase tracking-widest text-text2">{title}</h3>
        {action && block.ok ? (
          <button onClick={action.onClick} className="rounded-full border border-white/10 px-3 py-1 text-[12px] transition hover:bg-white/[0.09]">
            {action.label}
          </button>
        ) : null}
      </div>
      {!block.ok ? (
        <p role="note" className="text-[12px] text-amber-300">
          {block.message ?? "Bloc illisible."} {block.code ? `(${block.code})` : ""}
        </p>
      ) : (
        children
      )}
    </section>
  );
}

export default function Production() {
  const openApp = useOS((s) => s.openApp);
  const voiceRequest = useMail((s) => s.voiceRequest);
  const [dealId, setDealId] = useState("");
  const [hub, setHub] = useState<DealHub | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const handled = useRef(0);

  const load = useCallback(async (id: string) => {
    if (!id.trim()) {
      setError("Collez un identifiant d'affaire (uuid) pour charger le hub.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(`/api/production/deal?id=${encodeURIComponent(id.trim())}`, {
        headers: { accept: "application/json" },
      });
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean; data?: DealHub; error?: { message?: string };
      } | null;
      if (!res.ok || !body?.ok || !body.data) {
        throw new Error(body?.error?.message ?? `Hub illisible (${res.status}).`);
      }
      setHub(body.data);
      setDealId(body.data.dealId);
      setNotice("Affaire relue depuis CRM, ERP, agenda, relances et outbox — lecture seule.");
    } catch (e) {
      setHub(null);
      setError(e instanceof Error ? e.message : "Hub illisible.");
    } finally {
      setBusy(false);
    }
  }, []);

  // Voix : « ouvre la production » + filtre = charge directement si c'est un uuid,
  // sinon guide vers le collage. Aucune navigation, aucun changement de page.
  useEffect(() => {
    if (!voiceRequest || handled.current === voiceRequest.seq) return;
    handled.current = voiceRequest.seq;
    if (voiceRequest.action === "agenda") return;
    const filtre = (voiceRequest.filter ?? "").trim();
    const uuid = filtre.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0];
    if (uuid) {
      setDealId(uuid);
      void load(uuid);
    } else {
      setNotice("Demande vocale reçue : collez l'uuid du deal ci-dessous (ou dictez-le : « ouvre la production suivi de l'uuid »), je charge le hub.");
    }
  }, [voiceRequest, load]);

  const deal = (hub?.deal.data ?? null) as { title?: string; stage?: string; amountCents?: number; projectId?: string | null } | null;

  // specs/062 Phase 4 (T014) : artefacts dev de l'espace projet lié au deal —
  // lecture seule via /api/dev/* (git, environnements, diagnostic).
  const [devInfo, setDevInfo] = useState<{ git?: { ok?: boolean; branch?: string; clean?: boolean; error?: string }; envs?: { dockerAvailable?: boolean; compose?: string[] }; ops?: { files?: number } } | null>(null);
  useEffect(() => {
    const pid = deal?.projectId;
    setDevInfo(null);
    if (!pid) return;
    const q = `project=${encodeURIComponent(pid)}`;
    void Promise.all([
      fetch(`/api/dev/git/status?${q}`).then((r) => r.json()),
      fetch(`/api/dev/envs?${q}`).then((r) => r.json()),
      fetch(`/api/dev/ops?${q}`).then((r) => r.json()),
    ]).then(([g, e, o]) => setDevInfo({
      git: g?.data?.git, envs: e?.data?.envs, ops: o?.data?.ops,
    })).catch(() => setDevInfo(null));
  }, [deal?.projectId]);

  return (
    <div data-testid="production-app" className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto bg-[#05060a] p-5 text-text0">
      <header className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-orange-400 to-amber-500 text-lg font-bold text-white shadow-lg">🏭</div>
          <div>
            <h1 className="text-[19px] font-bold leading-tight">Production</h1>
            <p className="text-[11px] text-text2">Hub lecture seule — CRM · ERP · agenda · mail · relances</p>
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <input
            aria-label="Identifiant d'affaire"
            value={dealId}
            onChange={(e) => setDealId(e.target.value)}
            placeholder="uuid du deal…"
            className="w-64 rounded-full border border-white/10 bg-black/40 px-3 py-2 font-mono text-[12px] outline-none placeholder:text-text3 focus:border-orange-400/60"
          />
          <button
            onClick={() => void load(dealId)}
            disabled={busy}
            className="rounded-full bg-gradient-to-r from-orange-400 to-amber-500 px-4 py-2 text-[12px] font-semibold text-white disabled:opacity-40"
          >
            {busy ? "Lecture…" : "Charger le hub"}
          </button>
        </div>
      </header>

      {error && <div role="alert" className="rounded-2xl border border-rose-400/40 bg-rose-500/10 p-3 text-[12px] text-rose-200">{error}</div>}
      {notice && <div role="status" className="rounded-2xl border border-white/10 bg-white/[0.05] p-3 text-[12px] text-text1">{notice}</div>}

      {!hub ? (
        <div className="grid flex-1 place-content-center gap-3 text-center">
          <p className="text-[15px] font-semibold">Aucune affaire chargée</p>
          <p className="mx-auto max-w-md text-sm text-text2">
            Collez l’uuid d’un deal (visible dans le CRM). Le hub le relit avec ses devis,
            rendez-vous, relances et file d’envoi — sans jamais écrire directement.
          </p>
          <p className="mx-auto max-w-md text-[12px] text-text2">
            Voix : « ouvre la production » prépare, vous collez l’uuid, je charge.
          </p>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          <Section title="Affaire (CRM)" block={hub.deal} action={{ label: "Ouvrir le CRM", onClick: () => openApp("crm") }}>
            <p className="text-[14px] font-semibold">{deal?.title ?? "(sans titre)"}</p>
            <p className="text-[12px] text-text2">Étape : {deal?.stage ?? "?"} · Montant : {((deal?.amountCents ?? 0) / 100).toFixed(2)} €</p>
          </Section>
          <Section title="Contact" block={hub.contact} action={{ label: "Ouvrir le CRM", onClick: () => openApp("crm") }}>
            <p className="text-[13px]">{JSON.stringify(hub.contact.data)?.slice(0, 200)}</p>
          </Section>
          <Section title="Devis & factures (ERP)" block={hub.documents} action={{ label: "Ouvrir l’ERP", onClick: () => openApp("erp") }}>
            <p className="text-[13px]">{Array.isArray((hub.documents.data as { docs?: unknown[] })?.docs) ? `${((hub.documents.data as { docs?: unknown[] }).docs ?? []).length} documents` : "Documents relus."}</p>
          </Section>
          <Section title="Rendez-vous (agenda natif)" block={hub.events} action={{ label: "Ouvrir l’Agenda", onClick: () => openApp("calendar") }}>
            <p className="text-[13px]">{Array.isArray(hub.events.data) ? `${(hub.events.data as unknown[]).length} rendez-vous liés` : "Agenda relu."}</p>
          </Section>
          <Section title="Relances (CRM)" block={hub.followups} action={{ label: "Ouvrir le CRM", onClick: () => openApp("crm") }}>
            <p className="text-[13px]">{Array.isArray(hub.followups.data) ? `${(hub.followups.data as unknown[]).length} relances` : "Relances relues."}</p>
          </Section>
          <Section title="File d'envoi (outbox gouvernée)" block={hub.outbox} action={{ label: "Ouvrir Mail", onClick: () => openApp("mail") }}>
            <p className="text-[13px]">{JSON.stringify(hub.outbox.data)?.slice(0, 200)}</p>
          </Section>
          {/* T014 : artefacts dev de l'espace projet lié — lecture seule, même kernel_project_id que la production. */}
          <Section
            title="Développement (espace projet)"
            block={deal?.projectId ? { ok: true, data: null } : { ok: false, code: "no_project", message: "Aucun espace projet lié à cette affaire." }}
            action={{ label: "Ouvrir Dev", onClick: () => openApp("dev") }}
          >
            {deal?.projectId ? (
              devInfo ? (
                <p className="text-[13px]">
                  Git : {devInfo.git?.ok ? `${devInfo.git.branch}${devInfo.git.clean ? " (propre)" : " (modifié)"}` : devInfo.git?.error ?? "?"}
                  {" · "}Environnements : {devInfo.envs?.dockerAvailable ? `docker ok, ${(devInfo.envs.compose ?? []).length} compose` : "docker absent"}
                  {" · "}{devInfo.ops?.files ?? 0} fichiers workspace
                </p>
              ) : <p className="text-[13px] text-text2">Chargement des artefacts dev…</p>
            ) : (
              <p className="text-[13px] text-text2">Liez un espace projet à l’affaire dans le CRM pour voir git, environnements et fichiers.</p>
            )}
          </Section>
        </div>
      )}
    </div>
  );
}

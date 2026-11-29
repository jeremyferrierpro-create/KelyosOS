"use client";

/**
 * Feature 059 — connecteurs d'applications (spec 059, FR-005).
 *
 * Liste le catalogue déclaré `/api/appconnectors` sous `connector:read`.
 * Honnêteté affichée : `integrated` = capacité native Kelyos (ex. Gmail via
 * Mail), `declared` = catalogue sans transport prouvé — JAMAIS « connecté ».
 * Lecture seule : aucun secret, aucune URL libre, aucun appel d'exécution.
 */
import { useEffect, useState } from "react";
import Icon from "@/components/ui/Icon";
import { IS_STATIC } from "@/lib/env";

interface AppConnector {
  id: string;
  name: string;
  group: string;
  icon: string;
  color: string;
  description: string;
  kind: string;
  auth: string;
  badge: string;
  guide?: string;
  help: string;
  state: "integrated" | "declared" | string;
}

type Status = "loading" | "ready" | "error";

const STATE_LABEL: Record<string, { text: string; cls: string }> = {
  integrated: { text: "Intégré", cls: "text-good" },
  connected: { text: "Connecté", cls: "text-good" },
  "auth-required": { text: "Auth requise", cls: "text-warn" },
  unavailable: { text: "Injoignable", cls: "text-bad" },
  declared: { text: "Déclaré", cls: "text-text3" },
};

export default function AppConnectorsSection() {
  const [items, setItems] = useState<AppConnector[]>([]);
  const [status, setStatus] = useState<Status>(IS_STATIC ? "error" : "loading");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: "", url: "", token: "" });
  const [formMsg, setFormMsg] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);

  const load = () => {
    if (IS_STATIC) return;
    void fetch("/api/appconnectors", { credentials: "same-origin" })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const body = (await r.json()) as { connectors?: AppConnector[] };
        if (Array.isArray(body.connectors)) {
          setItems(body.connectors);
          setStatus("ready");
        }
      })
      .catch(() => setStatus("error"));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitCustom = async () => {
    setFormBusy(true);
    setFormMsg(null);
    try {
      const res = await fetch("/api/appconnectors/custom", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          name: form.name,
          url: form.url,
          ...(form.token.trim() ? { token: form.token.trim() } : {}),
        }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setFormMsg(body?.error ?? `Refus ${res.status} — portée settings:write requise.`);
        return;
      }
      setForm({ name: "", url: "", token: "" });
      setShowForm(false);
      setFormMsg("Connecteur enregistré — il apparaît ci-dessous avec son état de sonde réel.");
      load();
    } catch {
      setFormMsg("Serveur injoignable — aucune écriture effectuée.");
    } finally {
      setFormBusy(false);
    }
  };

  if (status === "loading") {
    return <div className="px-1 py-2 text-[12px] text-text3">Chargement du catalogue…</div>;
  }
  if (status === "error") {
    return (
      <div className="px-1 py-2 text-[12px] text-text3">
        Catalogue indisponible — session requise (portée connector:read).
      </div>
    );
  }
  if (items.length === 0) return null;

  const groups = new Map<string, AppConnector[]>();
  for (const c of items) {
    const list = groups.get(c.group) ?? [];
    list.push(c);
    groups.set(c.group, list);
  }

  return (
    <div className="flex flex-col gap-3" data-testid="app-connectors">
      {[...groups.entries()].map(([group, list]) => (
        <div key={group}>
          <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-text3">{group}</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {list.map((c) => {
              const st = STATE_LABEL[c.state] ?? STATE_LABEL.declared;
              return (
                <div
                  key={c.id}
                  className="rounded-xl border border-line bg-white/[0.03] p-3"
                  title={c.help}
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[13px] font-bold"
                      style={{ backgroundColor: `${c.color}22`, color: c.color }}
                    >
                      {c.icon}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-text0">{c.name}</span>
                        <span className={`text-[10px] ${st.cls}`}>{st.text}</span>
                      </div>
                      <div className="truncate text-[10px] text-text3">
                        {c.kind} · {c.auth} · {c.badge}
                      </div>
                    </div>
                  </div>
                  <p className="mt-2 line-clamp-2 text-[11px] leading-snug text-text2">{c.description}</p>
                  {c.guide && (
                    <a
                      href={c.guide}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1.5 inline-flex items-center gap-1 text-[10px] text-accent hover:underline"
                    >
                      <Icon name="ExternalLink" size={11} /> Guide d&apos;installation
                    </a>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
      <div className="px-1">
        {!showForm ? (
          <button
            onClick={() => setShowForm(true)}
            className="rounded-lg border border-line px-3 py-1.5 text-[11px] text-text1 hover:bg-white/5"
            data-testid="appconnector-add-toggle"
          >
            + Ajouter un connecteur MCP personnalisé
          </button>
        ) : (
          <div className="rounded-xl border border-line bg-white/[0.03] p-3" data-testid="appconnector-add-form">
            <div className="mb-2 text-[11px] font-medium text-text1">Connecteur MCP personnalisé (https requis — http loopback toléré)</div>
            <div className="flex flex-col gap-2">
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Nom (ex. Mon serveur MCP)"
                maxLength={60}
                className="rounded-lg border border-line bg-black/30 px-2.5 py-1.5 text-[12px] text-text0 outline-none focus:border-accent"
              />
              <input
                value={form.url}
                onChange={(e) => setForm({ ...form, url: e.target.value })}
                placeholder="https://mcp.exemple.com/mcp ou http://127.0.0.1:8080/mcp"
                maxLength={500}
                className="rounded-lg border border-line bg-black/30 px-2.5 py-1.5 text-[12px] text-text0 outline-none focus:border-accent"
              />
              <input
                value={form.token}
                onChange={(e) => setForm({ ...form, token: e.target.value })}
                placeholder="Jeton (optionnel — chiffré au repos, jamais réaffiché)"
                type="password"
                maxLength={500}
                className="rounded-lg border border-line bg-black/30 px-2.5 py-1.5 text-[12px] text-text0 outline-none focus:border-accent"
              />
              <div className="flex gap-2">
                <button
                  onClick={() => void submitCustom()}
                  disabled={formBusy || !form.name.trim() || !form.url.trim()}
                  className="rounded-lg bg-accent px-3 py-1.5 text-[11px] text-white disabled:opacity-40"
                  data-testid="appconnector-add-submit"
                >
                  {formBusy ? "Enregistrement…" : "Enregistrer"}
                </button>
                <button
                  onClick={() => { setShowForm(false); setFormMsg(null); }}
                  className="rounded-lg px-3 py-1.5 text-[11px] text-text2 hover:bg-white/5"
                >
                  Annuler
                </button>
              </div>
            </div>
          </div>
        )}
        {formMsg && <div className="mt-1.5 px-1 text-[10px] text-text2" data-testid="appconnector-add-msg">{formMsg}</div>}
      </div>
      <p className="px-1 text-[10px] text-text3">
        « Déclaré » = présent au catalogue, transport MCP pas encore prouvé. « Connecté » = sonde
        JSON-RPC réellement acceptée. « Intégré » = capacité native Kelyos déjà câblée.
      </p>
    </div>
  );
}

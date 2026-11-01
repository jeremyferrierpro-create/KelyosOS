/**
 * Feature 025 (P061) — T017 : section « Connecteurs » des Réglages.
 *
 * Ce que cet écran fait, et ce qu'il ne fait PAS, écrit ici plutôt que laissé implicite :
 *   - il LIT l'état serveur (`GET /api/connectors`, portée `connector:read`) et n'en calcule
 *     JAMAIS un (`configured`/`blocked`+noms/`reserved` viennent du serveur, FR-016) ;
 *   - il n'affiche AUCUN secret : le serveur ne rend que des NOMS de clés absentes ;
 *   - un appel au montage a lieu UNIQUEMENT quand l'écran Réglages est ouvert (la section est
 *     montée par l'écran, jamais par l'OS) — aucun sondeur périodique, aucun appel en arrière-plan ;
 *   - le bouton « Éprouver » n'appelle que l'opération **la moins intrusive** déclarée pour ce
 *     connecteur (`models`/`me` — zéro prompt, zéro donnée, zéro facturation de génération) ;
 *     un connecteur sans opération d'essai non intrusive n'a pas de bouton, et c'est DIT ;
 *   - un `kind: "product"` est `reserved` : l'éprouver depuis Réglages est refusé par contrat,
 *     l'écran le dit, il ne propose pas le bouton ;
 *   - rien n'est deviné : une réponse qui ne se parse pas est annoncée « illisible », jamais
 *     transformée en succès ni en liste vide (`connectorClient` fail-fermé).
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import Icon from "@/components/ui/Icon";
import { IS_STATIC } from "@/lib/env";
import {
  parseConnectorList,
  parseConnectorResult,
  type ClientConnector,
  type ClientConnectorList,
  type ClientRunResult,
} from "@/lib/connectorClient";

/**
 * Opérations d'essai — table FERMÉE, le moins intrusif déclaré par le contrat § 3 :
 * `models` (inventaire) ou `me` (identité), aucun prompt, aucune donnée, aucun contenu généré.
 * Un connecteur absent de cette table ne peut pas être éprouvé depuis cet écran — la raison est
 * affichée, pas masquée (`search.*` exige une requête réelle ; `llm.openai`/`anthropic` en
 * essai injecteraient un prompt).
 */
const TEST_OPS: Record<string, string> = {
  "llm.gemini": "models",
  "llm.groq": "models",
  "llm.openrouter": "models",
  "llm.xai": "models",
  "design.figma": "me",
};

type SectionStatus = "loading" | "ready" | "error";

interface SectionError {
  title: string;
  detail: string;
}

function describeError(status: number): SectionError {
  if (status === 401) {
    return { title: "Session expirée", detail: "Reconnecte-toi pour lire l'inventaire des connecteurs." };
  }
  if (status === 403) {
    return {
      title: "Droit insuffisant",
      detail: "Ce compte ne porte pas la portée connector:read — l'inventaire ne lui est pas ouvert.",
    };
  }
  return { title: "Lecture impossible", detail: `Le serveur a répondu un statut ${status} — rien n'est deviné.` };
}

/** Rendu honnête d'un résultat d'épreuve — les cinq formes du client, jamais confondues. */
function runOutcomeLine(r: ClientRunResult): { tone: "good" | "warn" | "bad"; text: string } {
  switch (r.kind) {
    case "ok":
      return {
        tone: "good",
        text: `Réponse reçue et assainie — ${r.trace.durationMs} ms, ${r.trace.bytes} octets${
          r.trace.correlationId ? `, ${r.trace.correlationId}` : ""
        }.`,
      };
    case "blocked":
      return { tone: "warn", text: `Bloqué côté serveur : clé(s) ${r.missing.join(", ")} absentes. ${r.message}` };
    case "refused":
      return { tone: "bad", text: `Refus de politique${r.reason ? ` (${r.reason})` : ""} — ${r.message}` };
    case "invalid":
      return { tone: "bad", text: `Requête invalide${r.keys ? ` — champs refusés : ${r.keys.join(", ")}` : ""} — ${r.message}` };
    case "upstream_error":
      return {
        tone: "bad",
        text: `Le fournisseur n'a pas rendu de réponse exploitable (${r.code}${
          r.upstreamStatus !== undefined ? `, statut ${r.upstreamStatus}` : ""
        }) — ${r.message}`,
      };
    case "unparseable":
      return { tone: "bad", text: `Réponse illisible (${r.reason}) — aucun succès deviné.` };
  }
}

export default function ConnectorsSection() {
  const [status, setStatus] = useState<SectionStatus>("loading");
  const [error, setError] = useState<SectionError | null>(null);
  const [list, setList] = useState<ClientConnectorList | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [outcomes, setOutcomes] = useState<Record<string, ClientRunResult>>({});

  const load = useCallback(async () => {
    setStatus((s) => (s === "ready" ? "ready" : "loading"));
    setError(null);
    try {
      const res = await fetch("/api/connectors", { method: "GET", credentials: "same-origin" });
      if (!res.ok) {
        setError(describeError(res.status));
        setStatus("error");
        return;
      }
      const parsed = parseConnectorList(await res.json());
      if (parsed === null) {
        setError({ title: "Réponse illisible", detail: "Le serveur n'a pas rendu la forme du contrat — rien n'est deviné, la liste reste fermée." });
        setStatus("error");
        return;
      }
      setList(parsed);
      setStatus("ready");
    } catch {
      setError({ title: "Serveur injoignable", detail: "Aucune lecture n'a abouti — l'état des connecteurs reste inconnu, pas vide." });
      setStatus("error");
    }
  }, []);

  // Montage = écran Réglages ouvert (la section n'est montée nulle part ailleurs). Aucun timer.
  useEffect(() => {
    if (!IS_STATIC) void load();
  }, [load]);

  const test = async (c: ClientConnector) => {
    const op = TEST_OPS[c.id];
    if (op === undefined) return;
    setTesting(c.id);
    try {
      const res = await fetch("/api/connectors", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: c.id, op, params: {} }),
      });
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      setOutcomes((o) => ({ ...o, [c.id]: parseConnectorResult({ status: res.status, body }) }));
    } catch {
      setOutcomes((o) => ({
        ...o,
        [c.id]: { kind: "unparseable", reason: "réseau : aucune réponse reçue — donc aucun succès" },
      }));
    } finally {
      setTesting(null);
    }
  };

  if (IS_STATIC) {
    return (
      <div className="py-3 text-[11px] text-text3">
        Version statique (GitHub Pages) : le serveur est absent, l&apos;inventaire des connecteurs ne peut pas être lu.
      </div>
    );
  }

  if (status === "loading") {
    return (
      <div data-testid="connectors-loading" className="flex items-center gap-1.5 py-3 text-[11px] text-text3">
        <Icon name="Loader" size={13} className="animate-spin-slow" /> Lecture de l&apos;état serveur des connecteurs…
      </div>
    );
  }

  if (status === "error" && error) {
    return (
      <div data-testid="connectors-error" className="py-3">
        <div className="text-[12px] text-bad">
          {error.title} — <span className="text-text2">{error.detail}</span>
        </div>
        <button
          onClick={() => void load()}
          className="mt-2 flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-[12px] text-text1 hover:bg-white/5"
        >
          <Icon name="RotateCcw" size={12} /> Réessayer
        </button>
      </div>
    );
  }

  if (!list) return null;

  return (
    <div data-testid="connectors-section" className="divide-y divide-line">
      <div className="py-2 text-[10px] leading-relaxed text-text3">
        États calculés par le serveur, jamais par cet écran : <span className="text-good">clé présente</span>,{" "}
        <span className="text-warn">clé absente (nommée, jamais sa valeur)</span>,{" "}
        <span className="text-text2">réservé au produit</span>. Lecture seule — aucune opération d&apos;écriture n&apos;existe en v1.
      </div>
      {list.connectors.map((c) => {
        const testable = c.state === "configured" && TEST_OPS[c.id] !== undefined && c.kind === "operator";
        const outcome = outcomes[c.id];
        const outcomeLine = outcome ? runOutcomeLine(outcome) : null;
        return (
          <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] text-text0">{c.label}</div>
              <div data-testid={`connector-state-${c.id}`} className="mt-0.5 text-[11px]">
                {c.state === "configured" && <span className="text-good">Clé présente côté serveur — opérationnelle en lecture.</span>}
                {c.state === "blocked" && (
                  <span className="text-warn">
                    Clé absente : {c.missing.join(", ")} — aucune requête ne partira tant qu&apos;elle n&apos;est pas stockée ici.
                  </span>
                )}
                {c.state === "reserved" && <span className="text-text2">Capacité du produit — pas un outil d&apos;opérateur, pas éprouvable ici.</span>}
              </div>
              {c.state === "configured" && TEST_OPS[c.id] === undefined && c.kind === "operator" && (
                <div className="mt-0.5 text-[10px] text-text3">
                  Pas de bouton d&apos;épreuve : aucune opération non intrusive (sans prompt ni donnée) n&apos;est déclarée pour ce connecteur.
                </div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {testable && (
                <button
                  data-testid={`connectors-test-${c.id}`}
                  onClick={() => void test(c)}
                  disabled={testing !== null}
                  className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-[12px] text-text1 hover:bg-white/5 disabled:opacity-40"
                >
                  <Icon name={testing === c.id ? "Loader" : "Zap"} size={12} className={testing === c.id ? "animate-spin-slow" : ""} />
                  {testing === c.id ? "Épreuve…" : `Éprouver (${TEST_OPS[c.id]})`}
                </button>
              )}
            </div>
            {outcome && outcomeLine && (
              <div
                data-testid={`connectors-outcome-${c.id}`}
                className={`basis-full border-l-2 px-3 py-1.5 text-[11px] ${
                  outcomeLine.tone === "good" ? "border-good/60 bg-good/10 text-good"
                    : outcomeLine.tone === "warn" ? "border-warn/60 bg-warn/10 text-warn"
                      : "border-bad/60 bg-bad/10 text-bad"
                }`}
              >
                {outcomeLine.text}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

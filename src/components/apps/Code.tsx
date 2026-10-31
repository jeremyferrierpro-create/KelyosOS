"use client";

import { useRef, useState } from "react";
import { useKelyos, type GovernedCodeOutcome } from "@/store/useKelyos";
import { runCode, type ExecResult } from "@/lib/runtime/exec";
import MissionAudit from "@/components/apps/MissionAudit";
import DecisionExplainer from "@/components/apps/DecisionExplainer";
import Icon from "@/components/ui/Icon";

type Lang = "python" | "javascript";

const EXAMPLES: Record<Lang, string> = {
  python: `# Real Python, running in your browser via WASM
def fib(n):
    a, b = 0, 1
    for _ in range(n):
        a, b = b, a + b
    return a

print("First 10 Fibonacci numbers:")
print([fib(i) for i in range(10)])

import statistics
data = [4, 8, 15, 16, 23, 42]
print(f"mean = {statistics.mean(data)}")
print(f"stdev = {statistics.stdev(data):.3f}")
`,
  javascript: `// Real JavaScript, sandboxed in a Web Worker
const data = [4, 8, 15, 16, 23, 42];

console.log("sum:", data.reduce((a, b) => a + b, 0));
console.log("sorted desc:", [...data].sort((a, b) => b - a));

// the returned value is printed too
return data.map((x) => x * x);
`,
};

export default function Code() {
  const [lang, setLang] = useState<Lang>("python");
  const [code, setCode] = useState(EXAMPLES.python);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<ExecResult | null>(null);
  // LOT 22 — exécution gouvernée (noyau, `code.execute`) : voix séparée, jamais
  // confondue avec la voie sandbox navigateur ci-dessus.
  const [govRunning, setGovRunning] = useState(false);
  const [govStatus, setGovStatus] = useState("");
  const [govOutcome, setGovOutcome] = useState<GovernedCodeOutcome | null>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const addNote = useKelyos((s) => s.addNote);
  const runGovernedCode = useKelyos((s) => s.runGovernedCode);

  const run = async () => {
    setRunning(true);
    setResult(null);
    setStatus("Starting…");
    const res = await runCode(lang, code, setStatus);
    setResult(res);
    setStatus("");
    setRunning(false);
  };

  // LOT 22 — Raccorde l'action « exécuter » à la VOIE GOUVERNÉE existante
  // (session démo → mission gouvernée → outil réel `code.execute` → relecture).
  // Réservé à JavaScript : l'outil serveur est JS-only. Python reste sur la voie
  // sandbox navigateur (non gouvernée) ; la voie gouvernée Python est BLOCKED.
  const runGoverned = async () => {
    if (lang !== "javascript" || govRunning) return;
    setGovRunning(true);
    setGovOutcome(null);
    setGovStatus("Session gouvernée…");
    // Le store renvoie le verdict RÉEL relu du noyau (succès / erreur runtime / refus).
    const outcome = await runGovernedCode(code);
    setGovOutcome(outcome);
    setGovStatus("");
    setGovRunning(false);
  };

  const switchLang = (l: Lang) => {
    setLang(l);
    if (code.trim() === EXAMPLES.python.trim() || code.trim() === EXAMPLES.javascript.trim() || !code.trim())
      setCode(EXAMPLES[l]);
    setResult(null);
    setGovOutcome(null);
  };

  return (
    <div className="flex h-full flex-col bg-bg1/40">
      {/* toolbar */}
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <div className="flex gap-0.5 rounded-lg bg-white/5 p-0.5">
          {(["python", "javascript"] as Lang[]).map((l) => (
            <button
              key={l}
              onClick={() => switchLang(l)}
              className={`rounded-md px-2.5 py-1 text-[12px] capitalize ${
                lang === l ? "bg-accent text-white" : "text-text2 hover:text-text0"
              }`}
            >
              {l === "javascript" ? "JavaScript" : "Python"}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <button
          onClick={() =>
            addNote(lang === "python" ? "script.py" : "script.js", code)
          }
          className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-[12px] text-text1 hover:bg-white/5"
          title="Save to Files"
        >
          <Icon name="Save" size={13} /> Save
        </button>
        {/* LOT 22 — voie gouvernée (noyau) : explicite, séparée du Run navigateur.
            Réservée JavaScript ; Python BLOCKED (aucune voie serveur → non simulé). */}
        <button
          onClick={runGoverned}
          disabled={govRunning || running || lang !== "javascript" || !code.trim()}
          data-testid="code-governed-run"
          title={
            lang === "javascript"
              ? "Exécuter via l'outil gouverné `code.execute` du noyau (session démo, scope tool:execute, résultat relu et journalisé)"
              : "Voie gouvernée non disponible pour Python (BLOCKED) — exécution navigateur uniquement"
          }
          className="flex items-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 px-3 py-1.5 text-[12px] font-medium text-text0 hover:bg-accent/20 disabled:opacity-40"
        >
          {govRunning ? (
            <Icon name="Loader" size={13} className="animate-spin-slow" />
          ) : (
            <Icon name="Workflow" size={13} />
          )}
          {govRunning ? "Noyau…" : "Run (gouverné)"}
        </button>
        <button
          onClick={run}
          disabled={running}
          title="Exécution sandbox dans le navigateur (JavaScript Web Worker / Python Pyodide) — non gouvernée"
          className="flex items-center gap-1.5 rounded-lg accent-grad px-3.5 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
        >
          {running ? (
            <Icon name="Loader" size={13} className="animate-spin-slow" />
          ) : (
            <Icon name="Play" size={13} />
          )}
          {running ? "Running" : "Run (local)"}
        </button>
      </div>

      {/* editor */}
      <div className="relative min-h-0 flex-1">
        <textarea
          ref={taRef}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Tab") {
              e.preventDefault();
              const ta = e.currentTarget;
              const s = ta.selectionStart;
              const v = ta.value;
              setCode(v.slice(0, s) + "    " + v.slice(ta.selectionEnd));
              requestAnimationFrame(() => {
                ta.selectionStart = ta.selectionEnd = s + 4;
              });
            }
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") run();
          }}
          spellCheck={false}
          className="h-full w-full resize-none bg-transparent p-4 font-mono text-[13px] leading-relaxed text-text0 outline-none scroll-thin"
          style={{ tabSize: 4 }}
        />
        <div className="pointer-events-none absolute bottom-2 right-3 text-[10px] text-text3">
          ⌘↵ to run
        </div>
      </div>

      {/* output console */}
      <div className="flex h-[40%] min-h-[120px] flex-col border-t border-line bg-black/40">
        <div className="flex items-center justify-between px-3 py-1.5">
          <span className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-text3">
            <Icon name="SquareTerminal" size={12} />
            {/* Source du résultat : jamais confondu (local navigateur vs gouverné noyau). */}
            {govOutcome || govRunning ? "Output · gouverné (noyau)" : "Output · local (navigateur)"}
          </span>
          {govOutcome && govOutcome.status === "success" && (
            <span className="flex items-center gap-1.5 text-[11px]" style={{ color: "#34d399" }} data-testid="code-governed-badge">
              <Icon name="CircleCheck" size={12} />
              exécuté (kernel) · {govOutcome.durationMs ?? "?"}ms
            </span>
          )}
          {govOutcome && govOutcome.status === "runtime-error" && (
            <span className="flex items-center gap-1.5 text-[11px]" style={{ color: "#fb7185" }} data-testid="code-governed-badge">
              <Icon name="CircleX" size={12} />
              erreur d&apos;exécution (kernel) · {govOutcome.durationMs ?? "?"}ms
            </span>
          )}
          {govOutcome && govOutcome.status === "rejected" && (
            <span className="flex items-center gap-1.5 text-[11px]" style={{ color: "#f59e0b" }} data-testid="code-governed-badge">
              <Icon name="Ban" size={12} />
              refusé ({govOutcome.code})
            </span>
          )}
          {!govOutcome && !govRunning && result && (
            <span
              className="flex items-center gap-1.5 text-[11px]"
              style={{ color: result.ok ? "#34d399" : "#fb7185" }}
            >
              <Icon name={result.ok ? "CircleCheck" : "CircleX"} size={12} />
              {result.ok ? "ran" : "error"} · {result.durationMs}ms
            </span>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 font-mono text-[12.5px] leading-relaxed scroll-thin" data-testid="code-console">
          {/* Voie gouvernée — priorité d'affichage quand elle est sollicitée. */}
          {govRunning && (
            <div className="flex items-center gap-2 text-text2" role="status" aria-live="polite">
              <Icon name="Loader" size={13} className="animate-spin-slow" />
              {govStatus || "Exécution gouvernée en cours…"}
            </div>
          )}
          {govOutcome && govOutcome.status === "success" && (
            <>
              {govOutcome.output && (
                <pre className="whitespace-pre-wrap break-words text-text1">{govOutcome.output}</pre>
              )}
              {govOutcome.returned && (
                <pre className="whitespace-pre-wrap break-words text-text0">↳ {govOutcome.returned}</pre>
              )}
              {!govOutcome.output && !govOutcome.returned && (
                <span className="text-text3">(aucune sortie)</span>
              )}
              <div className="mt-1 text-[10px] text-text3">
                Résultat réel relu du noyau · mission {govOutcome.missionId.slice(0, 8)}
                {govOutcome.correlationId ? ` · corrélation ${String(govOutcome.correlationId).slice(0, 8)}` : ""}
              </div>
            </>
          )}
          {govOutcome && govOutcome.status === "runtime-error" && (
            <>
              {govOutcome.output && (
                <pre className="whitespace-pre-wrap break-words text-text1">{govOutcome.output}</pre>
              )}
              <pre className="whitespace-pre-wrap break-words text-bad">{govOutcome.error}</pre>
              <div className="mt-1 text-[10px] text-text3">
                Le code a été exécuté côté serveur et a levé — échec réel, non simulé.
              </div>
            </>
          )}
          {govOutcome && govOutcome.status === "rejected" && (
            <div className="text-warn" role="alert" aria-live="assertive">
              Exécution gouvernée refusée — <code>{govOutcome.code}</code> : {govOutcome.message}
              {govOutcome.code === "unauthorized" && (
                <div className="mt-1 text-text3">
                  Session de démonstration absente ou expirée — aucune sortie simulée n&apos;est substituée.
                </div>
              )}
            </div>
          )}

          {/* Feature 009 (#24) — audit ordonné et VÉRIFIÉ de la mission gouvernée
              réellement créée (lecture seule, aucune mutation). Additif : rendu
              seulement si le noyau a produit une mission (missionId présent). */}
          {govOutcome && govOutcome.missionId && <MissionAudit missionId={govOutcome.missionId} />}

          {/* Feature 010 (#02) — explication factorisée de la DÉCISION d'admission de
              l'outil gouverné réellement invoqué (`code.execute`). STRICTEMENT lecture
              seule : n'exécute, n'approuve et ne mute rien. Additif, même place que #24. */}
          {govOutcome && govOutcome.missionId && (
            <DecisionExplainer tool="code.execute" missionId={govOutcome.missionId} />
          )}

          {/* Voie locale (navigateur) — inchangée, préservée. */}
          {!govRunning && !govOutcome && running && (
            <div className="flex items-center gap-2 text-text2">
              <Icon name="Loader" size={13} className="animate-spin-slow" />
              {status || "Running…"}
            </div>
          )}
          {!govRunning && !govOutcome && !running && !result && (
            <div className="text-text3">
              <span className="text-text1">Run (local)</span> exécute dans le navigateur ;{" "}
              <span className="text-text1">Run (gouverné)</span> passe par l&apos;outil{" "}
              <code>code.execute</code> du noyau
              {lang === "python" ? " (JavaScript uniquement — Python gouverné BLOCKED)" : ""}.
            </div>
          )}
          {!govRunning && !govOutcome && result && (
            <>
              {result.output && (
                <pre className="whitespace-pre-wrap break-words text-text1">{result.output}</pre>
              )}
              {result.error && (
                <pre className="whitespace-pre-wrap break-words text-bad">{result.error}</pre>
              )}
              {!result.output && !result.error && (
                <span className="text-text3">(no output)</span>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

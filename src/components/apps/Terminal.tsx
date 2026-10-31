"use client";

import { useEffect, useRef, useState } from "react";
import { useKelyos, type GovernedToolRunResult } from "@/store/useKelyos";
import { useOS } from "@/store/useOS";
import { AGENT_LIST } from "@/lib/agents";
import { APPS, type AppId } from "@/lib/apps";
import { runJs, runPython } from "@/lib/runtime/exec";
import { helpText, parseCommandLine } from "@/lib/devtools/commands";
import { notDecidableReason, type ApprovalView } from "@/lib/approvalClient";
import { readSessionState } from "@/lib/session/sessionClient";

interface Line {
  id: number;
  kind: "in" | "out" | "sys";
  text: string;
}

const BANNER = `   ▌▌ Kelyos OS — agent shell v1.0
   ▌▌ voie GOUVERNÉE par défaut : js · test · inspect · scan · analyze · write
   ▌▌ taper 'help' liste réellement ce que le shell pilote`;

let counter = 0;

export default function Terminal() {
  const [lines, setLines] = useState<Line[]>([
    { id: counter++, kind: "sys", text: BANNER },
  ]);
  const [input, setInput] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [, setHIdx] = useState(-1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const runMission = useKelyos((s) => s.runMission);
  const sendChat = useKelyos((s) => s.sendChat);
  /**
   * Feature 020 (P055) — mémoire de la session de shell : la dernière mission gouvernée
   * lue et la demande d'approbation en attente. Uniquement des identifiants RELUS du
   * serveur — le shell n'invente ni mission ni demande.
   */
  const lastMissionRef = useRef<string | null>(null);
  const pendingRef = useRef<{ missionId: string; approvalId: string } | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [lines]);

  const print = (text: string, kind: Line["kind"] = "out") =>
    setLines((l) => [...l, { id: counter++, kind, text }]);

  /** Rend le verdict INTERPRÉTÉ du persisté, puis le journal relu — jamais l'inverse. */
  const printVerdict = (res: GovernedToolRunResult) => {
    if (res.missionId) lastMissionRef.current = res.missionId;
    if (res.error) {
      // Échec de transport ou refus du gouvernail : code et message serveurs TELS QUELS.
      print(`noyau gouverné · ${res.error.code} — ${res.error.message}`, "sys");
      if (res.missionId) print(`  (mission ${res.missionId} ; aucune sortie substituée)`, "sys");
      return;
    }
    const v = res.verdict;
    if (!v) return print("aucun verdict relu du noyau — rien n'est affiché à la place.", "sys");

    const kind: Line["kind"] = v.kind === "success" ? "out" : "sys";
    print(`▸ ${v.title}`, kind);
    for (const line of v.lines) print(`  ${line}`, kind);
    for (const line of res.journal) print(line, "sys");
    if (res.pending) {
      const missionId = res.missionId ?? "";
      pendingRef.current = { missionId, approvalId: res.pending.id };
      print(`  demande ${res.pending.id} · outil ${res.pending.tool} · expire ${res.pending.expiresAt}`, "sys");
      print(`  ta décision : approve ${res.pending.id}   ·   deny ${res.pending.id}`, "sys");
      print("  après la décision, relance la commande : le runtime ne reprend jamais seul.", "sys");
    } else if (v.kind === "awaiting-decision") {
      print(`  relis les demandes : approvals ${res.missionId ?? ""}`, "sys");
    }
  };

  /** Faits de session RELUS de `GET /api/session` — plus aucune valeur codée en dur (FR-008). */
  const sessionLines = async (): Promise<string[]> => {
    const r = await readSessionState();
    if (!r.ok) {
      return [`  lecture d'état impossible : ${r.error.code} — ${r.error.message}`];
    }
    const s = r.data;
    if (!s.authenticated) {
      return [
        "  session non établie",
        `  motif (serveur) : ${s.reason}`,
        `  connexion réelle : ${s.capabilities.login.available ? "possible" : `non — ${s.capabilities.login.reason}`}`,
        `  démo bornée      : ${s.capabilities.demo.available ? "possible" : `non — ${s.capabilities.demo.reason}`}`,
        `  lu à : ${s.observedAt}`,
      ];
    }
    return [
      `  qui    : ${s.principal?.label} (${s.principal?.kind}) · mode ${s.mode}`,
      `  tenant : ${s.tenant?.slug}${s.tenant?.isDemo ? " (démonstration bornée)" : ""}`,
      `  portées décisionnées par le serveur : ${s.scopes.length ? s.scopes.join(", ") : "(aucune)"}`,
      `  expiration : ${s.expiresAt ?? "(non datée)"} · lu à ${s.observedAt}`,
      "  source : GET /api/session — identité résolue côté serveur, rien de stocké ici",
    ];
  };

  const exec = (raw: string) => {
    const cmd = raw.trim();
    print(`kelyos@os ~ % ${cmd}`, "in");
    if (!cmd) return;
    setHistory((h) => [cmd, ...h]);
    setHIdx(-1);

    // Une SEULE grammaire : celle du module pur. Ce que l'aide liste est ce qui est piloté.
    const out = parseCommandLine(cmd);
    const kelyos = useKelyos.getState();
    const os = useOS.getState();

    if (out.kind === "refusal") {
      // Refus AVANT tout appel réseau : aucune mission n'est créée pour une commande mal formée.
      print(out.message, "sys");
      if (out.usage) print(`  usage : ${out.usage}`, "sys");
      return;
    }

    if (out.kind === "tool") {
      print(
        `voie gouvernée · ${out.tool} · risque ${out.risk} · ${out.readOnly ? "lecture seule" : "ÉCRITURE À RISQUE (décision humaine requise)"}`,
        "sys",
      );
      void useKelyos
        .getState()
        .runGovernedTool({ tool: out.tool, args: out.args, label: out.label })
        .then(printVerdict);
      return;
    }

    if (out.kind === "browser") {
      // Repli navigateur ÉTITIQUÉ, explicitement opt-in (`--local`) : ni mission, ni journal.
      print("REPLI NAVIGATEUR — exécution dans l'onglet, NON gouvernée, sans mission ni journal.", "sys");
      if (!out.arg) return print(`usage : ${out.name} <code> --local`, "sys");
      const run = out.name === "py" ? runPython : runJs;
      if (out.name === "py") {
        print("AUCUN outil Python gouverné n'existe dans le registre — voici l'exécution WASM du navigateur.", "sys");
      }
      void run(out.arg).then((r) =>
        print(r.ok ? r.output || "(no output)" : `Error: ${r.error}`, r.ok ? "out" : "sys"),
      );
      return;
    }

    // Commande d'interface : rien n'est envoyé au noyau, aucune mission créée.
    const arg = out.arg;
    switch (out.name) {
      case "help":
        print(helpText());
        break;
      case "agents":
        print(
          AGENT_LIST.map((a) => `  ● ${a.name.padEnd(8)} ${a.role.padEnd(14)} ${a.blurb}`).join("\n"),
        );
        print(`  source : AGENT_LIST du dépôt (${AGENT_LIST.length} agents au roster) — un état « online » n'est pas mesuré ici.`, "sys");
        break;
      case "run":
      case "dispatch":
        if (!arg) return print("usage: run <goal>", "sys");
        print(`Dispatching team on: "${arg}"… open Agents to watch.`, "sys");
        os.openApp("agents");
        runMission(arg);
        break;
      case "ask":
        if (!arg) return print("usage: ask <message>", "sys");
        os.openApp("assistant");
        sendChat(arg);
        print("Sent to Kelyos — see the Assistant window.", "sys");
        break;
      case "missions":
        if (!kelyos.missions.length)
          return print("no missions yet — les missions GOUVERNÉNES relues du serveur sont dans le cockpit Dashboard", "sys");
        print(
          kelyos.missions
            .map((m) => `  [${m.status === "done" ? "✓" : "•"}] ${m.title} (${m.subtasks.length} steps)`)
            .join("\n"),
        );
        print("  source : store LOCAL de l'onglet — pas la base gouvernée (relire : cockpit Dashboard).", "sys");
        break;
      case "files":
      case "ls":
        if (!kelyos.files.length) return print("no artifacts yet", "sys");
        print(kelyos.files.map((f) => `  ${f.name.padEnd(20)} ${f.kind}`).join("\n"));
        print("  source : artefacts du store LOCAL (les fichiers écrits par `write` sont sur le serveur).", "sys");
        break;
      case "cat": {
        const f = kelyos.files.find((x) => x.name === arg);
        if (!f) return print(`cat: ${arg}: no such file`, "sys");
        print(f.content);
        break;
      }
      case "open": {
        const app = APPS.find((a) => a.id === arg || a.name.toLowerCase() === arg.toLowerCase());
        if (!app) return print(`open: unknown app '${arg}'`, "sys");
        os.openApp(app.id as AppId);
        print(`opening ${app.name}…`, "sys");
        break;
      }
      case "voice":
        if (arg === "on" || arg === "off") {
          os.setSettings({ voiceEnabled: arg === "on" });
          print(`voice ${arg}`, "sys");
        } else print("usage: voice on|off", "sys");
        break;
      case "clear":
        setLines([]);
        break;
      case "whoami":
        void sessionLines().then((ls) => print(ls.join("\n"), "sys"));
        break;
      case "neofetch": {
        // Faits mesurés UNIQUEMENT ; ce qui n'est pas mesuré est dit comme tel.
        const ua = typeof navigator !== "undefined" ? navigator.userAgent : "(non lu)";
        const lang = typeof navigator !== "undefined" ? navigator.language : "(non lu)";
        const view = typeof window !== "undefined" ? `${window.innerWidth}×${window.innerHeight}` : "(non lu)";
        print(
          [
            "       ◢◣        kelyos@os",
            "      ◢██◣       ---------",
            `     ◢████◣      Hôte : onglet navigateur · ${lang} · ${view}`,
            `    ◢██████◣     Agent-string : ${ua}`,
            `   ◢████████◣    Roster : ${AGENT_LIST.length} agents (AGENT_LIST — état « online » non mesuré)`,
            `   ◥████████◤    Missions : ${kelyos.missions.length} (store LOCAL de l'onglet)`,
            `    ◥██████◤     Affichage : fond ${os.settings.wallpaper} · accent ${os.settings.accent} · mouvement réduit ${os.settings.reduceMotion ? "oui" : "non"}`,
            "     ◥████◤      Cerveau : " + os.settings.brain + " (réglage de l'interface)",
            "     ◥██◤        Faits SERVEUR (plateforme, node, mémoire) : non mesurés ici — `inspect` les relit du noyau",
          ].join("\n"),
        );
        void sessionLines().then((ls) => print(["  Session (relue du serveur) :", ...ls].join("\n"), "sys"));
        break;
      }
      case "approvals": {
        const missionId = arg || lastMissionRef.current || "";
        if (!missionId) return print("aucune mission gouvernée relue dans cette session — approvals <id-mission>", "sys");
        void useKelyos.getState().listGovernedApprovals(missionId).then((r) => {
          if (r.kind === "rejected") return print(`approvals · ${r.code} — ${r.message}`, "sys");
          if (!r.approvals.length) return print(`aucune demande persistée pour la mission ${missionId}`, "sys");
          const now = new Date().toISOString();
          print(r.approvals.map((a: ApprovalView) => {
            const blocked = notDecidableReason(a, now);
            return `  ${a.id} · ${a.tool} · risque ${a.risk} · ${a.status}${blocked ? ` — ${blocked}` : " — ta décision est attendue"}`;
          }).join("\n"), "sys");
        });
        break;
      }
      case "approve":
      case "deny": {
        const target = pendingRef.current;
        if (!target) return print("aucune demande en attente dans cette session — `write` en crée une ; sinon : approvals <id-mission>", "sys");
        const approvalId = arg && arg !== target.approvalId ? arg : target.approvalId;
        if (arg && arg !== target.approvalId) {
          return print(`approve/deny portent sur la demande ${target.approvalId} de la mission ${target.missionId} — relis d'abord : approvals`, "sys");
        }
        void useKelyos
          .getState()
          .decideGovernedApproval(target.missionId, approvalId, out.name === "approve" ? "approve" : "deny")
          .then((r) => {
            if (r.kind === "rejected") return print(`décision refusée · ${r.code} — ${r.message}`, "sys");
            pendingRef.current = null;
            print(`décision « ${r.approval.status} » enregistrée sur la demande ${r.approval.id} (CAS serveur)`, "sys");
            print("  le runtime NE relance pas : relance la commande pour l'exécution réelle.", "sys");
            if (r.approval.status === "denied") print("  l'écriture à risque a été refusée : aucun octet écrit.", "sys");
          });
        break;
      }
      case "date":
        print(new Date().toString());
        break;
      case "echo":
        print(arg);
        break;
      default:
        // Une commande de la table sans traitement ici est un défaut de ce composant : refus, jamais envoi.
        print(`kelyos-sh : la commande « ${out.name} » n'est pas traitée par ce shell.`, "sys");
    }
  };

  return (
    <div
      className="flex h-full flex-col bg-black/70 font-mono"
      onClick={() => inputRef.current?.focus()}
    >
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-3 text-[12.5px] leading-relaxed scroll-thin">
        {lines.map((l) => (
          <pre
            key={l.id}
            className={`whitespace-pre-wrap break-words ${
              l.kind === "in"
                ? "text-accent2"
                : l.kind === "sys"
                  ? "text-text3"
                  : "text-text1"
            }`}
          >
            {l.text}
          </pre>
        ))}
        <div className="flex items-center gap-1.5 text-[12.5px]">
          <span className="text-good">kelyos@os</span>
          <span className="text-text3">~</span>
          <span className="text-accent">%</span>
          <input
            ref={inputRef}
            autoFocus
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                exec(input);
                setInput("");
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setHIdx((i) => {
                  const n = Math.min(history.length - 1, i + 1);
                  setInput(history[n] || "");
                  return n;
                });
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setHIdx((i) => {
                  const n = Math.max(-1, i - 1);
                  setInput(n === -1 ? "" : history[n] || "");
                  return n;
                });
              }
            }}
            className="flex-1 bg-transparent text-text0 caret-accent2 outline-none"
            spellCheck={false}
          />
        </div>
      </div>
    </div>
  );
}

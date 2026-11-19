"use client";

/**
 * KelyOS — application « Dev » (specs/062) : git, schéma SQL, fichiers,
 * environnements docker-compose, bac à sable JS, diagnostic — tout en
 * lecture bornée ; les écritures (compose up/down, sandbox) passent par
 * les routes gouvernées (#09 côté voix, scopes côté API).
 */
import { useEffect, useState } from "react";

interface Project { id: string; name: string }
interface GitInfo { ok: boolean; branch?: string; clean?: boolean; changed?: number; untracked?: number; lastCommit?: string; error?: string }
interface TableInfo { table: string; file: string; columns: number }
interface FileEntry { name: string; kind: "file" | "dir"; size?: number }
interface EnvsInfo { dockerAvailable: boolean; dockerVersion?: string; compose: string[]; containers: { name: string; status: string; image: string }[] }
interface OpsInfo { files: number; bytes: number; compose: string[]; dockerAvailable: boolean; git?: { branch?: string; clean?: boolean } }

type Tab = "git" | "sql" | "files" | "envs" | "sandbox" | "ops";
const TABS: [Tab, string][] = [["git", "Git"], ["sql", "SQL"], ["files", "Fichiers"], ["envs", "Environnements"], ["sandbox", "Bac à sable"], ["ops", "Ops"]];

async function api<T>(path: string, init?: RequestInit): Promise<{ status: number; body: { ok?: boolean; data?: T; error?: { message?: string } } }> {
  const res = await fetch(path, init);
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

export default function DevPanel() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState("");
  const [tab, setTab] = useState<Tab>("git");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [git, setGit] = useState<GitInfo | null>(null);
  const [tables, setTables] = useState<TableInfo[]>([]);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [filePath, setFilePath] = useState("");
  const [fileContent, setFileContent] = useState<string | null>(null);
  const [envs, setEnvs] = useState<EnvsInfo | null>(null);
  const [ops, setOps] = useState<OpsInfo | null>(null);
  const [code, setCode] = useState("console.log('hello kelyos')\n1 + 1");
  const [sandboxOut, setSandboxOut] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const q = projectId ? `project=${encodeURIComponent(projectId)}` : "";

  useEffect(() => {
    api<{ projects: Project[] }>("/api/projects?limit=50")
      .then((r) => {
        const list = r.body.data?.projects ?? [];
        setProjects(list);
        if (list[0] && !projectId) setProjectId(list[0].id);
      })
      .catch(() => setErr("Projets indisponibles."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!projectId) return;
    setBusy(true); setErr(null);
    const load = async () => {
      try {
        if (tab === "git") {
          const r = await api<{ git: GitInfo }>(`/api/dev/git/status?${q}`);
          if (r.body.data?.git) setGit(r.body.data.git); else setErr(r.body.error?.message ?? "Git indisponible.");
        } else if (tab === "sql") {
          const r = await api<{ schema: { tables: TableInfo[] } }>(`/api/dev/db/schema?${q}`);
          if (r.body.data?.schema) setTables(r.body.data.schema.tables); else setErr(r.body.error?.message ?? "SQL indisponible.");
        } else if (tab === "files") {
          const r = await api<{ dir: { entries: FileEntry[] } }>(`/api/dev/files?${q}&mode=list`);
          if (r.body.data?.dir) setEntries(r.body.data.dir.entries); else setErr(r.body.error?.message ?? "Fichiers indisponibles.");
        } else if (tab === "envs") {
          const r = await api<{ envs: EnvsInfo }>(`/api/dev/envs?${q}`);
          if (r.body.data?.envs) setEnvs(r.body.data.envs); else setErr(r.body.error?.message ?? "Environnements indisponibles.");
        } else if (tab === "ops") {
          const r = await api<{ ops: OpsInfo }>(`/api/dev/ops?${q}`);
          if (r.body.data?.ops) setOps(r.body.data.ops); else setErr(r.body.error?.message ?? "Ops indisponible.");
        }
      } catch { setErr("Service dev injoignable."); }
      finally { setBusy(false); }
    };
    void load();
  }, [projectId, tab, q]);

  const openFile = async (name: string) => {
    const r = await api<{ file: { content: string } }>(`/api/dev/files?${q}&path=${encodeURIComponent(name)}&mode=read`);
    if (r.body.data?.file) { setFilePath(name); setFileContent(r.body.data.file.content); }
    else setErr(r.body.error?.message ?? "Lecture impossible.");
  };

  const envAction = async (action: "up" | "down" | "restart") => {
    setActionMsg(null);
    const r = await api<{ result?: { ok: boolean; err?: string } }>(`/api/dev/envs?${q}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ project: projectId, action }),
    });
    setActionMsg(r.body.data?.result?.ok ? `compose ${action} : ok` : `compose ${action} : ${r.body.error?.message ?? r.body.data?.result?.err ?? "échec"}`);
    // recharge l'état
    const s = await api<{ envs: EnvsInfo }>(`/api/dev/envs?${q}`);
    if (s.body.data?.envs) setEnvs(s.body.data.envs);
  };

  const runSandbox = async () => {
    setSandboxOut(null);
    const r = await api<{ sandbox: { ok: boolean; output: string; result?: string; error?: string; durationMs: number } }>("/api/dev/sandbox", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, timeoutMs: 5000 }),
    });
    const s = r.body.data?.sandbox;
    setSandboxOut(s ? `${s.ok ? "OK" : "ERR"} (${s.durationMs} ms)\n${s.output}${s.result ? `\n→ ${s.result}` : ""}${s.error ? `\n${s.error}` : ""}` : (r.body.error?.message ?? "sandbox indisponible"));
  };

  return (
    <div className="flex h-full flex-col gap-2 overflow-auto p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <strong>Dev</strong>
        <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="rounded bg-white/10 px-2 py-1">
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <nav className="flex gap-1">
          {TABS.map(([id, label]) => (
            <button key={id} onClick={() => setTab(id)} className={`rounded px-2 py-1 ${tab === id ? "bg-emerald-500/30" : "bg-white/5 hover:bg-white/10"}`}>{label}</button>
          ))}
        </nav>
        {busy && <span className="text-white/50">…</span>}
      </div>
      {err && <div className="rounded bg-red-500/20 p-2 text-red-200">{err}</div>}
      {actionMsg && <div className="rounded bg-white/10 p-2">{actionMsg}</div>}

      {tab === "git" && git && (
        <section className="rounded-lg border border-white/10 p-3">
          {git.ok ? <p>Branche <b>{git.branch}</b> — {git.clean ? "dépôt propre" : `${git.changed} modifié(s), ${git.untracked} non suivi(s)`}{git.lastCommit && <span className="text-white/60"> · {git.lastCommit}</span>}</p> : <p className="text-white/60">{git.error}</p>}
        </section>
      )}
      {tab === "sql" && (
        <section className="rounded-lg border border-white/10 p-3">
          <h3 className="mb-2 font-semibold">Tables ({tables.length})</h3>
          <ul className="grid grid-cols-2 gap-1">
            {tables.map((t) => <li key={t.table} className="font-mono text-xs">{t.table} <span className="text-white/40">({t.columns} col., {t.file})</span></li>)}
          </ul>
        </section>
      )}
      {tab === "files" && (
        <section className="grid flex-1 grid-cols-2 gap-2">
          <div className="overflow-auto rounded-lg border border-white/10 p-2">
            {entries.map((e) => (
              <button key={e.name} onClick={() => e.kind === "file" && openFile(e.name)} className="block w-full truncate text-left font-mono text-xs hover:bg-white/10">
                {e.kind === "dir" ? "📁" : "📄"} {e.name}{e.size !== undefined ? ` (${Math.round(e.size / 1024)} Ko)` : ""}
              </button>
            ))}
          </div>
          <pre className="overflow-auto rounded-lg border border-white/10 p-2 font-mono text-xs">{fileContent ?? (filePath ? "…" : "Sélectionnez un fichier")}</pre>
        </section>
      )}
      {tab === "envs" && envs && (
        <section className="flex flex-col gap-2 rounded-lg border border-white/10 p-3">
          <p>Docker : {envs.dockerAvailable ? `v${envs.dockerVersion}` : "indisponible"} · compose : {envs.compose.join(", ") || "aucun"}</p>
          <div className="flex gap-2">
            {(["up", "down", "restart"] as const).map((a) => (
              <button key={a} onClick={() => void envAction(a)} disabled={!envs.compose.length} className="rounded bg-emerald-500/30 px-3 py-1 disabled:opacity-40">compose {a}</button>
            ))}
          </div>
          <ul className="text-xs">
            {envs.containers.map((c) => <li key={c.name}>{c.name} — {c.status} ({c.image})</li>)}
          </ul>
        </section>
      )}
      {tab === "sandbox" && (
        <section className="flex flex-1 flex-col gap-2">
          <textarea value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} className="h-40 rounded-lg border border-white/10 bg-black/30 p-2 font-mono text-xs" />
          <button onClick={() => void runSandbox()} className="w-fit rounded bg-emerald-500/30 px-3 py-1">Exécuter (vm isolée)</button>
          {sandboxOut && <pre className="flex-1 overflow-auto rounded-lg border border-white/10 p-2 font-mono text-xs">{sandboxOut}</pre>}
        </section>
      )}
      {tab === "ops" && ops && (
        <section className="rounded-lg border border-white/10 p-3 text-sm">
          <p>{ops.files} fichiers · {Math.round(ops.bytes / 1024)} Ko · git {ops.git?.branch ?? "?"}{ops.git?.clean ? " (propre)" : " (modifié)"}</p>
          <p className="text-white/60">compose : {ops.compose.join(", ") || "aucun"} · docker : {ops.dockerAvailable ? "disponible" : "absent"}</p>
        </section>
      )}
    </div>
  );
}

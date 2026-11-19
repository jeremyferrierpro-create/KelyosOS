"use client";

/**
 * specs/069 T034 — CodePanel : l'arbre des fichiers produits par
 * l'étape `generate`, avec aperçu et download unitaire.
 *
 * Les métadonnées viennent du détail projet (`files` sans contenu) ;
 * le contenu n'est chargé qu'à la sélection via
 * `GET …/files/<path>` — jamais pour tout l'arbre d'un coup.
 * Le badge stack affiche `project.stack` tel qu'enregistré.
 */
import { useMemo, useState } from "react";

import { atelierApi, type ProjectDetail } from "@/lib/atelier/client";
import type { FileView } from "@/lib/atelier/store";

interface TreeNode {
  name: string;
  path: string | null;
  children: TreeNode[];
  file?: FileView;
}

function buildTree(files: FileView[]): TreeNode {
  const root: TreeNode = { name: "", path: null, children: [] };
  const dirs = new Map<string, TreeNode>();
  for (const f of files) {
    const parts = f.path.split("/");
    let node = root;
    let prefix = "";
    for (let i = 0; i < parts.length - 1; i += 1) {
      prefix = prefix ? `${prefix}/${parts[i]}` : parts[i];
      let child = dirs.get(prefix);
      if (!child) {
        child = { name: parts[i], path: null, children: [] };
        dirs.set(prefix, child);
        node.children.push(child);
      }
      node = child;
    }
    node.children.push({ name: parts[parts.length - 1], path: f.path, children: [], file: f });
  }
  const sortRec = (n: TreeNode) => {
    n.children.sort((a, b) => Number(!!b.file) - Number(!!a.file) || a.name.localeCompare(b.name));
    n.children.forEach(sortRec);
  };
  sortRec(root);
  return root;
}

function TreeItem({
  node,
  depth,
  selected,
  onSelect,
}: {
  node: TreeNode;
  depth: number;
  selected: string | null;
  onSelect: (path: string) => void;
}) {
  if (node.path && node.file) {
    return (
      <button
        onClick={() => onSelect(node.path!)}
        className={`block w-full truncate rounded px-2 py-0.5 text-left font-mono text-[12px] transition ${
          selected === node.path ? "bg-orange-400/20 text-orange-200" : "text-text1 hover:bg-white/[0.06]"
        }`}
        style={{ paddingLeft: `${8 + depth * 14}px` }}
      >
        {node.name}
        <span className="ml-2 text-[10px] text-text2">{node.file.generatedBy}</span>
      </button>
    );
  }
  return (
    <div>
      <div className="px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wide text-text2" style={{ paddingLeft: `${8 + depth * 14}px` }}>
        {node.name}/
      </div>
      {node.children.map((c) => (
        <TreeItem key={c.path ?? c.name} node={c} depth={depth + 1} selected={selected} onSelect={onSelect} />
      ))}
    </div>
  );
}

export default function CodePanel({ detail, onError }: { detail: ProjectDetail; onError: (msg: string) => void }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const tree = useMemo(() => buildTree(detail.files), [detail.files]);
  const selectedFile = detail.files.find((f) => f.path === selected) ?? null;

  async function select(path: string) {
    setSelected(path);
    setContent(null);
    setLoading(true);
    try {
      const file = await atelierApi.getFile(detail.project.id, path);
      setContent(file.content);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Fichier illisible.");
    } finally {
      setLoading(false);
    }
  }

  function download() {
    if (!selectedFile || content === null) return;
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = selectedFile.path.split("/").pop() ?? "fichier";
    a.click();
    URL.revokeObjectURL(url);
  }

  if (detail.files.length === 0) {
    return (
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 text-center">
        <p className="text-[15px] font-semibold">Code généré</p>
        <p className="mx-auto mt-2 max-w-md text-[13px] text-text2">
          Aucun fichier pour l&rsquo;instant — lancez l&rsquo;étape « Générer » du pipeline
          ({detail.project.stack ? `stack ${detail.project.stack}` : ""}).
        </p>
      </section>
    );
  }

  return (
    <section data-testid="code-panel" className="grid gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4 lg:grid-cols-[280px_1fr]">
      <div>
        <div className="mb-2 flex items-center gap-2">
          <span className="rounded-full border border-white/10 px-2.5 py-0.5 text-[11px] text-text2">stack</span>
          <span className="font-mono text-[12px] text-text1">{detail.project.stack}</span>
          <span className="ml-auto text-[11px] text-text2">{detail.files.length} fichiers</span>
        </div>
        <div className="max-h-[480px] overflow-y-auto rounded-xl border border-white/10 bg-black/30 p-2">
          {tree.children.map((c) => (
            <TreeItem key={c.path ?? c.name} node={c} depth={0} selected={selected} onSelect={(p) => void select(p)} />
          ))}
        </div>
      </div>
      <div className="flex min-w-0 flex-col">
        {selectedFile ? (
          <>
            <div className="mb-2 flex items-center gap-2">
              <span className="truncate font-mono text-[12px] text-text1">{selectedFile.path}</span>
              <span className="text-[10px] text-text2">{selectedFile.size} o · {selectedFile.generatedBy}</span>
              <button
                onClick={download}
                disabled={content === null}
                className="ml-auto rounded-full border border-white/10 px-3 py-1 text-[12px] transition hover:bg-white/[0.09] disabled:opacity-30"
              >
                Télécharger
              </button>
            </div>
            <pre className="max-h-[480px] flex-1 overflow-auto rounded-xl border border-white/10 bg-black/40 p-3 font-mono text-[11px] leading-relaxed text-text1">
              {loading ? "Chargement…" : (content ?? "")}
            </pre>
          </>
        ) : (
          <p className="grid flex-1 place-content-center text-[13px] text-text2">
            Sélectionnez un fichier pour prévisualiser son contenu.
          </p>
        )}
      </div>
    </section>
  );
}

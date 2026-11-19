/**
 * specs/069 T039 — push GitHub d'un livrable Atelier via la Git Data API
 * (HTTPS + jeton), SANS dépendre de `gh` CLI ni de git local.
 *
 * Choix acté (research D-7) : l'API REST est retenue plutôt que `gh` —
 * le poste de preuve n'a pas `gh`, et l'API fonctionne partout où un
 * jeton existe. `gh` resterait un fallback humain, pas le chemin canonique.
 *
 * Séquence : GET /user (login) → repo absent ? POST /user/repos
 * (nom simple seulement) → blobs (base64) → tree → commit → ref main.
 * Le jeton vient du COFFRE (`readCredential("GITHUB_TOKEN")`), jamais
 * du client ni des logs — et n'apparaît dans aucune erreur remontée.
 */
import { KernelError } from "@/lib/kernel/errors";

const API = "https://api.github.com";

export interface GithubFile {
  path: string;
  content: string;
}

export interface PushResult {
  repo: string;
  owner: string;
  name: string;
  commitSha: string;
  htmlUrl: string;
  created: boolean;
}

function ghHeaders(token: string): Record<string, string> {
  return {
    authorization: `Bearer ${token}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "content-type": "application/json",
    "user-agent": "KelyosOS-Atelier/1.0",
  };
}

async function gh<T>(token: string, method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: ghHeaders(token),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { status: res.status, data: data as T };
}

/** Erreur nommée sans jamais fuiter le jeton ni le corps brut de GitHub. */
function ghError(step: string, status: number): KernelError {
  const msg =
    status === 401 || status === 403
      ? "jeton GitHub refusé ou droits insuffisants (vérifier GITHUB_TOKEN et les scopes repo)"
      : status === 404
        ? "dépôt ou ressource introuvable"
        : `GitHub a répondu ${status}`;
  return KernelError.unprocessable(`Push GitHub impossible à l'étape « ${step} » : ${msg}.`, {
    reason: "github_push_failed",
    step,
    status,
  });
}

/**
 * Pousse `files` sur `repo` (« nom » → dépôt utilisateur créé si absent ;
 * « owner/nom » → doit exister déjà). Un commit sur `main`, jamais de
 * force-push : si la branche existe, on ajoute un commit par-dessus.
 */
export async function pushDeliverableToGithub(
  token: string,
  repoInput: string,
  files: GithubFile[],
): Promise<PushResult> {
  const repo = repoInput.trim().replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "").replace(/\/+$/, "");
  if (!/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)?$/.test(repo) || repo.length > 140) {
    throw KernelError.invalidInput("Dépôt GitHub invalide (attendu : nom ou owner/nom).");
  }
  if (files.length === 0) {
    throw KernelError.invalidInput("Rien à pousser : le livrable est vide.");
  }

  // 1. Identité du compte authentifié.
  const me = await gh<{ login?: string }>(token, "GET", "/user");
  if (me.status !== 200 || !me.data.login) throw ghError("user", me.status);
  const login = me.data.login;

  // 2. Résolution owner/nom + création si nom simple et absent.
  let owner = login;
  let name = repo;
  let created = false;
  if (repo.includes("/")) {
    [owner, name] = repo.split("/", 2);
  } else {
    const existing = await gh<unknown>(token, "GET", `/repos/${login}/${name}`);
    if (existing.status === 404) {
      const create = await gh<{ full_name?: string }>(token, "POST", "/user/repos", {
        name,
        private: true,
        description: "Livrable généré par l'Atelier KelyOS",
        auto_init: false,
      });
      if (create.status !== 201) throw ghError("create_repo", create.status);
      created = true;
    } else if (existing.status !== 200) {
      throw ghError("repo_check", existing.status);
    }
  }

  // 3. Blobs (base64) — un par fichier, borné par MAX_PROJECT_FILES.
  const treeItems: Array<{ path: string; mode: string; type: string; sha: string }> = [];
  for (const f of files) {
    const blob = await gh<{ sha?: string }>(token, "POST", `/repos/${owner}/${name}/git/blobs`, {
      content: Buffer.from(f.content, "utf8").toString("base64"),
      encoding: "base64",
    });
    if (blob.status !== 201 || !blob.data.sha) throw ghError("blob", blob.status);
    treeItems.push({ path: f.path, mode: "100644", type: "blob", sha: blob.data.sha });
  }

  // 4. Arbre complet (remplace le contenu de main — livrable = instantané).
  const tree = await gh<{ sha?: string }>(token, "POST", `/repos/${owner}/${name}/git/trees`, {
    tree: treeItems,
  });
  if (tree.status !== 201 || !tree.data.sha) throw ghError("tree", tree.status);

  // 5. Commit : parent = tête de main si elle existe (jamais de force-push).
  const head = await gh<{ object?: { sha?: string } }>(token, "GET", `/repos/${owner}/${name}/git/ref/heads/main`);
  const parents = head.status === 200 && head.data.object?.sha ? [head.data.object.sha] : [];
  const commit = await gh<{ sha?: string }>(token, "POST", `/repos/${owner}/${name}/git/commits`, {
    message: `Livrable Atelier — ${new Date().toISOString().slice(0, 10)}`,
    tree: tree.data.sha,
    parents,
  });
  if (commit.status !== 201 || !commit.data.sha) throw ghError("commit", commit.status);

  // 6. Ref main : create ou update (fast-forward uniquement côté API).
  if (parents.length === 0) {
    const ref = await gh(token, "POST", `/repos/${owner}/${name}/git/refs`, {
      ref: "refs/heads/main",
      sha: commit.data.sha,
    });
    if (ref.status !== 201) throw ghError("ref", ref.status);
  } else {
    const upd = await gh(token, "PATCH", `/repos/${owner}/${name}/git/refs/heads/main`, {
      sha: commit.data.sha,
      force: false,
    });
    if (upd.status !== 200) throw ghError("ref_update", upd.status);
  }

  return {
    repo: `${owner}/${name}`,
    owner,
    name,
    commitSha: commit.data.sha,
    htmlUrl: `https://github.com/${owner}/${name}`,
    created,
  };
}

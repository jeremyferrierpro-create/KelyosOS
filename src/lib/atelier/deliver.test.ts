import { describe, expect, it } from "vitest";

import type { AuthContext } from "@/lib/kernel/types";
import { InMemoryApprovalStore } from "@/lib/kernel/approvalstore";
import { InMemoryMissionStore } from "@/lib/kernel/missionstore";
import { applyDeliverPush, collectDeliverable, DELIVER_TOOL, proposeDeliverPush } from "./deliver";
import type { DocView } from "./store";

const auth = {
  tenant: { id: "tenant-1" },
  principal: { id: "principal-1" },
  session: { id: "s1" },
} as unknown as AuthContext;

const scope = { tenantId: "tenant-1", principalId: "principal-1" };
const PROJECT = "11111111-1111-1111-1111-111111111111";

function doc(path: string, body = `# ${path}`): DocView {
  return {
    id: `d-${path}`,
    projectId: PROJECT,
    path,
    title: path,
    body,
    generatedBy: "llm:converse",
    provenance: {},
    version: 1,
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function fileDeps(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    listDocsMetaFn: async () => [
      { path: "docs/cdc.md", title: "CDC", generatedBy: "llm", version: 1, updatedAt: "" },
      { path: "README.md", title: "README", generatedBy: "llm", version: 1, updatedAt: "" },
    ],
    listFilesMetaFn: async () => [
      { path: "package.json", lang: "json", generatedBy: "template", size: 10, updatedAt: "" },
    ],
    getDocFn: async (_t: string, _p: string, _id: string, path: string) => doc(path),
    getFileFn: async () => ({
      id: "f1",
      projectId: PROJECT,
      path: "package.json",
      lang: "json",
      generatedBy: "template",
      size: 2,
      updatedAt: "",
      content: "{}",
    }),
    ...extra,
  };
}

describe("collectDeliverable (T038)", () => {
  it("assemble docs/ + README racine + code/*", async () => {
    const { entries, githubFiles, stats } = await collectDeliverable(PROJECT, scope, fileDeps() as never);
    const paths = entries.map((e) => e.path);
    expect(paths).toContain("docs/cdc.md");
    expect(paths).toContain("README.md");
    expect(paths).toContain("code/package.json");
    // Le push GitHub porte les mêmes chemins que le ZIP.
    expect(githubFiles.map((f) => f.path)).toEqual(paths);
    expect(stats.docs).toBe(2);
    expect(stats.files).toBe(1);
  });

  it("refuse un doc contenant une forme de secret", async () => {
    const deps = fileDeps({
      getDocFn: async (_t: string, _p: string, _id: string, path: string) =>
        doc(path, path === "docs/cdc.md" ? "token sk-abcdefghijklmnop" : "ok"),
    });
    await expect(collectDeliverable(PROJECT, scope, deps)).rejects.toThrow(/secret/i);
  });
});

describe("gouvernance #09 deliver.push (T039)", () => {
  function stores() {
    return { approvalStore: new InMemoryApprovalStore(), missionStore: new InMemoryMissionStore() };
  }

  it("propose → pending ; apply sans approbation → refus ; approuvé → push + une seule fois", async () => {
    const { approvalStore, missionStore } = stores();
    const pushed: Array<{ repo: string; files: number }> = [];
    const deps = {
      ...stores(),
      approvalStore,
      missionStore,
      readCredentialFn: async () => ({ ok: true as const, value: "fake-token" }),
      pushFn: async (_t: string, repo: string, files: unknown[]) => {
        pushed.push({ repo, files: files.length });
        return { repo: `me/${repo}`, owner: "me", name: repo, commitSha: "abc", htmlUrl: "https://x", created: true };
      },
      ...fileDeps(),
    } as never;

    const proposal = await proposeDeliverPush(auth, "corr-1", PROJECT, "mon-projet", deps);
    expect(proposal.status).toBe("pending");
    expect(proposal.approvalId).toBeTruthy();

    // Apply AVANT décision humaine → refus nomément.
    await expect(applyDeliverPush(auth, PROJECT, "mon-projet", proposal.approvalId, deps)).rejects.toThrow(
      /approbation/i,
    );
    expect(pushed).toHaveLength(0);

    // Décision humaine explicite (même chemin que la route #09).
    await approvalStore.decide({
      id: proposal.approvalId,
      tenantId: "tenant-1",
      decision: "approve",
      decidedBy: "principal-1",
      now: new Date(),
    });

    const result = await applyDeliverPush(auth, PROJECT, "mon-projet", proposal.approvalId, deps);
    expect(result.commitSha).toBe("abc");
    expect(result.deliveredAt).toBeTruthy();
    expect(pushed).toEqual([{ repo: "mon-projet", files: 3 }]);

    // Usage unique : un second apply est refusé (approbation consommée).
    await expect(applyDeliverPush(auth, PROJECT, "mon-projet", proposal.approvalId, deps)).rejects.toThrow(
      /consommée|approbation/i,
    );
    expect(pushed).toHaveLength(1);
  });

  it("refuse un apply pour un AUTRE dépôt (empreinte différente)", async () => {
    const { approvalStore, missionStore } = stores();
    const deps = {
      approvalStore,
      missionStore,
      readCredentialFn: async () => ({ ok: true as const, value: "t" }),
      pushFn: async () => ({ repo: "x", owner: "o", name: "n", commitSha: "s", htmlUrl: "", created: false }),
      ...fileDeps(),
    } as never;
    const proposal = await proposeDeliverPush(auth, "corr-2", PROJECT, "depot-a", deps);
    await approvalStore.decide({
      id: proposal.approvalId,
      tenantId: "tenant-1",
      decision: "approve",
      decidedBy: "p",
      now: new Date(),
    });
    // Même approvalId mais repo différent → l'empreinte ne correspond pas.
    await expect(applyDeliverPush(auth, PROJECT, "depot-b", proposal.approvalId, deps)).rejects.toThrow(
      /approbation/i,
    );
  });

  it("refuse sans credential GitHub configuré", async () => {
    const { approvalStore, missionStore } = stores();
    const deps = {
      approvalStore,
      missionStore,
      readCredentialFn: async () => ({ ok: false as const, reason: "absent" }),
      pushFn: async () => {
        throw new Error("ne doit pas être appelé");
      },
      ...fileDeps(),
    } as never;
    const proposal = await proposeDeliverPush(auth, "corr-3", PROJECT, "depot-c", deps);
    await approvalStore.decide({
      id: proposal.approvalId,
      tenantId: "tenant-1",
      decision: "approve",
      decidedBy: "p",
      now: new Date(),
    });
    await expect(applyDeliverPush(auth, PROJECT, "depot-c", proposal.approvalId, deps)).rejects.toThrow(
      /GITHUB_TOKEN|non configuré/i,
    );
  });
});

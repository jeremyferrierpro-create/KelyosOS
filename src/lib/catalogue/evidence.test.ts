/**
 * GARDE D'INVARIANT — vérité des preuves du catalogue des moteurs.
 *
 * Ce fichier est la raison d'être de la feature 017 : le relevé des « moteurs fantômes »
 * (`scripts/audit-catalogue-evidence.ts`, §10 et §11.4 du mandat) n'était qu'un instantané.
 * Ici, l'inventaire devient une PROPRIÉTÉ TESTÉE du dépôt : si une preuve cesse de désigner
 * un artefact réel, `npm test` rougit.
 *
 * Trois invariants (voir `specs/017-preuves-catalogue-invariant/spec.md`) :
 * - I1  : chaque entrée d'`evidence` est une preuve exacte du dépôt, de la prose assumée, ou
 *         porte le marqueur `hors dépôt`. Jamais un nom seul, jamais un chemin inventé.
 * - I2  : chaque `toolRefs` existe dans le référentiel où le moteur le promet (registre serveur
 *         pour `executionMode: "server"`, serveur ∪ client sinon).
 * - I3a : une maturité affirmée (TESTED/INTEGRATED/PROVEN) ne peut reposer sur zéro preuve.
 * - I3b : un statut « PROVEN-LIVE » / « E2E-PASSED » doit citer l'artefact qui exécute la preuve.
 *
 * Aucun accès réseau, aucune base, aucune écriture.
 */
import { describe, expect, it } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ENGINES } from "./engines";
import { buildRepoIndex } from "./repo-index";
import { checkEvidenceInvariants, computeDenominators, resolveEntry } from "./evidence-index";
import { buildDefaultRegistry } from "@/lib/kernel/tools";
import { TOOLS } from "@/lib/runtime/tools";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const index = buildRepoIndex(path.resolve(ROOT));

const format = (v: { engineId: string; legacyNumber: number | null; kind: string; detail: string }): string =>
  `#${v.legacyNumber ?? "-"} ${v.engineId} [${v.kind}] ${v.detail}`;

describe("invariant de vérité des preuves — catalogue des moteurs", () => {
  it("l'index du dépôt est réellement construit (garde-fou du test lui-même)", () => {
    expect(index.files.length).toBeGreaterThan(100);
    expect(index.files).toContain("src/lib/catalogue/engines.ts");
  });

  it("I1 + I3a + I3b : aucune violation d'invariant de preuve", () => {
    const violations = checkEvidenceInvariants(index, ENGINES);
    expect(
      violations.map(format),
      `preuves non vérifiables dans le dépôt :\n${violations.map(format).join("\n")}`,
    ).toEqual([]);
  });

  it("I2 : chaque toolRefs existe dans le référentiel où il est promis", () => {
    const serverIds = new Set(buildDefaultRegistry().keys());
    const clientIds = new Set(Object.keys(TOOLS));
    expect(serverIds.size).toBeGreaterThan(0);
    expect(clientIds.size).toBeGreaterThan(0);

    const bad: string[] = [];
    for (const e of ENGINES) {
      const allowed = e.executionMode === "server" ? serverIds : new Set([...serverIds, ...clientIds]);
      for (const t of e.toolRefs) {
        if (!allowed.has(t)) bad.push(`#${e.legacyNumber ?? "-"} ${e.id} (${e.executionMode}) → toolRef « ${t} » absent`);
      }
    }
    expect(bad, `toolRefs fantômes :\n${bad.join("\n")}`).toEqual([]);
  });

  it("I2 (sens inverse) : le registre serveur est couvert par au moins un moteur qui les promet", () => {
    // Un outil servi mais jamais déclaré n'est pas une faute — mais un outil DÉCLARÉ par
    // « Tool Registry / Exec » (#21) doit être le registre lui-même, mesuré, pas une liste au feeling.
    const registryEngine = ENGINES.find((e) => e.id === "tool-registry");
    expect(registryEngine).toBeDefined();
    const serverIds = [...buildDefaultRegistry().keys()].sort();
    const declared = [...(registryEngine?.toolRefs ?? [])].sort();
    for (const id of declared) expect(serverIds, `#21 promet ${id} hors registre serveur`).toContain(id);
  });

  it("dénominateurs §11.4 : chaque entrée est classée exactement une fois", () => {
    const d = computeDenominators(index, ENGINES);
    expect(d.engines).toBe(ENGINES.length);
    expect(d.declared).toBe(ENGINES.reduce((n, e) => n + e.evidence.length, 0));
    expect(d.exact + d.table + d.imprecise + d.absent + d.prose + d.external).toBe(d.declared);
    expect(d.imprecise).toBe(0);
    expect(d.absent).toBe(0);
    // Un moteur sans preuve exacte ne peut être qu'un moteur qui N'AFFIRME RIEN : la sur-annonce
    // est ce que le garde doit refuser, pas l'honnêteté sur ce qui reste à construire.
    // `#16 production-engine` quitte cette liste en feature 019 : preuves exactes + preuve live
    // exécutée sur Neon (`scripts/verify-production-live.ts`, 13 assertions T-A→T-M).
    // `#8 proactive-engine` la quitte en feature 021, avec `#27 notification-event` : modules purs,
    // dépôt, routes, client et vue cités par chemin exact, plus la preuve live exécutée sur Neon
    // (`scripts/verify-notifications-live.ts`, 14 assertions T-A→T-N).
    // `#18 mail-integrations` la quitte en feature 022 — le DERNIER moteur sans preuve : contrat
    // isolé (§11.2), table, bornes, domaine pur, dépôt, trois routes, client et vue cités par chemin
    // exact, et la preuve live exécutée sur Neon (`scripts/verify-mail-live.ts`, 33 assertions).
    // L'invariant est donc désormais PLUS FORT qu'un compte : plus aucun moteur ne peut exister au
    // catalogue sans au moins un artefact du dépôt qui le prouve.
    expect([...d.withoutExactProof].sort()).toEqual([]);
    // `complete` = moteurs dont TOUTES les entrées sont exactes/table, sans aucune rejetée. À
    // `withoutExactProof` vide et `imprecise`/`absent` à zéro, l'égalité au nombre de moteurs est
    // la forme la plus directe de la même promesse — elle tombe si un seul moteur se déclare sans
    // preuve, sans qu'on ait à énumérer des statuts au cas par cas.
    expect(d.complete).toBe(ENGINES.length);
  });

  it("le garde ÉCHOUE si l'on réintroduit une preuve fantôme (cas de régression)", () => {
    const mutated = ENGINES.map((e) =>
      e.id === "operator-core" ? { ...e, evidence: ["src/lib/ce-fichier-n-existe-pas.ts"] } : e,
    );
    const violations = checkEvidenceInvariants(index, mutated);
    expect(violations.some((v) => v.engineId === "operator-core" && v.kind === "I1")).toBe(true);
  });

  it("le garde échoue si l'on rétrograde une preuve en simple nom de fichier", () => {
    const mutated = ENGINES.map((e) => (e.id === "operator-core" ? { ...e, evidence: ["execution.ts"] } : e));
    const violations = checkEvidenceInvariants(index, mutated);
    expect(violations.some((v) => v.kind === "I1" && v.detail.includes("même nom"))).toBe(true);
  });

  it("un marqueur `hors dépôt` est une déclaration explicite, pas une échappatoire muette", () => {
    // Le marqueur ne dispense pas de dire où : une entrée marquée doit nommer le dépôt d'origine.
    const loose = ENGINES.filter((e) =>
      e.evidence.some(
        (entry) => entry.toLowerCase().includes("hors dépôt") && !/(legacy|aria|os2|référence)/i.test(entry),
      ),
    );
    expect(loose.map((e) => e.id), `marqueurs « hors dépôt » sans destination : ${loose.map((e) => e.id).join(", ")}`).toEqual([]);
  });

  it("résolution réelle : les chemins cités par un moteur PROVEN-LIVE existent", () => {
    // Filet de sécurité du §11.3 (« résultats réellement exécutés ») : au moins un chemin
    // résolu par moteur PROVEN-LIVE, vérifié indépendamment du calcul d'invariant.
    for (const e of ENGINES.filter((x) => x.validationStatus === "PROVEN-LIVE")) {
      const states = e.evidence.map((entry) => resolveEntry(index, entry).state);
      expect(states.filter((s) => s === "exact" || s === "table").length, `#${e.legacyNumber} ${e.id}`).toBeGreaterThan(0);
    }
  });
});

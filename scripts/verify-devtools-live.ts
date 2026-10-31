/**
 * Feature 020 (P055) — PREUVE LIVE des outils de développement gouvernés, sur **Neon réel**.
 *
 * Un mock ne prouve jamais une intégration (mandat §11.3). Les tests de cette feature
 * vérifient la grammaire, le contrat et l'interprétation **en soi** ; ce fichier vérifie qu'ils
 * disent vrai contre la base et contre les outils réellement enregistrés. Chaque assertion est
 * étiquetée T-A→T-M et affiche la valeur **MESURÉE**, jamais une promesse.
 *
 * Ce qui ne se prouve qu'ici, et qui est ici :
 *  - la ligne saisie par l'humain (`parseCommandLine`) produit des arguments que le schéma
 *    serveur `.strict()` **accepte pour de vrai** — une table d'annonce divergeant d'un octet
 *    serait rejetée en base (T-A, T-C) ;
 *  - le journal rendu est celui des lignes `kernel_mission_events`, dans l'ordre servi, avec le
 *    vocabulaire serveur complet et aucun « libellé inconnu » (T-B) ;
 *  - la garde #09 n'est pas une promesse : **0 octet écrit** avant la décision humaine,
 *    **exactement 1 écriture** et `bytesWritten` == taille réelle après approbation + reprise
 *    manuelle, **0** après refus (T-E, T-F, T-G, T-I) ;
 *  - l'approbation couvre une EMPREINTE (outil + args), pas un blanc-seing (T-H) ;
 *  - une erreur d'exécution RÉELLE (`ok:false` relu, mission `completed`) n'est jamais rendue
 *    comme un refus gouverné, et l'inverse non plus (T-D contre T-I) ;
 *  - décision sur demande expirée / déjà prise = `conflict` fail-closed (T-J) ;
 *  - un autre tenant, avec les MÊMES scopes de session, ne voit ni mission ni approbation —
 *    `not_found`, et l'espace A ressort INTACT (T-K) ;
 *  - `test` lit la VRAIE sortie de Vitest (T-L) — assertion impossible à simuler.
 *
 * Résidu ZÉRO compté en fin de course (missions, événements, approbations) + fichiers d'épreuve
 * supprimés. Exécution :
 *   node node_modules/tsx/dist/cli.mjs scripts/verify-devtools-live.ts
 * Requires : DATABASE_URL (Neon) dans .env.local.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import * as dotenv from "dotenv";
import { and, count, eq, inArray } from "drizzle-orm";
import {
  getDb,
  isDatabaseConfigured,
  kernelTenants,
  kernelPrincipals,
  kernelMissions,
  kernelMissionEvents,
  kernelMissionApprovals,
} from "../src/lib/db";
import { postgresMissionStore } from "../src/lib/kernel/missionstore";
import { postgresApprovalStore } from "../src/lib/kernel/approvalstore";
import { createMission, getMission, getMissionHistory, recordTerminal } from "../src/lib/kernel/operator";
import { executeMission, type ExecutionOutcome } from "../src/lib/kernel/execution";
import { buildDefaultRegistry } from "../src/lib/kernel/tools";
import { DEMO_SCOPES } from "../src/lib/kernel/session";
import type { AuthContext, Principal, Session, Tenant } from "../src/lib/kernel/types";
import type { MissionEvent, MissionRecord } from "../src/lib/kernel/mission";
import { parseCommandLine } from "../src/lib/devtools/commands";
import { interpretToolResult, needsHumanDecision, readPersisted, type ToolVerdict } from "../src/lib/devtools/verdict";
import { renderJournal, journalAwaitsDecision } from "../src/lib/devtools/journal";

dotenv.config({ path: ".env.local" });

const PROOF_DIR = ".kelyos-devtools-proof";
const ROOT = process.cwd();

let passed = 0;
let failed = 0;
const failures: string[] = [];

function assert(label: string, cond: boolean, measured: string): void {
  if (cond) {
    passed += 1;
    console.log(`  ✓ ${label} — ${measured}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`  ✗ ${label} — ${measured}`);
  }
}

function die(msg: string): never {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
}

/** Vide la chaîne `cause` d'une erreur Drizzle/Neon : le message racine, pas l'enveloppe. */
function dumpCause(err: unknown): void {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    const e = current as { message?: unknown; code?: unknown; cause?: unknown };
    console.error(`  [cause ${depth}] message=${e.message} code=${e.code ?? ""}`);
    current = e.cause;
  }
}

function corr(): string {
  return crypto.randomUUID();
}

/** Erreur typée lue sur le champ `code`, sans dépendre de l'instance (tsx charge deux fois). */
function errCode(err: unknown): string | null {
  return (err as { code?: string } | null)?.code ?? null;
}

async function expectRejection(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (err) {
    return errCode(err);
  }
}

function fileOf(subpath: string): string {
  return path.resolve(ROOT, subpath);
}

/** Ce que le disque dit : existence + taille + contenu MESURÉS. */
function diskState(subpath: string): { exists: boolean; bytes: number; content: string | null } {
  const p = fileOf(subpath);
  if (!fs.existsSync(p)) return { exists: false, bytes: 0, content: null };
  const buf = fs.readFileSync(p);
  return { exists: true, bytes: buf.length, content: buf.toString("utf-8") };
}

function field(output: Record<string, unknown> | null, key: string): string {
  return JSON.stringify((output as Record<string, unknown> | null)?.[key] ?? null);
}

/** Champ du résultat PERSISTÉ relu (jamais l'objet renvoyé par l'appel) ; null si absent. */
function persistedField(m: MissionRecord, key: string): unknown {
  return (readPersisted(m.result).output as Record<string, unknown> | null)?.[key] ?? null;
}

async function main() {
  if (!isDatabaseConfigured()) {
    die("DATABASE_URL absent/invalide — la preuve live exige Neon réel, pas un dépôt simulé.");
  }
  const db = getDb();
  const store = postgresMissionStore();
  const approvals = postgresApprovalStore();
  const registry = buildDefaultRegistry();

  if (!fs.existsSync(fileOf(PROOF_DIR))) fs.mkdirSync(fileOf(PROOF_DIR), { recursive: true });

  // Deux tenants ÉPHÉMÈRES porteurs des MÊMES scopes de session que le cockpit :
  // l'isolation ne se juge qu'entre deux espaces, et jamais avec des scopes gonflés.
  const suffix = crypto.randomUUID().slice(0, 8);
  async function mkTenant(name: string) {
    const [row] = await db
      .insert(kernelTenants)
      .values({ slug: `verify-devtools-${name}-${suffix}`, name: `Verif Devtools ${name}`, isDemo: true })
      .returning();
    const [principal] = await db
      .insert(kernelPrincipals)
      .values({ tenantId: row.id, label: `verify-devtools-${name}`, kind: "human", scopes: [...DEMO_SCOPES] })
      .returning();
    const tenant: Tenant = { id: row.id, slug: row.slug, name: row.name, isDemo: row.isDemo, createdAt: row.createdAt.toISOString() };
    const prin: Principal = { id: principal.id, tenantId: principal.tenantId, label: principal.label, kind: "human", scopes: principal.scopes };
    const session: Session = { id: principal.id, principalId: principal.id, tenantId: principal.tenantId, tokenHash: "n/a", createdAt: row.createdAt.toISOString(), expiresAt: null, revokedAt: null };
    return { auth: { tenant, principal: prin, session } as AuthContext, tenantId: row.id, principalId: principal.id };
  }
  const A = await mkTenant("a");
  const B = await mkTenant("b");

  /** Identifiants créés ici, pour compter le résidu par jointé réelle (pas par mémoire). */
  const missionIds: string[] = [];

  console.log(
    `\nPreuve live outils de développement gouvernés — Neon réel, tenants éphémères ${A.tenantId.slice(0, 8)} / ${B.tenantId.slice(0, 8)}, scopes session = ${DEMO_SCOPES.join(", ")}\n`,
  );

  /**
   * Le parcours RÉEL : la ligne que l'humain tape → la grammaire du shell → l'outil du registre
   * → la mission persistée → la relecture → l'interprétation pure du client. Les arguments
   * viennent de `parseCommandLine`, jamais d'un objet construit à la main par ce script.
   */
  async function driveLine(line: string, auth: AuthContext, missionId?: string) {
    const out = parseCommandLine(line);
    if (out.kind !== "tool") {
      die(`la commande « ${line} » devait résoudre vers un outil gouverné, rendu : ${JSON.stringify(out)}`);
    }
    let id = missionId ?? "";
    if (!id) {
      const created = await createMission(store, auth, corr(), { request: out.label });
      id = created.id;
      missionIds.push(id);
    }
    const exec: ExecutionOutcome = await executeMission({
      store,
      registry,
      auth,
      correlationId: corr(),
      missionId: id,
      input: { tool: out.tool, args: out.args },
      root: ROOT,
      approvals,
    });
    const reloaded: MissionRecord = await getMission(store, auth, id);
    const events: MissionEvent[] = await getMissionHistory(store, auth, id, 50);
    const verdict: ToolVerdict = interpretToolResult(reloaded);
    const journal = renderJournal(
      {
        missionId: reloaded.id,
        correlationId: reloaded.correlationId,
        state: reloaded.state,
        createdAt: reloaded.createdAt,
        finishedAt: reloaded.finishedAt,
      },
      events,
    );
    return { out, exec, reloaded, events, verdict, journal, missionId: id };
  }

  try {
    // ── T-A : `inspect` — la table d'annonce résout vers un outil RÉELLEMENT enregistré, le
    // schéma `.strict()` serveur accepte les arguments produits, l'exécution est réelle.
    const a = await driveLine("inspect", A.auth);
    const registryTool = registry.get(a.out.tool);
    assert(
      "T-A inspect → outil enregistré, exécution RÉELLE, mission `completed`, verdict `success`",
      !!registryTool &&
        a.out.tool === "system.info" &&
        a.reloaded.state === "completed" &&
        a.verdict.kind === "success",
      `tool=${a.out.tool} registre=${registryTool ? "OUI" : "ABSENT"} risqueRéel=${registryTool?.risk}/annoncé=${a.out.risk} state=${a.reloaded.state} verdict=${a.verdict.kind}`,
    );

    // ── T-B : les faits rendus viennent de la BASE et l'enveloppe persistée porte bien les
    // champs que `readPersisted` croit lire — sinon le verdict reposerait sur du vide. Le journal
    // est rendu CHRONOLOGIQUE alors que le magasin le sert du plus récent au plus ancien (ordre
    // mesuré ici), avec le vocabulaire serveur complet et aucun « libellé inconnu ».
    const reading = readPersisted(a.reloaded.result);
    const journalText = a.journal.join("\n");
    const rowsB = a.journal
      .filter((l) => /mission créée|exécution démarrée|terminée/.test(l))
      .map((l) => (l.includes("mission créée") ? "created" : l.includes("exécution démarrée") ? "started" : "completed"));
    const clocksB = a.journal
      .filter((l) => /^ {2}\d{2}:\d{2}:\d{2}  \S/.test(l))
      .map((l) => l.slice(2, 10));
    assert(
      "T-B faits serveur relus + enveloppe {audit,output} réellement présente + journal chronologique",
      String((reading.output as { platform?: unknown }).platform) === process.platform &&
        reading.tool === "system.info" &&
        typeof reading.durationMs === "number" &&
        (reading.audit as { readOnly?: boolean }).readOnly === true &&
        rowsB.join(",") === "created,started,completed" &&
        clocksB.length === rowsB.length &&
        clocksB.join(",") === [...clocksB].sort().join(",") &&
        journalText.includes("exécution démarrée") &&
        !journalText.includes("libellé inconnu"),
      `platform.persistée=${field(reading.output, "platform")} (process=${process.platform}) audit.durationMs=${String(reading.audit?.durationMs)} · ORDRE SERVI=[${a.events.map((e) => e.type).join(",")}] → rendu=${rowsB.join(",")} horloges=[${clocksB.join(" ")}]`,
    );

    // ── T-C : `js` — le code est évalué pour de vrai côté serveur et la sortie console est
    // relue depuis la colonne JSONB, pas depuis la réponse de l'appel.
    const c = await driveLine('js console.log("KELYOS-SHELL-" + (6 * 7))', A.auth);
    const cReading = readPersisted(c.reloaded.result);
    assert(
      "T-C js → VM serveur réellement évaluée, console relue de la base",
      c.reloaded.state === "completed" &&
        c.verdict.kind === "success" &&
        String(field(cReading.output, "output")).includes("KELYOS-SHELL-42") &&
        (cReading.output as { ok?: boolean }).ok === true,
      `state=${c.reloaded.state} verdict=${c.verdict.kind} sortie=${String(field(cReading.output, "output")).slice(0, 34)} ok=${field(cReading.output, "ok")}`,
    );

    // ── T-D : erreur d'exécution RÉELLE ≠ refus gouverné. Le code lève, l'outil renvoie
    // `ok:false`, la mission reste `completed` et la colonne `error` reste NULL : le shell doit
    // dire « erreur d'exécution », jamais « l'Exécutif a refusé », jamais « succès ».
    const d = await driveLine("js throw new Error('KELYOS-PROBE-RUNTIME')", A.auth);
    const dReading = readPersisted(d.reloaded.result);
    assert(
      "T-D erreur d'exécution réelle distinguée du refus gouverné (error persisté = NULL)",
      d.reloaded.state === "completed" &&
        d.reloaded.error === null &&
        d.verdict.kind === "runtime-error" &&
        String(field(dReading.output, "error")).includes("KELYOS-PROBE-RUNTIME") &&
        (dReading.output as { ok?: boolean }).ok === false,
      `state=${d.reloaded.state} colonne.error=${JSON.stringify(d.reloaded.error)} ok=${field(dReading.output, "ok")} verdict=${d.verdict.kind} motif=${String(field(dReading.output, "error")).slice(0, 44)}`,
    );

    // ── T-E : garde #09 — `write` à risque : AUCUN octet écrit avant décision, demande
    // PERSISTÉE, mission `awaiting_approval`, outil jamais dispatché (pas d'événement `started`),
    // journal portant « en attente de ta décision », verdict `awaiting-decision`.
    const subE = `${PROOF_DIR}/once.txt`;
    const e = await driveLine(`write ${subE} "KELYOS-PROOF-ONCE"`, A.auth);
    const pendE = await approvals.listForMission(A.tenantId, e.missionId);
    const typesE = e.events.map((x) => x.type);
    assert(
      "T-E écriture à risque : 0 octet écrit, demande pending persistée, outil jamais dispatché",
      diskState(subE).exists === false &&
        e.exec.outcome === "awaiting_approval" &&
        e.reloaded.state === "awaiting_approval" &&
        e.verdict.kind === "awaiting-decision" &&
        needsHumanDecision(e.verdict) &&
        pendE.length === 1 &&
        pendE[0].status === "pending" &&
        !typesE.includes("started") &&
        journalAwaitsDecision(e.events) &&
        e.journal.some((l) => l.includes("en attente de ta décision")),
      `disque=${diskState(subE).exists ? "ÉCRIT(?)" : "absent"} approbations=${pendE.length}(${pendE.map((x) => x.status).join(",")}) events=[${typesE.join(",")}] empreinte=${pendE[0]?.argsHash.slice(0, 12)} verdict=${e.verdict.kind}`,
    );

    // ── T-F : approuver N'EXÉCUTE RIEN (déterminisme, SC-005). Zéro octet, zéro événement de
    // plus, état inchangé — la reprise est un NOUVEL acte humain, jamais un réveil du runtime.
    if (pendE.length !== 1) die(`T-F : attendu 1 demande pending, reçu ${pendE.length}`);
    await approvals.decide({ id: pendE[0].id, tenantId: A.tenantId, decision: "approve", decidedBy: A.principalId, now: new Date() });
    const eventsAfterF = await getMissionHistory(store, A.auth, e.missionId, 50);
    const stateAfterF = await getMission(store, A.auth, e.missionId);
    assert(
      "T-F approbation humaine = aucune exécution automatique (0 octet, 0 événement nouveau)",
      diskState(subE).exists === false &&
        eventsAfterF.length === e.events.length &&
        stateAfterF.state === "awaiting_approval",
      `disque=${diskState(subE).exists ? "ÉCRIT(?)" : "absent"} events=${e.events.length}→${eventsAfterF.length} state=${stateAfterF.state}`,
    );

    // ── T-G : REPRISE MANUELLE = exactement UN fichier écrit, et `bytesWritten` persisté est la
    // taille RÉELLE du fichier. Le contenu est littéral : le shell n'a ni mangé le guillemet ni
    // interprété d'échappement. Une seule demande d'approbation au total (empreinte retrouvé).
    const g = await driveLine(`write ${subE} "KELYOS-PROOF-ONCE"`, A.auth, e.missionId);
    const diskG = diskState(subE);
    const gReading = readPersisted(g.reloaded.result);
    const pendG = await approvals.listForMission(A.tenantId, e.missionId);
    assert(
      "T-G reprise manuelle après approbation : exactement 1 écriture, octets concordants",
      g.reloaded.state === "completed" &&
        g.verdict.kind === "success" &&
        (gReading.output as { ok?: boolean }).ok === true &&
        diskG.exists &&
        diskG.content === "KELYOS-PROOF-ONCE" &&
        (gReading.output as { bytesWritten?: number }).bytesWritten === diskG.bytes &&
        pendG.length === 1 &&
        pendG[0].status === "approved",
      `state=${g.reloaded.state} verdict=${g.verdict.kind} bytesWritten=${field(gReading.output, "bytesWritten")} disque=${diskG.bytes} contenu=${JSON.stringify(diskG.content)} approbations=${pendG.length}(${pendG.map((x) => x.status).join(",")})`,
    );

    // ── T-H : l'approbation couvre une EMPREINTE (outil + args) **dans une mission** — pas un
    // blanc-seing. Séquence réellement jouée : M1 « PREMIER » bloqué → approuvé → écrit (créé) ;
    // M2 « SECOND --overwrite » sur le MÊME fichier → NOUVELLE demande pending (l'approbation de
    // M1 n'est pas réutilisable, l'empreinte non plus), contenu du disque INTACT ; M2 approuvé →
    // reprise sur M2 → écrasement tracé comme tel (`created:false`, `overwritten:true`) avec
    // l'octétage réel relu. Le cycle reste **humain** : une mission terminale n'est jamais relancée
    // (mesuré : `completed → running` est une transition interdite), donc la seconde écriture est
    // une NOUVELLE mission, comme le fait l'opérateur en reprenant la main.
    const subH = `${PROOF_DIR}/fingerprint.txt`;
    const h1 = await driveLine(`write ${subH} "PREMIER"`, A.auth);
    const pendH1 = (await approvals.listForMission(A.tenantId, h1.missionId)).filter((x) => x.status === "pending")[0];
    if (!pendH1) die("T-H : aucune demande pending pour la première écriture");
    await approvals.decide({ id: pendH1.id, tenantId: A.tenantId, decision: "approve", decidedBy: A.principalId, now: new Date() });
    const h2 = await driveLine(`write ${subH} "PREMIER"`, A.auth, h1.missionId);
    const rowsM1 = await approvals.listForMission(A.tenantId, h1.missionId);
    const h3 = await driveLine(`write ${subH} "SECOND" --overwrite`, A.auth);
    const rowsM2 = await approvals.listForMission(A.tenantId, h3.missionId);
    const pendH3 = rowsM2.filter((x) => x.status === "pending")[0];
    if (!pendH3) die(`T-H : aucune seconde demande pending, M2 lignes=${rowsM2.map((x) => x.status).join(",")}`);
    const diskAfterH3 = diskState(subH);
    await approvals.decide({ id: pendH3.id, tenantId: A.tenantId, decision: "approve", decidedBy: A.principalId, now: new Date() });
    const h4 = await driveLine(`write ${subH} "SECOND" --overwrite`, A.auth, h3.missionId);
    const hashesDistinct = pendH1.argsHash !== pendH3.argsHash;
    assert(
      "T-H empreinte = outil+args dans une mission (aucun blanc-seing) · `created`/`overwritten` mesurés sur disque",
      hashesDistinct &&
        rowsM1.length === 1 &&
        rowsM2.length === 1 &&
        h2.reloaded.state === "completed" &&
        persistedField(h2.reloaded, "created") === true &&
        persistedField(h2.reloaded, "overwritten") === false &&
        h3.reloaded.state === "awaiting_approval" &&
        h3.verdict.kind === "awaiting-decision" &&
        diskAfterH3.content === "PREMIER" &&
        h4.reloaded.state === "completed" &&
        persistedField(h4.reloaded, "created") === false &&
        persistedField(h4.reloaded, "overwritten") === true &&
        diskState(subH).content === "SECOND" &&
        persistedField(h4.reloaded, "bytesWritten") === diskState(subH).bytes,
      `empreintes=${pendH1.argsHash.slice(0, 8)}/${pendH3.argsHash.slice(0, 8)} distinctes=${hashesDistinct} M1=${rowsM1.length}(${rowsM1.map((x) => x.status).join(",")}) M2=${rowsM2.length}(${rowsM2.map((x) => x.status).join(",")}) h2=${h2.reloaded.state}/created=${field(readPersisted(h2.reloaded.result).output, "created")} bloqué=${h3.reloaded.state} disqueAprèsBlocage=${JSON.stringify(diskAfterH3.content)} h4=${h4.reloaded.state} created=${field(readPersisted(h4.reloaded.result).output, "created")} overwritten=${field(readPersisted(h4.reloaded.result).output, "overwritten")} bytes=${field(readPersisted(h4.reloaded.result).output, "bytesWritten")}/${diskState(subH).bytes}`,
    );

    // ── T-I : refus humain → mission `failed` motif `denied`, 0 octet écrit, verdict
    // `governed-refusal` avec le message persisté rendu TEL QUEL ; relance sur mission terminale
    // → conflit CAS et AUCUNE nouvelle demande (la garde ne ressuscite pas un cycle clos).
    const subI = `${PROOF_DIR}/denied.txt`;
    const i = await driveLine(`write ${subI} "SHOULD-NOT-EXIST"`, A.auth);
    const pendI = (await approvals.listForMission(A.tenantId, i.missionId)).filter((x) => x.status === "pending")[0];
    if (!pendI) die(`T-I : attendu 1 demande pending pour le refus, reçu ${i.missionId}`);
    await approvals.decide({ id: pendI.id, tenantId: A.tenantId, decision: "deny", decidedBy: A.principalId, now: new Date() });
    // Ce que la route de décision fait elle-même : `deny` clôture la mission (jamais d'exécution).
    await recordTerminal(store, A.auth, corr(), i.missionId, {
      state: "failed",
      error: { code: "denied", message: "Écriture à risque refusée par décision humaine." },
    });
    const reloadedI = await getMission(store, A.auth, i.missionId);
    const verdictI = interpretToolResult(reloadedI);
    const beforeRelaunchI = (await approvals.listForMission(A.tenantId, i.missionId)).length;
    const relaunchCodeI = await expectRejection(() =>
      executeMission({
        store, registry, auth: A.auth, correlationId: corr(), missionId: i.missionId,
        input: { tool: "file.write", args: { subpath: subI, content: "SHOULD-NOT-EXIST", createOnly: true } },
        root: ROOT, approvals,
      }),
    );
    const afterRelaunchI = (await approvals.listForMission(A.tenantId, i.missionId)).length;
    assert(
      "T-I refus humain : 0 octet écrit, `failed/denied` rendu tel quel, relance refusée sans nouvelle demande",
      diskState(subI).exists === false &&
        reloadedI.state === "failed" &&
        reloadedI.error?.code === "denied" &&
        verdictI.kind === "governed-refusal" &&
        verdictI.message === "Écriture à risque refusée par décision humaine." &&
        relaunchCodeI === "conflict" &&
        afterRelaunchI === beforeRelaunchI,
      `disque=${diskState(subI).exists ? "ÉCRIT(?)" : "absent"} state=${reloadedI.state}/${reloadedI.error?.code} verdict=${verdictI.kind} relance=${relaunchCodeI} approbations=${beforeRelaunchI}→${afterRelaunchI}`,
    );

    // ── T-J : décisions invalides jugées EN BASE — demande expirée → `conflict` fail-closed (et
    // la ligne bascule à `expired`), demande déjà jugée → `conflict`. Dans les deux cas : aucune
    // exécution, aucun octet.
    const subJ = `${PROOF_DIR}/expired.txt`;
    const j = await driveLine(`write ${subJ} "EXPIRED-NOPE"`, A.auth);
    const pendJ = (await approvals.listForMission(A.tenantId, j.missionId)).filter((x) => x.status === "pending")[0];
    if (!pendJ) die("T-J : aucune demande pending créée pour la mission d'expiration");
    await db
      .update(kernelMissionApprovals)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(and(eq(kernelMissionApprovals.id, pendJ.id), eq(kernelMissionApprovals.tenantId, A.tenantId)));
    const codeExpired = await expectRejection(() =>
      approvals.decide({ id: pendJ.id, tenantId: A.tenantId, decision: "approve", decidedBy: A.principalId, now: new Date() }),
    );
    const rowAfterJ = await approvals.getForTenant(pendJ.id, A.tenantId);
    const codeTwice = await expectRejection(() =>
      approvals.decide({ id: pendJ.id, tenantId: A.tenantId, decision: "approve", decidedBy: A.principalId, now: new Date() }),
    );
    assert(
      "T-J demande expirée puis déjà jugée : conflict fail-closed, aucun écrit déclenché",
      codeExpired === "conflict" &&
        codeTwice === "conflict" &&
        rowAfterJ?.status === "expired" &&
        diskState(subJ).exists === false,
      `expirée→${codeExpired} statut=${rowAfterJ?.status} seconde→${codeTwice} disque=${diskState(subJ).exists ? "ÉCRIT(?)" : "absent"}`,
    );

    // ── T-K : cross-tenant à scopes IDENTIQUES — B ne lit pas, ne voit pas, ne décide pas, ne
    // relance pas ; A ressort INTACT. Une liste vide côté B serait une complicité, pas une
    // isolation : c'est `not_found` / `null` qui est attendu.
    const subK = `${PROOF_DIR}/tenant-a.txt`;
    const k = await driveLine(`write ${subK} "A"`, A.auth);
    const pendK = (await approvals.listForMission(A.tenantId, k.missionId)).filter((x) => x.status === "pending")[0];
    if (!pendK) die("T-K : aucune demande pending à transmettre au tenant B");
    const readByB = await expectRejection(() => getMission(store, B.auth, k.missionId));
    const seenByB = await approvals.getForTenant(pendK.id, B.tenantId);
    const listByB = await approvals.listForMission(B.tenantId, k.missionId);
    const decideByB = await expectRejection(() =>
      approvals.decide({ id: pendK.id, tenantId: B.tenantId, decision: "approve", decidedBy: B.principalId, now: new Date() }),
    );
    const relaunchByB = await expectRejection(() =>
      executeMission({
        store, registry, auth: B.auth, correlationId: corr(), missionId: k.missionId,
        input: { tool: "file.write", args: { subpath: subK, content: "A", createOnly: true } },
        root: ROOT, approvals,
      }),
    );
    const stateAAfterK = await getMission(store, A.auth, k.missionId);
    assert(
      "T-K isolation : mission et demande d'autrui = absence (not_found/null), espace A intact",
      readByB === "not_found" &&
        seenByB === null &&
        listByB.length === 0 &&
        decideByB === "not_found" &&
        relaunchByB === "not_found" &&
        stateAAfterK.state === "awaiting_approval" &&
        diskState(subK).exists === false,
      `lectureB=${readByB} getForTenant=${seenByB === null ? "null" : "TROUVÉ(?)"} listeB=${listByB.length} décisionB=${decideByB} relanceB=${relaunchByB} étatA=${stateAAfterK.state}`,
    );

    // ── T-L : `test` — la VRAIE sortie de Vitest relue depuis la mission persistée. Assertion
    // impossible à simuler : le lanceur doit démarrer, les comptes doivent être LUS dans la
    // sortie combinée, et une panne de lancement doit être dite comme telle (jamais « 0 passed »).
    // Le texte persisté doit en outre être LISIBLE (codes de contrôle ôtés — défaut mesuré à la
    // première exécution de cette preuve : `FORCE_COLOR=0` n'empêche pas le lanceur d'en émettre).
    const l = await driveLine("test src/lib/devtools/journal.test.ts", A.auth);
    const lOut = readPersisted(l.reloaded.result).output as Record<string, unknown> | null;
    assert(
      "T-L test → Vitest réellement lancé, comptes LUS dans la sortie combinée, succès affirmé sur mesure",
      l.reloaded.state === "completed" &&
        l.verdict.kind === "success" &&
        lOut?.ok === true &&
        lOut?.countsRead === true &&
        lOut?.exitCode === 0 &&
        /Tests \d+ passed/.test(String(lOut?.summary)) &&
        String(lOut?.output).includes("Test Files") &&
        !String(lOut?.output).includes("\u001b"),
      `state=${l.reloaded.state} verdict=${l.verdict.kind} colonne.error=${JSON.stringify(l.reloaded.error)} countsRead=${field(lOut, "countsRead")} exitCode=${field(lOut, "exitCode")} échappements=${String(lOut?.output).includes("\u001b") ? "PRÉSENTS(?)" : "aucun"} résumé=${field(lOut, "summary")}`,
    );
  } finally {
    // ── RÉSIDIU ZÉRO : on le COMPTE, on ne l'affirme pas. Cascade tenant → missions →
    // événements → approbations, puis comptage sur les identifiants suivis par ce script.
    await db.delete(kernelTenants).where(eq(kernelTenants.id, A.tenantId));
    await db.delete(kernelTenants).where(eq(kernelTenants.id, B.tenantId));
    fs.rmSync(fileOf(PROOF_DIR), { recursive: true, force: true });

    const ids = [A.tenantId, B.tenantId];
    const [mRes] = await db.select({ n: count() }).from(kernelMissions).where(inArray(kernelMissions.tenantId, ids));
    const [apRes] = await db.select({ n: count() }).from(kernelMissionApprovals).where(inArray(kernelMissionApprovals.tenantId, ids));
    const [evRes] = missionIds.length
      ? await db.select({ n: count() }).from(kernelMissionEvents).where(inArray(kernelMissionEvents.missionId, missionIds))
      : [{ n: 0 }];
    const filesLeft = fs.existsSync(fileOf(PROOF_DIR));
    const residue = Number(mRes?.n ?? 0) + Number(apRes?.n ?? 0) + Number(evRes?.n ?? 0);
    console.log(
      `\n  Missions suivies : ${missionIds.length} · résidu : missions=${mRes?.n} approbations=${apRes?.n} événements=${evRes?.n} · dossiers d'épreuve=${filesLeft ? "ENCORE LÀ(?)" : "supprimés"}`,
    );
    assert("T-M résidu zéro compté (missions, approbations, événements) + fichiers supprimés", residue === 0 && !filesLeft, `total=${residue} missionsCréées=${missionIds.length}`);
  }

  console.log(`\n──────────────────────────────────────────────────────────`);
  console.log(`PREUVE LIVE OUTILS DEV GOUVERNÉS : ${passed} OK / ${failed} KO`);
  if (failed > 0) {
    console.log(`Assertions en échec : ${failures.join(", ")}`);
    console.log(`\n✗ LA PREUVE LIVE N'EST PAS VERTE.\n`);
    process.exit(1);
  }
  console.log(`\n✅ PREUVE LIVE OUTILS DEV GOUVERNÉS VERTE SUR NEON RÉEL.\n`);
  process.exit(0);
}

main().catch((err) => {
  dumpCause(err);
  die(err instanceof Error ? err.message : String(err));
});

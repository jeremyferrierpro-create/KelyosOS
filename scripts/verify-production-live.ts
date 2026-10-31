/**
 * Feature 019 — PREUVE LIVE de la production gouvernée, exécutée contre **Neon réel**.
 *
 * Un mock ne prouve jamais une intégration (mandat §11.3). Les 156 tests de dépôt, de contrat et
 * de client mentiraient collectivement s'ils n'étaient jamais confrontés à la base : ce fichier
 * vérifie que les contraintes de la migration 0019 MORDENT réellement — pas seulement celles que
 * `repository.ts` croit appliquer. Chaque assertion est étiquetée T-A→T-M et affiche la valeur
 * MESURÉE, jamais une promesse.
 *
 * Quatre choses ne se prouvent qu'en base, et elles sont ici :
 *   - les `CHECK` de la liste d'états et des minutes entières (T-D, T-E) ;
 *   - le TRIO `(tenant_id, kernel_project_id, deliverable_id)` qui rend le rattachement
 *     inter-espace structurellement impossible, et `MATCH SIMPLE` qui laisse l'entrée « au projet
 *     seul » licite (T-F) ;
 *   - la clé composite de preuve de livraison : un artefact d'un AUTRE tenant ne s'attache pas,
 *     alors que l'artefact du MÊME tenant s'attache (contrôle positif — sinon le refus ne prouverait
 *     rien), et la nullabilité réelle de `artifacts.tenant_id` est MESURÉE face au miroir Drizzle
 *     (T-G — c'est exactement là que la preuve live a cassé un mensonge de `schema.ts`) ;
 *   - l'agrégat exact sur population entière alors que la liste servie est tronquée (T-K) — le
 *     cœur de l'honnêteté des chiffres (FR-012).
 *
 * À l'issue, résidu ZÉRO vérifié en COMPTANT : les tenants sont supprimés et le compte des lignes
 * PRD qui leurs restent liées est affiché à 0. Aucune donnée persistante, aucun seed.
 *
 * Exécution :  node node_modules/tsx/dist/cli.mjs scripts/verify-production-live.ts
 * Requires :   DATABASE_URL (Neon) dans .env.local + migration 0019 appliquée.
 */
import { and, eq, inArray, count, sql } from "drizzle-orm";
import * as dotenv from "dotenv";
import {
  getDb,
  isDatabaseConfigured,
  kernelTenants,
  kernelPrincipals,
  kernelProjects,
  artifacts,
  prdDeliverables,
  prdTimeEntries,
  prdDeliverableEvents,
} from "../src/lib/db";
import { pgErrorCode, pgErrorConstraint } from "../src/lib/db/pg-error";
import {
  addTimeEntry,
  createDeliverable,
  deleteDeliverable,
  deleteTimeEntry,
  deriveDeliverableState,
  getDeliverable,
  listDeliverableEvents,
  listDeliverables,
  listTimeEntries,
  projectSummary,
  sumProjectMinutes,
  updateDeliverable,
} from "../src/lib/production/repository";
import { draftFromCreate } from "../src/lib/production/production-input";
import { buildProgress } from "../src/lib/production/progress";
import { todayIsoUtc } from "../src/lib/erp/schedule";

dotenv.config({ path: ".env.local" });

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
    const e = current as { message?: unknown; code?: unknown; constraint?: unknown; constraint_name?: unknown; detail?: unknown; cause?: unknown };
    console.error(`  [cause ${depth}] message=${e.message}`);
    if (e.code) console.error(`  [cause ${depth}] SQLSTATE=${e.code} constraint=${e.constraint ?? e.constraint_name}`);
    if (e.detail) console.error(`  [cause ${depth}] detail=${e.detail}`);
    current = e.cause;
  }
}

/** Un refus de contrainte jugé sur son SQLSTATE et son NOM DE CONTRAINT — pas sur son humeur. */
type Chk = { code: string | null; constraint: string | null };
const noChk: Chk = { code: null, constraint: null };

async function expectRejection(run: () => Promise<unknown>): Promise<Chk> {
  try {
    await run();
    return noChk;
  } catch (err) {
    return { code: pgErrorCode(err), constraint: pgErrorConstraint(err) };
  }
}

async function main() {
  if (!isDatabaseConfigured()) {
    die("DATABASE_URL absent/invalide — la preuve live exige Neon réel, pas un dépôt simulé.");
  }
  const db = getDb();

  // Deux tenants éphémères : l'isolation se juge entre DEUX espaces, jamais dans un seul.
  const slugA = `verify-prd-a-${crypto.randomUUID().slice(0, 8)}`;
  const slugB = `verify-prd-b-${crypto.randomUUID().slice(0, 8)}`;
  const [tenantA] = await db.insert(kernelTenants).values({ slug: slugA, name: "Vérif Prod A", isDemo: true }).returning();
  const [tenantB] = await db.insert(kernelTenants).values({ slug: slugB, name: "Vérif Prod B", isDemo: true }).returning();
  const [principalA] = await db
    .insert(kernelPrincipals)
    .values({ tenantId: tenantA.id, label: "verify-prd", kind: "human", scopes: [] })
    .returning();

  // Deux projets dans A (le rattachement inter-espace se juge là), un dans B.
  const [projA1] = await db
    .insert(kernelProjects)
    .values({ tenantId: tenantA.id, slug: `${slugA}-p1`, name: "Portail client", createdBy: principalA.id })
    .returning();
  const [projA2] = await db
    .insert(kernelProjects)
    .values({ tenantId: tenantA.id, slug: `${slugA}-p2`, name: "Migration data", createdBy: principalA.id })
    .returning();
  const [projB1] = await db
    .insert(kernelProjects)
    .values({ tenantId: tenantB.id, slug: `${slugB}-p1`, name: "Espace voisin", createdBy: principalA.id })
    .returning();

  // Un artefact dans B (preuve d'autrui) et un artefact dans A (contrôle positif d'attachement).
  const [artifactB] = await db
    .insert(artifacts)
    .values({ tenantId: tenantB.id, title: "Preuve B", type: "doc", content: "x", checksum: "0".repeat(64) })
    .returning();
  const [artifactA] = await db
    .insert(artifacts)
    .values({ tenantId: tenantA.id, title: "Preuve A", type: "doc", content: "x", checksum: "1".repeat(64) })
    .returning();

  const author = principalA.id;
  const draft = (title: string, extra: { dueOn?: string | null; artifactId?: string | null } = {}) =>
    draftFromCreate({ title, dueOn: extra.dueOn ?? null, artifactId: extra.artifactId ?? null });

  console.log(
    `\nPreuve live Production — Neon réel, tenants éphémères ${tenantA.id.slice(0, 8)} / ${tenantB.id.slice(0, 8)}\n`,
  );

  try {
    // T-A — Naissance en UNE instruction : le livrable naît `todo` et l'événement de naissance
    // (`from_state` NULL) est DÉJÀ là à la première lecture. Deux écritures séparées laisseraient
    // voir un livrable sans trace ; ici la trace est aussi vieille que la ligne.
    const c1 = await createDeliverable(tenantA.id, projA1.id, draft("Maquette du portail"), author);
    if (!c1.ok) die(`T-A création refusée par le dépôt : ${c1.error.message}`);
    const d1 = c1.deliverable;
    const eventsAtBirth = await listDeliverableEvents(tenantA.id, d1.id, 10);
    assert(
      "T-A naissance à l'état `todo` + événement de création en une seule instruction",
      d1.state === "todo" && eventsAtBirth.length === 1 && eventsAtBirth[0].fromState === null && eventsAtBirth[0].toState === "todo",
      `state=${d1.state} événements=${eventsAtBirth.length} from=${eventsAtBirth[0]?.fromState} to=${eventsAtBirth[0]?.toState} at=${eventsAtBirth[0]?.at ? "horodaté" : "ABSENT"}`,
    );

    // T-B — Isolation LUE : le livrable d'autrui se lit comme une absence, et le projet d'un autre
    // tenant n'est pas une destination d'écriture (404 applicatif, jamais une liste vide complice).
    const crossGet = await getDeliverable(tenantB.id, d1.id);
    const crossList = await listDeliverables(tenantB.id, projB1.id, 100);
    const crossCreate = await createDeliverable(tenantA.id, projB1.id, draft("Intrus"), author);
    assert(
      "T-B isolation : lecture inter-tenant = absence, écriture sur le projet d'autrui = refus",
      crossGet === null && crossList.every((x) => x.id !== d1.id) && !crossCreate.ok,
      `get=${crossGet === null ? "null" : "TROUVÉ(?)"} listeB=${crossList.length} créationB=${crossCreate.ok ? "ACCEPTÉE(?)" : (crossCreate as { error: { message: string } }).error.message}`,
    );

    // T-C — La matrice juge sur la valeur RÉELLEMENT EN BASE : `todo → done` est interdit, la
    // destination joignable passe, et un passage à l'identique est refusé. Surtout : un refus
    // n'écrit AUCUN événement — la garde n'est pas une écriture annulée après coup.
    const illegal = await updateDeliverable(tenantA.id, projA1.id, d1.id, { state: "done" });
    const eventsAfterRefusal = await listDeliverableEvents(tenantA.id, d1.id, 10);
    const legal = await updateDeliverable(tenantA.id, projA1.id, d1.id, { state: "doing" });
    const sameAgain = await updateDeliverable(tenantA.id, projA1.id, d1.id, { state: "doing" });
    const eventsAfterTwo = await listDeliverableEvents(tenantA.id, d1.id, 10);
    // Les deux motifs se lisent en ÉCRIVANT le texte du dépôt : une transition interdite porte son
    // message, un `not_found` n'en a pas — le rendu de cette preuve ne doit jamais inventer le
    // deuxième à la place du premier.
    const illegalReason = !illegal.ok ? (illegal.reason === "illegal_transition" ? illegal.message : "(not_found)") : "(ACCEPTÉE)";
    const sameReason = !sameAgain.ok ? (sameAgain.reason === "illegal_transition" ? sameAgain.message : "(not_found)") : "(ACCEPTÉE)";
    assert(
      "T-C transition jugée en base · refus sans événement · reprise tracée",
      !illegal.ok &&
        illegal.reason === "illegal_transition" &&
        illegal.message.includes("Transition interdite") &&
        eventsAfterRefusal.length === 1 &&
        legal.ok &&
        !sameAgain.ok &&
        sameAgain.reason === "illegal_transition" &&
        sameAgain.message.includes("déjà") &&
        eventsAfterTwo.length === 2,
      `illegal=${!illegal.ok ? "OUI" : "NON"} motif="${illegalReason.slice(0, 48)}" refus.events=${eventsAfterRefusal.length}(attendu 1) doing=${legal.ok} identique="${sameReason.slice(0, 40)}" events=${eventsAfterTwo.length}`,
    );

    // T-D — La liste d'états est DUO : la MORDE en base, indépendamment de ce que le code pense.
    const stateChk = await expectRejection(() =>
      db.insert(prdDeliverables).values({ tenantId: tenantA.id, kernelProjectId: projA1.id, title: "État hors liste", state: "archivé" }),
    );
    assert(
      "T-D CHECK état hors liste refusé en base",
      stateChk.code === "23514" && (stateChk.constraint ?? "").includes("prd_deliverables_state_chk"),
      `code=${stateChk.code}, contrainte=${stateChk.constraint}`,
    );

    // T-E — Les minutes entières sont une contrainte, pas une habitude : 0 et 1441 sont refusés
    // par la base elle-même (la borne haute est une journée, pas un plafond de confort).
    const zeroChk = await expectRejection(() =>
      db.insert(prdTimeEntries).values({ tenantId: tenantA.id, kernelProjectId: projA1.id, deliverableId: d1.id, minutesInt: 0, loggedOn: todayIsoUtc() }),
    );
    const overChk = await expectRejection(() =>
      db.insert(prdTimeEntries).values({ tenantId: tenantA.id, kernelProjectId: projA1.id, deliverableId: d1.id, minutesInt: 1441, loggedOn: todayIsoUtc() }),
    );
    assert(
      "T-E CHECK minutes entières (0 et 1441) refusés en base",
      zeroChk.code === "23514" && (zeroChk.constraint ?? "").includes("prd_time_entries_minutes_chk") && overChk.code === "23514",
      `0 → code=${zeroChk.code}/${zeroChk.constraint} · 1441 → code=${overChk.code}/${overChk.constraint}`,
    );

    // T-F — LE TRIO qui fait l'isolation : rattacher le livrable d'un AUTRE espace du MÊME tenant
    // est refusé par l'application, et le serait par la base si l'application se taisait. En
    // revanche `MATCH SIMPLE` laisse l'entrée « au projet seul » licite — c'est une écriture
    // prévue, pas une faille.
    const d2 = await createDeliverable(tenantA.id, projA2.id, draft("Script de reprise"), author);
    const d2Id = d2.ok ? d2.deliverable.id : "";
    const trioApp = await addTimeEntry(tenantA.id, projA1.id, { minutesInt: 60, deliverableId: d2Id }, author);
    const trioBase = await expectRejection(() =>
      db.insert(prdTimeEntries).values({ tenantId: tenantA.id, kernelProjectId: projA1.id, deliverableId: d2Id, minutesInt: 60, loggedOn: todayIsoUtc() }),
    );
    const projectOnly = await addTimeEntry(tenantA.id, projA1.id, { minutesInt: 15 }, author);
    assert(
      "T-F trio inter-espace refusé (application ET base) · entrée « projet seul » licite",
      !trioApp.ok &&
        trioApp.reason === "not_found" &&
        trioBase.code === "23503" &&
        (trioBase.constraint ?? "").includes("prd_time_entries_deliverable_fk") &&
        projectOnly.ok &&
        projectOnly.entry.deliverableId === null,
      `app=${!trioApp.ok ? trioApp.reason : "ACCEPTÉE(?)"} base=${trioBase.code}/${trioBase.constraint} sansLivrable=${projectOnly.ok ? projectOnly.entry.minutesInt + " min OK" : "REFUSÉE(?)"}`,
    );

    // T-G — La preuve de livraison est contrainte au MÊME tenant par la clé composite. Trois
    // mesures, pas une : le miroir Drizzle prétendait `artifacts.tenant_id` NULLABLE (et
    // justifiait par là qu'un artefact sans propriétaire ne s'attache pas) ; la base réelle a
    // `SET NOT NULL` depuis 0016. La preuve live l'a prise en défaut en 23502 — le miroir est
    // corrigé, et la nullabilité est ici RE-LEVÉE en base plutôt que recitée du code.
    const [tenantIdNullable] = await db.execute(sql`
      SELECT is_nullable FROM information_schema.columns
       WHERE table_name = 'artifacts' AND column_name = 'tenant_id'
    `).then((r) => (Array.isArray(r) ? r : (r as { rows: unknown[] }).rows));
    const foreignArtifact = await createDeliverable(tenantA.id, projA1.id, draft("Preuve d'autrui", { artifactId: artifactB.id }), author);
    const attachBase = await expectRejection(() =>
      db.insert(prdDeliverables).values({ tenantId: tenantA.id, kernelProjectId: projA1.id, title: "Attachement direct", state: "todo", artifactId: artifactB.id }),
    );
    // CONTRÔLE POSITIF : le même chemin avec un artefact du bon tenant doit passer. Sans lui,
    // « refusé » ne prouverait que l'attachement est cassé pour tout le monde.
    const ownArtifact = await createDeliverable(tenantA.id, projA1.id, draft("Preuve conforme", { artifactId: artifactA.id }), author);
    assert(
      "T-G nullabilité mesurée en base · artefact d'un autre tenant non attachable · artefact conforme attachable",
      (tenantIdNullable as { is_nullable?: string } | undefined)?.is_nullable === "NO" &&
        !foreignArtifact.ok &&
        attachBase.code === "23503" &&
        (attachBase.constraint ?? "").includes("prd_deliverables_artifact_fk") &&
        ownArtifact.ok &&
        ownArtifact.deliverable.artifactId === artifactA.id,
      `artifacts.tenant_id is_nullable=${(tenantIdNullable as { is_nullable?: string } | undefined)?.is_nullable} (le miroir disait nullable) · autrui=${!foreignArtifact.ok ? "REFUSÉ" : "ACCEPTÉ(?)"} base=${attachBase.code}/${attachBase.constraint} conforme=${ownArtifact.ok ? ownArtifact.deliverable.artifactId?.slice(0, 8) : "REFUSÉ(?)"}`,
    );

    // T-H — L'avancement est DÉRIVÉ et il REMONTE comme il REDESCEND : deux terminés sur quatre
    // font 50 %, la reprise d'un terminé fait 25 %, sans qu'aucun pourcentage n'écrive nulle part.
    // Population ISOLÉE dans un projet dédié : le compte doit être le SEUL fait de ce qu'on pose
    // ici. Greffé à `projA1`, l'agrégat rendait 3/4 = 75 % — les livrables des assertions
    // précédentes, étrangers à ce test, entraient dans le dénominateur. L'exigence est intacte
    // (un pourcentage absolu attendu), seule la population est rendue close.
    const [projH] = await db
      .insert(kernelProjects)
      .values({ tenantId: tenantA.id, slug: `${slugA}-ph`, name: "Avancement dérivé", createdBy: principalA.id })
      .returning();
    const hIds: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const r = await createDeliverable(tenantA.id, projH.id, draft(`Livrable H${i}`), author);
      if (r.ok) hIds.push(r.deliverable.id);
    }
    if (hIds.length !== 4) die(`T-H : création partielle en H (${hIds.length}/4).`);
    for (const id of hIds.slice(0, 2)) {
      await updateDeliverable(tenantA.id, projH.id, id, { state: "doing" });
      await updateDeliverable(tenantA.id, projH.id, id, { state: "done" });
    }
    const before = await projectSummary(tenantA.id, projH.id, 100);
    // Reprise : `done → doing`, la voie que la matrice autorise précisément pour que le
    // pourcentage ne se fige pas (US2.3).
    const reprise = await updateDeliverable(tenantA.id, projH.id, hIds[0], { state: "doing" });
    const after = await projectSummary(tenantA.id, projH.id, 100);
    assert(
      "T-H avancement dérivé : 2/4 = 50 %, la reprise fait REDESCENDRE à 25 %",
      reprise.ok &&
        before.progress.percent === 50 &&
        before.progress.counts.done === 2 &&
        after.progress.percent === 25 &&
        after.progress.counts.done === 1,
      `avant=${before.progress.percent}% (done=${before.progress.counts.done}/${before.progress.total}) après=${after.progress.percent}% (done=${after.progress.counts.done}/${after.progress.total})`,
    );

    // T-I — Le retard se DÉRIVE sur le jour jugé, et `done` en sort : une livraison faite tard
    // n'est plus une action attendue. Aucun cron, aucune colonne `overdue`.
    const past = "2000-01-01";
    const lateTodo = await createDeliverable(tenantA.id, projA1.id, draft("Échéance passée", { dueOn: past }), author);
    const lateId = lateTodo.ok ? lateTodo.deliverable.id : "";
    await updateDeliverable(tenantA.id, projA1.id, lateId, { state: "doing" });
    const lateRow = await getDeliverable(tenantA.id, lateId);
    const lateDerived = lateRow ? deriveDeliverableState(lateRow, todayIsoUtc()) : null;
    await updateDeliverable(tenantA.id, projA1.id, lateId, { state: "done" });
    const doneRow = await getDeliverable(tenantA.id, lateId);
    const doneDerived = doneRow ? deriveDeliverableState(doneRow, todayIsoUtc()) : null;
    assert(
      "T-I retard dérivé, daté, et `done` exclu du calcul",
      !!lateDerived && lateDerived.overdue === true && lateDerived.asOf === todayIsoUtc() && !!doneDerived && doneDerived.overdue === false,
      `en cours → overdue=${lateDerived?.overdue} asOf=${lateDerived?.asOf} · terminé → overdue=${doneDerived?.overdue} (échéance ${past} toujours passée)`,
    );

    // T-J — La suppression refuse d'emporter du temps relevé, et le dit avec les CHIFFRES lus en
    // base. Après retrait des entrées, la suppression passe et l'historique part en cascade.
    await addTimeEntry(tenantA.id, projA1.id, { minutesInt: 120, deliverableId: lateId }, author);
    await addTimeEntry(tenantA.id, projA1.id, { minutesInt: 120, deliverableId: lateId }, author);
    const readFirst = await getDeliverable(tenantA.id, lateId);
    const blocked = await deleteDeliverable(tenantA.id, projA1.id, lateId);
    const entries = await listTimeEntries(tenantA.id, projA1.id, 100, { deliverableId: lateId });
    for (const e of entries) await deleteTimeEntry(tenantA.id, projA1.id, e.id);
    const eventsBefore = await listDeliverableEvents(tenantA.id, lateId, 10);
    const freed = await deleteDeliverable(tenantA.id, projA1.id, lateId);
    const eventsAfter = await listDeliverableEvents(tenantA.id, lateId, 100);
    assert(
      "T-J suppression protégée par les chiffres, puis libérée · historique en cascade",
      (readFirst?.minutesTotal ?? -1) === 240 &&
        !blocked.deleted &&
        blocked.reason === "has_time" &&
        blocked.minutes === 240 &&
        blocked.entryCount === 2 &&
        freed.deleted &&
        eventsBefore.length >= 3 &&
        eventsAfter.length === 0,
      `minutes=${readFirst?.minutesTotal} refus=${!blocked.deleted ? `${blocked.reason} ${blocked.reason === "has_time" ? blocked.minutes + "/" + blocked.entryCount : ""}` : "ACCEPTÉ(?)"} puis=${freed.deleted ? "supprimé" : "échec"} trace.avant=${eventsBefore.length} après=${eventsAfter.length}`,
    );

    // T-K — LE CŒUR : l'agrégat porte sur la POPULATION ENTIÈRE alors que la liste servie est
    // bornée. Six livrables dont un terminé, demandés avec `limit=2` : la liste servie ne montre
    // aucun terminé (elle rendrait 0 %), la base en compte un sur six (elle rend 16 %). Un
    // pourcentage calculé sur la liste tronquée serait un chiffre faux bien présenté (FR-012).
    const projK = await db
      .insert(kernelProjects)
      .values({ tenantId: tenantA.id, slug: `${slugA}-p3`, name: "Agrégat borné", createdBy: principalA.id })
      .returning();
    const kProject = projK[0];
    const kIds: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const r = await createDeliverable(tenantA.id, kProject.id, draft(`Livrable K${i}`), author);
      if (r.ok) kIds.push(r.deliverable.id);
    }
    if (kIds.length !== 6) die(`T-K : création partielle en K (${kIds.length}/6).`);
    await updateDeliverable(tenantA.id, kProject.id, kIds[0], { state: "doing" });
    await updateDeliverable(tenantA.id, kProject.id, kIds[0], { state: "done" });
    const kSummary = await projectSummary(tenantA.id, kProject.id, 2);
    const listOnly = await listDeliverables(tenantA.id, kProject.id, 2);
    const listPercent = buildProgress(listOnly.map((d) => d.state)).percent;
    assert(
      "T-K agrégat exact sur population entière malgré une liste tronquée",
      kSummary.progress.total === 6 && kSummary.progress.percent === 16 && kSummary.deliverablesTruncated === true && listOnly.length === 2 && listPercent === 0,
      `population=${kSummary.progress.total} done=${kSummary.progress.counts.done} percent=${kSummary.progress.percent}% (1/6 = 16,66 → 16 entier à l'inférieur) · servies=${listOnly.length} → ${listPercent}% si on les croyait · tronqué=${kSummary.deliverablesTruncated}`,
    );

    // T-L — Le cumul se relit depuis les écritures : supprimer une entrée rend le total juste
    // SANS aucune écriture de correction. C'est la preuve que rien ne stocke ce qui se calcule.
    const beforeSum = await sumProjectMinutes(tenantA.id, projA1.id);
    const madeEntry = await addTimeEntry(tenantA.id, projA1.id, { minutesInt: 300 }, author);
    const midSum = await sumProjectMinutes(tenantA.id, projA1.id);
    if (madeEntry.ok) await deleteTimeEntry(tenantA.id, projA1.id, madeEntry.entry.id);
    const afterSum = await sumProjectMinutes(tenantA.id, projA1.id);
    assert(
      "T-L cumul reconstitué par les écritures seules (aucune colonne de total)",
      madeEntry.ok && midSum === beforeSum + 300 && afterSum === beforeSum,
      `avant=${beforeSum} +300 → ${midSum} · entrée retirée → ${afterSum} (aucune écriture de correction)`,
    );
  } finally {
    // Résidu zéro : les tenants sont supprimés, la cascade emporte projets, livrables, temps et
    // traces (les artefacts créés ici aussi, `tenant_id` en cascade). On le COMPTE, on ne
    // l'affirme pas.
    await db.delete(kernelTenants).where(eq(kernelTenants.id, tenantA.id));
    await db.delete(kernelTenants).where(eq(kernelTenants.id, tenantB.id));

    const both = [tenantA.id, tenantB.id];
    const [dRes] = await db.select({ n: count() }).from(prdDeliverables).where(inArray(prdDeliverables.tenantId, both));
    const [tRes] = await db.select({ n: count() }).from(prdTimeEntries).where(inArray(prdTimeEntries.tenantId, both));
    const [pRes] = await db.select({ n: count() }).from(kernelProjects).where(inArray(kernelProjects.tenantId, both));
    const [aRes] = await db.select({ n: count() }).from(artifacts).where(inArray(artifacts.tenantId, both));
    // `prd_deliverable_events` porte son `tenant_id` : la trace se compte donc sur les mêmes
    // tenants, et une cascade mal déclarée laisserait des événements orphelins visibles ici.
    const [eRes] = await db
      .select({ n: count() })
      .from(prdDeliverableEvents)
      .where(inArray(prdDeliverableEvents.tenantId, both));
    const residue =
      Number(dRes?.n ?? 0) + Number(tRes?.n ?? 0) + Number(pRes?.n ?? 0) + Number(aRes?.n ?? 0) + Number(eRes?.n ?? 0);
    console.log(
      `\n  Résidu après nettoyage : livrables=${dRes?.n} temps=${tRes?.n} projets=${pRes?.n} artefacts=${aRes?.n} traces=${eRes?.n}`,
    );
    assert("T-M résidu zéro vérifié", residue === 0, `total=${residue}`);
  }

  console.log(`\n──────────────────────────────────────────────────────────`);
  console.log(`PREUVE LIVE PRODUCTION : ${passed} OK / ${failed} KO`);
  if (failed > 0) {
    console.log(`Assertions en échec : ${failures.join(", ")}`);
    console.log(`\n✗ LA PREUVE LIVE N'EST PAS VERTE.\n`);
    process.exit(1);
  }
  console.log(`\n✅ PREUVE LIVE PRODUCTION VERTE SUR NEON RÉEL.\n`);
  process.exit(0);
}

main().catch((err) => {
  dumpCause(err);
  die(err instanceof Error ? err.message : String(err));
});

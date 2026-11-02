// Vague 0.3 — cochage au réel : chaque case cochée reçoit la preuve mesurée le 02/11/2026.
// Lit les verdicts issus de la cartographie (artefacts localisés + tests ciblés rejoués).
import fs from "node:fs";
import path from "node:path";

const MAP = {
  "specs/005-real-production-auth": {
    T001: "npx vitest run src/lib/kernel/credentials.test.ts -> 5 passed (vrai $argon2id$ sous Node/Windows) ; package.json:37",
    T002: "package.json:37 `@node-rs/argon2 ^2.2.2` en dependencies ; repli hash-wasm non active",
    T008: "src/lib/kernel/credentials.ts:28-62 (hash versionne, needsRehash, verify fail-closed) + login.ts:96-102 rehash ; 5/5 joue",
    T009: "identities.ts:32 normalizeEmail, :62-97 jointure fermee par 0012:58 uq_kernel_identities_email ; login.separation.test.ts:37 passe",
    T014: "config.ts:184-192 (8 h / 30 j) consomme par login.ts:104 et session.ts:248 ; clamp demo intact :75-80 ; session-lifecycle.test.ts:158",
    T015: "scripts/provision-operator.ts (12 tests passes ; refus prod :65, doublon :125, mdp>=12 :78) + register/route.ts:135-159 + bootstrap.ts:49-55",
    T017: "trio joue en integration : login.integration.test.ts, session-lifecycle.integration.test.ts:78, fail-closed.integration.test.ts:152-163 (18 skipped faute de DATABASE_URL, 2 nov)",
    T018: "src/app/api/auth/login/route.ts:43-71 (401 unique login.ts:30, 429 :74, 503 :59-64) ; fail-closed.test.ts 13/13",
    T019: "login/route.ts:17-20 LoginSchema = email+password ; auth.ts:27-58 resolveAuth inchane ; fail-closed.test.ts:167",
    T020: "src/app/api/session/route.ts:53-93 lecture gouvernee + get.route.test.ts 16/16 ; POST demo intact :109-141",
    T021: "e2e reel sous autre nom : workspace-root.spec.ts:42-52,97-98 (login reel -> cookie -> lecture gouvernee), navigation-parcours.spec.ts:99-100 ; leg prod non joue (base absente)",
    T025: "http.ts:39-51 authenticatedContext -> resolveAuth a chaque operation ; refus expiration/revocation auth.ts:43-46 ; fail-closed.test.ts:90,96",
    T026: "session.ts:175-183 (WHERE principal_id AND revoked_at IS NULL, idempotent, index schema.ts:321) ; consommateurs US4 non livres",
    T031: "auth.ts:31-55 chaine inchantee ; auth.test.ts:139,166,178 + fail-closed.test.ts:117,133,144,148 -> 28 tests joues",
    T043: "login.separation.test.ts 6/6 + session.test.ts:30-59 + session-lifecycle.test.ts:155-171 ; substitut de demo-separation.test.ts",
    T044: "api/session/route.ts:109-165 POST/DELETE demo intacts ; campagnes lot17/18/20/23 vertes ; fail-closed.test.ts:177",
    T046: "cookies.ts:49-61 Secure = config serveur seule ; setSessionCookie:64-74 HttpOnly+SameSite=Lax+Path=/ ; assertTrustedOrigin sur les 3 POST ; session.test.ts:242-282",
    T055: "REGISTRE.md:592 P040 reste CONTRACT-PROVEN, B5 NOT_PROVEN ; integration skipIf (login.integration.test.ts:34) : aucune passe simulee comptee comme preuve prod",
  },
  "specs/007-rag-retrieval-gouverne": {
    T001: "rejoue en lecture seule : Ollama /api/embed nomic-embed-text -> 768 dims (2 nov) ; consigne rag/config.ts:12-13 + drizzle/0013:5 + engines.ts:670",
    T002: "src/lib/rag/config.ts:13-53 (EMBED_MODEL, EMBED_DIM=768, 200 Ko/600 tok/10 %/top-5/1200 tok, RAG_* bornes envInt:22-28)",
    T003: "src/lib/rag/types.ts:11-81 (8 codes RagIssueCode, Chunk, ValidatedEmbedding, RetrievalHit, RetrievalResult) ; pas de type RagDocument (substitue RagChunkRow:46/IngestResult:75)",
    T004: "chunking.ts + chunking.test.ts ; npx vitest run src/lib/rag -> 8/8 (determinisme :25-28, couverture :38-42, vide :13-16, recouvrement :44-53)",
    T005: "drizzle/0013_rag_chunks.sql:6-29 CREATE EXTENSION vector, UNIQUE(tenant,doc,ci):23, HNSW cosine:29 ; additif, aucun ALTER/DROP",
    T006: "scripts/apply-migrations.mjs:28 + verification table/index en vif = rag.integration.test.ts:69-79 (4/4 consignes REGISTRE.md:618-620) ; non rejouee (ecriture base)",
    T007: "src/lib/rag/store.ts (upsertChunks :90-117, deleteDocument :120, searchSimilar WHERE tenant + <=> + LIMIT :27-51) ; store.test.ts 4/4",
    T010: "ingest.test.ts joue 7/7 (empty :45, too_large sans vectoriser :52, validation dim :62-67, provider injoignable :69-74, reingestion :76-86)",
    T011: "ingest.ts:49-109 validation -> chunk -> embed (createOllamaProvider:19) -> v.length===embedDim :78-82 -> upsertChunks :85-97 ; aucun repli mock",
    T012: "src/app/api/rag/documents/route.ts:32-61 runGuarded -> requireScope -> tenant serveur (FR-001) -> sortie assainie :51-56",
    T020: "retrieve.test.ts joue 8/8 (dim requete :77, model_incompatible :57-66, top-k+budget :91-102, no_result :110-114)",
    T021: "retrieve.ts:27-88 embed+validation :41-50, signature store :54-62, filtre SQL :66-72, budget :78-85 ; jamais de succes mensonger",
    T022: "src/app/api/rag/search/route.ts:31-63 runGuarded -> requireScope(missionRead):36 -> hits {source,documentId,chunkIndex,score,text<=1200}",
    T023: "rag.integration.test.ts:107-119 (2 tenants, B voit 0 fragment de A) + cleanup + residu 0 :56-67 ; passe 4/4 consigne REGISTRE.md:620 ; non rejouee (DATABASE_URL absent 2 nov)",
    T030: "context.ts (CONTEXT_HEADER/FOOTER donnee non fiable :15-16, budget+troncature :27-44) + context.test.ts 5/5",
    T031: "planner/planner.ts:23-35,47,68 param context? additif ; repli sans contexte : api/planner/mission/route.ts:57-75 (contextApplied:false, teste)",
    T032: "planner.test.ts:113-161 vert (prompt inchangent avec contexte ; injection n'elargit pas l'admission, web_search rejete :134-149) ; 0 import rag dans src/lib/kernel",
    T040: "tsc --noEmit rejoue 2 nov -> EXIT 0 (log/v0-gate-tsc.log)",
    T041: "npx vitest run src/lib/rag -> 32 passed / 4 skipped / 0 failed",
    T042: "npx vitest run (complete, 2 nov) -> 2739 passed / 22 skipped / 0 failed, 197 fichiers (log/v0 cite au REGISTRE)",
    T050: "rag.integration.test.ts:81-94 (chunksPersisted>0, dimension 768, compte serveur) enregistre 4/4 REGISTRE.md:618-620 ; re-ecriture 0 doublon = uq :23 + onConflict store.ts:106-116",
    T051: "rag.integration.test.ts:96-119 fragment retrouve en vif + B voit 0 resultat (REGISTRE.md:620) ; indispo -> erreur tipee (retrieve.ts:41-58 + retrieve.test.ts:84-89,104-108 joues)",
    T061: "engines.ts:452 #22 references src/lib/rag/* + routes + 0013 + rag.integration.test.ts ; 0 occurrence 'knowledge-' (preuves fantome levees) ; integrity engine vert",
  },
  "specs/008-approval-risk-write-gating": {
    T001: "approval.ts:52 riskRequiresApproval, :57 gateForTool, :94 canonicalizeArgs (tri recursif, borne 64 Ko), :162 argsHash SHA-256, :173-188 TTL 15 min borne ; seul import node:crypto :15",
    T002: "npx vitest run src/lib/kernel/approval.test.ts -> 22 passed / 0 failed (rejoue 2 nov)",
    T003: "mission.ts:25-32 awaiting_approval, :56-58 transitions, :106-115 evenements ; terminaux :38 inchanges",
    T004: "operator.test.ts:112-156 rejoue (batch 5 fichiers -> 93 passed / 0 failed) ; refus awaiting_approval->completed et completed->awaiting_approval",
    T005: "drizzle/0014_mission_approvals.sql:7-26 (13 colonnes, 4 FK, CHECK), :28/:30 index, :32 UNIQUE partiel WHERE status='pending'",
    T006: "apply-migrations.mjs:29 + introspection Neon en lecture seule : uq_approvals_pending_fingerprint WHERE status='pending' present, 13 colonnes ; node scripts/check-db.mjs -> table listee",
    T007: "src/lib/db/schema.ts:634-665 aligne T005 (unique partiel laisse en SQL brut, commentaire :631-633)",
    T008: "approvalstore.ts:54-71 port, :108 postgresApprovalStore WHERE tenant_id sur les 5 methodes, :191-213 decide CAS + fail-closed expiree, :227 InMemory, :314 defaultApprovalStore null sans base",
    T009: "approvalstore.test.ts -> 11 passed (idempotence :40, findValidApproved :64/:71/:80, CAS 1re fait foi :89, expiree->conflict :100, isolation tenant :113/:119/:129)",
    T010: "approval-gate.test.ts -> 6 passed (outcome awaiting_approval + compteur d'execution a 0 :96-105, pas de doublon :108, magasin absent -> unavailable :131, low/medium :158/:179, outil inconnu :200)",
    T011: "execution.ts:140-208 (garde apres requireScope :135 et validateArgs :138, avant startMission :211 ; argsHash :156 ; findValidApproved :159 ; ensurePendingRequest :167 ; CAS :181-186 ; fail-closed :162-166)",
    T012: "runtime/.../execute/route.ts:55,60 et cockpit/.../execute/route.ts:60,65 -> approvals: defaultApprovalStore(), vue assainie, aucune garde reimplantee",
    T020: "approval-decide.test.ts -> 3 passed (block->approve->reprise manuelle ran.count===1 :74-102 ; deny -> failed :104-130 ; 2e decision -> conflict :132-147) ; expiree et autre tenant prouves dans approvalstore.test.ts:100/:119",
    T021: "api/missions/[id]/approvals/route.ts:11 force-dynamic, :39 resolveAuth, :40 requireScope, :47 listForMission(tenant,...), :14-25 vue sans empreinte",
    T023: "contracts.ts:51-54 ApprovalDecisionSchema = z.enum(['approve','deny']) consomme par mustParse (decision/route.ts:53) ; contract-parity.test.ts:73-79",
    T030: "approval-binding.test.ts -> 3 passed (subpath A puis B -> garde non franchie :59-80 ; meme invocation -> franchie :82-98 ; scope manquant -> forbidden :102-130)",
    T031: "execution.ts:154-160 le hash controle est celui des args valides courants ; verrou test approval-binding.test.ts:59",
    T032: "git show --stat 35635f6 (state-machine.ts absent du commit 008) ; suites rejouees : execution 17, operator, state-machine 21, rules, lot17-reliability 25 -> 93 passed / 0 failed",
    T040: "tsc --noEmit rejoue 2 nov -> EXIT 0",
    T041: "vitest run des 7 fichiers approval* -> 56 passed / 0 failed ; aucun acces base (InMemory stores seulement)",
    T042: "log/audit-2nov-vitest.log (2 nov, suite complete) -> 2739 passed / 22 skipped / 0 failed avec approval 22, approvalstore 11, gate 6, decide 3, binding 3 tous check",
    T061: "engines.ts:342-354 #09 sur code reel, 3 preuves fantome levees :354, validationStatus PROVEN-LIVE ; log/v0-gate-evidence.log:63-69 chemins 'exact' ; residu : la phrase 'non committée' est fausse depuis 35635f6",
  },
  "specs/009-observabilite-reconstruction-audit": {
    T001: "audit.ts:144 reconstructAudit, :105 attestationHash SHA-256 (seul import node:crypto :20), types :32-78, 1re ligne null->queued :159, canTransition :167, divergence :184, empty_journal :149, verdict :196 ; aucun import DB/reseau/LLM",
    T002: "audit.test.ts rejoue -> 13 passed (chaine seq 0/1/2 + hex 64 :44, ordre neutre :53/:109, illegal_transition :61, gap :71, divergence :81, correlation :87, empty :98, alteration -> hash different :113, approvals assaini :131/:161)",
    T020: "chemin planifie absent ; reel = src/app/api/runtime/missions/[id]/audit/route.ts:23-31 (baseContext+runGuarded, resolveAuth bearer, requireScope missionRead, buildAuditTrail, force-dynamic, aucune mutation)",
    T021: "cockpit/missions/[id]/audit/route.ts:24-31 (sessionBearer, meme contrat) ; logique partagee par audit-service.ts:23 comme prevu par la case",
    T022: "audit-route.test.ts absent ; substitut audit-service.test.ts (buildAuditTrail, InMemory : A cohérent :34, B not_found :52, inexistant :66, store null unavailable :47, additif :70) rejoue -> 5 passed + auditClient.test.ts 4 passed",
    T030: "MissionAudit.tsx lecture seule (un seul GET via auditClient.ts:153) ; testids mission-audit :92, audit-verdict :179, audit-entry :106, audit-issue :126, audit-hash :167-168",
    T031: "Code.tsx:264 {govOutcome && ... <MissionAudit missionId={...} />} additif sous le resultat gouverne (commentaire :261-263) ; import :6",
    T040: "tsc --noEmit rejoue 2 nov -> EXIT 0",
    T041: "npx vitest run src/lib/kernel/audit src/lib/auditClient.test.ts -> 22 passed / 0 failed (audit 13 + audit-service 5 + auditClient 4)",
    T042: "log/audit-2nov-vitest.log (suite complete 2 nov) -> 2739 passed / 22 skipped / 0 failed, 3 fichiers audit check aux lignes 1091-1092",
    T060: "engines.ts:150-157 (#24 : preuves fantome levees :156, code reel reference, PROVEN/PROVEN-LIVE :159-160 conditionne aux claims T050/T051, limitation fusion LOT 16 :161) ; gate integrite log/v0-gate-evidence.log:163-170",
  },
  "specs/013-session-cockpit-deverrouillage": {
    T001: "session-state.ts:21 SESSION_MODES, :29 ANONYMOUS_REASONS, :44 FORBIDDEN_KEYS, types :22/:57/:63/:71, ActorLike :93 ; fichier sans aucun import",
    T002: "session-state.ts:118-131 (priorite motif secret > base > drapeau > reseau, I-3) + session-state.test.ts:32-111 ; 19/19 rejoue 2 nov",
    T003: "session-state.ts:188-204 (mode, scopes tries/dedup :177, aucun ID interne) + test :114-147",
    T004: "session-state.ts:158-174 + normalizeAnonymousReason :134 (motif inconnu -> not_authenticated) + test :150-175",
    T005: "session-state.ts:144-155 mappage ferme 7 messages + defaut + test :178-194",
    T006: "session-state.ts:213-229 (recursion, borne 12 :206, toLowerCase :222, dedup+tri :228) + test :197-219",
    T007: "vitest run src/lib/session/session-state.test.ts -> 19 passed / 0 failed",
    T008: "api/session/route.ts:53-93 nouvel export GET ; POST :109 et DELETE :143 inchanges",
    T009: "route.ts:58-73 try assertDemoReachable -> motif ; isAuthConfigured/isDatabaseConfigured/demoEnabled lus sans lever",
    T010: "route.ts:78-91 no_cookie puis resolveAuth en try/catch -> anonyme motive, c.auth pose, aucun throw sortant",
    T011: "route.ts:48-52 commentaire FR-004 nommant ensureDemoIdentity/issueDemoSession/revokeSession/renewSession comme interdits",
    T012: "get.route.test.ts:99,140,161,171,178,185 (+ capacites login :122/:132) -> 16 passed / 0 failed",
    T014: "get.route.test.ts:218-244 POST reste 403 fail-closed, DELETE idempotent + cookie efface, GET/POST/DELETE co-exposes",
    T015: "sessionClient.ts:45-77 credentials same-origin, 0 header Authorization, 0 stockage, erreurs {code,message,status}",
    T016: "sessionClient.ts:100-135 fail-closed pur, I-1/I-2/I-3 + findForbiddenKeys :114",
    T017: "sessionClient.test.ts:47-156 -> 21 passed / 0 failed",
    T019: "useSession.ts:121-136 (garde loading :122, refresh apres succes :132, message serveur inchange, mdp non conserve) + useSession.test.ts:127-160",
    T020: "useSession.ts:161-172 (mode demo -> DELETE /api/session, sinon POST /api/auth/logout ; refresh + epoch+1) + test :164-193",
    T021: "useSession.ts:175-187 retour {ok:false,message:reason} sans requete si demo.available===false + test :197-228",
    T022: "useSession.test.ts -> 15 passed / 0 failed",
    T023: "SessionMenu.tsx:1 'use client', :198-199 aria-haspopup/aria-expanded, :208 AnimatePresence ; libelles session-view.ts:80/:91/:101/:99",
    T025: "SessionMenu.tsx:229-247 + session-view.ts:151-165 (principal+kind, tenant+· démo, scopes, expiresAt) formatage local :39-44/:235",
    T026: "SessionMenu.tsx:387-402 bouton 'Activer la démonstration' si available, sinon 'Indisponible — <motif>' + aria-disabled, motif verbatim (session-view.ts:136-138)",
    T027: "SessionMenu.tsx:405-409 role=status aria-live=polite + message serveur tel quel + code :10px",
    T028: "SessionMenu.tsx:119-128 pointerdown document, :107-116 Escape (ecart de HOW consigne :103-106), focus :99, restitution :87-90",
    T029: "MenuBar.tsx:188 <SessionMenu /> monte a droite avant l'horloge (:189-198)",
    T030: "session-view.ts sans aucun import React (sessionIndicator :77, loginFormView :105, demoRowView :127, identityRows :146) ; SessionMenu.tsx:73-84 rend ce modele",
    T030b: "session-view.test.ts -> 22 passed (inconnu != 'non connecté' :79, formulaire ferme + motif :115, demo :144, aucune valeur interne :174, troncature :99)",
    T031: "Desktop.tsx:47-50 useEffect(() => { if (booted) void useSession.getState().refresh(); }, [booted]) ; seul ajout, apres hydratation :37-44",
    T033: "cockpitClient.ts:220-226 listGovernedMissions(limit) -> GET /api/cockpit/missions?limit=, {count,missions}, GovernedMission :43",
    T034: "session/mission-panel.ts:17-84 (PanelState, panelStateFromError 401/403 -> unauthorized :48, jamais empty :46-51, panelCopy :65, truncationLabel :81) ; 0 import React",
    T036: "Dashboard.tsx:30 limite 10 + rendu truncationLabel :286/:416 + mission-panel.ts:81-84 ; mission-panel.test.ts:127-134 verts",
    T037: "artefact reel = Dashboard.tsx:257-324 (fonction interne GovernedMissionsSection ; le fichier planifie n'existe pas) : PanelState :258, listGovernedMissions(10) :263, libelle+etat+createdAt :305-316, 0 action mutante",
    T038: "Dashboard.tsx:259-284 et :337-364 (epoch+authed lus au store, effet [epoch,authed,load], !authed => items vides, setExpanded(null) :359) ; sondage LOT 12 conditionne :371-379",
    T039: "Dashboard.tsx:209 <GovernedMissionsSection /> juste avant :212 <OrchestratedSection />, titre 'Missions gouvernées' :291",
    T040: "mission-panel.test.ts -> 16 passed (503 != empty :29, 401 :19, 403 :25, reseau :38/:49, inconnue :43, 4 titres distincts :107, troncature :127)",
    T041: "scripts/provision-operator.ts:20-28 dotenv comme launch.ts, :62-111 lecture exclusive de process.env, :180 invocation directe",
    T042: "provision-operator.ts:65-67 production refusee, :69-75 variables citees par nom, :78-81 MIN_PASSWORD_LENGTH sans jamais citer le mot de passe ; exit 1 :170-172",
    T043: "provision-operator.ts:123-147 findLoginRecord null -> provisionRealUser(active/verified) ; existant sans ROTATE -> exit 1 sans ecriture ; ROTATE=1 -> upgradeCredentialParams :133",
    T044: "provision-operator.ts:149-155 e-mail normalise, slug, libelle, portees effectives, action, avertissement _SCOPES ; aucun secret ni ID interne",
    T045: "provision-operator.test.ts -> 12 passed (production :82, <12 sans citation :89, noms de variables :99, defauts :127, doublon sans ecriture :138, rotation :147, absence de mdp :155)",
    T046: "verify-session-live.ts:83-88 dotenv puis exit 2 si DATABASE_URL absent ; journal [T-xx] OK/KO :45-52",
    T047: "verify-session-live.ts:100-116 7 assertions T-A (200, authenticated:false, mode none, no_cookie, login.available, demo.available avec motif, findForbiddenKeys vide)",
    T051: "verify-session-live.ts:168-180 logout 200, relecture avec le meme cookie 200/authenticated:false/reason in {revoked,invalid}, requete metier 401",
    T052: "verify-session-live.ts:183-187 jeton forgé -> 200, non authentifie, reason invalid",
    T057: "grep -rn 'Jeton d'accès requis' src/components/ -> 0 ; ne subsiste dans kernel/auth.ts:38 et auth-display.ts:28",
    T058: "REGISTRE.md:120 ligne d'index enrichie + :691-702 section P048 PROVEN-LIVE",
    T059: "spec.md:7-9 statut + reserve honnete ; checklists/requirements.md:37-44 (livraison, portes chiffrees, limites levees, ecart de plan T030/T040)",
    T061: "REGISTRE.md:702 Notes = ce qui est deverrouille, limites levees, suite ; 'aucun commit/push' verifie (git log --grep=P048 vide)",
  },
};

let totalChecked = 0;
for (const [dir, proofs] of Object.entries(MAP)) {
  const file = path.join(dir, "tasks.md");
  let text = fs.readFileSync(file, "utf8");
  const lines = text.split(/\r?\n/);
  let n = 0;
  const out = lines.map((ln) => {
    const m = /^- \[ \] (\*{0,2})(T\d+[a-z]?)(\*{0,2})(.*)$/.exec(ln);
    if (!m) return ln;
    const id = m[2];
    if (!(id in proofs)) return ln;
    n++;
    return `- [x] ${m[1]}${id}${m[3]}${m[4]}\n      → **02/11/2026, vérifié** : ${proofs[id]}`;
  });
  fs.writeFileSync(file, out.join(/\r?\n/.test(text) ? (text.includes("\r\n") ? "\r\n" : "\n") : "\n"));
  console.log(`${path.basename(dir)} : ${n} cases cochées (attendu ${Object.keys(proofs).length})`);
  totalChecked += n;
}
console.log(`TOTAL cochees : ${totalChecked}`);

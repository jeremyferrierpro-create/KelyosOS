# Research 051 — Phase 0 (consolidation des précédents, 0 inconnue)

La spec n'a **aucun** `NEEDS CLARIFICATION` (relecture : `log/v13-spec051-relecture.log`,
12 [OK]/0 rouge). Chaque choix ci-dessous est un précédent **mesuré** dans le dépôt, pas une
préférence ; les alternatives écartées sont dites.

## R-1 — Injection du tenant dans un outil d'écriture

**Decision**: étendre le patron `mail.*` (`execution.ts:142-144`) à `crm.*` : le serveur
injecte `tenantId` (+ `createdBy` = principal) dans les args après `validateArgs` ; le schéma
de l'outil les déclare en clés serveur, refusées côté client.
**Rationale**: une seule validation (celle du noyau), tenant jamais venu des arguments ou du
texte du modèle ; précédent prouvé (outils mail, tests d'injection existants).
**Alternatives écartées**: (a) `ToolRunContext.auth` — changerait le contrat de **tous** les
outils (non-additif) ; (b) outil llamant la route HTTP — double garde, double réseau, aucune
raison.

## R-2 — Déclenchement de l'approbation

**Decision**: `risk: "high"` sur `crm.contact.create` ; la garde #09 existante
(`execution.ts:155-214`) fait le reste (empreinte outil+args, TTL 15 min, `awaiting_approval`,
reprise humaine).
**Rationale**: zéro modification de #09 ; `riskRequiresApproval` est la porte documentée
(`approval.ts:52-54`).
**Alternatives écartées**: garde vocale ad hoc — serait une seconde gouvernance, interdite
(FR-007, D-2).

## R-3 — Transport du Brain Ollama

**Decision**: route serveur gouvernée `POST /api/brain/ollama` (bouclage, `mission:read`,
modèle validé contre `KNOWN_OLLAMA_MODELS`), appelée par `think()` ; échec = sentinelle nommée
à l'écran, pas `null` → simulation.
**Rationale**: le navigateur ne parle pas à Ollama en direct (CORS/gouvernance bouclage) ;
la liste fermée est validée côté serveur comme `/api/voice/ask`.
**Alternatives écartées**: appel direct navigateur→11434 (contourne la garde de modèle) ;
réutiliser `/api/voice/ask` (sémantique Q/R vocale, pas agents).

## R-4 — Persistance de la clarification

**Decision**: état éphémère dans le store (zustand), borné ≤ 5 questions, perdu au reload
(dit à l'écran) ; aucune table (D-8).
**Rationale**: la spec l'exige (FR-012) ; une table serait une migration + un acte de base,
sans besoin démontré.
**Alternatives écartées**: table `voice_proposals` — promesse non demandée, coûterait l'acte
P11 élargi.

## R-5 — Modèle NeuTTS gated

**Decision**: hors code ; acte du propriétaire (demande d'accès HF puis jeton). Le sidecar
nomme le refus (403 mesuré avec jeton valide, `log/v13-hf-token-check.log`), le repli
navigateur 050 reste actif.
**Rationale**: `gated: "auto"` des deux variantes (safetensors et GGUF, vérifié API HF) ;
aucun contournement légitime côté code.
**Alternatives écartées**: autre modèle non gated — le propriétaire a choisi NeuTTS français ;
l'agent ne nomme pas de fournisseur/modèle de substitution.

## R-6 — Audio de référence du sidecar

**Decision**: `docs/neutts/samples/juliette.wav` existe ; le défaut du sidecar
(`samples/juliette.wav`, relatif à la racine) sera satisfait par **copie** à l'activation
finale (E-3, acte local approuvé « Activer NeuTTS »), pas par changement de code 051.
**Rationale**: le clone fourni par le propriétaire porte l'échantillon ; le sidecar 050 est
conservé tel quel (FR-013).

## R-7 — Priorité grammaire / routeur

**Decision**: le client n'appelle `/api/voice/propose` que sur `unknown` de la grammaire ;
la route refuse explicitement une phrase reconnue par la grammaire (`grammar-first`) au cas
où un client l'envoie quand même.
**Rationale**: D-7, double garde (client + serveur) ; le refus `mission.execute` reste local,
zéro réseau (patron P059, `useKelyos.ts:826-834`).
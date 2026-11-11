# Audit profond Kelyos — état des lieux réel (10/11/2026)

**Demande** : « Il y a eu des implémentations. Rien n'est fonctionnel. Fais-moi un rapport. »
**Méthode** : trois couches vérifiées séparément — (1) les portes rejouées sur l'arbre réel, (2) le
runtime observé **dans un navigateur** sur l'instance qui tourne (`localhost:3777`), (3) les documents
récents relus et confrontés au code. Aucune étiquette de registre n'est tenue pour acquise.
**Aucune écriture** : ni base, ni disque atelier, ni commit. Les seules actions furent des lectures, des
tests, et un parcours navigateur en lecture.

---

## 1. Verdict en une page

**« Rien n'est fonctionnel » est faux au sens strict, mais vrai au sens vécu.** Mesuré :

- Le serveur tourne, la base est configurée et répond, le bureau s'affiche avec **16 applications**,
  le moteur de diagrammes rend un vrai SVG dans le navigateur (testé à la main, preuve § 4).
- **3 695 tests unitaires passent** ; le TypeScript compile sans erreur.
- MAIS : **le navigateur n'a aucune session**. Sans connexion, tout ce qui est serveur répond
  **401** : 0 mission, 0 artefact, cockpit vide, applications qui dépendent des données = coquilles
  vides. Le mode démonstration est **désactivé** sur l'instance qui tourne. C'est très probablement
  ce que vous voyez : un bureau joli qui ne fait rien.
- MAIS : le « cerveau » IA est en grande partie **hors service sur ce poste** : WebLLM local échoue
  (WebGPU `f16` refusé → repli en simulation), OpenAI/Anthropic sans crédits, Gemini/Groq modèles par
  défaut retirés (404), xAI clé invalide ; **OpenRouter est le seul fournisseur mesuré OK**, Ollama
  local revendiqué. « Talk to Kelyos » ne peut donc pas répondre intelligemment par défaut.
- MAIS : le mail **ne peut pas envoyer** (aucun transport SMTP, aucune clé `KELYOS_SMTP_*`) — il est
  « CONTRACT-PROVEN », pas live.
- MAIS : l'arbre est **rouge par endroits et non consolidé** : 3 tests en échec (des gardes qui
  mordent, pas des fonctions cassées), **787 fichiers modifiés/non suivis non commités**, et les
  registres/docs décrivent un état qui n'existe plus (12 applications écrites, 16 réelles ; 78 voies
  écrites, 87 sur disque).

**La chaîne du vécu** : implementations réelles → mais session absente + fournisseurs IA morts +
registres en retard → l'utilisateur ouvre l'app, voit 0 partout, rien ne répond → « rien ne marche ».

---

## 2. Ce qui est mesuré FONCTIONNEL (preuves rejouables)

| Fait | Preuve |
|---|---|
| TypeScript compile, 0 erreur, à froid | `log/v12-audit-g1-tsc.log` — `G1_EXIT=0`, 1 ligne |
| Socle de tests : **3 695 passed / 22 skipped / 3 failed** (287 fichiers) | `log/v12-audit-g3-vitest.log` — les 3 rouges sont analysés § 3 |
| Serveur dev actif sur `localhost:3777`, HTTP 200 | instance existante (PID 11272), non tuée ; ma tentative sur un autre port a refusé (« Another next dev server is already running ») |
| Santé du noyau : `status ok`, `authConfigured: true`, `dbConfigured: true` | `GET /api/runtime/health` rendu le 10/11 à 10:12 |
| La base est réelle et lisible : **10 comptes opérateurs**, dont **« Jérémy » (espace `kelyos-jeremy`), actif, vérifié, portées complètes** (`mission:read/write`, `tool:execute`, crm/erp/production/mail…) | `node … scripts/operator-account.ts --list` → `log/v12-audit-operator-list.log` (adresses masquées par l'outil, lecture seule) |
| Le bureau s'affiche : dock **16 applications** (Kelyos, Agents, Dashboard, Espaces, CRM, ERP, **Production**, Code Runner, Terminal, Files, **Diagrammes**, **Maquettes**, Notes, **Agenda**, Settings, **Mail**), fenêtres ouvrables | snapshot navigateur + `log/v12-audit-navigateur-diagrammes.png` |
| **Diagrammes : le moteur local fonctionne vraiment** — un `flowchart` saisi produit un SVG de 4 nœuds / 4 liaisons, boutons d'export activés, alternative textuelle correcte | test manuel dans le navigateur le 10/11 à 10:12 (snapshot + capture) |
| L'infrastructure d'authentification existe : voies `auth/login`, `auth/register`, `auth/logout`, formulaire de connexion dans le menu | arborescence `src/app/api/auth/` + dialogue « Non connecté » observé |

## 3. Ce qui est mesuré CASSÉ ou BLOQUANT

### 3.1 Le mur de session — le blocage n°1 du « rien ne marche »

Observé dans le navigateur, sans connexion :
- console : `Hydratation Neon ignorée : Jeton d'accès requis`, **401** sur `/api/missions?limit=50`
  et `/api/artifacts?limit=100` ;
- menu : **« Non connecté · Aucune session présentée »**, compteurs **0 missions / 0 artifacts** ;
- dialogue de connexion : formulaire e-mail/mot de passe, et **« Démonstration : Indisponible —
  Mode démonstration désactivé (KELYOS_DEMO_ENABLED requis, hors production) »**.

Conséquence : toutes les applications qui lisent le serveur (cockpit, CRM, ERP, Production, Mail,
Fichiers, artefacts…) apparaissent vides. **Ce n'est pas une panne, c'est une porte fermée** — mais
rien à l'écran ne guide vers la solution. Le compte pour entrer existe (§ 2) ; son mot de passe est
dans votre gestionnaire de mots de passe, je ne l'ai pas et ne le cherche pas.

### 3.2 Trois tests rouges — des gardes qui mordent, pas des fonctions cassées

`log/v12-audit-g3-vitest.log` :
1. `src/lib/mail/navigation.test.ts:8` — attend **15** applications, en trouve **16** : l'application
   **Production** a été ajoutée après l'écriture de la garde, sans l'étendre.
2. `src/lib/db/migrations/apply-all-plan.test.ts:252` — attend **30** entrées de journal, en trouve
   **31** : la migration **0034_calendar_events** a été ajoutée sans mettre la garde à jour.
3. `src/lib/db/migrations/journal.test.ts:112` — **0034_calendar_events n'a pas sa ligne de
   provenance** (date sans source écrite), ce que la garde P072 refuse à juste titre.

Lecture honnête : les fonctions Mail/Agenda/Production ne sont pas nécessairement cassées ; c'est
**l'implémentation hors processus** qui a laissé les gardes derrière elle. La correction est
additive (étendre les gardes, écrire la provenance), **jamais** un affaiblissement.

### 3.3 Le cerveau IA — mesuré par les sondes du 08/11, confirmé par l'aveu du 10/11

`docs/AUDIT-MOTEURS-2026-11-08.md` (sondes réelles) + `docs/AVANCEMENT-2026-11-10.md` :
- **OpenAI / Anthropic : sans crédits** ; **Gemini / Groq : modèles par défaut 404 (retirés)** ;
  **xAI : clé invalide** ; **OpenRouter : OK** (seul).
- **WebLLM local : l'installation du modèle échoue sur ce poste** (WebGPU `f16` refusé) → `think()`
  **retombe en `sim`** (simulation). C'est écrit noir sur blanc dans l'avancement du 10/11.
- Ollama `qwen3:1.7b` sur `127.0.0.1:11434` revendiqué (`VOIX-QR-OLLAMA`), non revérifié ici.
- La voix « ouvre / prémais **n'exécute jamais** » (aveu du 10/11) — le pilotage par voix est un
  ouvre-porte, pas un exécuteur.

### 3.4 Le mail ne peut pas envoyer

`AUDIT-MOTEURS` : moteur #18 = **CONTRACT-PROVEN** seulement. **Transport SMTP absent**, aucune clé
`KELYOS_SMTP_*`, statuts `sent`/`failed` volontairement jamais écrits. La réception Gmail est
« implementée, contrat prouvé », la voie live **non rejouée** (`verify-gmail-live.ts` reste à écrire).

### 3.5 L'arbre n'est pas consolidé

- **787 fichiers** modifiés ou non suivis (`git status --porcelain | wc -l`), dernier commit
  `2476471` (docs vague 0). Des unités entières (049 messagerie, 050 voix, 042 production, maquettes)
  sont dans l'arbre **sans commit**.
- Les registres disent **12 applications / 78 voies / 29 migrations** ; le réel mesure **16
  applications** (`src/lib/apps.ts:3-22`), **87 voies API** (`find src/app/api -name route.ts`),
  **31 entrées de journal** (migration 0034 incluse). `specs/032` y est « admis, non joué » alors que
  `maquettes` est codé et visible dans le dock. **L'état des lieux officiel est en retard sur le réel.**

## 4. Ce que je n'ai PAS pu vérifier (dit, pas tu)

- **Le parcours connecté** : sans le mot de passe du compte Jérémy, je n'ai pas ouvert de session.
  Tout ce qui dépend du login (cockpit peuplé, missions gouvernées, CRM/ERP avec données, approbations)
  est **non vérifié dans cette passe**, pas déclaré cassé.
- **Playwright / G7** : non rejoué dans cette passe (l'instance dev qui tourne partagerait son `.next` ;
  le dernier chiffre documenté est 96 passed / 4 skips, daté du 08/11).
- **Le build G8** : non rejoué (même raison de contention `.next`) ; dernier chiffre documenté :
  `BUILD_EXIT=0`, 78 voies — dénominateur dépassé par le réel (87).
- **Ollama, sidecar TTS, WebLLM** : non re-testés sur le poste ; je cite les aveux et sondes existants.
- **Maquettes / Production / Mail en détail** : ouverts dans le dock, non parcourus fonction par
  fonction dans cette passe (le rapport priorité au diagnostic global).

## 5. Contradictions des documents (relevées, pas effacées)

| Contradiction | Sources |
|---|---|
| Voix « PROVEN-LIVE + barge-in livré » (08/11) vs « n'exécute jamais, retombe en sim, WebLLM cassé » (10/11) | `AUDIT-MOTEURS` ↔ `AVANCEMENT` |
| 12 applications (08/11) vs « Production = 16ᵉ app » (10/11) vs 16 mesurées aujourd'hui | `AUDIT-COMPLET` ↔ `VOIX-QR-OLLAMA` ↔ `apps.ts` |
| « specs 042 vide, à cadrer » vs « specs 050/042 écrites » le même jour ; le dossier `specs/042-production-web/` existe | `AVANCEMENT` ↔ `VOIX-QR-OLLAMA` |
| Guide : « initialise `.env.local` automatiquement » vs `launch.ts` qui ne le **crée jamais** ; `npm run setup` = `launch --setup` mais le script **ignore argv** | `GUIDE-DEMARRAGE` ↔ `scripts/launch.ts` |
| « E2E orbe docké + Q/R interceptée : reste à faire » vs « Portes finales 3/3 » dans le même document | `VOIX-QR-OLLAMA` (contradiction interne) |
| `AUDIT-COMPLET` (08/11) : « auth réelle non démarrée, 37/55 tâches ouvertes » — or des comptes réels existent et les voies login/register sont là | le réel a dépassé le document sans le mettre à jour |

## 6. Priorités recommandées (dans l'ordre, rien n'est fait sans votre accord)

1. **Ouvrir une session** — le geste qui peut tout débloquer : se connecter avec le compte
   « Jérémy » (mot de passe dans votre gestionnaire), ou lancer une instance dev avec
   `KELYOS_DEMO_ENABLED=1`. Puis refaire le parcours connecté : c'est la seule façon de savoir si
   « rien ne marche » vient de la porte fermée ou de l'intérieur. **Je peux rejouer l'audit connecté
   dès qu'une session est ouverte dans le navigateur.**
2. **Réparer les 3 gardes rouges** additivement (étendre 15→16 et 30→31, écrire la provenance de
   0034) — jamais les affaiblir. Petit chantier, arbre qui redevient vert.
3. **Consolider l'arbre** : commit par lots des 787 fichiers (uniquement sur votre demande explicite),
   puis remettre les registres à l'heure du réel (16 apps, 87 voies, unités 049/050/042 jouées hors
   ordre canonique — le fait doit être dit, pas maquillé).
4. **Trancher la voie IA** (décision propriétaire) : Ollama local réellement installé et testé, ou
   OpenRouter (seul fournisseur mesuré OK). Sans ça, « Talk to Kelyos » restera une simulation.
5. **Mail** : l'envoi réel exige un transport SMTP et des clés — acte propriétaire, pas avant.
6. **Rendre la porte d'entrée lisible** : aujourd'hui un utilisateur non connecté voit « 0 » partout
   sans comprendre pourquoi. Un message « Connectez-vous pour voir vos données » avec le chemin de
   connexion vaudrait mieux que le silence (petit chantier d'écran, invariant 11).

## 7. Preuves nommées de cette passe

- `log/v12-audit-g1-tsc.log` (G1 exit 0) · `log/v12-audit-g3-vitest.log` (3 695/22/3, détails des rouges)
- `log/v12-audit-operator-list.log` (10 comptes, lecture seule, adresses masquées)
- `log/v12-audit-devserver.log` (refus du second serveur, instance 3777 nommée)
- `log/v12-audit-navigateur-diagrammes.png` (capture du rendu réel)
- Documents relus : `AVANCEMENT-2026-11-10`, `VOIX-QR-OLLAMA-2026-11-10`, `AUDIT-COMPLET-2026-11-08`,
  `AUDIT-MOTEURS-2026-11-08`, `GUIDE-DEMARRAGE-KELYOS`, `scripts/launch.ts`, `scripts/operator-account.ts`.

**Honnêteté de la passe** : je n'ai rien écrit en base, rien commité, tué aucun processus, lu aucune
valeur de `.env.local`. Le compte Jérémy existe avec les bonnes portées : la première question n'est
pas « le code marche-t-il ? » mais « êtes-vous connecté quand vous regardez ? ».
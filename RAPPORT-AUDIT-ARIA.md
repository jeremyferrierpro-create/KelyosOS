# Rapport d'audit — ARIA

**Dépôt :** `D:\ALL_JARVIS\aria` · **Commit audité :** `bf2fe48` · **Version :** 1.0.0 · **Licence :** Apache-2.0
**Date :** 23 octobre 2026 · **Environnement :** Windows 11, Node 24.21.0, Next.js 16.2.6, Chrome/Edge
**Objet :** audit technique complet, vérification des promesses produit, guide d'installation et d'utilisation.

---

## 1. Synthèse exécutive

ARIA est une **très belle démonstration front-end** : un bureau macOS-like crédible, animé, avec gestion de fenêtres, dock, Spotlight, sept agents animés, exécution réelle de JavaScript et de Python dans le navigateur, recherche web réelle et génération d'images. La qualité visuelle et l'attention au détail sont nettement au-dessus de la moyenne des projets « AI OS ».

En revanche, le projet est **un prototype impressionnant, pas encore un système d'exploitation IA**. Le cœur « intelligence » est majoritairement **simulé** : le plan de mission est dérivé de regex et de templates, les sorties des agents sont des textes pré-écrits, la synthèse finale est toujours générée par le même template (même avec un vrai LLM), et le graphe d'agents n'exploite pas les dépendances qu'il déclare : l'ordre d'exécution est codé en dur.

Trois défauts sont bloquants pour une diffusion sérieuse :

1. **Perte de données** : les artefacts `.md` de mission sont enregistrés avec des **sections vides** pour chaque agent (le bug le plus visible du produit phare).
2. **Navigation cassée sur le déploiement public** : le menu « About Aria » ouvre `/about` sans `basePath`, ce qui renvoie une **404** sur `sumanthkm.com/aria`.
3. **Exécution de code non isolée et automatique** : le code produit par le LLM est exécuté sans confirmation, dans un Worker qui a accès au réseau ; Pyodide, lui, n'est pas confiné du tout et peut lire `localStorage` (donc la clé API).

### Notes sur 10

| Axe | Note | Commentaire |
|---|---:|---|
| Build / outillage | 9 | `lint`, `tsc`, `test`, `build` passent ; CI présente |
| Design / UX | 9 | Bureau, animations, cohérence visuelle excellents |
| Fonctionnel réel | 6 | Beaucoup de choses marchent, mais le cœur est simulé |
| Architecture | 5 | Simple et lisible, mais très en dessous de `ARCHITECTURE.md` |
| Tests | 3 | 17 tests, 2 fichiers, aucun test de l'orchestrateur |
| Sécurité | 4 | Clé en clair, proxy ouvert, code non isolé, pas de rate-limit |
| Performance | 5 | 361 Ko de JS au premier chargement, 5,9 Mo de chunk WebLLM, 63,7 Mo d'images |
| Accessibilité | 5 | Lighthouse 88/87, contraste insuffisant, zoom bloqué |
| Documentation | 5 | README soigné mais surpromet ; `ARCHITECTURE.md` décrit un produit inexistant |

### Les cinq risques principaux

| # | Risque | Gravité | Référence |
|---|---|---|---|
| 1 | Artefacts de mission corrompus (sections vides) | **P0** | `src/store/useAria.ts:501-503` |
| 2 | Lien `/about` cassé en production statique | **P0** | `src/components/os/MenuBar.tsx:87` |
| 3 | Exécution automatique de code non isolé (+ accès réseau) | **P0** | `src/lib/runtime/exec.ts`, `useAria.ts:403-416` |
| 4 | Clé API en clair dans `localStorage` + promesse de confidentialité fausse | **P1** | `src/store/useOS.ts:240`, `Settings.tsx:266` |
| 5 | Aucune annulation/erreur/timeout : l'UI peut se bloquer définitivement | **P1** | `src/store/useAria.ts:192-300` |

---

## 2. Périmètre et méthode

### 2.1 Ce qui a été fait

- Lecture intégrale des 49 fichiers TypeScript/TSX (6 240 lignes), du README, de `ARCHITECTURE.md`, des ADR, des workflows CI.
- Installation propre (`npm ci`), vérification des types, lint, tests, build de production.
- Lancement réel de l'application en développement (`:3000`) **et** en production (`:3001`), navigation et interaction dans un navigateur piloté.
- Exécution de missions réelles, inspection de `localStorage`, reproduction des bugs.
- Mesures Lighthouse, analyse des bundles, audit des dépendances, inspection des images publiques.
- Aucun fichier existant du dépôt n'a été modifié : seul ce rapport a été ajouté.

### 2.2 Résultats des commandes

| Commande | Résultat | Détail |
|---|---|---|
| `npm ci` | ✅ | 419 paquets, ~20 s, lockfile respecté |
| `npm run lint` | ✅ | 0 erreur, 0 warning |
| `npx tsc --noEmit` | ✅ | 0 erreur (strict) |
| `npm test` | ✅ | **17/17** tests, 2 fichiers, ~906 ms |
| `npm run build` | ✅ | Next 16.2.6 Turbopack, compilation 5,6 s |
| `npm audit --omit=dev` | ❌ | **6 vulnérabilités** : 1 critique, 4 hautes, 1 modérée |

> Note : sous PowerShell, `npm run build` peut sortir avec le code 1 alors que le build réussit. C'est un artefact de `npm` qui écrit sur `stderr` (l'avertissement « edge runtime »), pas un échec de compilation.

### 2.3 Limites de l'audit

- Aucun appel facturé à OpenAI/Anthropic n'a été effectué : le chemin « API key » a été validé au niveau du code et par la réponse `400 Missing API key` du proxy. Le comportement factuel d'un vrai modèle n'a donc pas été mesuré de bout en bout.
- Les scores Lighthouse sont des mesures locales sur le build de production, pas un audit terrain (CrUX).
- Le modèle local (0,4 à 1,2 Go) n'a pas été téléchargé pendant l'audit : le chargement paresseux et la détection WebGPU ont été vérifiés, pas la qualité des réponses locales.

---

## 3. Architecture réelle (telle qu'implémentée)

### 3.1 Flux d'exécution d'une mission

```
Assistant / Spotlight / Terminal
        │  sendChat(texte)  ou  runMission(goal)
        ▼
  isMission(texte)  ── regex anglais (research|build|write|design|…)
        │
        ▼
  runMission(prompt)
        │
        ├─ planMission(prompt)        ← template statique, 3 à 6 sous-tâches
        │     └─ retourne { title, subtasks }  (const local)
        │
        ├─ Atlas planifie (sortie simulée ou LLM)
        ├─ Cœur : Promise.all(...)    ← parallélisme réel, sans dépendances
        ├─ Echo relit
        │
        ├─ think() → brain local (WebLLM) | API (proxy /api/chat) | null
        │        └─ si null → simulateOutput() (texte pré-écrit)
        │
        ├─ outils réels :
        │     • Sage  → searchWeb(prompt) → /api/search (DDG + Wikipedia)
        │     • Forge → runJs(code extrait du markdown) dans un Worker
        │     • Iris  → generateImageUrl() → /api/image (Pollinations)
        │
        ├─ typeStream() → effet machine à écrire, avec écriture localStorage à chaque tick
        │
        └─ synthesize(prompt)   ← TOUJOURS un template statique
```

### 3.2 Où vivent les données

| Store | Clé `localStorage` | Contenu persisté | Non persisté |
|---|---|---|---|
| `useOS` | `aria-os` | `settings` (dont **`apiKey` en clair**) | fenêtres, notifications |
| `useAria` | `aria-data` | `files`, `missions`, `memory` | chat, tokens, `busy`, bus d'activité |

Conséquences : recharger la page **efface la conversation**, mais conserve les missions, les fichiers, le nom mémorisé et la clé API. Le bouton « Reset » des réglages vide missions/fichiers/bus mais **pas** le chat, la mémoire ni les réglages.

### 3.3 Ce qui est réellement réel

| Élément | Statut | Preuve |
|---|---|---|
| Bureau, fenêtres, dock, Spotlight, notifications | ✅ réel | testé dans le navigateur |
| Orchestration (Atlas → spécialistes → Echo) | ✅ réel mais figé | `useAria.ts:475-487` |
| Recherche web | ✅ réelle | `/api/search` → 200, 4 résultats |
| Génération d'images | ✅ réelle | `/api/image` → 200 `image/jpeg` en production |
| Exécution JavaScript | ✅ réelle | `js console.log(6*7)` → `42` |
| Exécution Python (Pyodide) | ✅ réelle | `py print(2**10)` → `1024` |
| LLM local WebGPU | ✅ réel (lazy) | chunk 5,9 Mo, `CreateMLCEngine` |
| LLM via clé API | ✅ codé | proxy edge OpenAI/Anthropic |
| Planification « intelligente » | ❌ template | `planMission()` |
| Sorties des agents en mode simulé | ❌ pré-écrites | `simulateOutput()` |
| Synthèse finale | ❌ template, même avec un vrai LLM | `synthesize()` |
| Graphe de dépendances | ⚠️ `deps` déclarées mais ignorées ; ordre codé en dur | `useAria.ts:475-487` |
| ReAct / boucle outillée | ❌ absent | pas de boucle think→tool→observe |
| Replay de mission | ❌ relance une nouvelle mission | `Agents.tsx:131` |
| Dashboard « live » | ⚠️ partiellement synthétique | `Dashboard.tsx:56,80` |

---

## 4. Écart entre la documentation et le code

`ARCHITECTURE.md` décrit une cible, pas l'implémentation. C'est acceptable pour un document de design, mais le README la présente comme acquise.

| Promesse (README / ARCHITECTURE) | Réalité | Impact |
|---|---|---|
| « Interface `Brain` unifiée » | Aucune interface `Brain` dans le code ; `think()` est une fonction avec des `if` | Dette d'architecture, extensibilité faible |
| « Graphe de sous-tâches avec dépendances » | Les `deps` sont **renseignées** (`atlas` → spécialistes → `echo`) mais le runner ne les lit jamais : l'ordre est une séquence codée en dur | Pas de vrai ordonnancement |
| « Boucle ReAct : think → tool → observe » | Un seul appel LLM, puis outils ponctuels | Pas d'agent autonome |
| « UI event-sourced, replay » | État Zustand classique ; replay = ré-exécution | Pas d'historique rejouable |
| « Registre d'outils `TOOLS` » | Déclaré dans `tools.ts:121`, **jamais utilisé** | Code mort |
| « Outils `write_file`, `run_python` » | Inexistants | Doc fausse |
| « Brave Search supporté » | `BRAVE_API_KEY` mentionné en commentaire, jamais lu | Doc fausse |
| « Fallback local → API » | `think()` renvoie `null` → sortie simulée, sans prévenir | Silencieux et trompeur |
| « Rien ne quitte le navigateur » (mode On-device) | `/api/search` et `/api/image` sont des appels serveur ; Web Speech Chrome est souvent cloud | **Allégation de confidentialité fausse** |
| « Les serveurs d'Aria ne voient jamais la clé » | La clé transite par `/api/chat`, donc par le serveur qui l'héberge | Formulation trompeuse |

---

## 5. Audit fonctionnel, application par application

| Application | Ce qui marche | Ce qui ne marche pas / limite |
|---|---|---|
| **Boot / Desktop** | Séquence animée, wallpapers, thème, reduce motion | Pas de responsive mobile réel (bureau pensé desktop) |
| **MenuBar** | Horloge, menus, centre de contrôle, notifications | « About Aria » → 404 en production |
| **Dock** | Magnification, lancement, minimisation, fermeture | Pas de réorganisation, pas d'indicateur d'activité |
| **Spotlight** (`Ctrl/⌘+K`) | Lance apps, commandes, envoie un message | Pas de recherche floue avancée, pas d'historique |
| **Assistant** | Chat, streaming, mémoire du nom, badges de cerveau | Badge « On-device » faux ; pas de bouton stop ; chat non persisté |
| **Agents** | Onglets pipeline/graphe, statuts, bus, replay | Replay = nouvelle mission ; pas d'annulation ; pas de vrais liens de dépendance |
| **Code Runner** | JS (Worker) et Python (Pyodide) réels, `Ctrl+Enter` | JS non sandboxé réseau ; Python non sandboxé du tout ; pas de limite mémoire |
| **Terminal** | `run`, `ask`, `agents`, `js`, `py`, `files`, `cat`, `open`, `voice`, `neofetch`… | Pas d'historique persistant, pas d'autocomplétion |
| **Files** | Artefacts markdown/images, édition, suppression | Fichiers de mission vides (P0) ; liens markdown non cliquables |
| **Notes** | Création/édition, persistance | Pas de recherche, pas de tags |
| **Dashboard** | KPI réels (missions, tokens, fichiers) | Sparklines générées par `Math.random()` ; « throughput » non mesuré |
| **Voice** | TTS/STT navigateur, mode continu | `lang="en-US"` en dur ; Chrome envoie l'audio au cloud |
| **Settings** | Thème, wallpaper, cerveau, clé, modèle local | Clé en clair ; après reload il faut re-télécharger le modèle local |

### 5.1 Détail du bug P0 n°1 — artefacts de mission vides

**Reproduction :**
1. `npm run dev`, ouvrir `http://localhost:3000`.
2. Demander : « build a landing page for a habit tracking app ».
3. Attendre la fin, ouvrir **Files** → `build-a-landing-page-for-a-habit-trackin.md`.
4. Constater : le titre et la synthèse sont là, mais **chaque section agent est vide**.

**Cause :** `runMission` conserve la référence `const { title, subtasks } = planMission(prompt)` (`useAria.ts:312`). Les mises à jour passent par `patchTask`, qui modifie **une copie dans le store**, jamais le tableau local. À la sauvegarde (`useAria.ts:501-503`), le code lit donc `t.output` sur les objets d'origine, où `output` vaut `""`.

**Correctif :**

```ts
// useAria.ts — après la fin des tâches
const finalMission = useAria.getState().missions.find((m) => m.id === mid);
const sections = (finalMission?.subtasks ?? [])
  .map(
    (t) =>
      `## ${AGENTS[t.agentId].name} — ${t.title}\n\n${t.output?.trim() || "_Aucune sortie_"}`
  )
  .join("\n\n");
```

**Test de non-régression :** après une mission, le fichier doit contenir au moins une ligne non vide sous chaque `##`.

### 5.2 Détail du bug P0 n°2 — `/about` cassé

**Reproduction :** sur `https://sumanthkm.com/aria/`, menu Aria → « About Aria ».
**Constat :** `https://sumanthkm.com/about` → **404** ; `https://sumanthkm.com/aria/about/` → **200**.
**Cause :** `window.open("/about", "_blank")` ignore `basePath` et `trailingSlash` (`MenuBar.tsx:87`).
**Correctif :**

```ts
import { asset } from "@/lib/env"; // à exposer, ou NEXT_PUBLIC_BASE_PATH
window.open(asset("/about/"), "_blank", "noopener,noreferrer");
```

### 5.3 Détail du bug P0 n°3 — exécution de code non isolée

Deux problèmes distincts :

- **JavaScript** : `new Function` dans un Worker blob (`exec.ts:35`). Un Worker est isolé du DOM mais **pas du réseau** : le code peut `fetch()` vers l'extérieur, et l'origine est la vôtre. Le code est lancé **automatiquement** dès que Forge produit un bloc ` ```js ` (`useAria.ts:403-416`), sans confirmation.
- **Python** : Pyodide tourne sur le **thread principal** et expose le module `js`, donc `window`, `document`, `localStorage`. Ce n'est pas un bac à sable.

**Scénario d'exploitation réaliste :** un résultat de recherche web (contenu attaquant) contient une instruction injectée → le LLM écrit du code → Forge l'exécute → le code lit `localStorage["aria-os"].settings.apiKey` et l'envoie par `fetch`. C'est une exfiltration de clé, pas une simple XSS.

**Correctifs recommandés :**
1. Demander confirmation avant toute exécution issue d'un LLM.
2. Exécuter dans une iframe sandboxée `sandbox="allow-scripts"` servie depuis une origine distincte, avec CSP `connect-src 'none'`.
3. Pour Python : Worker + Pyodide, jamais le thread principal.
4. Ne jamais stocker la clé API en clair (voir P1).

---

## 6. Anomalies classées

### P0 — bloquant

| ID | Anomalie | Fichier | Impact |
|---|---|---|---|
| P0-1 | Artefacts de mission à sections vides | `store/useAria.ts:501` | Perte de la valeur du produit phare |
| P0-2 | `/about` en 404 sur le site public | `components/os/MenuBar.tsx:87` | Navigation cassée sur la démo |
| P0-3 | Code LLM exécuté automatiquement, sans isolation | `lib/runtime/exec.ts`, `useAria.ts:403` | Exfiltration de clé / RCE same-origin |

### P1 — majeur

| ID | Anomalie | Détail | Fichier |
|---|---|---|---|
| P1-1 | Clé API en clair | `localStorage["aria-os"].settings.apiKey` ; toute XSS ou code exécuté la lit | `store/useOS.ts:240` |
| P1-2 | Allégation « Nothing leaves your browser » fausse | Le mode simulé appelle `/api/search` et `/api/image` | `components/apps/Assistant.tsx:42` |
| P1-3 | Pas d'annulation, d'erreur ni de timeout | `busy` reste `true` si une exception remonte → chat bloqué à vie | `useAria.ts:192-300` |
| P1-4 | Missions concurrentes possibles | Le Terminal appelle `runMission` sans vérifier `busy` → statuts d'agents corrompus | `Terminal.tsx:81`, `useAria.ts` |
| P1-5 | Recherche non pertinente | `searchWeb(prompt)` envoie **tout le prompt** au moteur, pas une requête | `useAria.ts:372` |
| P1-6 | Citations non cliquables | `formatResearch` produit `[titre](url)` mais le renderer ne gère pas les liens | `tools.ts:65`, `ui/Markdown.tsx` |
| P1-7 | Synthèse toujours statique | `synthesize()` est appelé même avec un vrai LLM | `useAria.ts:489` |
| P1-8 | Replay trompeur | « Replay » relance une mission identique, ne rejoue pas l'historique | `apps/Agents.tsx:131` |
| P1-9 | Pas de timeouts/rate-limits sur les API | `/api/chat`, `/api/search`, `/api/image` ouverts et sans limite | `app/api/*` |
| P1-10 | Accessibilité | Contraste insuffisant, `maximum-scale=1`, pas de `<main>` sur `/about` | `app/layout.tsx:64` |
| P1-11 | Bundle et assets | 5,9 Mo WebLLM, 479 Ko d'icônes, 63,7 Mo de captures | `ui/Icon.tsx`, `public/screenshots` |
| P1-12 | Dashboard synthétique | Sparklines `Math.random()`, « throughput » non mesuré | `apps/Dashboard.tsx:56,80` |
| P1-13 | Aucun test de l'orchestrateur | 17 tests sur `simEngine` et `tools` uniquement | `src/**/*.test.ts` |

### P2 — mineur / dette

| ID | Anomalie | Détail |
|---|---|---|
| P2-1 | `extractName` faux positifs | « I am tired » → « Tired », « I am bored » → « Bored » ; regex `i am ([A-Z]...)` |
| P2-2 | Détection de mission anglophone | `isMission` ne reconnaît que des verbes anglais ; « construis-moi… » tombe en small talk |
| P2-3 | Voix verrouillée en anglais | `rec.lang = "en-US"` en dur |
| P2-4 | Chat non persisté | Recharger efface la conversation |
| P2-5 | `reset()` incomplet | Ne vide ni chat, ni mémoire, ni réglages |
| P2-6 | Modèle local à recharger | `engine` est module-level ; après reload, clic « Download » obligatoire |
| P2-7 | `TOOLS` mort | Registre déclaré, jamais consommé |
| P2-8 | `BRAVE_API_KEY` fantôme | Documenté, non implémenté |
| P2-9 | `window.open` sans `noopener` | `MenuBar.tsx:87` |
| P2-10 | Quota `localStorage` | Les artefacts markdown peuvent dépasser 5 Mo |
| P2-11 | Pas de `engines` dans `package.json` | Node 20/22/24 non déclaré |
| P2-12 | Images distantes non contrôlées | `AsyncImage` charge des URLs arbitraires produites par le LLM |
| P2-13 | `build:static` fragile | Déplace `src/app/api` ; une interruption laisse le dépôt sale |
| P2-14 | Doublons de missions | Aucun garde-fou si l'utilisateur relance |
| P2-15 | Pas de PWA / offline | Le mode « local » dépend tout de même du CDN pour Pyodide/WebLLM |

---

## 7. Sécurité et vie privée

### 7.1 Flux de données

| Donnée | Destination | Persistance | Remarque |
|---|---|---|---|
| Prompt de chat | `/api/chat` → fournisseur | non | La clé transite aussi |
| Clé API | `localStorage` + `/api/chat` | **oui, en clair** | Lisible par tout script de l'origine |
| Requête de recherche | `/api/search` → DDG/Wikipedia/Tavily | non | Le prompt complet est envoyé |
| Prompt d'image | `/api/image` → Pollinations | non | Proxy ouvert, sans auth |
| Code JS | Worker same-origin | non | Accès réseau |
| Code Python | Pyodide, thread principal | non | Accès total à `window` |
| Voix | Web Speech (Chrome : cloud) | non | Non divulgué dans l'UI |
| Missions/fichiers | `localStorage` | oui | Non chiffré |

### 7.2 Vulnérabilités de dépendances

`npm audit --omit=dev` : **6 vulnérabilités**.

| Paquet | Sévérité | Correctif |
|---|---|---|
| `next` ≤ 16.4.0 | **critique** (SSRF, cache confusion, DoS, bypass middleware) | `next@16.4.2` |
| `nanoid` ≤ 5.1.15 | haute | `npm audit fix` |
| `sharp` ≤ 0.35.5 | haute (libvips, libheif, librsvg) | via `next@16.4.2` |
| `postcss` | haute | via `next@16.4.2` |
| `source-map-js` ≤ 1.2.1 | haute | `npm audit fix` |
| `baseline-browser-mapping` | modérée | `npm audit fix` |

Nuance importante : ARIA n'utilise ni Server Actions, ni middleware, ni `next/image` côté serveur. Plusieurs CVE Next ne sont donc **pas exploitables en l'état**. L'upgrade reste néanmoins nécessaire, notamment pour les confusions de cache et les futurs usages.

### 7.3 Recommandations

1. **Ne pas persister la clé** : garder en mémoire (`sessionStorage` au pire), ou chiffrer avec une phrase de passe (WebCrypto + PBKDF2).
2. **Corriger les textes** : « On-device » ne doit s'afficher que si aucun appel réseau n'est effectué ; sinon « Simulated · tools online ».
3. **Rate-limit** les routes API (par IP, ex. 20 req/min) et fixer des `AbortSignal.timeout(15_000)`.
4. **Fermer le proxy image** : signer les requêtes ou restreindre les prompts ; sinon il sert de générateur gratuit.
5. **Isoler l'exécution** : iframe sandbox + origine dédiée, confirmation utilisateur, CSP.
6. **Ajouter une CSP** : `default-src 'self'; connect-src 'self' https://api.openai.com https://api.anthropic.com; img-src 'self' data: blob: https:; frame-ancestors 'none'`.
7. **Ne pas auto-exécuter** le code de Forge en mode API (contenu non fiable).

---

## 8. Performance et accessibilité

### 8.1 Mesures

| Métrique | Valeur | Commentaire |
|---|---|---|
| JS premier chargement | ~361 Ko transférés / ~1,27 Mo décodés | Correct pour une app de ce type |
| Chunk WebLLM | **5,9 Mo** | Lazy, uniquement au téléchargement d'un modèle |
| Chunk icônes Lucide | **479 Ko** | Causé par `import { icons }` |
| Chunks cœur | 260 + 222 + 147 Ko | React, framer-motion, zustand |
| Images publiques | **63,7 Mo** (24 fichiers) | PNG non compressés |
| `/about` | ~15 Mo de PNG | 5 captures, dont une de 3,9 Mo |
| Lighthouse a11y (app) | **88** | contraste, viewport |
| Lighthouse a11y (`/about`) | **87** | + absence de `main` |
| Best practices / SEO | 100 / 100 | très bon |

### 8.2 Causes et correctifs

- **Icônes** : `src/components/ui/Icon.tsx:3` importe l'objet complet `icons`. Remplacer par une map statique des ~40 icônes utilisées, ou `lucide-react/dynamicIconImports` avec `next/dynamic`. Gain estimé : **~450 Ko**.
- **Images** : convertir les captures en WebP/AVIF (qualité 80), redimensionner à 1600 px, utiliser `next/image` en mode serveur. Gain estimé : **90 %** sur `/about`.
- **WebLLM** : déjà lazy, mais prévenir l'utilisateur du poids avant téléchargement (0,4 à 1,2 Go) et proposer d'effacer le cache.
- **Persistance** : `typeStream` écrit dans `localStorage` à chaque tick (~12 ms). Débouncer la persistance (250 ms) ou utiliser `persist` avec `skipHydration` + écriture manuelle en fin de stream.
- **Contraste** : `--text-3` (#5b6275) tombe à ~3,3:1 sur le fond sombre, et `--text-2` (#8b93a7, ~6,6:1 sur `#05060a`) passe sous 4,5:1 sur les panneaux glass plus clairs. Relever ces deux variables ou limiter leur usage aux textes décoratifs.
- **Viewport** : retirer `maximumScale: 1` (`app/layout.tsx:64`) ; le zoom est un critère WCAG 1.4.4.
- **Landmark** : ajouter `<main>` dans `app/about/page.tsx`.

---

## 9. Guide d'installation

### 9.1 Prérequis

| Élément | Minimum | Testé |
|---|---|---|
| Node.js | ≥ 20.9 (LTS 22 recommandé) | **24.21.0** ✅ |
| npm | ≥ 10 | 11.x ✅ |
| Navigateur | Chrome/Edge récent | ✅ |
| WebGPU | Chrome/Edge desktop | requis pour le LLM local |
| Git | quelconque | ✅ |

Aucune base de données, aucun compte, aucune clé ne sont nécessaires pour démarrer.

### 9.2 Développement

```bash
git clone https://github.com/skmdroid/aria.git
cd aria
npm ci            # ou npm install
npm run dev
```

Ouvrir **http://localhost:3000**. Le premier chargement compile en ~6 s ; ensuite, ~50 ms.

### 9.3 Production (serveur Node)

```bash
npm run build
npm start          # http://localhost:3000
```

`next start` sert les routes API (`/api/chat`, `/api/search`, `/api/image`), donc **toutes les fonctionnalités**.

### 9.4 Build statique (GitHub Pages)

```bash
npm run build:static
# → dossier out/
```

- Script **bash uniquement** (Linux, macOS, WSL, Git Bash). Sous PowerShell pur, il échouera.
- Le script **déplace** `src/app/api` puis le restaure via `trap`. En cas d'interruption brutale, vérifier `git status` et restaurer avec `git checkout -- src/app/api`.
- En statique : pas de proxy chat, pas de Tavily, pas d'images proxifiées. La recherche bascule sur Wikipedia côté client, les images sur Pollinations en direct, et le mode « API key » **ne fonctionne pas**.

### 9.5 Déploiement

| Cible | Commande / config | Notes |
|---|---|---|
| **Vercel** | import du repo, build `npm run build` | ajouter `TAVILY_API_KEY` si souhaité |
| **Node auto-hébergé** | `npm ci && npm run build && npm start` | prévoir un reverse proxy TLS |
| **GitHub Pages** | workflow `deploy-pages.yml` → `out/` | `basePath=/aria`, `trailingSlash` |

Variables d'environnement :

| Variable | Portée | Effet |
|---|---|---|
| `TAVILY_API_KEY` | serveur | recherche de meilleure qualité |
| `STATIC_EXPORT=1` | build | active `output: export` + `basePath=/aria` |
| `NEXT_PUBLIC_STATIC` | build | forcé par le script statique |
| `NEXT_PUBLIC_BASE_PATH` | build | forcé à `/aria` |

### 9.6 Dépannage installation

| Symptôme | Cause | Solution |
|---|---|---|
| `npm.ps1 cannot be loaded` (PowerShell) | politique d'exécution | `npm.cmd run dev` ou `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| Port 3000 occupé | autre process | `npm run dev -- -p 3001` |
| `next: command not found` | `node_modules` absent | `npm ci` |
| Build « exit code 1 » mais réussi | `stderr` PowerShell | ignorer, vérifier la présence de `.next` |
| `build:static` échoue | pas de bash | WSL / Git Bash |
| WebGPU indisponible | navigateur/OS | Chrome/Edge desktop, activer WebGPU |
| Pyodide ne charge pas | CDN bloqué | autoriser `cdn.jsdelivr.net` |
| Images 502 en dev | lenteur/rate-limit Pollinations | réessayer ; en production le proxy répond 200 |
| Clé API perdue après reload | non — elle persiste | vérifier `localStorage["aria-os"]` |

---

## 10. Guide d'utilisation

### 10.1 Démarrage

1. Ouvrir l'application → séquence de boot → bureau.
2. Le dock contient 8 applications : **Aria**, **Agents**, **Dashboard**, **Code Runner**, **Terminal**, **Files**, **Notes**, **Settings**.
3. `Ctrl+K` (Windows/Linux) ou `⌘K` (macOS) ouvre **Spotlight**.
4. Le menu Aria (à gauche) propose : About Aria, Spotlight Search, Voice Mode, Mute, System Settings, Reboot Aria.

### 10.2 Les trois cerveaux

| Mode | Réglage | Comportement | Vie privée |
|---|---|---|---|
| **Simulated** (défaut) | Settings → AI Engine | Textes pré-écrits + vrais outils | Appels réseau pour recherche/images |
| **Local** | Settings → Download (0,4–1,2 Go) | WebLLM via WebGPU | Aucun appel LLM ; recherche/images restent réseau |
| **API key** | Settings → OpenAI/Anthropic + clé | Vrai LLM via `/api/chat` | Prompt + clé envoyés au fournisseur |

⚠️ En mode Local, il faut **re-télécharger** le modèle après chaque rechargement de page (le cache disque évite le téléchargement complet, mais l'initialisation est manuelle).

### 10.3 Lancer une mission

Dans l'Assistant, écrire un objectif **contenant un verbe d'action anglais** :

```
research the best note-taking apps
build a landing page for a habit tracker
compare the top three mechanical keyboards
```

Pourquoi l'anglais ? `isMission()` teste `research|build|write|design|code|create|make|plan|analy|compare|find|draft|model|implement|generate`. « Construis-moi une page » ne déclenchera **pas** de mission.

Déroulé observable :
1. Aria accuse réception et ouvre **Agents**.
2. Atlas planifie.
3. Les spécialistes travaillent en parallèle (Sage recherche, Forge exécute, Iris génère une image).
4. Echo relit.
5. Aria produit la synthèse et enregistre un `.md` dans **Files**.

### 10.4 Le terminal

| Commande | Effet |
|---|---|
| `help` | liste des commandes |
| `run <objectif>` / `dispatch <objectif>` | lance une mission |
| `ask <message>` | chat simple |
| `agents` | état des agents |
| `missions` | historique |
| `js <code>` / `node <code>` | exécute du JS (Worker) |
| `py <code>` / `python <code>` | exécute du Python (Pyodide) |
| `files` / `ls` | liste les fichiers |
| `cat <nom>` | affiche un fichier |
| `open <app>` | ouvre une application |
| `voice on|off` | active/désactive la voix |
| `whoami`, `date`, `echo`, `clear`, `neofetch` | utilitaires |

### 10.5 Code Runner

- Onglets JavaScript / Python.
- `Ctrl+Enter` exécute.
- Le premier lancement Python télécharge Pyodide (~10 Mo) depuis jsDelivr.
- Le JS a un timeout de 5 s ; le Python n'a **pas** de timeout ni de limite mémoire.

### 10.6 Données et confidentialité

- Tout est local : `localStorage["aria-os"]` (réglages, clé) et `localStorage["aria-data"]` (missions, fichiers, mémoire).
- Pour repartir de zéro :

```js
localStorage.removeItem("aria-os");
localStorage.removeItem("aria-data");
location.reload();
```

- Ne pas saisir de clé API sur une instance dont vous ne contrôlez pas le serveur : elle transite par `/api/chat`.

---

## 11. Qualité, CI et dépendances

- **CI** (`.github/workflows/ci.yml`) : Node 22, `npm ci`, lint, test, build. Correcte, mais n'exécute ni `tsc --noEmit` explicite (le build le fait), ni audit, ni tests E2E, ni Lighthouse.
- **Couverture** : `simEngine.test.ts` (14 tests) et `tools.test.ts` (3 tests), soit 17 au total. Aucun test de `useAria`, `exec`, `realEngine`, `localBrain`, ni des composants.
- **Recommandation** : ajouter Vitest + Testing Library pour l'orchestrateur (mock de `think`, `searchWeb`, `runJs`), un test du bug P0-1, et Playwright pour le parcours « mission → fichier ».
- **Dépendances** : `lucide-react` est installé en **1.17.0** (import global, voir P1-11). `puppeteer-core` est utilisé par une quinzaine de scripts ad hoc dans `scripts/` (`shots_*.mjs`, `cap-og.mjs`, `debug_image*.mjs`) qui ne sont rattachés à aucun script npm : utile, mais à ranger dans un dossier `tools/` et à documenter.

---

## 12. Plan d'action priorisé

### Sprint 0 — bloquants (1 à 2 jours)

- [ ] Corriger la sauvegarde des artefacts (P0-1) + test de non-régression.
- [ ] Corriger le lien `/about` avec `basePath` + `noopener` (P0-2).
- [ ] Ajouter une confirmation avant exécution du code LLM (P0-3).
- [ ] Déplacer Pyodide dans un Worker.
- [ ] Remplacer les textes « On-device / nothing leaves » par une formulation exacte (P1-2).
- [ ] Ajouter `try/catch/finally` autour de `sendChat`/`runMission` + bouton **Stop** (P1-3).
- [ ] Passer `next` en `16.4.2` et lancer `npm audit fix` (voir §7.2).

### Sprint 1 — crédibilité (1 semaine)

- [ ] Sortir la clé API du `localStorage` (mémoire ou chiffrement WebCrypto).
- [ ] Requête de recherche dérivée du prompt (mots-clés) au lieu du prompt brut (P1-5).
- [ ] Rendre les liens markdown cliquables et sûrs (P1-6).
- [ ] Utiliser la vraie synthèse LLM quand un cerveau réel est actif (P1-7).
- [ ] Replay = lecture des événements enregistrés, pas ré-exécution (P1-8).
- [ ] Rate-limit + timeouts sur les trois routes API (P1-9).
- [ ] Débouncer la persistance pendant le streaming.
- [ ] Tests de l'orchestrateur + E2E du parcours mission.

### Sprint 2 — finition (2 semaines)

- [ ] Découper `Icon.tsx` (gain ~450 Ko) et convertir les captures en WebP (gain ~90 %).
- [ ] Corriger le contraste, retirer `maximum-scale=1`, ajouter `<main>`.
- [ ] Rendre le dashboard réel (mesures, pas `Math.random()`).
- [ ] `extractName` : liste d'exclusions étendue ou détection par casse/verbe.
- [ ] Internationalisation : détection de mission multilingue, `rec.lang` configurable.
- [ ] Remplacer le plan statique par un vrai DAG (Kahn) et une boucle ReAct.
- [ ] Implémenter l'interface `Brain` et brancher `TOOLS`.
- [ ] Rendre le build statique multiplateforme (script Node).
- [ ] Ajouter une PWA + mode hors-ligne réel.

### Critères d'acceptation globaux

1. Une mission produit un `.md` complet et relisible.
2. Aucun lien interne ne renvoie 404 sur `sumanthkm.com/aria/`.
3. Aucune exécution de code sans consentement explicite.
4. Aucune clé API lisible en clair dans le stockage.
5. `npm audit --omit=dev` sans vulnérabilité critique ou haute.
6. Lighthouse a11y ≥ 95 sur `/` et `/about`.

---

## 13. Annexes

### 13.1 Matrice de tests exécutés

| Test | Résultat |
|---|---|
| Boot et rendu du bureau | ✅ |
| Ouverture/fermeture/minimisation de fenêtres | ✅ |
| Spotlight `Ctrl+K` | ✅ |
| Mission complète (plan → agents → synthèse) | ✅ (artefact vide ❌) |
| `js console.log(6*7)` | ✅ `42` |
| `py print(2**10)` | ✅ `1024` |
| `/api/search` | ✅ 200, 4 résultats |
| `/api/image` (prod) | ✅ 200 `image/jpeg` |
| `/api/image` (dev) | ⚠️ 502 intermittent |
| `/api/chat` sans clé | ✅ 400 attendu |
| Persistance après reload | ✅ missions/fichiers/réglages |
| Chat après reload | ❌ perdu |
| `/about` sur le site statique | ❌ 404 |
| Lighthouse `/` | a11y 88, BP 100, SEO 100 |
| Lighthouse `/about` | a11y 87 |

### 13.2 Fichiers clés

| Fichier | Rôle |
|---|---|
| `src/store/useAria.ts` | orchestrateur, chat, missions, persistance |
| `src/store/useOS.ts` | fenêtres, dock, notifications, réglages |
| `src/lib/simEngine.ts` | planificateur et sorties simulées |
| `src/lib/realEngine.ts` | client du proxy LLM |
| `src/lib/runtime/tools.ts` | recherche, images, registre d'outils |
| `src/lib/runtime/exec.ts` | JS Worker + Pyodide |
| `src/lib/runtime/localBrain.ts` | WebLLM / WebGPU |
| `src/app/api/*` | proxy chat, recherche, images |
| `src/components/os/*` | bureau, fenêtres, menus |
| `src/components/apps/*` | les 8 applications |
| `next.config.ts` | mode statique `/aria` |
| `scripts/build-static.sh` | export GitHub Pages |

### 13.3 Glossaire

- **Mission** : objectif décomposé en sous-tâches et exécuté par les agents.
- **Brain** : source d'intelligence (simulée, locale WebGPU, ou API).
- **On-device** : traitement sans sortie réseau (ici, partiellement faux).
- **Pyodide** : CPython compilé en WebAssembly.
- **WebLLM** : moteur de LLM exécuté via WebGPU dans le navigateur.
- **Base path** : préfixe d'URL (`/aria`) utilisé par l'export statique.

---

## Conclusion

ARIA réussit ce que la plupart des projets similaires ratent : **on a envie de l'utiliser**. Le bureau est beau, fluide, et les outils réels (recherche, images, Python, JS) donnent une impression de vie. C'est une excellente vitrine et une base solide.

Mais l'écart entre le discours (« AI operating system », « real orchestrator », « fully private ») et le code (template de plan, sorties pré-écrites, synthèse statique, clé en clair, code non isolé) est aujourd'hui trop grand pour une version 1.0 crédible. Les trois correctifs P0, le repositionnement honnête des promesses de confidentialité et une vraie couche de tests suffiraient à transformer cette démonstration en produit défendable.

**Recommandation :** ne pas communiquer sur « nothing leaves your browser » ni sur « real multi-agent brain » avant les correctifs du Sprint 0 et 1.

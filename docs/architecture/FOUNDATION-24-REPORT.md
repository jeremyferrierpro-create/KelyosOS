# FOUNDATION-24 — RAPPORT D'IMPLÉMENTATION (Voice Foundation)

- **Phase** : FOUNDATION-24 (socle contractuel Voice)
- **Rôle** : implémenteur strict ; l'architecte principal définit le contrat
- **Mode** : STRICT / FORENSIC / EVIDENCE-FIRST
- **Verdict** : **A** (voir §23)
- **STOP** : **TRUE** — FOUNDATION-25 = NOT STARTED

---

## 1. Objectif unique

Établir le **socle contractuel Voice** : les contrats représentant (1) une entrée
vocale, (2) un résultat STT, (3) l'origine vocale d'une requête IA, (4) une réponse
à vocaliser, (5) une sortie TTS — et la traçabilité :

```text
VoiceInput -> VoiceTranscription -> (AIRequest) -> AiResult -> VoiceResponse -> VoiceSynthesis
```

F24 est une **INTERFACE**, pas un runtime. Aucun STT réel, aucun TTS réel, aucun
microphone, aucun haut-parleur, aucun WebRTC, aucun VAD réel, aucun streaming
audio réel, aucun codec obligatoire, aucun fournisseur vocal, aucun câblage
runtime n'est introduit (§2/§19/§20/§25).

---

## 2. Audit initial (avant toute modification)

- Arborescence réelle inspectée ; `intelligence.ts`, `validator.ts`, `context.ts`,
  `artifact.ts`, `renderer.ts`, `index.ts` relus.
- Recherche `Voice|VoiceInput|Transcription|Synthesis|STT|TTS|Microphone|WebRTC|VAD`
  dans `packages/` (hors legacy/dist) : **aucun** contrat Voice préexistant.
- Le **seul** anchor vocal existant est dans le contrat `AIRequest` (index.ts) :
  `priority: "voice-interactive" | "operator-plan" | "batch-ingest"` et une
  dimension de budget `audio`. **Rien d'autre** : aucun `VoiceInput`, aucune
  `Transcription`, aucun `VoiceResponse`, aucun `VoiceProvenance`, aucune autorité
  parallèle.
- Aucune seconde autorité Provenance/AiResult/hash ; aucun accès réseau/filesystem/
  horloge/aléa ; aucun câblage runtime prématuré.

**Classification de l'existant** :

| Élément | Statut |
|---|---|
| `AIRequest.priority "voice-interactive"` + budget `audio` | EXISTING — discriminant déclaratif, réutilisé (pas dupliqué) |
| Contrat Voice / VoiceInput / Transcription / Response / Synthesis | **ABSENT** → créé par F24 |
| `Provenance` / `AiResult` / `hashContent` / `validateAiResult` | EXISTING (F16/F18) — **réutilisés**, jamais redéclarés |
| Interface Voice ≠ runtime | **PROVEN** : aucun traitement vocal n'existait |

---

## 3. État avant F23 → F24 (baseline re-mesurée)

```text
tsc -b  : EXIT 0
tests   : 814
suites  : 289
pass    : 797
fail    : 0
skipped : 17
```

Identique au final F23 déclaré en mission (§1). Aucune dérive avant modification.

---

## 4. État après F24

```text
tsc -b  : EXIT 0
tests   : 867   (+53)
suites  : 334   (+45)
pass    : 850   (+53)
fail    : 0     (inchangé)
skipped : 17    (inchangé)
```

---

## 5. Fichiers créés

- `packages/contracts/src/voice.ts` — contrats Voice (Input/Transcription/
  Response/Synthesis/RequestOrigin) + builders déterministes + validateurs de
  couche spécialisés + erreurs structurées `VOICE_*`.
- `tests/unit/foundation-24.test.mjs` — 52 tests / 45 suites (F24-01..F24-45).
- `docs/architecture/FOUNDATION-24-REPORT.md` — le présent rapport.
- `docs/architecture/kelyos_vnext_foundation_24.json` — livrable machine.

## 6. Fichiers modifiés

- `packages/contracts/src/index.ts` — ajout **additif** d'une ligne de barrel
  `export * from "./voice.js";` (+ commentaire). Aucun autre fichier de contrat
  altéré.
- `tests/unit/architecture.test.mjs` — ajout **additif** du guard **14aa**.
  14z et tous les guards antérieurs inchangés (non affaiblis).

Fichiers supprimés : **aucun**.

---

## 7. Entrée vocale — VoiceInput (§6)

Contrat `VoiceInput` sérialisable, déterministe, immuable, indépendant
fournisseur/réseau/filesystem/horloge/aléa :

```text
voiceInputId           voice_<contentHash[0..16]>  (lié au contenu, jamais Date/aléa)
format                 LABEL descriptif libre (ex. "pcm-s16le", "reference") ;
                       UNKNOWN autorisé. JAMAIS une dépendance codec obligatoire.
sampleRate / channels  mesurés ou null => UNKNOWN (jamais supposés)
duration               durée du contenu (ms) ou null => UNKNOWN ; jamais l'horloge
language               jeton BCP-47 ou UNKNOWN (fail-closed, aucune locale inventée)
payload                RÉFÉRENCE/descripteur sérialisable — pas obligatoire d'être des octets
provenance / metadata / contentHash
```

`buildVoiceInput(request)` normalise → valide → hashe → clone → **deep-freeze**.
Il n'effectue **aucune capture, aucun codec, aucun IO**.

---

## 8. Résultat STT — VoiceTranscription (§7)

Contrat `VoiceTranscription` référence son `sourceVoiceInputId` **lu depuis le
`VoiceInput` validé** (jamais depuis la request) et conserve la lignée. Il **ne
transcrit rien**.

```text
transcriptionId  transcription_<hash[0..16]>
sourceVoiceInputId (traçabilité vers l'entrée, §7)
text / language
segments  readonly VoiceSegment[] { segmentId, start|null, end|null, text, confidence|null }
confidence  mesurée ou null => UNKNOWN ; JAMAIS de défaut inventé (jamais 1)
```

`buildVoiceTranscription(input, request)` passe par la **porte**
`validateVoiceInput`. Les bornes temporelles `start`/`end` sont **fournies par la
source** ou restent null : le contrat ne les **génère jamais** (§16, F24-18/19).

---

## 9. Voix → Requête IA (§8) — metadata d'origine, pas un second AIRequest

La mission **préfère** réutiliser l'unique `AIRequest` (avec `priority
"voice-interactive"`) et y ajouter une **metadata d'origine vocale**, plutôt que
créer un second `VoiceAIRequest`. F24 respecte cela : `describeVoiceRequestOrigin`
produit un `VoiceRequestOrigin` **pur descripteur** — ce **n'est PAS** un
`AIRequest` (aucun champ task/modelId/priority/timeoutMs, aucun dispatch) :

```text
voiceRequestOriginId  voiceorigin_<hash[0..16]>
origin = "VOICE"  (discriminant de la metadata additive, VOICE_ORIGINS)
sourceVoiceInputId / transcriptionId / text / language
requestRef  jeton opaque de corrélation vers un AIRequest existant (ou null)
```

Aucun second `AIRequest` n'est introduit (F24-42, guard 14aa).

---

## 10. Réponse vocale — VoiceResponse (§9), sans second AiResult

`VoiceResponse` référence le résultat KelyOS **sans en être un second** :
`buildVoiceResponse(result, request)` passe par la **porte** `validateAiResult`
(F16) et **lit** `sourceResultId = result.requestId`. Aucun `AiResult` n'est
redéclaré ; la réponse ne duplique pas l'autorité du résultat modèle.

```text
voiceResponseId  response_<hash[0..16]>
sourceResultId   (lu depuis l'AiResult validé, jamais fabriqué)
text / language / provenance / metadata / contentHash
```

---

## 11. Sortie TTS — VoiceSynthesis (§10)

`VoiceSynthesis` **décrit** le résultat TTS ; il n'exécute **aucun** moteur,
modèle, codec, streaming, device ou fournisseur. `sourceVoiceResponseId` est lu
depuis le `VoiceResponse` validé.

```text
synthesisId  synthesis_<hash[0..16]>
sourceVoiceResponseId  format (label libre)  sampleRate|null  channels|null
payload  RÉFÉRENCE/descripteur sérialisable (une RÉF, pas de l'audio réel)
provenance / metadata / contentHash
```

---

## 12. Provenance (§11) — autorité F16 unique, jamais de VoiceProvenance

Réutilisation de l'**unique** `Provenance` F16 (`makeProvenance` /
`validateProvenance`). `lineageProvenance` hérite + conserve la lignée en estampille
`validatorVersion = "f24.1"`. **L'horloge n'est jamais lue** : `createdAt` reste
ce que la source portait (else UNKNOWN). `provider`/`model`/`source` ne sont
**jamais inventés** (restent UNKNOWN). Aucune `VoiceProvenance` parallèle (F24-42).

---

## 13. Hash & identité (§12) — autorité F18, identifiants liés au contenu

`hashContent` (F18, sha256 à clés triées) est l'**unique** hash. La provenance est
**exclue** du noyau (convention F22/F23). Idendifiants dérivés :
`voice_` / `transcription_` / `response_` / `synthesis_` / `voiceorigin_` +
`contentHash.slice(0,16)`. Noyaux de hash par contrat (payload/metadata/segments/
bornes inclus ; provenance exclue).

---

## 14. Validation (§13) — validateurs spécialisés, fail-closed, pas de seconde autorité globale

Quatre validateurs de **couche** distincts, **spécialisés** et **fail-closed** :
`validateVoiceInput` / `validateVoiceTranscription` / `validateVoiceResponse` /
`validateVoiceSynthesis`. Chacun compose les autorités existantes (`isSerializable`,
`validateProvenance`, `hashContent`, `validateAiResult`) et **ne redéclare aucune**
validation globale. Résultat `{ok, errors, issues, validatorVersion}` ; issues
`{code, path, message}` (29 codes `VOICE_*`). Les `builders` **re-valident** leur
sortie (« binding, not trust »).

---

## 15. Mutabilité (§14) — input → clone → normalise → valide → hashe → freeze → output

- `payload` d'entrée est **structuredClone**-é puis deep-freezé (jamais aliasé au
  caller ; l'objet du caller n'est jamais figé) — F24-20/21.
- `provenance` / `metadata` sont des clones détachés, deep-freezés.
- La sortie est **deep-freezée** de bout en bout ; les écritures lèvent (`TypeError`).

**Correctif appliqué en cours de phase** : `buildVoiceInput` **et**
`buildVoiceSynthesis` stockaient initialement `payload` par référence (et gelaient
l'objet du caller) → détecté par F24-21 (« Expected actual not to be
reference-equal ») ; corrigé en `deepFreeze(structuredClone(payload))`.

---

## 16. Déterminisme (§15)

Aucune horloge, aucun `Math.random`, aucun `randomUUID`, aucun pid, aucune sortie
dépendante du réseau. Répétition **byte-identique** (F24-14) ; ordre des propriétés
sans effet (canonicalize trie les clés, F24-15) ; ids dérivés stables (F24-16) ;
empoisonnement `Date.now` / `Math.random` / `fetch` sans effet (F24-17/37/44).

---

## 17. Sémantique temporelle (§16) & streaming / VAD (§17/§18)

- Les timestamps audio (`start`/`end`), la `duration` et la `confidence` sont
  **fournis par la source** ou restent **UNKNOWN/null** — **jamais générés par le
  contrat**. Aucune lecture d'horloge système (F24-18/19/42).
- **Streaming** : purement abstrait/déclaratif (§17). Aucun chunk, buffer, socket
  ou flux réel. `payload` est une référence/descripteur sérialisable.
- **VAD** : déclaratif uniquement (§18). Aucun détecteur d'activité vocale réelle.

---

## 18. Agnostique fournisseur (§19) & interdiction runtime parallèle (§20/§21)

Aucun nom de fournisseur (Kyutai/Moshi/Whisper/Piper/Hermes/OpenAI/Google/Azure/
ElevenLabs/Ollama/…), aucun SDK, aucune clé API, aucune URL, aucun `fetch`, aucun
WebSocket, aucun WebRTC, aucun `getUserMedia`, aucun `MediaRecorder`, aucun codec
imposé. `VOICE_ENGINE_ID = "kelyos-contract-voice"` est une **auto-identification
inerte**, jamais une invocation.

Aucun **runtime parallèle** interdit par construction et vérifié par guard : pas de
`VoiceRuntime` / `VoiceOrchestrator` / `VoiceScheduler` / `VoiceExecutor` /
`VoiceGovernor` / `VoiceGateway` ; pas de permission / EventStore / ToolRegistry /
Governor parallèle (§20/§21, F24-40/41/42/43).

---

## 19. Sécurité

| Invariant | Preuve |
|---|---|
| Aucun provider vocal / SDK / clé / URL | F24-37/44 + guard 14aa |
| Aucun réseau / WebSocket / WebRTC / fetch | F24-36 + whitelist imports + fetch empoisonné |
| Aucun microphone / device / filesystem | F24-36/37 + guard (getUserMedia/MediaRecorder forbidden) |
| Aucun codec obligatoire (octets) | F24-08/09 (format = label libre ; payload = référence) |
| Aucune horloge / aucun aléa | F24-17/18/19 + poisoning Date.now/Math.random |
| Fail-closed | F24-10/11/12/13/18/19/28 |
| Aucune seconde autorité (AIRequest/AiResult/Provenance/Governor/…) | F24-40/41/42/43 + guard 14aa |
| Confidence/source jamais inventés | F24-05/06/23/24 |
| Secrets jamais exposés | codes/paths uniquement, aucune interpolation |

---

## 20. Architecture guards (§23)

**Ajouté : 14aa** (Voice plane). Il interdit, dans `voice.ts` commenté-stripé :
tout motif réseau/WebSocket/WebRTC/getUserMedia/MediaRecorder, fs/env,
horloge/aléa, nom de fournisseur (kyutai/moshi/whisper/piper/hermes/elevenlabs/
ollama/openai/…), codec/PCM (Buffer/Int16Array/Float32Array/opus/flac/wavefile/
lame), re-déclaration de `KelyosIr`/`Provenance`/`AiResult`/`AIRequest`, second
`validateIr`/`validateKelyosIr`/`validateAiResult`, `class *Validator`, tout
`VoiceRuntime`/`VoiceGovernor`/etc. Il **exige** : import de `hashContent` +
`validateProvenance`, référence à `validateAiResult`, **interdit** l'import de
`validator.js` et `index.js`, impose la whitelist d'imports exacte
`{./context.js, ./intelligence.js}`, vérifie **zéro consommateur** runtime et le
re-export barrel.

**Aucun guard existant affaibli.** `voice.ts` n'importe pas `validator.js` → la
allow-list F17-20 reste inchangée.

**Justification honnête** : déclarer une entrée/sortie vocale comme **enveloppe de
contrat** n'est ni capturer, ni transcrire, ni synthétiser, ni contacter un
fournisseur.

---

## 21. Tests (§22)

`tests/unit/foundation-24.test.mjs` — **52 tests / 45 suites / 0 fail**, couvrant
F24-01..F24-45 : contrats cœur, sérialisation, traçabilité (input→transcription,
transcription→origin non-AIRequest, AiResult→response non-AiResult, response→
synthesis, chaîne complète), fail-closed (id/source/language/segment/bounds
invalides, contrat ne génère jamais les bornes), déterminisme (répétition, ordre
clés, hash stable, ids dérivés, absence horloge + poison Date.now), immutabilité
(clone payload, gel profond, non-aliasing, mutation externe, payload sérialisable),
provenance (conservée, UNKNOWN préservé, confiance jamais inventée, source jamais
inventée, metadata jamais artificielle), sûreté architecturale (no fetch/fs/
WebSocket/provider/SDK+key+URL), absence de seconde autorité (Governor/Gateway,
ToolRegistry/EventStore, runtime/permission, AIRequest/AiResult), classification
honnête (STT/TTS NOT_PROVEN, mic/WebRTC NOT_IMPLEMENTED, VAD NOT_PROVEN, provider
NOT_PROVEN + Math.random poison), régression F16→F23.

Les fixtures sont **synthétiques**. Elles prouvent le **CONTRAT**, non une exécution
réelle (§29).

---

## 22. Régression (§26) — F23 → F24

| Mesure | F23 | F24 | Delta |
|---|---|---|---|
| tests | 814 | 867 | **+53** |
| suites | 289 | 334 | **+45** |
| pass | 797 | 850 | **+53** |
| fail | 0 | 0 | 0 |
| skipped | 17 | 17 | 0 |
| tsc -b | EXIT 0 | EXIT 0 | — |

Delta entièrement expliqué : +52 (fichier F24) +1 (guard 14aa) = **+53 tests** ;
+45 describes F24-01..45 = **+45 suites**. **Aucun** test supprimé, désactivé ou
affaibli. Guards ajoutés : 1 (14aa). Suite architecture : 26 → 27 tests.

---

## 23. Dépendances (§25) & Legacy OS2 (§27)

```text
dependencies_before == dependencies_after   (0 installation)
voice.ts n'importe que ./context.js + ./intelligence.js (modules du projet)
```

`OS2/OS2` **intégralement** intact. Contrôle d'intégrité :

```text
OS2/.env SHA256 = C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C
```

**Inchangé** par rapport au baseline F23.

---

## 24. Classification des preuves (§28/§29)

- **PROVEN** : VoiceInput → VoiceTranscription → VoiceRequestOrigin (descriptor,
  non-AIRequest) et AiResult → VoiceResponse → VoiceSynthesis déterministes via les
  **portes** `validateVoiceInput`/`validateAiResult`/`validateVoiceResponse`/
  `validateVoiceTranscription` ; traçabilité complète de la chaîne ; ids liés au
  contenu ; conservation de la provenance (UNKNOWN préservé) ; répétition
  byte-identique ; immutabilité (clone profond + freeze) ; fail-closed ; absence
  réseau/fs/horloge/aléa/provider/SDK/WebSocket/second runtime/permissions parallèles ;
  autorités uniques intactes.
- **CONTRACT-PROVEN** : les cinq contrats `Voice*` + validateurs de couche
  `VOICE_*` + `VoiceSegment`/`VoiceMetadata` + `VoiceRequestOrigin` (metadata
  d'origine additive).
- **MEASURED** : baseline 814/289/797/0/17 ; final 867/334/850/0/17 ; tsc EXIT 0 ;
  SHA256 `.env` inchangé ; F24 52/45/0.
- **BLOCKED** : toute capture/transcription/synthèse réelles et tout accès
  fournisseur (hors périmètre par construction). Rien de BLOCKED n'a été converti
  en PASS.
- **NOT_PROVEN / NOT_IMPLEMENTED** : **STT réel = NOT_PROVEN** ; **TTS réel =
  NOT_PROVEN** ; **microphone = NOT_IMPLEMENTED** ; **WebRTC = NOT_IMPLEMENTED** ;
  **VAD réel = NOT_PROVEN** ; **streaming audio réel = NOT_PROVEN** ; **fournisseur
  vocal = NOT_PROVEN**. Ces items **demeurent** NOT_PROVEN/NOT_IMPLEMENTED (§29).
- **UNKNOWN** : ∅ (rien de pertinent au périmètre qui soit non mesuré ; confidence
  absente reste null, source absente reste UNKNOWN — jamais inventés).

Aucun contrat déclaratif n'a été présenté comme une intégration vocale PROVEN.

---

## 25. Verdict

**A** — Le socle Voice est **contractuel**, déterministe, immuable, traçable
(VoiceInput → Transcription → (AIRequest) → AiResult → Response → Synthesis),
fail-closed, **mono-autoritaire** (Provenance/AiResult/AIRequest/hashContent uniques,
non dupliqués ; **aucun** second AIRequest / AiResult / Provenance / hash / runtime /
permission), **agnostique fournisseur**, sans codec obligatoire, sans réseau /
filesystem / horloge / aléa, sans câblage runtime. `tsc -b` EXIT 0 ; suite complète
verte (**fail 0**, 867/334/850/0/17) ; guards 14z et 14aa verts ; OS2 intact.

Priorité respectée : SECURITY > INTEGRITY > ARCHITECTURE > DETERMINISM >
OBSERVABILITY > TESTABILITY > FUNCTIONALITY > PERFORMANCE > UX > AESTHETICS.

Verdict **non forcé** : STT/TTS/mic/WebRTC/VAD/streaming/fournisseur demeurent
**NOT_PROVEN / NOT_IMPLEMENTED**, jamais comptés comme PASS.

---

## 26. STOP

```text
STOP = TRUE
FOUNDATION-25 = NOT STARTED
```

Aucun traitement vocal réel, aucun fournisseur, aucun câblage runtime commencés.
Les pistes F25 sont consignées uniquement en **FUTURE / BACKLOG** : implémentation
 de STT/TTS
derrière les portes contractuelles, mécanisme d'accès fournisseur explicitement
autorisé, streaming/VAD réels sous contrat futur explicite, câblage de bout en bout
sous runtime Voice futur explicite.

# 067 — Voix clonées et design via VoiceStudio (P091)

**Statut** : ADMISE le 17/11/2026 — audit VoiceStudio terminé, périmètre
tranché par le propriétaire (synthèse + enregistrement + clone/design).
**Origine** : demande propriétaire — « intégrer VoiceStudio (`C:\Program
Files\VoiceStudio\`) dans KelyOS pour construire des voix, bonnes
pratiques ; si inutile, comment utiliser les voix générées ».

## Audit (fait, mesuré)

- VoiceStudio = application Electron **installée** (pas un clone source) :
  backend Python local `http://127.0.0.1:3900`, licence **AGPL-3.0**,
  upstream `github.com/debpalash/VoiceStudio`.
- API mesurée : 320 endpoints, surface **compatible OpenAI**
  (`/v1/audio/speech`, `/v1/audio/voices`, `/v1/audio/transcriptions`),
  profils `/profiles` avec champs consentement
  (`consent_text`, `consent_audio_path`, `consent_attested_at`,
  `verified_own_voice`, `consent_basis` ∈ `own_voice|speaker_permission`)
  et endpoints dédiés `POST /profiles/{id}/consent` (audio+texte) et
  `POST /profiles/{id}/attestation` (basis JSON).
- Moteur actif mesuré : `omnivoice` (clonage + voice-design, 600+
  langues, tags d'émotion). Synthèse réelle prouvée : WAV PCM 24 kHz.
- KelyOS aujourd'hui : 4 voix Piper FR fixes (`src/lib/voice/voices.ts`),
  sidecar `:3781`, catalogue FERMÉ — **aucune capacité de clonage/design**.

## Décision d'architecture (actée)

VoiceStudio est **utile** (clonage + design absents de KelyOS) mais **n'est
pas embarqué** : AGPL-3.0 + application Electron complète → intégration par
**service externe local via son API HTTP**, jamais d'import de code.
Même frontière que les sidecars `:3780` (os) et `:3781` (tts) : le backend
ne fait aucune décision d'autorisation, la gouvernance vit dans les routes
`/api/voice/voicestudio/*`. L'URL est loopback-only par garde
(`KELYOS_VOICESTUDIO_URL`, défaut `http://127.0.0.1:3900`) — aucune
exposition réseau, aucun SSRF.

## Exigences

- **FR-001** — Client `src/lib/voice/voicestudio.ts` : health, liste
  profils, création profil (clone via audio de référence multipart,
  design via `instruct`/`design_recipe`), consentement, attestation,
  synthèse `/v1/audio/speech` (sortie WAV), suppression. Bornes : texte
  ≤ 2000 car. (miroir `/api/voice/speak`), audio ≤ 4 Mio, timeout
  honnête, erreurs typées — jamais de voix fictive.
- **FR-002** — Registre KelyOS `voice_external_voices` (migration 0046) :
  voix externes **par tenant+principal**, `voice_key = vs-<profileId>`,
  `kind` clone|design, `consent_basis` tracé, `status` active|revoked,
  `approval_id` nominatif. Une voix révoquée ne synthétise plus.
- **FR-003** — Chaîne #09 dédiée (patron `aidf.doc.*`) :
  `POST /api/voice/voicestudio/proposals` → décision humaine existante →
  `POST /api/voice/voicestudio/apply` (approvalId à usage unique,
  argsHash recalculé à l'identique, `requestedBy` = principal). Actions :
  `voicestudio.register`, `voicestudio.clone.create`,
  `voicestudio.design.create`, `voicestudio.revoke`.
- **FR-004** — Consentement effectif : `register`/`clone.create` sur un
  clone exigent `consentBasis` (`own_voice` = sa propre voix,
  `speaker_permission` = voix d'autrui autorisée) — enregistré dans
  VoiceStudio via `/attestation` (et `/consent` si audio de consentement
  fourni) **avant** l'enregistrement KelyOS. `design` n'exige pas de
  base de consentement (voix synthétique) mais porte `kind=design`.
- **FR-005** — Audio de référence/consentement : upload multipart borné
  via `POST /api/voice/voicestudio/stage` (voice:write) → fichier stagé
  avec sha256 ; la proposition lie `stagingId`+hash (argsHash) → apply
  relit le fichier, **revérifie le sha256**, consomme le staging
  (suppression à l'usage). Jamais d'audio dans le JSON d'approbation.
- **FR-006** — Synthèse : `/api/voice/speak` résout d'abord le catalogue
  Piper, puis les `voice_key` `vs-*` → ligne active du registre →
  `/v1/audio/speech`. Voix `vs-*` inconnue/révoquée/autre tenant →
  refus franc. `GET /api/voice/library` fusionne les voix externes
  actives avec `available` mesuré (backend joignable).
- **FR-007** — Révocation = droit à l'effacement : `voicestudio.revoke`
  marque `revoked` **et** `DELETE /profiles/{id}` côté VoiceStudio ;
  un échec distant est rapporté honnêtement (`remoteDeleted:false`)
  sans faire échouer la révocation locale.
- **FR-008** — Honnêteté : backend VoiceStudio absent → 503 explicite
  partout ; profil VS supprimé entre proposition et apply → 422 ;
  aucune voix externe n'apparaît disponible sans sonde réelle.
- **FR-009** (ajouté 17/11 — « intégrer et fusionner dans Kelyos ») —
  Surface UI dans Paramètres → Voix : `VoiceStudioPanel` liste les
  profils distants avec état de consentement réel et enregistrement,
  propose/enregistre/révoque via la même chaîne #09 côté client
  (`voicestudio-client.ts`), et offre la création clone (audio de
  référence + consentement optionnel via /stage) et design (instruct /
  recipe). Les voix externes actives apparaissent dans la bibliothèque
  et sont sélectionnables comme voix de l'assistante.

## Critères d'acceptation (SC)

- **SC-001** — Le profil existant « kelyos 1 » (`e503955b`, consentement
  propriétaire recueilli le 17/11) est attesté `own_voice` dans
  VoiceStudio et enregistré : `vs-e503955b` synthétise via
  `/api/voice/speak` (audio/wav réel).
- **SC-002** — Un clone de bout en bout (stage → proposition → approve
  → apply → synthèse → revoke → suppression distante) est prouvé live
  sur un profil jetable.
- **SC-003** — Rejeu d'approvalId → 409 ; deny → aucune exécution ;
  voix d'un autre tenant/principal invisible et inutilisable.
- **SC-004** — `tsc` EXIT 0, tests unitaires verts, evidence AIDF
  enregistrée.
- **SC-005** — Paramètres → Voix affiche le panneau VoiceStudio
  (statut, profils, consentement, actions #09, formulaire clone/design)
  et les voix `vs-*` actives sont sélectionnables dans la bibliothèque.

## Hors périmètre (dit)

- ~~UI de création de voix~~ — **livrée le 17/11** (FR-009,
  `VoiceStudioPanel` dans Paramètres → Voix).
- STT Whisper de VoiceStudio (`/v1/audio/transcriptions`) — piste
  future, non requise ici.
- Intents vocaux `voicestudio.*` dans `catalog-voice` — la création de
  voix passe par l'UI/API, pas par une commande parlée (audio à
  l'appui de toute façon).

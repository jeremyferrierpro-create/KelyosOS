# Contracts — specs/070 briefing & débriefing vocaux

Toutes les routes sont sous `runGuarded(baseContext(req))` + `resolveAuth`
+ `requireScope`. Enveloppe standard Kelyos : `{ ok: true, data } | { ok:false, error:{code,message} }`.
Erreurs sanitizées (code machine + message ≤300 car., principe IV).

## GET `/api/voice/briefings/today?kind=briefing|debriefing`

Scope : `voice:read`. Renvoie le **dernier** artefact `ready` du
jour local pour (tenant, principal, kind) — ou `null`.

```json
{ "ok": true, "data": { "briefing": BriefingRecord | null } }
```

`BriefingRecord` = `id, kind, localDate, version, status, spoken,
sections[], sources[], model, createdAt` (pas `facts` complet — tronqué
à 2 Ko si présent ; le détail vient de `GET /:id`).

## POST `/api/voice/briefings`

Scope : `voice:write`. Body : `{ kind: "briefing"|"debriefing", force?: boolean }`.

- `force` absent/false → `trigger:"auto"` ; la contrainte d'unicité
  garantit un seul auto/jour/kind → si déjà présent : `409` avec
  `error.details.existing` = l'id du briefing du jour (enveloppe
  d'erreur standard `error.details`, jamais de doublon).
- `force:true` → `trigger:"manual"`, nouvelle version.
- `trigger:"routine"` est posé **uniquement** par le runner serveur
  (paramètre interne `triggerOverride`, jamais accepté du client — le
  body public n'expose que kind+force).

Réponse : `{ ok:true, data: BriefingRecord }` (`status:"ready"` ou
`"failed"` avec `error` borné — le client décide d'énoncer ou non).

## GET `/api/voice/briefings?from=YYYY-MM-DD&to=YYYY-MM-DD&kind=`

Scope : `voice:read`. Liste bornée (≤ 62 jours, ≤ 100 entrées) des
métadonnées : `id, kind, localDate, version, trigger, status, spoken`
tronqué à 280 car., `createdAt`. Tri `local_date DESC`.

## GET `/api/voice/briefings/[id]`

Scope : `voice:read`. Détail complet : record + `facts` + `sections`
+ `sources`. `404` si autre tenant/principal (pas de fuite d'existence).

## GET `/api/voice/briefings/[id]/pdf`

Scope : `voice:read`. `Content-Type: application/pdf`,
`Content-Disposition: attachment; filename="briefing-YYYY-MM-DD.pdf"`.
`404` si introuvable/hors tenant ; `503` si Chromium indisponible
(erreur nommée, jamais de faux PDF).

## GET `/api/voice/briefing` (existant — wrapper)

Comportement **conservé** : compose le texte du jour (désormais via le
service : briefing existant renvoyé, sinon généré non persisté en
`trigger` interne `compose`). Réponse `{ text }` identique à aujourd'hui.

## Intents vocaux ajoutés (`catalog-voice.ts` + `actions.ts`)

| intent | accès | params | effet |
|---|---|---|---|
| `briefing.read` | local | `kind?` (briefing\|debriefing, défaut briefing) | renvoie le texte du jour pour énonciation + ouvre l'overlay |
| `briefing.generate` | governed (#09 non requis — lecture+génération bornée, `voice:write`) | `kind?` | force une nouvelle version (`trigger:manual`) puis énonce |

`briefing.generate` est `local` côté catalogue (comme `chat.local`) car
il n'écrit que dans `voice_briefings` — aucune donnée métier mutée ;
la proposition #09 reste pour les vraies écritures.

## Routine `briefing.daily` (existant)

`runBriefingRoutine` → `service.getOrCreateBriefing("briefing",
{trigger:"routine"})` → notification avec `spoken`. Contrat de sortie
identique (`RunStatus`).

# Contrat — POST /api/voice/propose (lecture seule, gouverné)

Garde : `runGuarded` + `assertTrustedOrigin` + `resolveAuth(sessionBearer)` +
`requireScope(SCOPE.missionRead)` (patron `/api/voice/ask:46-60`). Bouclage Ollama uniquement.

## Requête

```json
{ "text": "crée un client pour le projet X", "history": [{"role":"user","content":"…"}], "answers": { "name": "Machin" } }
```

- `text` : 1..VOICE_REQUEST_MAX (borne serveur existante, refus au-delà, pas de troncature).
- `history` : ≤ 10 tours (borne 050).
- `answers` : fragments de champs déjà dictés, validés par le contrat zod du champ.
- Une phrase reconnue par la grammaire fermée → refus `grammar-first` (double garde, R-7).

## Réponse 200 — proposition

```json
{ "kind": "proposal", "proposal": { "tool": "crm.contact.create", "args": {"projectId":"…"}, "state": "incomplete", "missingFields": ["name","email"], "expiresAt": "…" },
  "question": { "field": "name", "text": "Quel est le nom du client ?", "asked": 1, "left": 4 } }
```

## Réponse 200 — refus nommés (jamais d'action inventée)

`{ "kind": "refusal", "code": "router-unreachable" | "proposal-invalid" | "tool-unknown" | "grammar-first" | "clarification-exhausted", "message": "≤300 caractères" }`

## Erreurs

401 session absente · 403 portée manquante · 400 corps invalide (zod, premier motif) —
formes `runGuarded` existantes, code machine. **Aucune écriture** : pas de mission, pas
d'approbation, pas de contact. La sortie brute du modèle n'est jamais rendue (principe IV).
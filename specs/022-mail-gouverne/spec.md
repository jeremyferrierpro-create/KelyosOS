# Spec — Mail gouverné : envoyer un devis après décision humaine, et dire `BLOCKED` quand rien ne peut partir

**Feature** : 022 · registre **P057** · chaîne **G6** · moteur **`#18 mail-integrations`**
**Statut** : spécifié · **Admission** : `specs/REGISTRE.md` (inscrite **avant** tout plan — FR-004)
**Cycle** : `/speckit.specify` → `tasks.md` → `implement` → `converge` (plan et modèle repliés ici, § Architecture / § Entités)

---

## 1. Terrain mesuré avant écriture (2026-10-29)

| Mesure | Résultat | Commande / source |
|---|---|---|
| Code d'envoi de mail | **0** occurrence de `smtp` dans `src/` hors chaînes du catalogue (`engines.ts:796/799/807/812`) — aucun client, aucun transport, aucun gabarit | `Select-String` sur `src/**/*.ts{,x}` |
| Dépendance d'envoi | **aucune** : `package.json` ne porte ni `nodemailer`, ni client SMTP, ni bibliothèque MIME | `package.json` |
| Configuration fournisseur | **aucune** clé `SMTP*`/`MAIL*` dans l'environnement (seules clés externes : LLM, S3) | clés lues dans `.env.local` |
| Table de boîte d'envoi | **0** sur les **29** `pgTable(` | `src/lib/db/schema.ts` |
| Destinataire possible | `crm_contacts.email` `varchar(200)` **nullable** → un devis **peut** n'avoir aucun destinataire joignable | `schema.ts` (bloc `crm_contacts`) |
| Source du devis | `getDocument(tenantId, id)` rend déjà `contactName` **joint** ; `erp_documents.contact_id` **NOT NULL** | `src/lib/erp/repository.ts` |
| Portées | `SCOPE` = **16** entrées, aucune `mail:*` | `src/lib/kernel/types.ts` |
| Routes | **21** groupes, aucun `mail` | `Get-ChildItem src/app/api` |
| Migrations appliquées | **14** | `drizzle.__drizzle_migrations` (mesuré en 021) |
| Catalogue | `#18` : `PLANNED` / `MISSING`, `evidence: []`, `permissions: []`, `responsibilities: ["SMTP sending", "email parsing", "connector management"]` | `src/lib/catalogue/engines.ts` |

**Ce que la mesure impose** : le moteur `#18` promet trois choses (`SMTP sending`, `email parsing`,
`connector management`) et n'en livre **aucune**. Aucun fournisseur SMTP n'existe dans
l'environnement. Le mandat (§11.2) demande alors d'**isoler la dépendance indisponible derrière un
contrat explicite**, de **poursuivre les parties implémentables** et de **nommer le blocage** — pas
d'écrire un faux envoi.

---

## 2. Récits d'utilisation

### US1 — Composer depuis un devis réel (priorité P1)
En tant qu'opérateur, je choisis un **devis** de mon tenant et je demande sa préparation en vue d'un
envoi. Le système lit le document **en base**, compose un message **déterministe** (objet, corps
texte, destinataire pris sur le **contact du devis**) et le persiste en attente de **ma décision**.

**Critères** : le corps est composable deux fois à l'identique ; aucun montant n'est inventé (il est
**calculé** par `erp/money.ts` sur les lignes réellement lues) ; un devis sans destinataire joignable
est **refusé** avec un motif typé, jamais envoyé « à vide ».

### US2 — Décider, ou ne pas envoyer (P1)
En tant qu'opérateur, je vois la file d'attente et je **décide** : `approve` ou `reject`. Ma décision
est **horodatée et attribuée**. Sans décision, aucune tentative d'envoi n'a lieu.

**Critères** : tenter d'expédier un message non approuvé est un **refus typé** (`approval_required`,
409) ; une décision rejouée est un `409` (`already_decided`) ; une décision **périmée**
(`expires_at` dépassé, **dérivé**) rend la tentative impossible avec `approval_expired`.

### US3 — Dire `BLOCKED` au lieu de simuler (P1)
En tant qu'opérateur, je demande l'expédition d'un message **approuvé**. Aucun fournisseur n'étant
configuré, le système **enregistre** l'état `blocked` avec le motif exact, **n'invente aucun
identifiant de message**, et me le dit **à l'écran**.

**Critères** : la ligne passe de `approved` à `blocked` avec `errorCode = "smtp_not_configured"` ;
`providerMessageId` reste `NULL` ; le compteur `attempts` augmente d'exactement 1 ; **aucune**
connexion réseau n'est tentée (vérifiable : la résolution de config est une fonction **pure**).

### US4 — Le contrat est isolé, donc remplaçable (P2)
En tant que développeur, je trouve le point d'insertion du futur fournisseur : une interface
`MailTransport` et une résolution de configuration **pure** testée sur ses cas de refus. Aucun
appelant ne connaît SMTP.

**Critères** : `resolveTransportConfig(env)` rend un **verdict discriminant** (`blocked` avec la
liste des clés manquantes, ou `configured` validé) ; `blocked` porte `missing` non vide ; aucune
valeur secrète n'apparaît dans le verdict (ni mot de passe, ni URL complète).

### US5 — L'écran ne promet pas ce que le système ne fait pas (P2)
En tant qu'opérateur, dans **Facturation**, je vois une section « Envoi — contrat isolé » qui liste
la file, l'état de chaque message (dont `BLOCKED`), les bornes **dites depuis la réponse**, et le
motif du refus **tel quel**. Aucun bouton n'annonce « Envoyé ».

**Critères** : la section est **additive** dans `Facturation.tsx` (aucune `AppId` nouvelle, aucun
thème, aucune fenêtre) ; les libellés `BLOCKED` / « aucun fournisseur configuré » sont explicites ;
un message `blocked` n'est **jamais** affiché comme livré.

### US6 — Isolation et périmètre (P3)
En tant qu'exploitant, je vérifie qu'aucune ligne d'un tenant n'est lisible ni décidable par un autre,
et que rien de ce que je n'ai pas demandé n'est touché.

**Critères** : lecture et décision **tenant-principal premières** ; un identifiant d'un autre tenant
rend `not_found` (absence, pas refus bavard) ; monter cette brique ne modifie **aucune** table du
domaine commercial.

---

## 3. Exigences fonctionnelles

- **FR-001** Composer un message se fait **depuis un identifiant de devis** (`kind = quote`) du
  tenant ; le document est relu **en base**, jamais reçu du client.
- **FR-002** Le destinataire est l'**email du contact** porté par le devis. Une adresse fournie par
  le client est **ignorée** (elle n'est pas au contrat d'entrée). Absence d'email → refus typé
  `no_recipient` (409), avec le nom du contact dans le message.
- **FR-003** L'objet et le corps sont **déterministes** : rendus par une fonction **pure** à partir
  des données lues (numéro, contact, devise, total TTC, échéance). Deux compositions du même état
  produisent **le même texte**. Aucun montant n'est recopié d'un champ client.
- **FR-004** Les bornes (longueur d'objet, de corps, d'adresse, taille de liste) viennent d'**une
  seule source** (`mail/limits.ts`) et les `CHECK` de base les reprennent.
- **FR-005** Un message naît en `approval_required`, avec une **échéance de décision** dérivée
  (`expires_at`) ; aucune décision par défaut, aucun envoi implicite.
- **FR-006** Une décision (`approve`/`reject`) exige la portée `mail:write`, est **horodatée**,
  enregistre son **auteur**, et n'est possible **qu'une fois** (`already_decided` sinon).
- **FR-007** L'expédition exige : décision `approved`, **non périmée**, et une config de transport
  résolue. Sinon refus typé (`approval_required`, `approval_expired`, `rejected`, `already_blocked`).
- **FR-008** Le transport est **isolé** : interface unique + `resolveTransportConfig`. Tant qu'aucun
  fournisseur n'est configuré, l'expédition **persiste** `blocked` + `smtp_not_configured` et
  **n'invente aucun** `providerMessageId`.
- **FR-009** Aucun **envoi réel** n'est revendiqué tant qu'un fournisseur n'est pas configuré ; le
  catalogue et l'écran le disent (`BLOCKED`).
- **FR-010** Aucune **réception**, aucun **parsing** de message, aucun **connecteur** (Gmail/IMAP) —
  hors périmètre, dit explicitement.
- **FR-011** L'écran est une **section additive** dans `Facturation.tsx` : aucune `AppId`, aucun
  `case` de registry, aucun thème, aucune fenêtre nouveaux.
- **FR-012** Isolation : toutes les requêtes portent `tenant_id` **en premier paramètre** ; cross-
  tenant = `not_found`/absence.
- **FR-013** Déduplication : une demande **vivante** (`approval_required` ou `approved`) sur la même
  `dedupe_key` (tenant + document + destinataire) renvoie la ligne **existante** et ne crée rien.
- **FR-014** La liste est **bornée** (100 par défaut) et annonce `truncated` ; l'état rendu est
  **dérivé** (une ligne `approval_required` périmée est dite `expired` à la lecture).
- **FR-015** Toute erreur de dépôt est **rendue telle quelle** à l'écran (motif + code), jamais
  remplacée par un libellé plus rassurant.
- **FR-016** Aucune écriture dans le domaine commercial : composer un mail ne modifie **ni** le
  document, **ni** le contact, **ni** la production.
- **FR-017** Le client (`mailClient.ts`) est **pur** et fail-fermé : une `state`, une `action` ou un
  identifiant hors des listes fermées est **refusé**, jamais laissé passer par un `??`.

## 4. Exigences non fonctionnelles

- **NFR-001 (pureté)** : `limits`, `recipients`, `message`, `transport`, `outbox` n'importent ni base
  ni horloge ; `now` et `env` sont **injectés**. Vérifié par test d'invariants de source.
- **NFR-002 (sécurité)** : protection contre l'**injection d'en-têtes** (CR/LF refusés dans l'objet
  et l'adresse), aucune valeur secrète dans un verdict, aucun log de contenu.
- **NFR-003 (porte)** : `tsc --noEmit` EXIT 0, suite complète verte, eslint 0 sur les fichiers livrés.

## 5. Entités (modèle replié)

### `kernel_mail_outbox` (migration `0021`, additive)

| colonne | type | règle |
|---|---|---|
| `id` | `uuid` PK | `gen_random_uuid()` |
| `tenant_id` | `uuid` NOT NULL | FK `kernel_tenants` `ON DELETE CASCADE` |
| `principal_id` | `uuid` NOT NULL | FK **composite** `(tenant_id, principal_id)` → `kernel_principals` `CASCADE` |
| `document_id` | `uuid` | FK **composite** `(tenant_id, document_id)` → `erp_documents` `ON DELETE SET NULL (document_id)` — la trace survit à la suppression du devis, **dans** son tenant |
| `to_email` | `varchar(320)` NOT NULL | adresse validée par `recipients.ts` |
| `to_name` | `varchar(200)` | nom du contact **lu** (facultatif) |
| `subject` | `varchar(200)` NOT NULL | sans CR/LF (`CHECK`) |
| `body_text` | `text` NOT NULL | ≤ 20 000 caractères (`CHECK`) |
| `state` | `varchar(20)` NOT NULL | liste **fermée** : `approval_required`, `approved`, `rejected`, `blocked` |
| `dedupe_key` | `varchar(200)` NOT NULL | index unique **PARTIEL** sur les états vivants |
| `error_code` | `varchar(40)` | `smtp_not_configured` (seul code atteignable aujourd'hui) |
| `provider_message_id` | `varchar(200)` | **reste NULL** tant qu'aucun fournisseur n'existe |
| `attempts` | `integer` NOT NULL DEFAULT 0 | +1 par tentative, `CHECK >= 0` |
| `expires_at` | `timestamptz` NOT NULL | échéance de décision (borne : `mail/limits.ts`) |
| `decided_at`, `decided_by` | `timestamptz`, `uuid` | **ensemble** ou **aucun** (`CHECK`) |
| `created_at`, `updated_at` | `timestamptz` NOT NULL | `now()` |

**Aucun état `sent`/`failed`** dans la liste fermée : ces états ne sont pas atteignables sans
fournisseur, et les déclarer serait une promesse (§11.3). Une migration ultérieure les élargira
**quand** un transport existera.

## 6. Architecture (cinq étages, patron du dépôt)

1. **Modules PURs** — `src/lib/mail/{limits,recipients,message,transport,outbox,mail-input}.ts` :
   bornes uniques, validation d'adresse, rendu déterministe, contrat de transport + verdict de
   config, machine à états dérivée, schémas d'entrée.
2. **Dépôt tenant-first** — `src/lib/mail/repository.ts` : compose (lecture ERPs + contact, puis
   écriture), décision, expédition (résolution de config, persistance du refus), liste bornée.
3. **Routes gouvernées** — `POST /api/mail` (composer), `GET /api/mail` (file), `PATCH /api/mail/[id]`
   (décider), `POST /api/mail/[id]/dispatch` (expédier → `blocked`). Chacune : `baseContext →
   runGuarded → assertTrustedOrigin (écritures) → resolveAuth → requireScope → mustParse`.
4. **Client PUR** — `src/lib/mailClient.ts` : parseurs fail-fermés, parité de vocabulaire
   **importée** du serveur, une seule fabrique d'URL.
5. **Vue additive** — `src/components/apps/MailSection.tsx` monté **dans** `Facturation.tsx`.

## 7. Critères de succès (mesurables)

- **SC-001** Composer deux fois le même devis rend **un** message (déduplication) et le **même texte**.
- **SC-002** Aucune expédition possible sans décision (`409 approval_required`) — mesuré en vif.
- **SC-003** Une décision `reject` interdit l'expédition (`409 rejected`), la ligne reste en base.
- **SC-004** L'expédition d'un message approuvé **persiste** `blocked`/`smtp_not_configured`,
  `attempts = 1`, `provider_message_id IS NULL` — et **aucune** connexion réseau.
- **SC-005** Cross-tenant : lecture et décision rendent `not_found` ; la ligne du voisin est intacte.
- **SC-006** Un devis sans email de contact est **refusé** `no_recipient`, **rien** n'est persisté.
- **SC-007** Résidu **0** après la preuve live (tenants éphémères supprimés).
- **SC-008** La porte complète reste verte (`tsc` 0, suite complète, eslint 0).

## 8. Décisions (écrites avant le plan)

- **D1 — Contrat isolé, jamais simulé.** Un client SMTP écrit sans fournisseur pour le tester serait
  du code mort déguisé en capacité. Le lot livre l'**interface** et le **verdict de configuration**,
  et refuse en `blocked` avec un code persistant.
- **D2 — La décision est un acte commercial, pas une approbation d'outil.** La garde `#09` arbitre
  l'exécution d'**outils** à risque dans une mission (empreinte d'arguments, TTL de 15 min). Ici,
  l'objet jugé est un **document commercial** destiné à un tiers : la décision est portée par la
  **ligne elle-même** (`decided_by`, `decided_at`), avec sa propre fenêtre. Les deux mécanismes ne
  fusionnent pas — et la raison est écrite pour ne pas passer pour un oubli.
- **D3 — Péremption dérivée.** `expires_at` + `now`, jamais un état `expired` stocké (règle 018/019/021).
- **D4 — Pas d'adresse libre.** Le destinataire vient du contact ; sinon refus. Une liste de
  destinataires arbitraires transformerait le cockpit en relais ouvert.
- **D5 — Pas de nouvelle application.** L'envoi se rattache au **devis** : section additive dans
  `Facturation.tsx`. « Messagerie » reste `BLOCKED` au plan global, et le dit.

## 9. Hors périmètre (dit, pas sous-entendu)

- Envoi réel, réception, analyse de message, connecteurs Gmail/IMAP/OAuth.
- Pièces jointes (le corps est du **texte** borné).
- Gabarits éditables par l'utilisateur, relances automatiques, files d'attente différées.

## 10. Hypothèses

- Le devis visé existe dans le tenant et appartient au domaine commercial (016/018 livrés).
- Le contact porte une adresse plausible ; sinon le refus est le comportement attendu.
- Aucun fournisseur ne sera configuré pendant ce lot : le statut `BLOCKED` est l'état normal, et il
  est mesuré comme tel.

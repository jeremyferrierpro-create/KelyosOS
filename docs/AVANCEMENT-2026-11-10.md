# Avancement — re-audit mail, Agenda natif, 042, voix (10/11/2026)

## 1. Stéphane Delgado — projets Jarvis / Aria (recherche web)
- **ARIA** = assistante vocale personnelle de Stéphane Delgado (Jarvis Perso), PC Windows 11 + 4 écrans.
- Au 05/10/2026 : **147 outils vocaux / 25 compétences**, socle vérifié par **40 tests automatisés**.
- Architecture ARIA : mot d'éveil local (openWakeWord), voix temps réel OpenAI, orchestrateur 3 niveaux (lecture / réversible / sensible), registre d'outils par connecteur, journal SQLite + coffre Windows, confirmation vocale « oui » exigée pour action sensible, aucun paiement/suppression définitive.
- Phrases réelles : « Mets Chrome sur l'écran du haut », « Ouvre mes mails et résume-moi ceux de ce matin », « Range les fichiers… », « Baisse le son ».
- Leçons transposables à Kelyos : mémoire + routines (« on commence la journée »), 3 outils fiables avant 30 approximatifs, maintenance continue.
- Sources : https://www.jarvisperso.fr/assistant-vocal-pc et https://www.jarvisperso.fr/creer-son-jarvis

## 2. Re-audit mail-integrations (#18)
Statut catalogue actuel : `IMPLEMENTED + CONTRACT-PROVEN` — **ne pas relever vers PROVEN-LIVE**.
Pourquoi :
- La fiche décrit la **boîte d'envoi gouvernée** (`kernel_mail_outbox`, `transport.ts` = contrat isolé SMTP absent, `dispatchMessage` → `blocked`/`provider_unavailable`).
- Gmail (lecture/envoi/réponse gouvernée, `gmail.ts`, `tools-mail.ts`, routes `/api/mail/*`, `Mail.tsx`) est **une autre voie**, hors fiche #18, non rejouée en preuve live Neon+OAuth réel avec résidu 0.
- Relever #18 sans `verify-gmail-live` rejoué = vendre une simulation pour une intégration (§11.3).
- Action restante : écrire `scripts/verify-gmail-live.ts` (OAuth réel + CRUD + envoi validé + isolation tenant + résidu 0), puis seulement réviser la fiche.

## 3. Agenda natif — purge « Google » (fait)
`src/components/apps/Calendar.tsx` corrigé (9 textes) :
- Header : « synchronisation Google en option » (au lieu de « Google en miroir seulement »).
- État vide : « Connectez une boîte pour synchroniser » + « L'agenda Kelyos fonctionne sans Google ».
- Non accordé : « Synchronisation non accordée / Votre agenda Kelyos reste utilisable ».
- Liste : « Agenda Kelyos · N rendez-vous » ; chargement : « Lecture de l'agenda… ».
- Détail : « Ouvrir la copie Google (miroir) », bouton « Synchroniser vers Google (miroir) », notice « Votre agenda Kelyos reste la référence ».
- Reste volontaire : `pushToGoogle()` (nom technique interne), scopes OAuth, libellé `hasAgendaScope` — ce sont du diagnostic, pas de l'affichage.

## 4. 042 production-web — cadrage (en cours)
- Dossier `specs/042-production-web/` **vide** (créé le 31/10, jamais spécifié).
- REGISTRE P066 : hub brief→CDC→maquettes→prix→devis→acompte→livraison, **À cadrer**, compteurs n/c.
- Chaîne : `docs/CHAINE-PRODUCTION-CLIENT.md` (12 segments, §9.1 deux écrans Réglages/ERP).
- Prochaine étape Spec Kit : `/speckit.specify` → spec.md + checklist, sans écrire de code avant.

## 5. Grammaire vocale + dialogue Q/R (en cours)
- Actuel : 9 kinds fermés (`mission.create`, `app.open`, `mail.read/reply/triage/agenda`, `mission.execute` refusé, `help`, `unknown`), `VOICE_HELP` fixe, `runVoiceCommand` ouvre/prépare mais n'exécute jamais.
- Cible inspirée ARIA : élargir intents (agenda/CRM/ERP : « crée un rendez-vous… », « relance le devis… »), questions de clarification (« quel jour ? quelle heure ? »), puis validation explicite avant exécution.
- Garde-fous gardés : grammaire fermée, refus nommés, approbation #09, tenant injecté.

## 7. Diagnostic « Paramétrage coquille vide » + erreurs console (10/11/2026)

- `/api/settings` 403 : normal sans portée. La route exige `settings:read` (GET) / `settings:write`
  (POST). Sans session ou sans ces portées → 403 `Permission requise : settings:read`.
  L'écran affiche le refus + la commande `scripts/operator-account.ts --grant settings:read,settings:write`.
  À faire : se connecter (avatar, compte opérateur), puis
  `node node_modules/tsx/dist/cli.mjs scripts/operator-account.ts --list`
  puis `--email <adresse> --grant settings:read,settings:write,mail:read,mail:write,crm:read,erp:read`.
- `/api/settings/pricing*` 403 : même cause (`settings:read` requis). Le panneau tarifaire ne peut
  rien afficher sans la portée — ce n'est pas un écran vide, c'est un refus gouverné.
- `/api/crm/contacts?limit=200` 400 : défaut réel trouvé et corrigé.
  `PaginationSchema` borne à 100 max ; `Calendar.tsx` demandait `limit=200` → `invalid_input`.
  Corrigé en `limit=50` (seule occurrence). Vérifié : `tsc --noEmit` 0, 114 tests verts.
- `/api/calendar` 400 : sans le corps JSON impossible de trancher. Copiez la réponse réseau
  (`{"ok":false,"error":{"code":...,"message":...}}`). Pistes : session sans `mail:read`,
  ou POST `push/pull` sans `accountId`. Le GET natif n'exige rien d'autre que la session + portée.
- WebGPU `f16 is not allowed` : le navigateur Windows refuse de compiler les shaders du modèle
  local (WebLLM). Donc « Installer un modèle local » échoue sur ce poste, même avec les portées.
  Parades : Edge/Chrome à jour + GPU récent, ou abandonner le cerveau navigateur au profit d'Ollama
  serveur (`qwen3:1.7b` tourne déjà sur `127.0.0.1:11434`). C'est pour ça que « le LLM semble ne pas
  fonctionner » : `think()` retombe en `sim` tant que `localReady()` est faux.

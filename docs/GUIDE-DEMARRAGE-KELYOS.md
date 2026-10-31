# Guide d'Installation et d'Utilisation d'KelyOS

**KelyOS — Copilote d'Agence Web & AGI Personnelle (Pipeline DWWM)**  
Version : 1.1.0 · Date : 23 octobre 2026

---

## 1. Démarrage Rapide en 1 Clic

Pour lancer KelyOS avec l'ensemble de ses serveurs, son environnement et son interface :

### Sous Windows :
Double-cliquez simplement sur le fichier :
```text
D:\ALL_JARVIS\aria\kelyos.bat
```
ou exécutez dans un terminal :
```bash
npm run launch
```

> **Une instance tourne déjà ?** Le lanceur (`scripts/launch.ts`) lit le verrou
> `.next/dev/lock` : si un serveur KelyOS est déjà vif sur le port, il le **réutilise**
> (santé vérifiée) au lieu d'échouer sur « Another next dev server is already running ».

### Ce que fait le programme de lancement (`scripts/launch.ts`) :
1. ✅ **Vérifie Node.js** (v20+ requis).
2. ✅ **Vérifie / initialise `.env.local`** automatiquement.
3. ✅ **Contrôle la connectivité Neon PostgreSQL** et applique les migrations de schéma Drizzle.
4. ✅ **Vérifie l'accès au dossier de formation DWWM** (`D:\FORMATION\`).
5. ✅ **Lance le serveur Next.js** sur `http://localhost:3777` (port par défaut, réglable via `PORT`).
6. ✅ **Ouvre automatiquement votre navigateur par défaut** dès que le bureau est prêt !

---

## 1bis. Se connecter : le compte opérateur

KelyOS est un système **gouverné** : l'exécution d'une mission requiert une session
réelle portant les portées `mission:read`, `mission:write` et `tool:execute`. Il n'y a
**pas d'auto-inscription publique** : une fois le premier compte créé, le portail
d'inscription initiale se ferme. Le compte se découvre, se provisionne et se fait
tourner **en ligne de commande**, jamais par l'interface.

### Sonde « premier opérateur » — quel compte, avec quoi se connecter
```bash
node node_modules/tsx/dist/cli.mjs scripts/operator-account.ts
```
La sonde liste les comptes réels et, pour chacun : l'adresse **masquée**, l'espace
(réel/démo), l'état, les portées accordées, et **ce qui manque** pour piloter une
mission. Elle génère aussi la commande d'élargissement exacte à copier-coller.
Aucun secret (mot de passe, hachage, jeton) n'est jamais affiché.

> **Compte existant (hors secret)** : l'adresse de connexion du compte opérateur réel
> provisionné sur cette instance est `jeremy.ferrierpro@gmail.com` (espace
> `kelyos-jeremy`). Le mot de passe n'est **jamais** consigné ici — il est dans votre
> gestionnaire de mots de passe.

### Provisionner le tout premier compte (aucun compte en base)
Tout vient de l'environnement — **aucun secret en argument de ligne de commande** :
```powershell
$env:KELYOS_PROVISION_EMAIL   = "vous@exemple.fr"
$env:KELYOS_PROVISION_PASSWORD= "•••• (≥ « MIN_PASSWORD_LENGTH »)"   # jamais echo
$env:KELYOS_PROVISION_TENANT  = "kelyos-jeremy"
$env:KELYOS_PROVISION_LABEL   = "Jérémie"
node node_modules/tsx/dist/cli.mjs scripts/provision-operator.ts
```
Par défaut le compte reçoit le **moindre privilège** (`DEFAULT_REAL_USER_SCOPES`,
lecture seule) : il ne peut pas encore piloter une mission.

### Accorder les portées de pilotage (additif, jamais régressif)
```bash
node node_modules/tsx/dist/cli.mjs scripts/operator-account.ts --email <adresse> --grant mission:write,tool:execute
```
Les portées sont validées contre la liste blanche du noyau (`SCOPE`) : une chaîne
inconnue est **refusée avant toute écriture**. L'opération est **additive** — elle ne
retire jamais une portée existante.

### Faire tourner le mot de passe
```powershell
$env:KELYOS_PROVISION_ROTATE = "1"   # rotation explicite d'un compte existant
node node_modules/tsx/dist/cli.mjs scripts/provision-operator.ts
```
Sans `KELYOS_PROVISION_ROTATE=1`, un compte existant est **refusé sans écriture**.

Ces scripts **refusent de s'exécuter en production** (`NODE_ENV=production`) et ne
chargent `.env.local` qu'en lecture seule.

---

## 2. Configuration de la Base de Données Neon

Pour connecter votre instance Neon PostgreSQL :

1. Ouvrez votre fichier `.env.local` à la racine :
   ```env
   DATABASE_URL="postgresql://[votre_user]:[votre_mot_de_passe]@[votre_endpoint].eu-central-1.aws.neon.tech/neondb?sslmode=require"
   ```
2. Vos tables relationnelles sont déjà générées :
   * `projects` : Gestion des projets de développement web et clients.
   * `missions` : Suivi des objectifs et orchestrations multi-agents.
   * `artifacts` : Sauvegarde intégrale du code et des spécifications avec intégrité SHA-256 (P0 résolu).
   * `agent_logs` : Journalisation des réflexions et actions des agents.
   * `dwwm_modules` : Compétences et règles du Titre Professionnel DWWM.

---

## 3. Utilisation des Nouvelles API REST

| Point d'accès | Méthode | Rôle |
|---|---|---|
| `/api/projects` | `GET` / `POST` | Gestion des projets web d'agence |
| `/api/missions` | `GET` / `POST` | Création et suivi des missions multi-agents |
| `/api/artifacts` | `GET` / `POST` | Enregistrement d'artefacts complets (non tronqués) |
| `/api/dwwm` | `GET` / `POST` | Recherche de compétences et scan de `D:\FORMATION\` |

---

## 4. Statut des Audits de Conformité (Phase 4 Build Cycle)

* **RGAA 4.1.2 / Accessibilité :** **81.6 %** de conformité (Zoom débloqué, labels WAI-KelyOS).
* **Sécurité OWASP Top 10 :** Risques P0 et P1 éliminés, requêtes paramétrées, en-têtes HTTP stricts.
* **RGPD / CNIL :** 100% Privacy by Design, zéro traceur tiers, données sous contrôle local.

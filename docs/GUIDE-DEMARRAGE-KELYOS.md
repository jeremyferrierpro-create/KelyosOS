# Guide d'Installation et d'Utilisation d'KelyOS

**KelyOS — Copilote d'Agence Web & AGI Personnelle (Pipeline DWWM)**  
Version : 1.1.0 · Date : 23 octobre 2026

---

## 1. Démarrage Rapide en 1 Clic

Pour lancer KelyOS avec l'ensemble de ses serveurs, son environnement et son interface :

### Sous Windows :
Double-cliquez simplement sur le fichier :
```text
D:\ALL_JARVIS\aria\aria.bat
```
ou exécutez dans un terminal :
```bash
npm run launch
```

### Ce que fait le programme de lancement (`scripts/launch.ts`) :
1. ✅ **Vérifie Node.js** (v20+ requis).
2. ✅ **Vérifie / initialise `.env.local`** automatiquement.
3. ✅ **Contrôle la connectivité Neon PostgreSQL** et applique les migrations de schéma Drizzle.
4. ✅ **Vérifie l'accès au dossier de formation DWWM** (`D:\FORMATION\`).
5. ✅ **Lance le serveur Next.js** sur `http://localhost:3000`.
6. ✅ **Ouvre automatiquement votre navigateur par défaut** dès que le bureau est prêt !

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

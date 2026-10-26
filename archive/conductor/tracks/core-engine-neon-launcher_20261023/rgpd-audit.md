# Rapport d'Audit RGPD & Protection des Données Personnelles (CNIL)
## Piste : `core-engine-neon-launcher_20261023`

**Date :** 2026-10-23  
**Auditeur :** Antigravity (Skill `rgpd-cnil-audit`)  
**Cadre de référence :** Règlement Général sur la Protection des Données (RGPD 2016/679) & Guides CNIL « L'Atelier RGPD » (mai 2025).  

---

## 1. Registre des Traitements Identifiés

| Traitement | Données Collectées | Finalité Légitime | Base Légale (Art. 6) | Durée de Conservation | Destinataires |
|---|---|---|---|---|---|
| **T1 : Gestion des Projets & Clients Agence** | Nom/Raison sociale du client, description du projet, livrables attendus, budget | Pilotage des livrables web, suivi de la relation client, facturation | Exécution contractuelle / précontractuelle (Art. 6.1.b) | Durée de la relation commerciale + 5 ans (archivage légal) | Solopreneur / Équipe agence |
| **T2 : Missions & Artefacts Multi-Agents** | Prompts de mission, code généré, spécifications, journaux d'agents (`agent_logs`) | Production logicielle automatisée et assistance technique | Intérêt légitime de productivité (Art. 6.1.f) | Maîtrisée par l'utilisateur (supprimable à tout moment) | Modèles LLM configurés (OpenAI/Anthropic si cloud) |
| **T3 : Indexation Formation DWWM** | Métadonnées de cours, titres d'exercices, chemins locaux `D:\FORMATION\` | Amélioration du pipeline d'assistance aux compétences web | Intérêt légitime d'auto-formation (Art. 6.1.f) | Locale et persistante | Interne ARIA uniquement (zéro fuite externe) |
| **T4 : Paramètres & Clés API** | Jetons d'API (OpenAI, Anthropic, DeepSeek, Neon) | Authentification auprès des services cloud | Exécution du service | Modifiable / révocable à tout moment | Serveur backend local uniquement |

---

## 2. Évaluation des Principes Fondamentaux du RGPD

### 2.1 Minimisation des Données (Privacy by Default) — ✅ CONFORME
* Aucune donnée sensible au sens de l'article 9 du RGPD (santé, NIR, données biométriques, opinions) n'est collectée ou requise pour faire fonctionner ARIA.
* La clé API a été extraite du `localStorage` du navigateur (sécurité et étanchéité de la vie privée).

### 2.2 Absence de Traceurs Tiers & Respect du Consentement — ✅ CONFORME
* **Zéro tracker publicitaire** : Aucun cookie tiers (Google Analytics, Meta Pixel, Hotjar) n'est injecté dans le bureau ARIA.
* Les requêtes de recherche web (`/api/search`) utilisent des relais respectueux de la vie privée (DuckDuckGo Instant Answer / Wikipedia) sans profilage utilisateur.

### 2.3 Droits des Personnes (Accès, Rectification, Effacement / Oubli) — ✅ CONFORME
* L'utilisateur dispose du contrôle total et direct sur ses données hébergées sur Neon PostgreSQL :
  * Droit d'accès et d'exportation : Accessible via les routes `/api/projects` et `/api/artifacts`.
  * Droit à l'effacement : Les projets et missions sont supprimables directement en base avec contraintes de cascade (`ON DELETE CASCADE`), éliminant tout résidu orphelin.

### 2.4 Sécurité et Confidentialité des Traitements — ✅ CONFORME
* Chiffrement en transit : Connexions SSL/TLS obligatoires vers la base de données Neon Cloud (`sslmode=require`).
* En-têtes HTTP de sécurité configurés dans `next.config.ts`.
* Traitement local en premier (Local-First & WebLLM) pour les missions confidentielles ne devant pas transiter par des API cloud.

---

## 3. Recommandations CNIL pour les Projets Clients d'Agence

Lorsque ARIA est utilisé pour concevoir et développer des projets web pour des tiers (clients d'agence), il devra systématiquement appliquer les modèles conformes DWWM :
1. Génération de mentions légales obligatoires (Art. 6 LCEN).
2. Bannière de cookies conforme CNIL (bouton "Tout refuser" au même niveau que "Tout accepter") si des traceurs non essentiels sont ajoutés.
3. Formulaires de contact avec case de consentement explicite et lien vers la politique de confidentialité.

---

## 4. Conclusion de l'Audit RGPD

Le projet ARIA respecte rigoureusement les principes du **Privacy by Design** de la CNIL et du RGPD. Aucune faille de conformité réglementaire n'est constatée sur le périmètre des traitements internes.

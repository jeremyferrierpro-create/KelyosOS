# Specification Quality Checklist: 044 · P068 — pipeline borné, relances gouvernées, échéancier

**Purpose**: Valider la complétude et la qualité de la spec **avant** `/speckit.plan`
**Created**: 2026-11-03
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] Pas de détail d'implémentation déguisé en exigence : les chiffres du tableau de § 1 sont les
      **preuves mesurées** de la sonde lecture seule `log/v7-probe-pipeline.mjs` (`PROBE_EXIT=0`) —
      `crm_followups` **ABSENTE**, **0** table homonyme, `crm_deals` **15** colonnes / **17** contraintes /
      `crm_deals_stage_chk` **vivant**, `erp_documents` **35** colonnes, `kernel_mail_outbox` **18**
      colonnes / **1** ligne en `approved`, volumes **0/0/0/0**, journal **28** enregistrements. Les noms de
      fichiers, l'ordre des tâches et la forme exacte du `DROP/ADD CONSTRAINT` relèvent du plan.
- [x] Centré sur la valeur pour l'atelier : **US-0** générer l'échéancier d'un devis accepté, **US-1** être
      en veille et relancer, **US-2** rattacher un encaissement constaté, **US-3** voir quoi attendre,
      **US-4** savoir s'arrêter (`dead`).
- [x] Écrit pour un lecteur non technique : chaque exigence est un **observable** (« une affaire en
      `relance_2` est stockable, une étape inventée est refusée », « la somme des pourcentages est
      **exactement** 10 000 », « une relance `mail` produit une ligne d'outbox et **aucun** appel réseau »).
- [x] Sections obligatoires complétées : état des lieux mesuré, ce que l'unité interdit qu'on se raconte,
      parcours visés, FR-001…FR-014, Décisions D-1…D-7, Écarts dits, Effet sur l'écran (invariant 11),
      SC-001…SC-007, Done When, Hors périmètre.

## Requirement Completeness

- [x] **Aucun** marqueur de clarification (compté : **0**, `grep -c` sur la spec). Les trois points qui en
      auraient demandé un sont **tranchés avec recommandation, motif mesuré et défaut sécurisé** :
      **D-1** l'acte d'écriture en base (recommandation : confirmation datée du propriétaire, comme **W1**
      pour `0031` ; en son absence, modules purs, gardes, routes, écrans — pas de base) ;
      **D-3** la cadence des relances (recommandation **(b)** politique signée, **décision du propriétaire**,
      et **implémentation du strict (a)** tant qu'elle n'est pas consignée) ;
      **D-2** `quoted` vs `proposal` (tranché par la mesure : la borne **existe** et porte `proposal`).
- [x] Chaque exigence est **vérifiable** par une commande, un log nommé ou une relecture en base :
      FR-002 impose l'**égalité** `pg_get_constraintdef` ↔ `DEAL_STAGES`, FR-005 impose **aucun** appel
      réseau, FR-007 impose un test de **délégation** à `erp/schedule.ts`, FR-012 impose **résidu 0** et
      cloisonnement lu depuis un voisin, FR-014 impose les **huit portes** dans l'ordre mesuré.
- [x] Périmètre **borné par mesure** : **4** étapes ajoutées à une liste de **6** (→ **10**), **2** tables
  nouvelles, **1** colonne additive, **1** `CHECK` remplacé, **0** ligne migrée (volumes **0**),
  **0** portée nouvelle (les trois paires sont mesurées dans `src/lib/kernel/types.ts:72-102`).
- [x] Limites **assumées et écrites** : aucun envoi réel (`MailTransport` `blocked`, **0** implémentation
      réseau), aucun cron, aucun planificateur, aucun encaissement automatique, aucune relance improvisée.
- [x] Les **écarts aux documents ratifiés** sont dits **avant** l'écriture, pas après : `quoted` → `proposal`
      (D-2), en-tête d'échéancier supprimé (D-4), dix étapes au lieu des huit noms de la chaîne (§ 6), et
      surtout **la ligne d'admission du REGISTRE qui affirmait « sans `CHECK` »** — corrigée **en place** et
      non effacée (invariant 14), avec ce que le changement de nature du travail implique (D-1).

## Ready for Plan

- [x] Aucun bloquant : le plan peut être écrit. **Une** chose est suspendue, et elle est **nommée comme un
      acte** (D-1) plutôt que comme un doute : l'application de `0032` à la base de l'atelier, comme
      l'application de `0031` (**W1**) l'était pour `C-122`. Le plan doit donc **séparer** explicitement ce
      qui est jouable sans base de ce qui ne l'est pas — et ne pas compter une preuve live comme acquise.

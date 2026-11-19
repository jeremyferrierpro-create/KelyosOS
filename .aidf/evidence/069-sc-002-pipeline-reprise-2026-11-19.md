# Evidence — SC-002 : pipeline visible + survie au redémarrage — 19/11/2026

- **Critère** (spec.md) : « le pipeline affiche l'étape courante en
  temps réel et survit à un redémarrage serveur (reprise mission
  orchestrée) — mesuré. »
- **Preuve live** : `npx tsx scripts/check-atelier-pipeline.ts`,
  **2 phases autour d'un kill + relance réel du serveur** →
  **17 PASS / 0 FAIL**. `reconcileOnBoot` logue
  « 1 étape(s) running bloquée(s) » ; `plan=blocked` /
  `stale_step_at_restart` ; doc `cdc.md` produite avant crash
  intacte (v1) ; compteurs exacts (1/6·1 doc → 3/6·4 docs) ;
  reprise explicite governed → plan done → tasks done ;
  isolation 404.
- **Détail complet** : `.aidf/evidence/069-atelier-us2-pipeline-reprise-2026-11-19.md`
- **Correctif mesuré** : `lfm3:1.7b` omet le titre `# ` →
  `normalizeDocBody` préfixe le titre canonique avant validation.

#!/usr/bin/env bash
# T024 / P072 — rejeu LOCAL des étapes du job `reconstruct` de `.github/workflows/ci.yml`.
# Mêmes commandes, même ordre, même cible « base vierge atteinte par `psql` avec mot de passe ».
# Le run local est la preuve ; le run CI n'en est pas une (il ne compare rien à la live).
#
# Topologie locale (miroir de la CI) :
#   - service  : conteneur `aria-ci-p072` (pgvector/pgvector:pg18), mot de passe généré ;
#   - runner   : conteneur `aria-ci-runner` (node:24 + postgresql-client), dépôt recopié dedans ;
#   - `CI_TARGET_URL` n'est jamais echoed : seule sa longueur est affichée par les scripts.
set -uo pipefail

étape() { printf '\n=== %s ===\n' "$1"; }

étape "0 · Ce que ce run ne prouve PAS (le texte est celui du job)"
cat <<'EOF'
1. Ce job ne compare RIEN à la base Neon. Aucune donnée de locataire n'a sa place dans une
   CI publique (FR-014) ; l'empreinte de la live est jouée LOCALEMENT (T019) et son log est
   la preuve. La parité live ↔ reconstruite n'est donc PAS une conclusion de ce run.
2. Ce job ne déplore rien. Il construit une base vierge, l'abandonne avec le runner.
3. Ce job ne valide aucun `drizzle-kit generate` : le dépôt n'a que 4 snapshots pour 27
   fichiers et la décision D-2 refuse d'en fabriquer. Un vert ici ne veut pas dire que
   `generate` est en état de marche — il ne l'est pas.
EOF

étape "contexte"
node --version
psql --version
echo "CI_TARGET_URL : longueur ${#CI_TARGET_URL} (valeur jamais affichée)"

étape "1 · node scripts/build-journal.mjs --check --offline"
node scripts/build-journal.mjs --check --offline
C1=$?
echo "step1 exit=${C1}"

étape "2 · Premier passage — la base vierge du service est reconstruite par le MEME script"
node scripts/apply-all.mjs --psql --target-url "$CI_TARGET_URL" | tee /tmp/premier-passage.log
C2=${PIPESTATUS[0]}
echo "step2 exit=${C2}"

étape "3 · Second passage — attendu intégralement en SKIP (idempotence)"
N=$(node -e "console.log(JSON.parse(require('fs').readFileSync('drizzle/meta/_journal.json','utf8')).entries.length)")
node scripts/apply-all.mjs --psql --target-url "$CI_TARGET_URL" | tee /tmp/second-passage.log
C3=${PIPESTATUS[0]}
if grep -q "apply-all : APPLY 0 · SKIP ${N} · ÉCHEC 0" /tmp/second-passage.log; then
  echo "step3 exit=${C3} · ATTENDU « APPLY 0 · SKIP ${N} · ÉCHEC 0 » : PRÉSENT"
else
  echo "step3 exit=${C3} · ATTENDU « APPLY 0 · SKIP ${N} · ÉCHEC 0 » : ABSENT"
  C3=1
fi

étape "4 · Empreinte de la base reconstruite (structure seule, jamais les données)"
node scripts/schema-fingerprint.mjs --psql --target-url "$CI_TARGET_URL" --out /tmp/empreinte-ci.json
C4=$?
echo "step4 exit=${C4}"

étape "5 · Garde-fou live — une cible non locale est refusée sans \`--confirm-live\`"
node scripts/apply-all.mjs --target-url "postgres://u:p@example.neon.tech/db" 2>&1 | tee /tmp/refus.log
OBS5=${PIPESTATUS[0]}
C5=0
if [ "$OBS5" = "3" ] && grep -q "REFUSÉ avant toute connexion" /tmp/refus.log; then
  echo "step5 code observé ${OBS5} · GARDE OK : refus nommé, aucune connexion tentée (3 EST le code attendu ici)"
else
  echo "step5 code observé ${OBS5} · GARDE EN DÉFAUT : attendu 3 + refus nommé"
  C5=1
fi

étape "BILAN — code obtenu confronté au code ATTENDU (le 5 est attendu à 3, pas à 0)"
echo "1 journal : obtenu ${C1} · attendu 0"
echo "2 premier passage : obtenu ${C2} · attendu 0"
echo "3 second passage : obtenu ${C3} · attendu 0 (et ligne « APPLY 0 · SKIP ${N} · ÉCHEC 0 » présente)"
echo "4 empreinte : obtenu ${C4} · attendu 0"
echo "5 garde-fou : observé ${OBS5} · attendu 3 · conformité ${C5}"
if [ "$C1" = "0" ] && [ "$C2" = "0" ] && [ "$C3" = "0" ] && [ "$C4" = "0" ] && [ "$C5" = "0" ]; then
  echo "LOCAL_CI_RUN=0 — les cinq étapes du job sont conformes jouées localement"
  exit 0
fi
echo "LOCAL_CI_RUN=1 — au moins une étape non conforme (codes ci-dessus)"
exit 1

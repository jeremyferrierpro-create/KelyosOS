#!/usr/bin/env bash
# T024 / P072 — pilote du rejeu local du job `reconstruct`.
# Montée : un service pgvector + un runner node:24 muni de postgresql-client, sur un réseau Docker
# privé ; le dépôt est recopié dans le runner (aucun montage de fichier hôte, aucun secret partagé).
# Le mot de passe du service est généré ici et ne sort que par l'environnement du fils.
#
# MSYS2_ARG_CONV_EXCL : sous Git Bash, `docker.exe` est un binaire natif et MSYS réécrit tout
# argument qui ressemble à un chemin POSIX — mesuré : `docker exec … ls -la /` répond
# « cannot access 'C:/Users/jerem/.qoder/bin/git/' ». Les chemins conteneur restent donc littéraux
# et les chemins hôtes sont donnés en forme Windows.
export MSYS2_ARG_CONV_EXCL="*"
set -uo pipefail

NET=aria-p072-net
DB=aria-ci-p072
RUNNER=aria-ci-runner
DEPOT_POSIX="$(cd "$(dirname "$0")/.." && pwd)"
if command -v cygpath >/dev/null 2>&1; then
  DEPOT=$(cygpath -w "$DEPOT_POSIX" | tr '\\' '/')
else
  DEPOT="$DEPOT_POSIX"
fi

PW=$(node -e "console.log(require('crypto').randomBytes(12).toString('hex'))")

echo "=== 0 · nettoyage d'un reste éventuel d'un run précédent ==="
docker rm -f "$RUNNER" "$DB" >/dev/null 2>&1 || true
docker network rm "$NET" >/dev/null 2>&1 || true

echo "=== 1 · réseau privé + service pgvector/pgvector:pg18 ==="
docker network create "$NET" >/dev/null || exit 1
docker run -d --name "$DB" --network "$NET" \
  -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD="$PW" -e POSTGRES_DB=postgres \
  pgvector/pgvector:pg18 >/dev/null || exit 1
for i in $(seq 1 60); do
  if docker exec "$DB" pg_isready -U postgres -h 127.0.0.1 >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$DB" pg_isready -U postgres -h 127.0.0.1 || { echo "SERVICE NON PRÊT"; exit 1; }
docker exec "$DB" psql -U postgres -c "select version();" -tA | sed 's/,.*//'

echo "=== 2 · runner node:24 + client Postgres (le psql que la CI trouve déjà) ==="
docker run -d --name "$RUNNER" --network "$NET" node:24-bookworm sleep 3600 >/dev/null || exit 1
docker exec -u root "$RUNNER" bash -c \
  "apt-get update -qq >/dev/null 2>&1 && apt-get install -y -qq --no-install-recommends postgresql-client >/dev/null 2>&1" \
  || { echo "INSTALL_PSQL=ECHEC"; exit 1; }
docker exec "$RUNNER" psql --version
docker exec "$RUNNER" node --version

echo "=== 3 · dépôt recopié dans le runner (scripts + drizzle + seuls paquets importés) ==="
echo "dépôt hôte lu : ${DEPOT}"
docker exec "$RUNNER" mkdir -p /w/node_modules || exit 1
docker cp "$DEPOT/scripts" "$RUNNER":/w/scripts || exit 1
docker cp "$DEPOT/drizzle" "$RUNNER":/w/drizzle || exit 1
docker cp "$DEPOT/package.json" "$RUNNER":/w/package.json || exit 1
docker cp "$DEPOT/node_modules/@neondatabase" "$RUNNER":/w/node_modules/@neondatabase || exit 1
docker cp "$DEPOT/node_modules/ws" "$RUNNER":/w/node_modules/ws || exit 1
docker cp "$DEPOT/log/v4-ci-local-runner.sh" "$RUNNER":/w/v4-ci-local-runner.sh || exit 1
docker exec "$RUNNER" ls /w

echo "=== 4 · rejeu des cinq étapes du job (sortie brute ci-dessous) ==="
docker exec -w /w -e CI_TARGET_URL="postgres://postgres:${PW}@${DB}:5432/postgres" \
  "$RUNNER" bash v4-ci-local-runner.sh
CODE=$?

echo "=== 5 · descente de l'empreinte du service + parité avec la reconstruction du 03/11 ==="
docker cp "$RUNNER":/tmp/empreinte-ci.json "$DEPOT/log/v4-fingerprint-ci-service.json" 2>/dev/null \
  && echo "empreinte copiée : log/v4-fingerprint-ci-service.json" \
  || echo "empreinte non copiée (step 4 rouge ?)"
if [ -f log/v4-fingerprint-ci-service.json ] && [ -f log/v4-fingerprint-blank.json ]; then
  node scripts/schema-fingerprint.mjs --diff \
    log/v4-fingerprint-ci-service.json log/v4-fingerprint-blank.json
  echo "step5b (empreinte service via psql vs empreinte conteneur T017) exit=$?"
else
  echo "step5b non joué : il manque l'une des deux empreintes à comparer"
fi

echo "=== 5b · l'empreinte de la live est-elle comparée ici ? NON, et c'est voulu ==="
cat <<'EOF'
La comparaison live ↔ reconstruite est T019/T020 : elle exige de lire `drizzle.__drizzle_migrations`
et les catalogues d'une base de locataire, donc une clé. Elle est jouée LOCALEMENT avec
`--env-file=.env.local`, jamais dans le job. Ce run-ci ne touche aucune base live : les deux cibles
qu'il a vues sont des bases vierges de conteneur.
EOF

echo "=== 6 · nettoyage + résidu compté ==="
docker rm -f "$RUNNER" "$DB" >/dev/null 2>&1
docker network rm "$NET" >/dev/null 2>&1
echo "conteneurs nommés aria- restants : $(docker ps -a --filter name=aria- --format '{{.Names}}' | wc -l)"
echo "réseaux nommés aria- restants : $(docker network ls --filter name=aria- --format '{{.Name}}' | wc -l)"
echo "V4_CI_LOCAL_EXIT=${CODE}"
exit "$CODE"

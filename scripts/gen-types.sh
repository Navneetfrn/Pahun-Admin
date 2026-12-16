#!/usr/bin/env bash
# Writes the database's table and function types into the app (progress board 156).
#   scripts/db-check.sh && scripts/gen-types.sh ../Pahun-App
# It reads the local check database that db-check.sh builds from the migrations, so the types
# always match the code in this repo. Run it after adding a migration and commit the result in
# the app (src/types/database.ts).
set -euo pipefail
cd "$(dirname "$0")/.."
app="${1:-../Pahun-App}"
url="postgresql://${PGUSER:-postgres}:${PGPASSWORD:-postgres}@${PGHOST:-localhost}:${PGPORT:-54329}/pahun_check"
out="$app/src/types/database.ts"
{
  echo "// Generated from the database by Pahun-Admin scripts/gen-types.sh. Don't edit by hand."
  npx -y supabase@latest gen types typescript --db-url "$url" --schema public
} > "$out"
(cd "$app" && npx prettier --write src/types/database.ts > /dev/null)
echo "Wrote $out"

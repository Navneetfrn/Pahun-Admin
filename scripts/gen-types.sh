#!/usr/bin/env bash
# Writes the database's table and function types for the app (progress board 156).
# Run after a migration is published:  SUPABASE_ACCESS_TOKEN=... scripts/gen-types.sh ../pahun-app
# The app then imports them from src/types/database.ts.
set -euo pipefail
app="${1:-../pahun-app}"
ref="${SUPABASE_PROJECT_REF:?Set SUPABASE_PROJECT_REF to the project ID}"
npx -y supabase@latest gen types typescript --project-id "$ref" --schema public > "$app/src/types/database.ts"
echo "Wrote $app/src/types/database.ts"

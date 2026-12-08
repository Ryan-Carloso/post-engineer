#!/usr/bin/env bash
set -euo pipefail

if [ -z "${SUPABASE_DB_URL:-}" ]; then
  printf '%s\n' "SUPABASE_DB_URL is required" >&2
  exit 1
fi

cd /repo
supabase db push --yes --db-url "$SUPABASE_DB_URL"
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f /repo/supabase/self-hosted.sql

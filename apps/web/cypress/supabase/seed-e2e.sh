#!/usr/bin/env bash
set -euo pipefail

: "${NEXT_PUBLIC_SUPABASE_URL:?NEXT_PUBLIC_SUPABASE_URL is not set}"
: "${SUPABASE_SERVICE_ROLE_KEY:?SUPABASE_SERVICE_ROLE_KEY is not set}"
: "${E2E_TEST_EMAIL:?E2E_TEST_EMAIL is not set}"
: "${E2E_TEST_PASSWORD:?E2E_TEST_PASSWORD is not set}"

case "$NEXT_PUBLIC_SUPABASE_URL" in
  http://127.0.0.1:*|http://localhost:*) ;;
  *)
    echo "seed-e2e.sh only seeds a local Supabase stack (got $NEXT_PUBLIC_SUPABASE_URL)" >&2
    exit 1
    ;;
esac

readonly E2E_ACCESS_UNTIL="2999-01-01T00:00:00Z"
auth_headers=(-H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" -H "Content-Type: application/json")

user_body="$(jq -n --arg email "$E2E_TEST_EMAIL" --arg password "$E2E_TEST_PASSWORD" \
  '{email: $email, password: $password, email_confirm: true, user_metadata: {onboarding_wizard_seen: true}}')"
user_json="$(curl -fsS -X POST "$NEXT_PUBLIC_SUPABASE_URL/auth/v1/admin/users" "${auth_headers[@]}" -d "$user_body")"
user_id="$(jq -er '.id' <<<"$user_json")"

profile_body="$(jq -n --arg id "$user_id" --arg until "$E2E_ACCESS_UNTIL" '{id: $id, access_until: $until, subscription_status: "beta"}')"
curl -fsS -X POST "$NEXT_PUBLIC_SUPABASE_URL/rest/v1/user_profiles" "${auth_headers[@]}" \
  -H "Prefer: resolution=merge-duplicates,return=minimal" -d "$profile_body"

readonly E2E_APP_URL="${NEXT_PUBLIC_APP_URL:-http://localhost:3434}"
client_body="$(jq -n --arg name "E2E MCP client" --arg uri "$E2E_APP_URL/oauth/e2e-callback" \
  '{client_id: "e2e-oauth-client", client_name: $name, redirect_uris: [$uri]}')"
curl -fsS -X POST "$NEXT_PUBLIC_SUPABASE_URL/rest/v1/mcp_oauth_clients" "${auth_headers[@]}" \
  -H "Prefer: resolution=merge-duplicates,return=minimal" -d "$client_body"

echo "seeded E2E user $user_id with beta access until $E2E_ACCESS_UNTIL and OAuth client e2e-oauth-client ($E2E_APP_URL/oauth/e2e-callback)"

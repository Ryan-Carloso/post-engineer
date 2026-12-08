#!/usr/bin/env bash
set -euo pipefail
umask 077

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
WEB_ENV="$ROOT/apps/web/.env"
MIGRATE_ENV="$ROOT/selfhost/.env"
tmp_files=()

cleanup() {
  local path
  for path in "${tmp_files[@]}"; do
    rm -f "$path"
  done
}
trap cleanup EXIT

die() {
  printf '%s\n' "$1" >&2
  exit 1
}

env_line() {
  local key=$1
  local value=$2
  if [[ "$value" != *"'"* ]]; then
    printf "%s='%s'\n" "$key" "$value"
    return
  fi
  local escaped=${value//\\/\\\\}
  escaped=${escaped//\"/\\\"}
  escaped=${escaped//$'\n'/\\n}
  printf '%s="%s"\n' "$key" "$escaped"
}

ask() {
  local var_name=$1
  local prompt=$2
  local mode=$3
  local current=
  if [ -n "${!var_name-}" ]; then
    printf '%s' "${!var_name}"
    return 0
  fi
  if [ ! -t 0 ]; then
    die "$var_name is required"
  fi
  printf '%s' "$prompt" >&2
  if [ "$mode" = secret ]; then
    read -rs current || die "$var_name is required"
    printf '\n' >&2
  else
    read -r current || die "$var_name is required"
  fi
  current=${current%$'\r'}
  if [ -z "$current" ]; then
    die "$var_name is required"
  fi
  printf '%s' "$current"
}

ask_optional() {
  local var_name=$1
  local prompt=$2
  local mode=$3
  local current=
  if [ -n "${!var_name-}" ]; then
    printf '%s' "${!var_name}"
    return 0
  fi
  if [ ! -t 0 ]; then
    return 0
  fi
  printf '%s' "$prompt" >&2
  if [ "$mode" = secret ]; then
    read -rs current || true
    printf '\n' >&2
  else
    read -r current || true
  fi
  current=${current%$'\r'}
  printf '%s' "$current"
}

dotenv_get() {
  local file=$1
  local key=$2
  local line value
  line=$(grep -E "^${key}=" "$file" | head -n 1 || true)
  if [ -z "$line" ]; then
    return 1
  fi
  value=${line#*=}
  if [ "${value#\'}" != "$value" ]; then
    value=${value#\'}
    value=${value%\'}
  elif [ "${value#\"}" != "$value" ]; then
    value=${value#\"}
    value=${value%\"}
  fi
  printf '%s' "$value"
}

normalize_host() {
  local raw
  raw=$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')
  raw=${raw#https://}
  raw=${raw#http://}
  raw=${raw%%/*}
  raw=${raw%/}
  if [ -z "$raw" ] || [[ "$raw" == *" "* ]] || [[ "$raw" == *:* ]]; then
    die "APP_DOMAIN must be a domain name without a scheme, path, or port"
  fi
  printf '%s' "$raw"
}

normalize_supabase_url() {
  local url=${1%/}
  case "$url" in
    http://*|https://*) ;;
    *) die "NEXT_PUBLIC_SUPABASE_URL must be an http(s) URL" ;;
  esac
  printf '%s' "$url"
}

origin_of() {
  local url=$1
  local scheme rest
  case "$url" in
    https://*) scheme=https; rest=${url#https://} ;;
    http://*) scheme=http; rest=${url#http://} ;;
    *) die "NEXT_PUBLIC_APP_URL must be an http(s) URL" ;;
  esac
  rest=${rest%%/*}
  printf '%s://%s' "$scheme" "$rest"
}

mcp_version() {
  local version
  version=$(sed -n 's/^  "version": "\([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)".*/\1/p' "$ROOT/apps/mcp/package.json" | head -n 1)
  if [ -z "$version" ]; then
    die "Could not read version from apps/mcp/package.json"
  fi
  printf '%s' "$version"
}

assert_token_key() {
  local key=$1
  local bytes
  bytes=$(printf '%s' "$key" | openssl base64 -d -A 2>/dev/null | wc -c)
  if [ "$bytes" -ne 32 ]; then
    die "TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes"
  fi
}

normalize_pem() {
  local pem=$1
  if [[ "$pem" == *$'\n'* ]]; then
    printf '%s' "$pem" | awk '{ printf "%s\\n", $0 }'
    return
  fi
  printf '%s' "$pem"
}

assert_pem() {
  local escaped=$1
  local text
  text=$(printf '%s' "$escaped" | sed 's/\\n/\n/g' | openssl pkey -inform PEM -noout -text 2>/dev/null || true)
  case "$text" in
    *prime256v1*|*P-256*) ;;
    *) die "MCP_OAUTH_PRIVATE_KEY_PEM must be a P-256 PKCS8 key" ;;
  esac
}

generate_token_key() {
  openssl rand -base64 32 | tr -d '\n'
}

generate_pem() {
  local pem
  pem=$(openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt)
  printf '%s' "$pem" | awk '{ printf "%s\\n", $0 }'
}

write_private() {
  local dest=$1
  local dir tmp
  dir=$(dirname "$dest")
  mkdir -p "$dir"
  tmp=$(mktemp "$dir/.envtmp.XXXXXX")
  tmp_files+=("$tmp")
  cat > "$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$dest"
  chmod 600 "$dest"
}

add_oauth() {
  local id_name=$1
  local secret_name=$2
  local redirect_name=$3
  local callback_path=$4
  local label=$5
  local id secret
  id=$(ask_optional "$id_name" "$label client id (empty skips this network): " plain)
  if [ -z "$id" ]; then
    return 0
  fi
  secret=$(ask "$secret_name" "$label client secret: " secret)
  oauth_lines+=("$(env_line "$id_name" "$id")")
  oauth_lines+=("$(env_line "$secret_name" "$secret")")
  oauth_lines+=("$(env_line "$redirect_name" "https://${host}/api/${callback_path}")")
}

create_user() {
  local email=$1
  local password=$2
  local supabase_url=$3
  local service_key=$4
  local body cfg resp code
  case "$email" in
    *@*) ;;
    *) die "SETUP_ADMIN_EMAIL must contain @" ;;
  esac
  if [ -z "$password" ]; then
    die "SETUP_ADMIN_PASSWORD is required"
  fi
  command -v python3 >/dev/null || die "python3 is required to create the login user"
  command -v curl >/dev/null || die "curl is required to create the login user"
  body=$(mktemp)
  cfg=$(mktemp)
  resp=$(mktemp)
  tmp_files+=("$body" "$cfg" "$resp")
  chmod 600 "$body" "$cfg" "$resp"
  printf '%s' "$password" | python3 -c 'import json, sys
email, path = sys.argv[1], sys.argv[2]
password = sys.stdin.read()
with open(path, "w", encoding="utf-8") as handle:
    json.dump({"email": email, "password": password, "email_confirm": True}, handle)
' "$email" "$body"
  cat > "$cfg" <<EOF
silent
show-error
request = POST
url = "${supabase_url%/}/auth/v1/admin/users"
header = "apikey: ${service_key}"
header = "Authorization: Bearer ${service_key}"
header = "Content-Type: application/json"
output = "${resp}"
data-binary = "@${body}"
write-out = "%{http_code}"
EOF
  code=$(curl --config "$cfg")
  case "$code" in
    200|201) printf '%s\n' "Created the login user." ;;
    422) printf '%s\n' "Login user already exists." ;;
    *) die "Supabase admin API returned HTTP ${code}" ;;
  esac
}

maybe_create_user() {
  local supabase_url=$1
  local service_key=$2
  local email password answer
  if [ -n "${SETUP_ADMIN_EMAIL-}" ]; then
    email=$SETUP_ADMIN_EMAIL
    if [ -n "${SETUP_ADMIN_PASSWORD-}" ]; then
      password=$SETUP_ADMIN_PASSWORD
    elif [ -t 0 ]; then
      password=$(ask SETUP_ADMIN_PASSWORD "Password: " secret)
    else
      die "SETUP_ADMIN_PASSWORD is required"
    fi
    create_user "$email" "$password" "$supabase_url" "$service_key"
    return 0
  fi
  if [ ! -t 0 ]; then
    return 0
  fi
  printf '%s' "Create the first login user? [y/N] " >&2
  read -r answer || true
  case "$answer" in
    y|Y)
      email=$(ask SETUP_ADMIN_EMAIL "Email: " plain)
      password=$(ask SETUP_ADMIN_PASSWORD "Password: " secret)
      create_user "$email" "$password" "$supabase_url" "$service_key"
      ;;
  esac
}

compose_line() {
  local profile=""
  case "${SETUP_ENABLE_MCP-1}" in
    0|false|no|NO) profile="" ;;
    *) profile="--profile mcp " ;;
  esac
  printf 'cd %q && docker compose -f selfhost/docker-compose.yml %sup -d --build\n' \
    "$ROOT" "$profile"
}

if [ -e "$WEB_ENV" ] && [ ! -f "$WEB_ENV" ]; then
  die "apps/web/.env exists and is not a file"
fi
if [ -e "$MIGRATE_ENV" ] && [ ! -f "$MIGRATE_ENV" ]; then
  die "selfhost/.env exists and is not a file"
fi

host=
supabase_url=
anon_key=
service_key=
db_url=
app_origin=
resource=
version=

if [ ! -f "$WEB_ENV" ]; then
  command -v openssl >/dev/null || die "openssl is required to generate secrets"
  raw_domain=$(ask APP_DOMAIN "Domain: " plain)
  host=$(normalize_host "$raw_domain")
  supabase_url=$(normalize_supabase_url "$(ask NEXT_PUBLIC_SUPABASE_URL "Supabase URL: " plain)")
  anon_key=$(ask NEXT_PUBLIC_SUPABASE_ANON_KEY "Supabase anon key: " secret)
  service_key=$(ask SUPABASE_SERVICE_ROLE_KEY "Supabase service role key: " secret)
  r2_account=$(ask R2_ACCOUNT_ID "R2 account id: " plain)
  r2_key=$(ask R2_ACCESS_KEY_ID "R2 access key id: " secret)
  r2_secret=$(ask R2_SECRET_ACCESS_KEY "R2 secret access key: " secret)
  if [ -n "${TOKEN_ENCRYPTION_KEY-}" ]; then
    token_key=$TOKEN_ENCRYPTION_KEY
  else
    token_key=$(generate_token_key)
  fi
  assert_token_key "$token_key"
  if [ -n "${MCP_OAUTH_PRIVATE_KEY_PEM-}" ]; then
    pem=$(normalize_pem "$MCP_OAUTH_PRIVATE_KEY_PEM")
  else
    pem=$(generate_pem)
  fi
  assert_pem "$pem"
  version=$(mcp_version)
  app_origin="https://${host}"
  resource="${app_origin}/mcp"
  oauth_lines=()
  add_oauth GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET GOOGLE_REDIRECT_URI google-oauth/callback "Google"
  add_oauth LINKEDIN_CLIENT_ID LINKEDIN_CLIENT_SECRET LINKEDIN_REDIRECT_URI linkedin-auth/callback "LinkedIn"
  add_oauth PINTEREST_CLIENT_ID PINTEREST_CLIENT_SECRET PINTEREST_REDIRECT_URI pinterest-auth/callback "Pinterest"
  add_oauth FANVUE_CLIENT_ID FANVUE_CLIENT_SECRET FANVUE_REDIRECT_URI fanvue-auth/callback "Fanvue"
  {
    env_line SELF_HOSTED true
    env_line NEXT_PUBLIC_PASSWORD_LOGIN true
    env_line NEXT_PUBLIC_APP_URL "$app_origin"
    env_line NEXT_PUBLIC_SUPABASE_URL "$supabase_url"
    env_line NEXT_PUBLIC_SUPABASE_ANON_KEY "$anon_key"
    env_line SUPABASE_SERVICE_ROLE_KEY "$service_key"
    env_line R2_ACCOUNT_ID "$r2_account"
    env_line R2_ACCESS_KEY_ID "$r2_key"
    env_line R2_SECRET_ACCESS_KEY "$r2_secret"
    env_line TOKEN_ENCRYPTION_KEY "$token_key"
    env_line MCP_OAUTH_PRIVATE_KEY_PEM "$pem"
    env_line MCP_RESOURCE "$resource"
    env_line REQUIRED_MCP_VERSION "$version"
    if [ "${#oauth_lines[@]}" -gt 0 ]; then
      printf '%s\n' "${oauth_lines[@]}"
    fi
  } | write_private "$WEB_ENV"
  printf '%s\n' "Wrote apps/web/.env"
else
  printf '%s\n' "apps/web/.env already exists; leaving it unchanged" >&2
  supabase_url=$(normalize_supabase_url "$(dotenv_get "$WEB_ENV" NEXT_PUBLIC_SUPABASE_URL)")
  service_key=$(dotenv_get "$WEB_ENV" SUPABASE_SERVICE_ROLE_KEY)
  app_origin=$(origin_of "$(dotenv_get "$WEB_ENV" NEXT_PUBLIC_APP_URL)")
  host=$(normalize_host "$app_origin")
  resource=$(dotenv_get "$WEB_ENV" MCP_RESOURCE || true)
  if [ -z "$resource" ]; then
    resource="${app_origin}/mcp"
  fi
  version=$(dotenv_get "$WEB_ENV" REQUIRED_MCP_VERSION || true)
  if [ -z "$version" ]; then
    version=$(mcp_version)
  fi
fi

if [ ! -f "$MIGRATE_ENV" ]; then
  if [ -z "$db_url" ]; then
    db_url=$(ask SUPABASE_DB_URL "Database connection string: " secret)
  fi
  if [ -z "$host" ]; then
    die "APP_DOMAIN is required"
  fi
  {
    env_line APP_DOMAIN "$host"
    env_line SUPABASE_DB_URL "$db_url"
    env_line REQUIRED_MCP_VERSION "$version"
    env_line MCP_OAUTH_ISSUER "$app_origin"
    env_line MCP_RESOURCE "$resource"
    env_line POST_ENGINEER_API_URL "$app_origin"
  } | write_private "$MIGRATE_ENV"
  printf '%s\n' "Wrote selfhost/.env"
else
  printf '%s\n' "selfhost/.env already exists; leaving it unchanged" >&2
fi

maybe_create_user "$supabase_url" "$service_key"

line=$(compose_line)
printf '%s\n' "$line"
case "${SETUP_RUN_COMPOSE-}" in
  1)
    bash -c "$line"
    ;;
  0|"")
    if [ -t 0 ] && [ -z "${SETUP_RUN_COMPOSE-}" ]; then
      printf '%s' "Start the stack now? [y/N] " >&2
      read -r answer || true
      case "$answer" in
        y|Y) bash -c "$line" ;;
      esac
    fi
    ;;
esac

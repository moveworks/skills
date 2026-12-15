#!/usr/bin/env bash
# Gets Moveworks access tokens from a credential that already exists, and renews them.
# Needs bash, openssl, curl and jq.
#
#   token.sh use-key FILE           use the private key of a credential that already exists
#   token.sh configure ISSUER AUDIENCE EMAIL "FULL NAME"
#                                   save the credential's two values and who the token is for
#   token.sh mint                   get a fresh access token (lasts about an hour)
#   token.sh identify EMAIL "FULL NAME"
#                                   for a token with no credential here: save who the token belongs to
#   token.sh whoami                 print the saved email and name
#   token.sh state                  say which pieces exist, without opening any of them
#
# Settings (environment variables, or the work folder's settings file):
#   EVAL_HOST       API host for your data center (default https://api.moveworks.ai)
#   EVAL_STATE_DIR  where the key, credential settings and token live
#                   (default ~/.moveworks/eval_api). Keep it outside any git repository.
#
# How a token is made: the script writes a short note saying who you are, signs it with the private
# key, and sends it to Moveworks. Moveworks checks the signature against the public key held by the
# credential and answers with a token for that user. The private key and the token are never
# printed, and never appear on a command line.
set -euo pipefail
set +x
umask 077

# The work folder's settings file holds KEY=value lines. It is read, never executed.
EVAL_WORK=${EVAL_WORK:-./moveworks-evals}
setting() { [[ -f "$EVAL_WORK/settings" ]] || return 0; sed -n "s/^$1=//p" "$EVAL_WORK/settings" | tail -1; }
EVAL_HOST=${EVAL_HOST:-$(setting EVAL_HOST)}
EVAL_HOST=${EVAL_HOST:-https://api.moveworks.ai}
EVAL_STATE_DIR=${EVAL_STATE_DIR:-$(setting EVAL_STATE_DIR)}
EVAL_STATE_DIR=${EVAL_STATE_DIR:-$HOME/.moveworks/eval_api}
EVAL_STATE_DIR=${EVAL_STATE_DIR/#\~/$HOME}
PRIVATE_KEY=$EVAL_STATE_DIR/private_key.pem
PUBLIC_KEY=$EVAL_STATE_DIR/public_key.pem
CREDENTIAL=$EVAL_STATE_DIR/credential.json
TOKEN_FILE=${EVAL_TOKEN_FILE:-$EVAL_STATE_DIR/token}

mask() {
  sed -E -e 's/mwt_[A-Za-z0-9_-]+/<token>/g' \
    -e 's/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/<signed request>/g' \
    -e 's/-----BEGIN [A-Z ]*PRIVATE KEY-----.*/<private key>/g'
}
die() { printf 'error: %s\n' "$(mask <<< "$*")" >&2; exit 1; }
log() { printf '%s\n' "$*" >&2; }
for tool in openssl curl jq; do command -v "$tool" > /dev/null || die "$tool is required and was not found"; done
[[ "$EVAL_HOST" == https://* ]] || die "EVAL_HOST must start with https://"

b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

state_dir() {
  mkdir -p "$EVAL_STATE_DIR"
  chmod 700 "$EVAL_STATE_DIR"
  local dir
  dir=$(cd "$EVAL_STATE_DIR" && pwd)
  if command -v git > /dev/null && git -C "$dir" rev-parse --is-inside-work-tree > /dev/null 2>&1; then
    die "$dir is inside a git repository. The private key must never be committed: set EVAL_STATE_DIR to a folder outside any repository."
  fi
}

use_key() {
  local source=${1:-}
  [[ -n "$source" && -s "$source" ]] || die "usage: token.sh use-key FILE (the credential's private key, a .pem file)"
  openssl pkey -in "$source" -noout 2> /dev/null || die "$source is not a private key this machine can read"
  state_dir
  if [[ -e "$PRIVATE_KEY" && "$source" -ef "$PRIVATE_KEY" ]]; then
    : # the key is already in place
  else
    [[ ! -e "$PRIVATE_KEY" ]] || die "a different key already exists at $PRIVATE_KEY. To replace it, move that file aside yourself first."
    openssl pkey -in "$source" -out "$PRIVATE_KEY"
  fi
  chmod 600 "$PRIVATE_KEY"
  openssl pkey -in "$PRIVATE_KEY" -pubout -out "$PUBLIC_KEY"
  log "Key saved in $EVAL_STATE_DIR. The original file at $source was left where it is."
}

configure() {
  local issuer=${1:-} audience=${2:-} email=${3:-} name=${4:-}
  [[ -n "$issuer" && -n "$audience" && -n "$email" && -n "$name" ]] ||
    die 'usage: token.sh configure ISSUER AUDIENCE EMAIL "FULL NAME"'
  [[ "$email" == *@* ]] || die "'$email' does not look like an email address"
  state_dir
  jq -n --arg iss "$issuer" --arg aud "$audience" --arg sub "$email" --arg name "$name" \
    '{issuer: $iss, audience: $aud, user_email: $sub, user_name: $name}' > "$CREDENTIAL"
  log "Saved. Tokens will be requested for $email."
}

mint() {
  [[ -s "$PRIVATE_KEY" ]] || die "there is no private key here yet. To use a credential that already exists, run 'token.sh use-key FILE' with its private key file."
  [[ -s "$CREDENTIAL" ]] || die "the credential's values are not saved yet: run 'token.sh configure' first"
  local now header claims signature response status body
  now=$(date +%s)
  header=$(printf '%s' '{"alg":"RS256","typ":"JWT"}' | b64url)
  # Backdated a minute so a laptop clock that runs slightly ahead still works.
  claims=$(jq -cj --argjson now "$now" \
    '{iss: .issuer, aud: .audience, sub: .user_email, iat: ($now - 60), nbf: ($now - 60), exp: ($now + 300)}' \
    "$CREDENTIAL" | b64url)
  signature=$(printf '%s' "$header.$claims" | openssl dgst -sha256 -sign "$PRIVATE_KEY" | b64url)
  # The response and its status come back together, so nothing is written to a temporary file.
  response=$(ASSERTION="$header.$claims.$signature" jq -cn \
      '{assertion: env.ASSERTION, grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer"}' |
    curl -sS -w '\n%{http_code}' --connect-timeout 10 --max-time 60 --retry 2 \
      -X POST "$EVAL_HOST/oauth/v1/token" -H 'Content-Type: application/json' --data-binary @- 2> /dev/null) || response=$'\n000'
  status=${response##*$'\n'}
  body=${response%$'\n'*}
  if [[ "$status" != 200 ]]; then
    case "$status:$body" in
      000:*) die "could not reach $EVAL_HOST. Check the network (some data centers need your company VPN) and that EVAL_HOST is your data center." ;;
      *"Client credentials not found"*) die "Moveworks found no published credential with this Issuer and Audience. Check both values letter for letter against the credential, and that the credential was published, not left as a draft. Then run configure again." ;;
      *"signature verification failed"*) die "this key file does not belong to that credential. Check you were given the right key file, or ask whoever created the credential." ;;
      *"dentifier claim"*) die "the email saved by configure is not a user in this org. Use the email on your user record in that org, which can differ from the one you sign in with elsewhere. Then run configure again." ;;
      *) die "the token request answered $status: ${body:0:400}" ;;
    esac
  fi
  jq -er '.access_token | select(type == "string" and length > 0)' <<< "$body" | tr -d '\n' > "$TOKEN_FILE.new" || true
  if [[ ! -s "$TOKEN_FILE.new" ]]; then
    die "the token request answered 200 without a token"
  fi
  chmod 600 "$TOKEN_FILE.new"
  mv -f -- "$TOKEN_FILE.new" "$TOKEN_FILE"
  log "Token saved. It lasts about an hour, and eval.sh renews it by itself when it expires."
}

state() {
  local piece
  for piece in "private key:$PRIVATE_KEY" "public key:$PUBLIC_KEY" "issuer and audience:$CREDENTIAL" "token:$TOKEN_FILE"; do
    if [[ -s "${piece#*:}" ]]; then echo "${piece%%:*}: present"; else echo "${piece%%:*}: missing"; fi
  done
}

case "${1:-}" in
  use-key) shift; use_key "$@" ;;
  configure) shift; configure "$@" ;;
  mint) mint ;;
  whoami)
    if [[ -s "$CREDENTIAL" ]]; then jq -r '"email: \(.user_email)\nname: \(.user_name)"' "$CREDENTIAL"
    elif [[ -s "$EVAL_STATE_DIR/identity.json" ]]; then jq -r '"email: \(.user_email)\nname: \(.user_name)"' "$EVAL_STATE_DIR/identity.json"
    else die "nobody is saved yet. With a credential, run 'token.sh configure'. With a token only, run: token.sh identify EMAIL \"FULL NAME\""; fi ;;
  identify)
    [[ -n "${2:-}" && -n "${3:-}" && "$2" == *@* ]] || die 'usage: token.sh identify EMAIL "FULL NAME"'
    state_dir
    jq -n --arg sub "$2" --arg name "$3" '{user_email: $sub, user_name: $name}' > "$EVAL_STATE_DIR/identity.json"
    log "Saved. Runs will act as $2." ;;
  state) state ;;
  -h | --help | "") sed -n '2,22p' "$0" ;;
  *) die "unknown command '$1' (see token.sh --help)" ;;
esac

#!/usr/bin/env bash
# Runs xrp.eco in an isolated scratch copy so a verification run never touches the developer's own
# .void/ database or dev server.
#
#   verify-eco.sh up                start an isolated dev instance (prints RUN_ID, URL, evidence dir)
#   verify-eco.sh doctor            read-only: is the instance worth driving?
#   verify-eco.sh signin [email]    sign in via the real auth endpoint; prints cookie lines (name=value)
#   verify-eco.sh sql "<SELECT>"    read-only SQL against the instance's D1 database
#   verify-eco.sh cron [expr]       fire the crons exporting expr once in dev (default '*/2 * * * *' = crons/ledger.ts)
#   verify-eco.sh preview           production build + `vp preview` of the same scratch copy (Service Worker exists only here)
#   verify-eco.sh smoke             GET the main pages and APIs (expect 200), /api/agent-feed stays free, /mcp lists its tools
#   verify-eco.sh env               prints export lines (BASE_URL, PREVIEW_URL, RUN_DIR, EVIDENCE_DIR, ...)
#   verify-eco.sh down              stop what `up`/`preview` started; delete the scratch copy; KEEP evidence
#
# Select a run with RUN_ID=<id>; default is the most recent one (written by `up`). VERIFY_READY_TIMEOUT=<seconds>
# (default 360) bounds the wait for `vp dev` / `vp preview` to answer; a cold dev start takes 3–4 min.
# VERIFY_PORT=<port> pins the dev port (default: a free one); `up` passes the caller's AUTH_ORIGINS to `vp dev`, which
# must then list http://localhost:<port> too (passkeys accept only listed origins once it is set).
# Works on macOS (bash 3.2) and Linux. Needs: vp, node, curl, sqlite3, lsof, rsync, perl, openssl.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../../../.." && pwd)"
BASE_TMP="${VERIFY_TMP:-/tmp/eco-verify}"
# Default: drop the Cloudflare credentials this machine keeps in CLOUDFLARE_* env vars. Workers AI (/agent) then
# falls back to tool-only answers and `vp preview` cannot start (it needs the remote AI binding).
# VERIFY_CLOUDFLARE=1 keeps them and copies .void-wrangler.jsonc (the account id) into the copy, for preview and
# the model path of /agent. Either way: never run deploy, `--remote` or `void secret` in a scratch copy.
if [ "${VERIFY_CLOUDFLARE:-}" = 1 ]; then
  NO_CLOUDFLARE="env"
else
  NO_CLOUDFLARE="env -u CLOUDFLARE_API_TOKEN -u CLOUDFLARE_API_KEY -u CLOUDFLARE_ACCOUNT_ID -u CLOUDFLARE_GATEWAY_ID -u CLOUDFLARE_EMAIL"
fi
with_cloudflare_account() { # copy the account id only when credentials are kept
  [ "${VERIFY_CLOUDFLARE:-}" != 1 ] || [ ! -f "$ROOT/.void-wrangler.jsonc" ] || cp "$ROOT/.void-wrangler.jsonc" "$APP/"
}
EVIDENCE_BASE="${VERIFY_EVIDENCE:-/tmp/eco-verify-evidence}"
SEED_USER=organizer@xrp.eco

die() { echo "verify-eco: $*" >&2; exit 1; }

need() {
  for cmd in "$@"; do
    command -v "$cmd" >/dev/null 2>&1 || die "missing required command: $cmd"
  done
}

load_run() {
  if [ -z "${RUN_ID:-}" ]; then
    [ -f "$BASE_TMP/latest" ] || die "no run found; run '$0 up' first"
    RUN_ID="$(cat "$BASE_TMP/latest")"
  fi
  RUN_DIR="$BASE_TMP/$RUN_ID"
  [ -f "$RUN_DIR/state.env" ] || die "no state for RUN_ID=$RUN_ID at $RUN_DIR (already torn down?)"
  PREVIEW_PID='' PREVIEW_PORT='' PREVIEW_URL='' HEAD=''
  # shellcheck disable=SC1091
  . "$RUN_DIR/state.env"
}

# :5173 is the integrator's own `vp dev`; never hand it out, even if it happens to be free.
free_port() {
  node -e "const n=require('net');const t=()=>{const s=n.createServer().listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>p===5173?t():console.log(p))})};t()"
}

http_code() { curl -s -o /dev/null -m 10 -w '%{http_code}' "$@" || true; }

signin_request() { # email password cookie-jar [base-url] -> http code
  local base="${4:-$BASE_URL}"
  curl -s -m 15 -o /dev/null -c "$3" -w '%{http_code}' \
    -H 'content-type: application/json' -H "origin: $base" \
    -d "{\"email\":\"$1\",\"password\":\"$2\"}" "$base/api/auth/sign-in/email" || true
}

# Seed accounts and their dev passwords live in db/demo/data.ts (`email: '…'` followed by `password: '…'`).
password_for() {
  awk -v e="email: '$1'," '
    index($0, e) { hit = 1; next }
    hit && /password: / { sub(/.*password: \047/, ""); sub(/\047.*/, ""); print; exit }
  ' "$ROOT/db/demo/data.ts"
}

d1_db() {
  local dir="$APP/.void/v3/d1/miniflare-D1DatabaseObject" f
  [ -d "$dir" ] || return 1
  for f in "$dir"/*.sqlite; do
    case "$f" in *metadata.sqlite) continue ;; esac
    if [ "$(sqlite3 -readonly "$f" "select count(*) from sqlite_master where name='campaign'" 2>/dev/null || echo 0)" = "1" ]; then
      echo "$f"
      return 0
    fi
  done
  return 1
}

campaign_count() { sqlite3 -readonly "$(d1_db)" 'select count(*) from campaign' 2>/dev/null || echo 0; }

stop_group() { # pid
  kill -0 "$1" 2>/dev/null || return 0
  kill -TERM -- "-$1" 2>/dev/null || kill -TERM "$1" 2>/dev/null || true
  local i=0
  while kill -0 "$1" 2>/dev/null && [ "$i" -lt 15 ]; do sleep 1; i=$((i + 1)); done
  if kill -0 "$1" 2>/dev/null; then kill -KILL -- "-$1" 2>/dev/null || kill -KILL "$1" 2>/dev/null || true; fi
}

stop_our_listeners() { # port: workerd can outlive the vite process; stop only listeners whose cwd is OUR scratch copy
  local p app_real
  app_real="$(cd "$APP" 2>/dev/null && pwd -P || echo "$APP")"
  for p in $(lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null || true); do
    if lsof -a -p "$p" -d cwd -Fn 2>/dev/null | grep -Eq "^n${app_real}(/|$)"; then kill -TERM "$p" 2>/dev/null || true; fi
  done
}

wait_ready() { # pid log url -> 0 when the log says `ready in` (dev) or the URL answers (preview) and /login is 200
  local i=0 limit="${VERIFY_READY_TIMEOUT:-360}"
  until { grep -q 'ready in' "$2" 2>/dev/null || [ "$3" != "$BASE_URL" ]; } && [ "$(http_code "$3/login")" = "200" ]; do
    i=$((i + 1))
    if ! kill -0 "$1" 2>/dev/null || [ "$i" -gt "$limit" ]; then tail -30 "$2" >&2; return 1; fi
    sleep 1
  done
}

cmd_up() {
  [ "${VERIFY_PORT:-}" = 5173 ] && die "VERIFY_PORT=5173 is the integrator's own vp dev; pick another port"
  need vp node curl sqlite3 lsof rsync perl openssl
  # Always mint a fresh id: an inherited RUN_ID must never make two runs share a scratch or evidence dir.
  RUN_ID="$(date +%Y%m%d-%H%M%S)-$$-$RANDOM"
  RUN_DIR="$BASE_TMP/$RUN_ID"
  APP="$RUN_DIR/app"
  EVIDENCE_DIR="$EVIDENCE_BASE/$RUN_ID"
  [ ! -e "$RUN_DIR" ] || die "run dir already exists: $RUN_DIR"
  [ ! -e "$EVIDENCE_DIR" ] || die "evidence dir already exists: $EVIDENCE_DIR"
  mkdir -p "$APP" "$EVIDENCE_DIR"

  # .void/, .env and the Cloudflare ids stay behind: the copy gets its own empty database and throwaway secrets.
  rsync -a \
    --exclude=/node_modules --exclude=/.void --exclude=/.wrangler --exclude=/.cloudflare \
    --exclude=/dist --exclude=/.fate --exclude=/.git --exclude=/.agents \
    --exclude=/.void-wrangler.jsonc --exclude=/void.lock.json --exclude=/.dev.vars \
    --exclude='/.env' --exclude='/.env.*' --exclude=/.enum_manifest.json \
    "$ROOT/" "$APP/"
  if ! cp -cR "$ROOT/node_modules" "$APP/node_modules" 2>/dev/null; then
    cp -R "$ROOT/node_modules" "$APP/node_modules"
  fi
  printf 'XRPL_NETWORK=xrpl:testnet\nECO_CHALLENGE_SECRET=%s\nBETTER_AUTH_SECRET=%s\n' \
    "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" >"$APP/.env"
  # Matching gifts and the monthly reminder stay hidden without these; throwaway values show their screens. The VAPID pair
  # is a real P-256 key, but nothing here sends a push.
  node -e "
    const { generateKeyPairSync } = require('node:crypto');
    const jwk = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
    const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
    console.log('VAPID_PUBLIC_KEY=' + pub.toString('base64url') + '\\nVAPID_PRIVATE_KEY=' + jwk.d);
  " >>"$APP/.env"
  printf 'MATCH_SECRET=%s\n' "$(openssl rand -hex 32)" >>"$APP/.env"
  # Preview is a production build, where unset Turnstile keys refuse every sign-up (503). Cloudflare's always-pass test
  # pair works in a production build only on a local host (src/lib/turnstile.ts verifyTurnstile), which is all
  # `preview` serves; dev already falls back to it. The widget still loads from challenges.cloudflare.com.
  node --input-type=module -e "
    const { TURNSTILE_TEST_KEYS: { alwaysPass } } = await import('$APP/src/lib/turnstile.ts');
    console.log('TURNSTILE_SITE_KEY=' + alwaysPass.siteKey + '\\nTURNSTILE_SECRET_KEY=' + alwaysPass.secret);
  " >>"$APP/.env"
  # VERIFY_RELIEF=1 lets /relief send: the copy gets the checkout's relief demo seed (and the RLUSD faucet seed, if set),
  # copied line for line and never printed. Those are the shared testnet demo accounts that production also reads.
  if [ "${VERIFY_RELIEF:-}" = 1 ]; then
    grep -qE '^RELIEF_DEMO_SEED=.' "$ROOT/.env" 2>/dev/null || die "VERIFY_RELIEF=1 needs RELIEF_DEMO_SEED in $ROOT/.env"
    grep -E '^(RELIEF_DEMO_SEED|RLUSD_FAUCET_SEED)=.' "$ROOT/.env" >>"$APP/.env"
  fi
  # Reuse the checkout's sample keys so campaign accounts are the ones `demo:seed:ledger` funded on testnet.
  # Without the file, demo:seed mints fresh keys and every campaign shows an empty ledger.
  mkdir -p "$APP/.void"
  if [ -f "$ROOT/.void/seed-wallets.json" ]; then
    cp "$ROOT/.void/seed-wallets.json" "$APP/.void/"
  else
    echo "verify-eco: no $ROOT/.void/seed-wallets.json; campaigns get fresh, unfunded accounts" >&2
  fi
  with_cloudflare_account

  echo "verify-eco: running dev:setup (translations, void prepare, migrate+seed, fate client) ..."
  if ! (cd "$APP" && $NO_CLOUDFLARE vp run dev:setup) >"$RUN_DIR/setup.log" 2>&1; then
    tail -30 "$RUN_DIR/setup.log" >&2
    cp "$RUN_DIR/setup.log" "$EVIDENCE_DIR/" 2>/dev/null || true
    rm -rf "$RUN_DIR"
    die "dev:setup failed (log copied to $EVIDENCE_DIR/setup.log)"
  fi

  PORT="${VERIFY_PORT:-$(free_port)}"
  BASE_URL="http://localhost:$PORT"
  HEAD="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo unknown)$( [ -z "$(git -C "$ROOT" status --porcelain 2>/dev/null)" ] || echo '+dirty')"
  # setsid via perl so PID is a process-group leader and `down` can stop the whole tree.
  (cd "$APP" && perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV' $NO_CLOUDFLARE vp dev --port "$PORT" --strictPort) \
    >"$RUN_DIR/dev.log" 2>&1 &
  PID=$!
  cat >"$RUN_DIR/state.env" <<EOF
RUN_ID='$RUN_ID'
RUN_DIR='$RUN_DIR'
APP='$APP'
EVIDENCE_DIR='$EVIDENCE_DIR'
PORT='$PORT'
BASE_URL='$BASE_URL'
PID='$PID'
HEAD='$HEAD'
EOF
  echo "$RUN_ID" >"$BASE_TMP/latest"

  if ! wait_ready "$PID" "$RUN_DIR/dev.log" "$BASE_URL"; then
    cmd_down >/dev/null 2>&1 || true
    die "dev server did not become ready (log kept at $EVIDENCE_DIR/dev.log)"
  fi

  # Ready means usable: seeded campaigns present and a real sign-in works.
  local campaigns jar="$RUN_DIR/jar.up"
  campaigns="$(campaign_count)"
  [ "${campaigns:-0}" -ge 1 ] || { cmd_down >/dev/null 2>&1 || true; die "no seeded campaigns found"; }
  [ "$(signin_request "$SEED_USER" "$(password_for "$SEED_USER")" "$jar")" = "200" ] \
    || { cmd_down >/dev/null 2>&1 || true; die "seeded sign-in ($SEED_USER) failed"; }
  rm -f "$jar"

  echo "RUN_ID=$RUN_ID"
  echo "BASE_URL=$BASE_URL"
  echo "EVIDENCE_DIR=$EVIDENCE_DIR"
  echo "seeded campaigns: $campaigns"
  echo "ready. Next: RUN_ID=$RUN_ID $0 doctor"
}

cmd_doctor() {
  load_run
  local bad=0
  ok() { echo "OK    $*"; }
  fail() { echo "FAIL  $*"; bad=1; }

  if kill -0 "$PID" 2>/dev/null; then ok "dev server process $PID is alive"; else fail "dev server process $PID is not running"; fi
  ok "build: copy of checkout ${HEAD:-unknown} (rerun 'up' after editing sources; the copy does not follow the checkout)"

  local listeners owned=0 p app_real
  app_real="$(cd "$APP" && pwd -P)" # lsof reports resolved paths (/tmp is /private/tmp on macOS)
  listeners="$(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t 2>/dev/null || true)"
  for p in $listeners; do
    if lsof -a -p "$p" -d cwd -Fn 2>/dev/null | grep -Eq "^n${app_real}(/|$)"; then owned=1; fi
  done
  if [ "$owned" = 1 ]; then ok "port $PORT is owned by this run (cwd under $APP)"; else fail "port $PORT is not owned by this run (listeners: ${listeners:-none})"; fi

  local global_vp local_vp
  global_vp="$(vp --version 2>/dev/null | sed -n 's/^vp v//p' | head -1)"
  local_vp="$(node -p "require('$APP/node_modules/vite-plus/package.json').version" 2>/dev/null || echo unknown)"
  if [ "$global_vp" = "$local_vp" ]; then ok "global vp $global_vp matches local vite-plus $local_vp"; else fail "global vp '$global_vp' != local vite-plus '$local_vp' (vp build/dev will refuse; open a new shell or run: mise upgrade viteplus)"; fi

  if [ "$(http_code "$BASE_URL/login")" = "200" ]; then ok "GET /login -> 200 (logged out)"; else fail "GET /login did not return 200"; fi

  local jar="$RUN_DIR/jar.doctor" code
  code="$(signin_request "$SEED_USER" "$(password_for "$SEED_USER")" "$jar")"
  if [ "$code" = "200" ]; then
    ok "seeded sign-in ($SEED_USER) works"
    local redirect
    redirect="$(curl -s -m 10 -o /dev/null -b "$jar" -w '%{http_code} %{redirect_url}' "$BASE_URL/login" || true)"
    if [ "$redirect" = "302 $BASE_URL/" ]; then ok "signed-in GET /login -> 302 /"; else fail "signed-in GET /login returned '$redirect' (expected '302 $BASE_URL/')"; fi
  else
    fail "seeded sign-in returned HTTP $code"
  fi
  rm -f "$jar"

  local db
  if db="$(d1_db)"; then
    ok "isolated D1 database at $db ($(campaign_count) campaigns, $(sqlite3 -readonly "$db" 'select count(*) from anpi') anpi, $(sqlite3 -readonly "$db" 'select count(*) from ledger_flow') ledger_flow)"
    case "$db" in "$ROOT"/*) fail "database lives inside the real checkout, not the scratch copy" ;; esac
  else
    fail "no D1 database with a campaign table under $APP/.void"
  fi

  # Ledger journeys need the one-time `vp run demo:seed:ledger` (per checkout; the keys come from its .void/).
  local account txs
  account="$(sqlite3 -readonly "$(d1_db)" "select account from campaign where id='amakusa-meals'" 2>/dev/null || true)"
  # Clio keeps full history; the public testnet nodes keep only recent ledgers, so it would WARN on a seeded ledger.
  txs="$(curl -s -m 15 https://clio.altnet.rippletest.net:51234 -H 'content-type: application/json' \
    -d "{\"method\":\"account_tx\",\"params\":[{\"account\":\"$account\",\"limit\":5}]}" \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).result.transactions.length)}catch{console.log("?")}})')"
  case "$txs" in
    '?') echo "WARN  testnet RPC unreachable; cannot tell whether the sample ledger exists" ;;
    0) echo "WARN  amakusa-meals ($account) has no testnet tx: run 'vp run demo:seed:ledger' ONCE in the checkout, then 'up' again (ledger journeys fail until then)" ;;
    *) ok "sample ledger present (amakusa-meals has testnet tx); '$0 cron' fills ledger_flow" ;;
  esac

  if grep -qiE 'internal server error|ERR_|unhandled' "$RUN_DIR/dev.log" 2>/dev/null; then
    fail "dev.log contains errors (grep -iE 'internal server error|ERR_|unhandled' $RUN_DIR/dev.log)"
  else
    ok "dev.log has no server errors"
  fi
  if [ -n "$PREVIEW_PID" ]; then
    if [ "$(http_code "$PREVIEW_URL/login")" = "200" ]; then ok "preview $PREVIEW_URL/login -> 200"; else fail "preview $PREVIEW_URL is not answering"; fi
  fi
  [ "$bad" = 0 ] || { echo "doctor: NOT healthy"; exit 1; }
  echo "doctor: healthy -> $BASE_URL"
}

cmd_signin() {
  load_run
  local email="${1:-$SEED_USER}" jar="$RUN_DIR/jar" code password
  password="${2:-$(password_for "$email")}"
  [ -n "$password" ] || die "no seed password for $email in db/demo/data.ts; pass it as the second argument"
  code="$(signin_request "$email" "$password" "$jar")"
  [ "$code" = "200" ] || die "sign-in as $email returned HTTP $code"
  # Netscape cookie jar -> name=value lines (HttpOnly lines carry a #HttpOnly_ prefix).
  sed 's/^#HttpOnly_//' "$jar" | awk -F'\t' 'NF >= 7 && $1 !~ /^#/ { print $6 "=" $7 }'
}

cmd_sql() {
  load_run
  [ $# -ge 1 ] || die 'usage: sql "<SELECT ...>"'
  case "$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')" in
    select*|with*|pragma\ table_info*) ;;
    *) die "only read-only SELECT/WITH queries are allowed" ;;
  esac
  sqlite3 -readonly -header -column "$(d1_db)" "$1"
}

cmd_cron() {
  load_run
  # $2: scheduledTime in ms (default now). crons/periodic.ts picks its jobs by that minute: 600000 (00:10 UTC) runs
  # news, health and quake; 300000 (00:05 UTC) runs the verifier sweep; 0 also runs the reminder.
  local expr="${1:-*/2 * * * *}" at="${2:-$(date +%s)000}" token
  token="$(cat "$APP/.void/dev-trigger-token" 2>/dev/null)" || die "no dev trigger token at $APP/.void/dev-trigger-token"
  curl -sS -m 120 -X POST "$BASE_URL/__void/scheduled" -H 'content-type: application/json' \
    -H "x-void-dev-trigger: $token" -d "{\"cron\":\"$expr\",\"scheduledTime\":$at}"
  echo
}

cmd_preview() {
  load_run
  [ -z "$PREVIEW_PID" ] || ! kill -0 "$PREVIEW_PID" 2>/dev/null || die "preview already running at $PREVIEW_URL"
  [ "${VERIFY_CLOUDFLARE:-}" = 1 ] || die "vp preview needs Cloudflare auth for the remote Workers AI binding: rerun as VERIFY_CLOUDFLARE=1 $0 preview"
  with_cloudflare_account
  echo "verify-eco: building (fbtee + vp build) ..."
  if ! (cd "$APP" && $NO_CLOUDFLARE vp run build) >"$RUN_DIR/build.log" 2>&1; then
    tail -30 "$RUN_DIR/build.log" >&2
    die "build failed (log at $RUN_DIR/build.log)"
  fi
  PREVIEW_PORT="$(free_port)"
  PREVIEW_URL="http://localhost:$PREVIEW_PORT"
  (cd "$APP" && perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV' $NO_CLOUDFLARE vp preview --port "$PREVIEW_PORT" --strictPort) \
    >"$RUN_DIR/preview.log" 2>&1 &
  PREVIEW_PID=$!
  printf "PREVIEW_PID='%s'\nPREVIEW_PORT='%s'\nPREVIEW_URL='%s'\n" "$PREVIEW_PID" "$PREVIEW_PORT" "$PREVIEW_URL" >>"$RUN_DIR/state.env"
  wait_ready "$PREVIEW_PID" "$RUN_DIR/preview.log" "$PREVIEW_URL" || die "preview did not answer (log at $RUN_DIR/preview.log)"
  echo "PREVIEW_URL=$PREVIEW_URL"
}

cmd_env() {
  load_run
  printf "export RUN_ID='%s' RUN_DIR='%s' APP='%s' BASE_URL='%s' PREVIEW_URL='%s' EVIDENCE_DIR='%s'\n" \
    "$RUN_ID" "$RUN_DIR" "$APP" "$BASE_URL" "$PREVIEW_URL" "$EVIDENCE_DIR"
}

cmd_smoke() {
  load_run
  local bad=0
  ok() { echo "OK    $*"; }
  fail() { echo "FAIL  $*"; bad=1; }

  for path in "/" "/relief" "/board" "/contacts" "/call" "/hanko" "/agent" "/signup" "/login" "/api/health" "/api/call/ice" "/api/ipfs" "/api/fx"; do
    local code
    code="$(http_code "$BASE_URL$path")"
    if [ "$code" = "200" ]; then ok "GET $path -> 200"; else fail "GET $path -> $code"; fi
  done

  # Goodwill invariant: transparency feed must stay 100% free (HTTP 200, never 402)
  local feed_out
  feed_out="$(curl -sS -m 10 "$BASE_URL/api/agent-feed" || true)"
  if printf '%s' "$feed_out" | grep -q '"pricing":"free-goodwill"'; then
    ok "GET /api/agent-feed -> 200 free-goodwill"
  else
    fail "GET /api/agent-feed did not return pricing:free-goodwill"
  fi

  # MCP tools check (simulate_tx + batch_query present)
  local mcp_out
  mcp_out="$(curl -sS -m 10 -X POST "$BASE_URL/mcp" -H 'content-type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' || true)"
  if printf '%s' "$mcp_out" | grep -q '"simulate_tx"' && printf '%s' "$mcp_out" | grep -q '"batch_query"'; then
    ok "POST /mcp tools/list includes simulate_tx & batch_query"
  else
    fail "POST /mcp tools/list missing simulate_tx or batch_query"
  fi

  [ "$bad" = 0 ] || { echo "smoke: FAILED"; exit 1; }
  echo "smoke: ALL PASSED -> $BASE_URL"
}

cmd_down() {
  load_run
  # Evidence survives teardown: keep the logs next to the proof artifacts.
  mkdir -p "$EVIDENCE_DIR"
  cp "$RUN_DIR"/*.log "$EVIDENCE_DIR/" 2>/dev/null || true

  stop_group "$PID"
  [ -z "$PREVIEW_PID" ] || stop_group "$PREVIEW_PID"
  stop_our_listeners "$PORT"
  [ -z "$PREVIEW_PORT" ] || stop_our_listeners "$PREVIEW_PORT"
  sleep 1
  for port in $PORT $PREVIEW_PORT; do
    if lsof -nP -iTCP:"$port" -sTCP:LISTEN -t >/dev/null 2>&1; then
      echo "verify-eco: WARNING port $port still has a listener that is not ours; left alone" >&2
    fi
  done

  case "$RUN_DIR" in
    "$BASE_TMP"/*) rm -rf "$RUN_DIR" ;;
    *) die "refusing to delete unexpected path: $RUN_DIR" ;;
  esac
  if [ "$(cat "$BASE_TMP/latest" 2>/dev/null || true)" = "$RUN_ID" ]; then rm -f "$BASE_TMP/latest"; fi
  echo "verify-eco: stopped run $RUN_ID; evidence kept in $EVIDENCE_DIR"
}

case "${1:-}" in
  up) shift; cmd_up "$@" ;;
  doctor) shift; cmd_doctor "$@" ;;
  smoke) shift; cmd_smoke "$@" ;;
  signin) shift; cmd_signin "$@" ;;
  sql) shift; cmd_sql "$@" ;;
  cron) shift; cmd_cron "$@" ;;
  preview) shift; cmd_preview "$@" ;;
  env) shift; cmd_env "$@" ;;
  down) shift; cmd_down "$@" ;;
  *) sed -n '2,18p' "$0"; exit 2 ;;
esac

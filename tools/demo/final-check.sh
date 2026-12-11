#!/usr/bin/env bash
# Run right before submitting. Sends no transaction and deploys nothing (it regenerates gitignored codegen files first)
# and prints one table: vp run codegen, vp check, vp test (with the count), docs:paths, record.ts --preflight, production health and eight pages, and how
# many 要確認 are left in docs/hackathon.md. Exits 1 if any row is FAIL.
# Quote any test count from this output, not from memory. Slow: vp test takes a
# few minutes. Override the site with BASE=https://...
set -uo pipefail
cd "$(dirname "$0")/../.." || exit

BASE="${BASE:-https://xrp.eco}"
LOG="$(mktemp -d)"
rows=()
failed=0

row() { # status name detail
  rows+=("$1|$2|$3")
  [ "$1" = FAIL ] && failed=1
  return 0
}

strip() { sed -E 's/\x1b\[[0-9;]*m//g' "$1"; }

# Generated files (translations, .void types, .fate) go stale after a rebase; the translation test and the type check
# fail on old ones. Writes only generated, gitignored files.
if vp run codegen >"$LOG/codegen" 2>&1; then
  row OK "vp run codegen" "fbtee:all, prepare:void, fate:generate"
else
  row FAIL "vp run codegen" "$(strip "$LOG/codegen" | tail -1 | cut -c1-90)"
fi

if vp check >"$LOG/check" 2>&1; then
  row OK "vp check" "no errors"
else
  row FAIL "vp check" "$(strip "$LOG/check" | grep -E 'error|×' | head -1 | cut -c1-90)"
fi

vp test >"$LOG/test" 2>&1
test_code=$?
summary="$(strip "$LOG/test" | grep -E '^[[:space:]]*Tests[[:space:]]' | tail -1 | sed -E 's/^[[:space:]]*Tests[[:space:]]+//')"
failing="$(strip "$LOG/test" | grep -E '^[[:space:]]*FAIL' | grep -oE '[A-Za-z0-9_./-]+\.test\.tsx?' | sort -u)"
if [ $test_code -eq 0 ]; then
  row OK "vp test" "${summary:-passed (count not found)}"
else
  row FAIL "vp test" "$summary; failing: $(printf '%s' "$failing" | paste -sd' ' - | cut -c1-120)"
fi

if vp run docs:paths >"$LOG/paths" 2>&1; then
  row OK "docs:paths" "$(strip "$LOG/paths" | grep 'Markdown files' | head -1)"
else
  row FAIL "docs:paths" "$(strip "$LOG/paths" | tail -1 | cut -c1-90)"
fi

# --preflight prints OK/WARN/FAIL lines and exits 1 on FAIL; its FAIL lines are shown, not just counted.
vpx tools/demo/record.ts --preflight >"$LOG/pre" 2>&1
pre_code=$?
fails="$(grep -E '^FAIL ' "$LOG/pre" | cut -c6-70 | paste -sd';' -)"
warns="$(grep -cE '^WARN ' "$LOG/pre")"
if [ $pre_code -eq 0 ]; then
  row OK "record.ts --preflight" "ready; $warns warning(s)"
else
  row FAIL "record.ts --preflight" "${fails:-failed to run}; $warns warning(s)"
fi

health="$(curl -s --max-time 20 "$BASE/api/health" || true)"
if printf '%s' "$health" | grep -q '"ok":true' && printf '%s' "$health" | grep -q 'xrpl:testnet'; then
  row OK "/api/health" "ok, xrpl:testnet"
else
  row FAIL "/api/health" "${health:-no answer}" 
fi

for path in /relief /board /c/amakusa-meals /agent /proxy /wallet /pay /receive; do
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$BASE$path" || true)"
  if [ "$code" = 200 ]; then row OK "GET $path" "200"; else row FAIL "GET $path" "${code:-no answer}"; fi
done

open="$(grep -o '要確認' docs/hackathon.md | wc -l | tr -d ' ')"
if [ "$open" = 0 ]; then
  row OK "hackathon.md 要確認" "none left"
else
  row WARN "hackathon.md 要確認" "$open left; fill or accept each before publishing"
fi

echo
printf '%-6s  %-26s  %s\n' STATUS CHECK DETAIL
for entry in "${rows[@]}"; do
  IFS='|' read -r status name detail <<<"$entry"
  printf '%-6s  %-26s  %s\n' "$status" "$name" "$detail"
done
echo
echo "Logs: $LOG"
if [ $failed -eq 1 ]; then echo "final-check: FAIL"; exit 1; fi
echo "final-check: no FAIL"

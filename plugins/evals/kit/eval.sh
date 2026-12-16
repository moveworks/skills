#!/usr/bin/env bash
# Moveworks Eval API (v1alpha1) helper. Needs bash, curl and jq. Run it from the folder you work in.
#
#   eval.sh overview                     what exists in the work folder, and the next step
#   eval.sh connect                      find your data center, get a token and confirm access, in one step
#   eval.sh init [HOST]                  create the work folder and save a data center yourself
#   eval.sh check                        is the token accepted and the Eval API on for your org?
#   eval.sh catalog [WORD]               simulators, and the collection names each one reads
#   eval.sh connectors                   what this org does with a connector the config does not list
#   eval.sh new SUITE                    create SUITE/ with a config template and a tasks/ folder
#   eval.sh dry-run SUITE                check the config and every task file. Starts no run
#   eval.sh start SUITE                  check, then start the run; prints the run id
#     add --agent AGENT_ID to either one to send the same suite to another agent in the same org
#   eval.sh status RUN_ID [--wait]       where the run is; --wait follows it to the end
#   eval.sh warnings RUN_ID              what the run reported about connectors, once it has started
#   eval.sh report RUN_ID                fetch the report and print a summary
#   eval.sh calls RUN_ID                 every tool call, and where the report says it went
#   eval.sh transcript RUN_ID [TASK_ID]  each conversation, turn by turn, with tool calls
#   eval.sh cancel RUN_ID                stop a queued or running run
#   eval.sh list                         your recent runs
#
# A SUITE is one folder for one thing you are testing: SUITE/config.yaml, SUITE/tasks/*.yaml, and
# SUITE/runs/ where every dry run and run saves what it sent and what came back.
#
# Settings: the work folder's `settings` file (written by init), or environment variables.
#   EVAL_WORK        the work folder (default ./moveworks-evals)
#   EVAL_HOST        API host for your data center (default https://api.moveworks.ai)
#   EVAL_STATE_DIR   where the key and token live (default ~/.moveworks/eval_api)
#
# The token is read from its file on every call and handed to curl on stdin. It is never put on a
# command line or printed. When it expires, the script gets a new one with token.sh and carries on.
set -euo pipefail
set +x
umask 077

KIT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
EVAL_WORK=${EVAL_WORK:-./moveworks-evals}
SETTINGS=$EVAL_WORK/settings

die() { printf 'error: %s\n' "$*" >&2; exit 1; }
log() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*"; }
for tool in curl jq; do command -v "$tool" > /dev/null || die "$tool is required and was not found"; done

# The settings file holds KEY=value lines. It is read, never executed.
setting() {
  [[ -f "$SETTINGS" ]] || return 0
  sed -n "s/^$1=//p" "$SETTINGS" | tail -1
}
EVAL_HOST=${EVAL_HOST:-$(setting EVAL_HOST)}
EVAL_HOST=${EVAL_HOST:-https://api.moveworks.ai}
EVAL_STATE_DIR=${EVAL_STATE_DIR:-$(setting EVAL_STATE_DIR)}
EVAL_STATE_DIR=${EVAL_STATE_DIR:-$HOME/.moveworks/eval_api}
EVAL_STATE_DIR=${EVAL_STATE_DIR/#\~/$HOME}
EVAL_TOKEN_FILE=${EVAL_TOKEN_FILE:-$EVAL_STATE_DIR/token}
export EVAL_HOST EVAL_STATE_DIR EVAL_TOKEN_FILE
[[ "$EVAL_HOST" == https://* ]] || die "EVAL_HOST must start with https://"
BASE=$EVAL_HOST/rest/v1alpha1
CATALOG_URL=https://marketplace.moveworks.com/api/purple-suite/instances/systems
STATUS="" BODY=""

can_mint() { [[ -s "$EVAL_STATE_DIR/private_key.pem" && -s "$EVAL_STATE_DIR/credential.json" ]]; }

request() {  # request METHOD URL [curl args...] -> STATUS, BODY (or the file named by API_OUT)
  local method=$1 url=$2 response
  shift 2
  [[ -s "$EVAL_TOKEN_FILE" ]] || { can_mint && bash "$KIT/token.sh" mint; }
  [[ -s "$EVAL_TOKEN_FILE" ]] || die "there is no access token yet. Do the setup step first."
  if [[ -n "${API_OUT:-}" ]]; then
    STATUS=$(printf 'header = "Authorization: Bearer %s"\n' "$(tr -d '[:space:]' < "$EVAL_TOKEN_FILE")" |
      curl -sS -K - -X "$method" -o "$API_OUT" -w '%{http_code}' --connect-timeout 10 --max-time 300 "$@" "$url") || STATUS=000
    BODY=""
  else
    response=$(printf 'header = "Authorization: Bearer %s"\n' "$(tr -d '[:space:]' < "$EVAL_TOKEN_FILE")" |
      curl -sS -K - -X "$method" -w '\n%{http_code}' --connect-timeout 10 --max-time 300 "$@" "$url") || response=$'\n000'
    STATUS=${response##*$'\n'}
    BODY=${response%$'\n'*}
  fi
}

# api: request, and on a 401 get a new token once and send the request again. A 401 means the
# request was refused and changed nothing, so repeating it is safe, even for a start.
api() {
  request "$@"
  [[ "$STATUS" == 401 ]] || return 0
  if can_mint; then
    log "the token expired; getting a new one"
    bash "$KIT/token.sh" mint && request "$@"
    [[ "$STATUS" != 401 ]] || die "401: the new token was refused too. Run 'token.sh mint' to see why."
  else
    die "401: the token was refused or has expired, and there is no key here to renew it with. Save a fresh token to $EVAL_TOKEN_FILE and run the same command again. A run that already started keeps going."
  fi
}

explain_access() {
  local message
  message=$(jq -r '.error.message // empty' <<< "$BODY" 2> /dev/null | head -c 400)
  case "$STATUS" in
    000) echo "Could not reach $EVAL_HOST. Check the network (some data centers need your company VPN) and that this is your data center." ;;
    404) echo "404: the Eval API is not on for this org, or $EVAL_HOST is the wrong data center. Ask your Moveworks team to turn on the Eval API and the Files API." ;;
    403) echo "403: the token's user is not allowed to do this. ${message:-No reason was given.}"
         case "$message" in
           *"Conversations API"*) echo "  Fix: an admin adds this user to the org's Conversations REST API bot (Moveworks Setup > User Identity > Advanced Settings > Manual User Management). It can take a few hours to apply." ;;
           *) echo "  Fix: the user needs Creator Studio view access, and Moveworks Setup edit access where the org enforces it." ;;
         esac ;;
    429) echo "429: too many requests. Wait a minute and try again." ;;
    *) echo "HTTP $STATUS: ${message:-$(head -c 400 <<< "$BODY")}" ;;
  esac
}

suite_dir() {  # the folder for a suite name or path
  local s=${1:?give a suite name}
  if [[ -d "$s" && -f "$s/config.yaml" ]]; then printf '%s' "${s%/}"; return; fi
  [[ -d "$EVAL_WORK/$s" ]] || die "there is no suite '$s' in $EVAL_WORK. Create it with: eval.sh new $s"
  printf '%s' "$EVAL_WORK/$s"
}

run_dir() {  # the folder where a run id's files are kept; created under _runs when unknown
  local id=$1 found
  found=$(grep -rlx --include=run_id -- "$id" "$EVAL_WORK" 2> /dev/null | head -1 || true)
  if [[ -n "$found" ]]; then dirname "$found"; return; fi
  mkdir -p "$EVAL_WORK/_runs/$id"
  printf '%s\n' "$id" > "$EVAL_WORK/_runs/$id/run_id"
  printf '%s' "$EVAL_WORK/_runs/$id"
}

# One line of advice for one validation issue. The API answers with a code and a place only.
advice() {  # advice CODE PATH
  local code=${1#ISSUE_CODE_} path=${2:-}
  case "$code:$path" in
    MALFORMED_YAML:*) echo "The file cannot be read. Check that every line is indented like the template and that every key ends in a colon." ;;
    UNKNOWN_FIELD:*) echo "'$path' is not a key this file format knows. Check its spelling against the template." ;;
    MISSING_REQUIRED_FIELD:*eval_URL) echo "A simulated row (mode: mocked) needs eval_URL, the simulator's address." ;;
    MISSING_REQUIRED_FIELD:*original_URL) echo "This row needs original_URL, the base URL of the connector it stands for." ;;
    MISSING_REQUIRED_FIELD:connector_map) echo "connector_map has no rows, or a row lacks a key. Every row needs name and original_URL. A simulated row (mode: mocked) also needs eval_URL." ;;
    MISSING_REQUIRED_FIELD:*) echo "A required key is missing or empty at '$path'." ;;
    CONNECTOR_UNRESOLVABLE:*original_URL) echo "No connector in your org has a base URL that this original_URL starts with. Copy the connector's base URL exactly as Agent Studio shows it, including any path. A bare host does not match a connector whose base URL has a path." ;;
    CONNECTOR_UNRESOLVABLE:*name) echo "This name is not the Connector Name of a connector in your org. It is the name set when the connector was created, which can differ from the display name, and capitals matter. Or identify the connector by original_URL." ;;
    CONNECTOR_UNRESOLVABLE:*) echo "A row matches no connector, or more than one. Add original_URL with the connector's exact base URL." ;;
    CONNECTOR_MODE_INVALID:*eval_URL) echo "A real row (mode: as_is) cannot point somewhere else. Remove eval_URL, or change the row to mode: mocked." ;;
    CONNECTOR_MODE_INVALID:*mode) echo "mode must be mocked (simulated) or as_is (the real system)." ;;
    CONNECTOR_MODE_INVALID:*) echo "A row's mode is wrong: it must be mocked or as_is, and an as_is row must not have an eval_URL that differs from its original_URL." ;;
    UNMAPPED_CONNECTOR:*) echo "Two rows cover the same connector in different ways (one simulated and one real, or two different simulators). Keep one row per connector." ;;
    NO_MOCK_AVAILABLE:*) echo "The simulator at eval_URL does not serve the path the action calls. Only the connector is swapped, never the path. Pick the simulator that has this path." ;;
    INVALID_MCP_ENABLED_APP:*) echo "An app listed under mcp_enabled_apps is not a simulator. Check the names with: eval.sh catalog" ;;
    UNSUPPORTED_PLATFORM:*) echo "platform must be hera or minerva." ;;
    FILE_NOT_FOUND:* | FILE_WRONG_PURPOSE:*) echo "An uploaded task file could not be used. Run the same command again to upload it afresh." ;;
    NO_TASK_FILES:*) echo "The suite has no task files. Add at least one to its tasks folder." ;;
    MISSING_GOAL_ID:*) echo "Every test case needs a goal_id." ;;
    DUPLICATE_GOAL_ID:*) echo "Two test cases share a goal_id. Each must be unique across the whole run." ;;
    DUPLICATE_GRADER_NAME:*) echo "Two checks in one test case share a name. Rename one." ;;
    UNPREFIXED_JUDGE_ASSERTION:*) echo "Some judge lines start with a label and a colon, such as 'Correctness:', and some do not. Label every line in every file, or none." ;;
    INVALID_SQL:*) echo "The query of a data check does not compile. It must be one read-only SELECT over the collections it names." ;;
    UNKNOWN_COMPARISON_TYPE:*) echo "comparison_type is not one the API knows. Leave it out to compare for equality." ;;
    INVALID_FROZEN_TIME:*) echo "frozen_time must be a timestamp with an offset, such as 2026-01-15T09:00:00-08:00." ;;
    *TOO_LARGE:* | TOO_MANY_*:*) echo "A size limit was passed: 500 test cases per run, 2 MiB per test case, 64 MiB of starting records per run." ;;
    *) echo "Read the message on the line above. If it is not clear, send that line to your Moveworks team." ;;
  esac
}

# The API often names only connector_map, not the row. Read the config and say which row.
row_problems() {  # row_problems CONFIG
  command -v python3 > /dev/null || return 0
  python3 - "$1" "$KIT/vendor" << 'PY' 2> /dev/null || true
import sys
sys.path.insert(0, sys.argv[2])
import yaml
rows = (yaml.safe_load(open(sys.argv[1])) or {}).get('connector_map')
if not isinstance(rows, list) or not rows:
    print('    in your file: connector_map has no rows.')
    sys.exit()
for i, r in enumerate(rows, 1):
    if not isinstance(r, dict):
        print(f'    in your file: row {i} is not written as a row. Each row starts with "- name:".'); continue
    label = f"row {i} ({r.get('name') or 'no name'})"
    mode = r.get('mode', 'mocked')
    if not r.get('name'): print(f'    in your file: {label} has no name.')
    if mode not in ('mocked', 'as_is'): print(f'    in your file: {label} has mode "{mode}". Use mocked for a simulator, or as_is for the real system.')
    if not r.get('original_URL'): print(f'    in your file: {label} has no original_URL.')
    if mode == 'mocked' and not r.get('eval_URL'): print(f'    in your file: {label} is simulated and has no eval_URL.')
    if mode == 'as_is' and r.get('eval_URL') and r.get('eval_URL') != r.get('original_URL'): print(f'    in your file: {label} is a real row and also has an eval_URL. Remove the eval_URL.')
PY
}

print_issues() {
  echo "Rejected: no run was started. Each problem, and how to fix it:"
  local line code path
  while IFS= read -r line; do
    [[ "$line" == *ISSUE_CODE_* ]] || { [[ -z "$line" || "$line" == "The submission failed validation"* ]] || echo "  $line"; continue; }
    code=$(grep -o 'ISSUE_CODE_[A-Z_]*' <<< "$line" | head -1)
    path=$(sed -n 's/.* at \([^ :]*\).*/\1/p' <<< "$line")
    echo "  $line"
    echo "    fix: $(advice "$code" "$path")"
    if [[ "$path" =~ connector_map\[([0-9]+)\] ]]; then echo "    where: row $(( BASH_REMATCH[1] + 1 )) of connector_map"; fi
    if [[ "$path" == connector_map && -n "${ISSUE_CONFIG:-}" ]]; then row_problems "$ISSUE_CONFIG"; ISSUE_CONFIG=""; fi
  done < <(jq -r '.error.message // .' <<< "$BODY")
}

# What the passing dry run says about connectors the config does not list.
unlisted_connectors() {
  if jq -e '[.warnings[]?.message] | any(test("does not list are not mocked"))' <<< "$BODY" > /dev/null; then echo real; else echo off; fi
}

submit() {  # submit dry|run SUITE [--agent AGENT_ID]
  local kind=$1 dir config out file left ids=() body content agent=
  if [[ "${3:-}" == --agent ]]; then
    agent=${4:-}
    [[ "$agent" =~ ^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$ ]] || die "--agent needs an agent ID, the code after /assistant/agents/ in the agent's address"
  fi
  dir=$(suite_dir "${2:-}")
  config=$dir/config.yaml
  [[ -f "$config" ]] || die "there is no $config yet"
  local tasks=()
  for file in "$dir"/tasks/*.yaml "$dir"/tasks/*.yml; do [[ -f "$file" ]] && tasks+=("$file"); done
  (( ${#tasks[@]} > 0 )) || die "there are no task files in $dir/tasks yet"
  for file in "$config" "${tasks[@]}"; do
    left=$(sed 's/#.*//' "$file" | grep -o '<[A-Z][A-Z _-]*>' | sort -u | tr '\n' ' ' || true)
    [[ -z "$left" ]] || die "$file still has placeholders to fill in: $left"
  done
  out=$dir/runs/$(date +%Y%m%d-%H%M%S)-$kind
  mkdir -p "$out"
  log "uploading ${#tasks[@]} task file(s)"
  for file in "${tasks[@]}"; do
    api POST "$BASE/files" -F "purpose=EVAL_RUNS_TASK" -F "file=@$file"
    [[ "$STATUS" == 201 ]] || { echo "The upload of $file failed."; explain_access; exit 1; }
    ids+=("$(jq -r '.id' <<< "$BODY")")
  done
  content=$(cat "$config")
  if [[ -n "$agent" ]]; then
    # Same tests and same systems, a different agent: only the agent line changes, and only in what is sent.
    grep -q '^scoped_agent_id:' "$config" || die "$config has no scoped_agent_id line to replace"
    content=$(sed -E "s|^scoped_agent_id:.*|scoped_agent_id: $agent|" "$config")
    printf '%s\n' "$agent" > "$out/agent"
    log "using agent $agent in place of the one in the config"
  fi
  body=$(jq -n --arg content "$content" --argjson validate "$([[ $kind == dry ]] && echo true || echo false)" \
    '{eval_config: {content: $content}, task_files: ($ARGS.positional | map({file_id: .})), on_invalid_task: "ON_INVALID_TASK_REJECT_RUN"}
     + (if $validate then {validate_only: true} else {} end)' --args "${ids[@]}")
  printf '%s\n' "$body" > "$out/request.json"
  api POST "$BASE/eval_runs" -H 'Content-Type: application/json' --data-binary @"$out/request.json"
  printf '%s\n' "$BODY" > "$out/response.json"
  case "$STATUS" in
    200 | 202)
      printf '%s\n' "$(unlisted_connectors)" > "$out/unlisted_connectors"
      if [[ "$STATUS" == 200 ]]; then
        echo "Dry run passed. No run was started."
        printf 'passed\n' > "$out/result"
      else
        jq -r '.metadata.id' <<< "$BODY" > "$out/run_id"
        # A copy of what was sent. The window numbers the suite's versions from it.
        mkdir -p "$out/inputs"
        cp "$config" "${tasks[@]}" "$out/inputs/"
        echo "Run started: $(cat "$out/run_id")"
        echo "  follow it with: eval.sh status $(cat "$out/run_id") --wait"
      fi
      jq -r '"  test cases: \(.metadata.tasks.accepted) accepted, \(.metadata.tasks.skipped) skipped",
             (.warnings[]? | "  warning: \(.message)")' <<< "$BODY"
      if [[ $(cat "$out/unlisted_connectors") == real ]]; then
        echo "  connectors with no row: NOT switched off. The agent's calls to them reach the real system."
      else
        echo "  connectors with no row: switched off for the run. Their calls fail and reach nothing."
        echo "  not checked here: whether each row matches a real connector. In this org a row with a wrong original_URL or eval_URL still passes, and then does nothing."
        echo "  not checked here: whether the agent ID exists."
      fi
      echo "  not checked here: whether eval_URL is the right simulator, and the names inside import_data." ;;
    400) printf 'failed\n' > "$out/result"; ISSUE_CONFIG=$config print_issues; echo "  saved in $out"; exit 1 ;;
    *) explain_access; exit 1 ;;
  esac
  echo "  saved in $out"
}

lifecycle() {
  jq -r '.lifecycle | "\(.status | sub("EVAL_RUN_STATUS_"; ""))\(if .phase then " · \(.phase | sub("EVAL_RUN_PHASE_"; ""))" else "" end) · report \((.report.status // "") | sub("REPORT_STATUS_"; "")) · cleanup \((.cleanup.status // "") | sub("CLEANUP_STATUS_"; ""))\(if .queue_reason then " · waiting: \(.queue_reason)" else "" end)\(if .error then " · error \(.error.code): \(.error.message // "")" else "" end)"' <<< "$BODY"
}

show_warnings() {  # from BODY, a run
  jq -r '(.warnings // [])[] | "  \(.message)"' <<< "$BODY" | { grep . || echo "  none"; }
}

status() {
  local id=${1:?give a run id} wait=${2:-} last="" line dir
  dir=$(run_dir "$id")
  while :; do
    api GET "$BASE/eval_runs/$id"
    [[ "$STATUS" == 200 ]] || { explain_access; exit 1; }
    printf '%s\n' "$BODY" > "$dir/status.json"
    line=$(lifecycle)
    [[ "$line" != "$last" ]] && log "$line" && last=$line
    [[ "$wait" == --wait ]] || return 0
    if jq -e '.lifecycle | ((.status | test("COMPLETED|FAILED|CANCELED")) and (((.cleanup.status // "") | test("SUCCEEDED|FAILED")) or (.status | test("FAILED|CANCELED"))))' <<< "$BODY" > /dev/null; then
      echo "What the run reported about connectors:"; show_warnings
      if jq -e '.lifecycle.report.status == "REPORT_STATUS_AVAILABLE"' <<< "$BODY" > /dev/null; then report "$id"; fi
      return 0
    fi
    sleep 30
  done
}

fetch_report() {  # -> REPORT, the path of report.json
  local id=$1 dir
  dir=$(run_dir "$id")
  REPORT=$dir/report.json
  API_OUT=$REPORT.new api GET "$BASE/eval_runs/$id/report" -H 'Accept-Encoding: gzip' --compressed
  if [[ "$STATUS" != 200 ]]; then
    BODY=$(head -c 2000 "$REPORT.new" 2> /dev/null || true)
    [[ "$STATUS" == 409 ]] && die "the report is not ready yet. Check: eval.sh status $id"
    explain_access; exit 1
  fi
  mv -f -- "$REPORT.new" "$REPORT"
}

report() {
  fetch_report "$1"
  echo; echo "Report for run $1 (saved to $REPORT)"
  jq -r '"Conversations: \(.summary.tasks.completed) of \(.summary.tasks.total) finished, \(.summary.tasks.failed) failed to run"' "$REPORT"
  echo "Scores:"
  jq -r '.summary.metrics[]? | "  \(.name): \(.value * 100 | round / 100) (n=\(.sample_count))"' "$REPORT"
  echo "Per test case:"
  jq -r '.tasks[] | "  \(if (.graders | length) > 0 and all(.graders[]; .status == "GRADER_STATUS_PASSED") then "PASS" else "FAIL" end)  \(.task_id)  " + ([.graders[] | "\(.name)=\(.status | sub("GRADER_STATUS_"; "") | ascii_downcase)"] | join(" "))' "$REPORT"
  echo "Failed checks:"
  jq -r '.tasks[] | . as $t | .graders[] | select(.status != "GRADER_STATUS_PASSED") |
    if .judge then (.judge.assertions[]? | select(.passed != true) | "  \($t.task_id): \(.category // "check"): \(.text)")
    elif .tool_sequence then "  \($t.task_id): missing tool call(s): \((.tool_sequence.missing // []) | join(", "))"
    elif .deterministic then "  \($t.task_id): data check \(.name) got \(.deterministic.actual), expected \(.deterministic.expected)"
    else "  \($t.task_id): \(.name) could not run" end' "$REPORT" | sed '/^$/d' | { grep . || echo "  none"; }
  echo "Conversations that failed to run:"
  jq -r '.tasks[] | select(.error) | "  \(.task_id): \(.error.code) \(.error.message // "")"' "$REPORT" | { grep . || echo "  none"; }
}

calls() {
  fetch_report "$1"
  jq -r '
    [.tasks[] | . as $t | (.conversation.turns // [])[] | (.trajectory.tool_calls // []) | group_by(.call_id) | map(last) | sort_by(.requested_at)[] |
      {task: $t.task_id, tool: .tool.name,
       went: (if (.connectors // []) | length == 0 then "not recorded"
              else ([.connectors[] | "\(.mode | sub("CONNECTOR_MODE_"; "") | if . == "MOCKED" then "simulator" else "REAL SYSTEM" end) (\(.name))"] | join(", ")) end),
       failed: (.error != null)}] as $calls |
    ($calls[] | "  \(.task)  \(.tool)  ->  \(.went)\(if .failed then "  (the call failed)" else "" end)"),
    "",
    "Summary: \($calls | length) tool calls." + (if ($calls | length) == 0 then "" else " " +
      ($calls | group_by(.went | sub(" \\(.*"; "")) | map("\(length) \(.[0].went | sub(" \\(.*"; ""))") | join(", ")) + "." end),
    (if ($calls | length) == 0 then "No tool was called, so this run says nothing about the connectors."
     elif ($calls | all(.went == "not recorded")) then "This org'"'"'s reports do not record where a call went. To confirm a call reached the simulator, check that its result contains a record from the test case'"'"'s import_data: eval.sh transcript RUN_ID"
     elif ($calls | any(.went | test("REAL SYSTEM"))) then "Some calls reached a real system. If that was not intended, give those connectors a simulated row."
     else "Every recorded call went to a simulator." end)' "$REPORT"
}

transcript() {
  fetch_report "$1"
  jq -r --arg t "${2:-}" '.tasks[] | select($t == "" or .task_id == $t) |
    "\n=== \(.task_id) ===",
    ((.conversation.turns // [])[] |
      (if .user.content then "USER: \(.user.content)" else empty end),
      ((.trajectory.tool_calls // []) | group_by(.call_id) | map(last) | sort_by(.requested_at)[] |
        "  TOOL \(.tool.name)\(if (.connectors // []) | length > 0 then " [\(.connectors[0].mode | sub("CONNECTOR_MODE_"; "") | ascii_downcase)]" else "" end) sent=\(.arguments | tostring | .[0:300])\n    \(if .error then "ERROR" else "got" end)=\((.error // .output) | tostring | .[0:500])"),
      ((.assistant.messages // [])[] | "ASSISTANT: \(.content)"))' "$REPORT"
}

# Finds out what this org does with a connector the config does not list. The API has no direct
# answer, but the two behaviors treat an empty connector_map differently: an org that switches
# unlisted connectors off refuses it, and an org that leaves them real accepts it.
connectors() {
  local email name task config body answer
  [[ -d "$EVAL_WORK" ]] || die "there is no work folder yet. Run: eval.sh init"
  local who=$EVAL_STATE_DIR/credential.json
  [[ -s "$who" ]] || who=$EVAL_STATE_DIR/identity.json
  email=$(jq -r '.user_email // empty' "$who" 2> /dev/null || true)
  name=$(jq -r '.user_name // empty' "$who" 2> /dev/null || true)
  email=${1:-$email}; name=${2:-${name:-Eval User}}
  [[ -n "$email" ]] || die "nobody is saved as the token's user yet. Run: token.sh identify EMAIL \"FULL NAME\""
  mkdir -p "$EVAL_WORK/_runs"
  task=$EVAL_WORK/_runs/connectors-check.yaml
  sed -e "s/<YOUR EMAIL>/$email/" -e "s/<YOUR FIRST NAME>/${name%% *}/" -e "s/<YOUR LAST NAME>/${name##* }/" "$KIT/examples/hello.yaml" > "$task"
  api POST "$BASE/files" -F "purpose=EVAL_RUNS_TASK" -F "file=@$task"
  [[ "$STATUS" == 201 ]] || { explain_access; exit 1; }
  config=$(printf 'title: connectors check\nrequestor:\n  name: %s\n  email: %s\nscoped_agent_id: 00000000-0000-4000-8000-000000000000\nconnector_map: []\n' "$name" "$email")
  body=$(jq -n --arg content "$config" --arg id "$(jq -r '.id' <<< "$BODY")" \
    '{eval_config: {content: $content}, task_files: [{file_id: $id}], on_invalid_task: "ON_INVALID_TASK_REJECT_RUN", validate_only: true}')
  api POST "$BASE/eval_runs" -H 'Content-Type: application/json' --data-binary "$body"
  case "$STATUS" in
    200) answer=real ;;
    400) if grep -q 'MISSING_REQUIRED_FIELD at connector_map' <<< "$BODY"; then answer=off; else print_issues; exit 1; fi ;;
    *) explain_access; exit 1 ;;
  esac
  { grep -v '^UNLISTED_CONNECTORS=' "$SETTINGS" 2> /dev/null || true; echo "UNLISTED_CONNECTORS=$answer"; } > "$SETTINGS.new"
  mv -f -- "$SETTINGS.new" "$SETTINGS"
  if [[ $answer == real ]]; then
    echo "In this org, a connector with no row in the config stays REAL during a run."
    echo "Every connector the agent can reach needs a row, or its calls go to the real system."
  else
    echo "In this org, a connector with no row in the config is switched OFF during a run."
    echo "Its calls fail and reach nothing. The config needs at least one row."
  fi
}

# Finds the data center by trying each one, so nobody has to know which theirs is: a credential
# or token is only accepted by the data center it belongs to.
HOSTS="https://api.moveworks.ai https://api.prod3.us.moveworks.com https://api.prod4.us.moveworks.com https://api.am-ca-central.moveworks.ai https://api.am-eu-central.moveworks.ai https://api.am-ap-southeast.moveworks.ai https://api.uk.moveworks.com https://api.jp.moveworks.com https://api.moveworksgov.ai"
connect() {
  mkdir -p "$EVAL_WORK"
  local host found="" tried="" saved
  saved=$(setting EVAL_HOST)
  for host in ${saved:+$saved} $HOSTS; do
    [[ " $tried " == *" $host "* ]] && continue
    tried="$tried $host"
    if can_mint; then
      EVAL_HOST=$host bash "$KIT/token.sh" mint > /dev/null 2>&1 || continue
    fi
    [[ -s "$EVAL_TOKEN_FILE" ]] || die "there is nothing to connect with yet: no credential and no token are saved on this computer."
    EVAL_HOST=$host; BASE=$EVAL_HOST/rest/v1alpha1
    request GET "$BASE/eval_runs?limit=1"
    if [[ "$STATUS" == 200 || "$STATUS" == 403 || "$STATUS" == 404 ]]; then found=$host; break; fi
  done
  if [[ -z "$found" ]]; then
    if can_mint; then EVAL_HOST=${saved:-https://api.moveworks.ai} bash "$KIT/token.sh" mint || true; fi
    die "no Moveworks data center accepted this credential. The reason from the last attempt is above."
  fi
  { grep -v -e '^EVAL_HOST=' -e '^EVAL_STATE_DIR=' -e '^ACCESS_CHECKED=' "$SETTINGS" 2> /dev/null || true
    echo "EVAL_HOST=$found"; echo "EVAL_STATE_DIR=$EVAL_STATE_DIR"; echo "ACCESS_CHECKED=$([[ "$STATUS" == 200 ]] && echo ok || echo failed)"; } > "$SETTINGS.new"
  mv -f -- "$SETTINGS.new" "$SETTINGS"
  if [[ "$STATUS" != 200 ]]; then echo "Your credential is recognised, but access is not complete."; explain_access; exit 1; fi
  echo "Connected as $(bash "$KIT/token.sh" whoami 2> /dev/null | sed 's/^email: //; s/^name: //' | paste -sd'|' - | awk -F'|' '{print $2 " (" $1 ")"}')."
  [[ -n "$(setting UNLISTED_CONNECTORS)" ]] || connectors > /dev/null 2>&1 || true
  case "$(setting UNLISTED_CONNECTORS)" in
    real) echo "In this org, any system a test does not mention stays live during the test." ;;
    off) echo "In this org, any system a test does not mention is switched off during the test." ;;
  esac
}

overview() {
  if [[ ! -d "$EVAL_WORK" ]]; then
    echo "Work folder: none yet (it would be $EVAL_WORK)"
    echo "Next step: setup"
    return 0
  fi
  echo "Work folder: $(cd "$EVAL_WORK" && pwd)"
  echo "Data center: $EVAL_HOST"
  local access
  access=$(bash "$KIT/token.sh" state | tr '\n' ';' | sed 's/;$//; s/;/, /g')
  echo "Access: $access"
  case "$(setting UNLISTED_CONNECTORS)" in
    real) echo "Connectors with no row in a config: stay REAL in this org" ;;
    off) echo "Connectors with no row in a config: switched off in this org" ;;
    *) echo "Connectors with no row in a config: not checked yet (eval.sh connectors)" ;;
  esac
  local dir name n last result run next="" any=0
  echo "Suites:"
  for dir in "$EVAL_WORK"/*/; do
    [[ -d "$dir" ]] || continue
    name=$(basename "$dir")
    [[ "$name" == _runs ]] && continue
    any=1
    n=$(find "$dir/tasks" -maxdepth 1 \( -name '*.yaml' -o -name '*.yml' \) 2> /dev/null | wc -l | tr -d ' ')
    last=$(ls -d "$dir"runs/*-dry 2> /dev/null | sort | tail -1 || true)
    result=$([[ -n "$last" ]] && cat "$last/result" 2> /dev/null || echo "never run")
    run=$(ls -d "$dir"runs/*-run 2> /dev/null | sort | tail -1 || true)
    echo "  $name: config $([[ -f "$dir/config.yaml" ]] && echo yes || echo no), task files $n, last dry run $result, last run $([[ -n "$run" ]] && cat "$run/run_id" 2> /dev/null || echo none)$([[ -n "$run" && -f "$run/report.json" ]] && echo ", report saved" || true)"
    if [[ -z "$next" ]]; then
      if [[ ! -f "$dir/config.yaml" ]] || grep -q '<[A-Z][A-Z _-]*>' <(sed 's/#.*//' "$dir/config.yaml"); then next="environment (finish the config for $name)"
      elif [[ "$n" == 0 || ( "$n" == 1 && -f "$dir/tasks/hello.yaml" ) ]]; then next="write (test cases for $name)"
      elif [[ "$result" != passed ]]; then next="environment (get a dry run of $name to pass)"
      elif [[ -z "$run" ]]; then next="run ($name)"
      elif [[ ! -f "$run/report.json" ]]; then next="run (follow the run of $name to its end)"
      else next="report ($name)"; fi
    fi
  done
  [[ $any == 1 ]] || echo "  none yet"
  if [[ "$access" != *"token: present"* ]]; then next="setup"; fi
  echo "Next step: ${next:-environment (create the first suite)}"
}

cmd=${1:-}
[[ $# -gt 0 ]] && shift
case "$cmd" in
  overview) overview ;;
  connect) connect ;;
  init)
    mkdir -p "$EVAL_WORK"
    host=${1:-$EVAL_HOST}
    [[ "$host" == https://* ]] || die "the host must start with https://"
    { grep -v -e '^EVAL_HOST=' -e '^EVAL_STATE_DIR=' "$SETTINGS" 2> /dev/null || true
      echo "EVAL_HOST=$host"; echo "EVAL_STATE_DIR=$EVAL_STATE_DIR"; } > "$SETTINGS.new"
    mv -f -- "$SETTINGS.new" "$SETTINGS"
    echo "Work folder ready: $(cd "$EVAL_WORK" && pwd)" ;;
  check)
    api GET "$BASE/eval_runs?limit=1"
    if [[ -d "$EVAL_WORK" ]]; then
      { grep -v '^ACCESS_CHECKED=' "$SETTINGS" 2> /dev/null || true; echo "ACCESS_CHECKED=$([[ "$STATUS" == 200 ]] && echo ok || echo failed)"; } > "$SETTINGS.new"
      mv -f -- "$SETTINGS.new" "$SETTINGS"
    fi
    if [[ "$STATUS" == 200 ]]; then echo "OK: the token is accepted and the Eval API is on for your org."; else explain_access; exit 1; fi ;;
  catalog)
    curl -sS --max-time 60 "$CATALOG_URL" | jq -r --arg w "${1:-}" '.systems[] | select($w == "" or (.id | test($w; "i")) or ([.collections[].name] | join(" ") | test($w; "i"))) |
      "\(.id): \([.collections[].name] | join(", "))"' ;;
  new)
    name=${1:?give a name for the suite, such as time-off}
    [[ "$name" =~ ^[a-z0-9][a-z0-9-]*$ ]] || die "use lowercase letters, digits and dashes for the suite name"
    [[ -d "$EVAL_WORK" ]] || die "there is no work folder yet. Run: eval.sh init"
    [[ ! -e "$EVAL_WORK/$name" ]] || die "$EVAL_WORK/$name already exists"
    mkdir -p "$EVAL_WORK/$name/tasks" "$EVAL_WORK/$name/runs"
    cp "$KIT/templates/config.yaml" "$EVAL_WORK/$name/config.yaml"
    echo "Created $EVAL_WORK/$name with a config template to fill in." ;;
  connectors) connectors "$@" ;;
  dry-run) submit dry "${1:-}" "${2:-}" "${3:-}" ;;
  start) submit run "${1:-}" "${2:-}" "${3:-}" ;;
  status) status "${1:-}" "${2:-}" ;;
  warnings)
    api GET "$BASE/eval_runs/${1:?give a run id}"
    [[ "$STATUS" == 200 ]] || { explain_access; exit 1; }
    echo "Run $1: $(lifecycle)"; show_warnings ;;
  report) report "${1:?give a run id}" ;;
  calls) calls "${1:?give a run id}" ;;
  transcript) transcript "${1:?give a run id}" "${2:-}" ;;
  cancel)
    api POST "$BASE/eval_runs/${1:?give a run id}/cancel"
    case "$STATUS" in 200) echo "Canceled. Cleanup follows. $(lifecycle)" ;; 409) echo "The run had already finished." ;; *) explain_access; exit 1 ;; esac ;;
  list)
    api GET "$BASE/eval_runs?limit=10"
    [[ "$STATUS" == 200 ]] || { explain_access; exit 1; }
    jq -r '(.eval_runs // [])[] | "\(.metadata.id)  \(.lifecycle.created_at)  \(.lifecycle.status | sub("EVAL_RUN_STATUS_"; ""))  \(.metadata.title // "")"' <<< "$BODY" ;;
  -h | --help | "") sed -n '2,30p' "$0" ;;
  *) die "unknown command '$cmd' (see eval.sh --help)" ;;
esac

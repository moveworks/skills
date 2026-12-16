#!/usr/bin/env bash
# Opens the Moveworks Evals window on macOS and Linux: finds Node, starts server.mjs, prints the link.
# On Windows, use start.ps1 beside this file.
#
#   start.sh [--download] [--work DIR] [--suite NAME] [--port N] [--no-open]
#   start.sh --stop
#
# --download  allowed to fetch Node 22 from nodejs.org into ~/.moveworks/runtime/ when this computer
#             has no Node 18 or later. Only pass it after the user said yes.
#
# The last line of output starts with one of these words, and the exit code matches it:
#   0 OPEN <link>       the window is running (started now, or already running for this suite)
#   3 NEEDS_RUNTIME     no Node 18 or later here. Ask the user, then run again with --download
#   4 NO_SUITE          no suite in the work folder yet, or the one named does not exist
#   5 PORT_IN_USE       ports 4477 and 4478 (or --port and the next) are both taken
#   6 DOWNLOAD_FAILED   nodejs.org could not be reached or the download stopped
#   7 CHECKSUM_FAILED   the download did not match its published SHA-256, so it was deleted
#   8 BLOCKED           Node is here but this computer does not let it run
#   9 START_FAILED      the helper stopped while starting; the log is printed above
#  10 CHANGED           a file of the window was changed, added or removed (see MANIFEST)
#
# Never asks for a password, never uses sudo, never changes PATH or shell profiles, never runs an installer.
set -uo pipefail

NODE_VERSION=v22.24.0
RUNTIME=$HOME/.moveworks/runtime
UI_STATE=$HOME/.moveworks/ui
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
DOWNLOAD=0 OPEN_ARG="" SUITE="" ARGS=()

say() { printf '%s\n' "$*"; }
finish() { say "$2"; exit "$1"; }

while (( $# )); do
  case "$1" in
    --download) DOWNLOAD=1 ;;
    --stop)
      pid=$(sed -n 's/.*"pid": *\([0-9]*\).*/\1/p' "$UI_STATE/session.json" 2> /dev/null)
      [[ -n "$pid" ]] && kill "$pid" 2> /dev/null && finish 0 "STOPPED"
      finish 0 "STOPPED (nothing was running)" ;;
    --no-open) OPEN_ARG=--no-open; ARGS+=("$1") ;;
    --suite) SUITE=${2:-}; ARGS+=("$1" "${2:-}"); shift ;;
    --work | --port) ARGS+=("$1" "${2:-}"); shift ;;
    -h | --help) sed -n '2,24p' "$0"; exit 0 ;;
    *) finish 2 "error: unknown option $1 (see start.sh --help)" ;;
  esac
  shift
done

# --- find Node: on PATH, then one we downloaded before
node_ok() { "$1" -e 'process.exit(+process.versions.node.split(".")[0] >= 18 ? 0 : 1)' > /dev/null 2>&1; }
case "$(uname -s)" in Darwin) os=darwin ;; Linux) os=linux ;; *) os="" ;; esac
case "$(uname -m)" in arm64 | aarch64) arch=arm64 ;; x86_64 | amd64) arch=x64 ;; *) arch="" ;; esac
LOCAL_NODE=$RUNTIME/node-$NODE_VERSION-$os-$arch/bin/node

NODE=""
if command -v node > /dev/null && node_ok node; then NODE=$(command -v node)
elif [[ -x "$LOCAL_NODE" ]]; then
  node_ok "$LOCAL_NODE" || finish 8 "BLOCKED: Node is in $RUNTIME but this computer does not let it run."
  NODE=$LOCAL_NODE
fi

# --- download it, only with the user's yes
if [[ -z "$NODE" ]]; then
  (( DOWNLOAD )) || finish 3 "NEEDS_RUNTIME: this computer has no Node 18 or later."
  [[ -n "$os" && -n "$arch" ]] || finish 6 "DOWNLOAD_FAILED: there is no Node download for $(uname -s) $(uname -m)."
  # SHA-256 values from https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt
  case "$os-$arch" in
    darwin-arm64) sum=3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b ;;
    darwin-x64) sum=c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741 ;;
    linux-arm64) sum=c43161714546e5d65752727747aa2cec49248b03429bc26d406a8c1b097cee85 ;;
    linux-x64) sum=041b90ba23e6cdf953295aa9eb437e4eba1e161eb492d52b63c1860ae428a463 ;;
  esac
  name=node-$NODE_VERSION-$os-$arch
  mkdir -p "$RUNTIME" || finish 6 "DOWNLOAD_FAILED: could not create $RUNTIME."
  tmp=$RUNTIME/$name.tar.gz.part
  say "Downloading Node $NODE_VERSION for $os-$arch (about 30 MB) into $RUNTIME"
  if ! curl -fsSL --connect-timeout 15 --max-time 600 -o "$tmp" "https://nodejs.org/dist/$NODE_VERSION/$name.tar.gz"; then
    rm -f "$tmp"; finish 6 "DOWNLOAD_FAILED: could not download from nodejs.org."
  fi
  got=$( (command -v sha256sum > /dev/null && sha256sum "$tmp" || shasum -a 256 "$tmp") 2> /dev/null | cut -d' ' -f1)
  [[ "$got" == "$sum" ]] || { rm -f "$tmp"; finish 7 "CHECKSUM_FAILED: the download did not match its published checksum, so it was deleted."; }
  tar -xzf "$tmp" -C "$RUNTIME" || { rm -f "$tmp"; finish 6 "DOWNLOAD_FAILED: the download could not be unpacked."; }
  rm -f "$tmp"
  node_ok "$LOCAL_NODE" || finish 8 "BLOCKED: Node downloaded, but this computer does not let it run."
  NODE=$LOCAL_NODE
fi

# --- already running? Reuse it for the same suite; replace it for another one.
health() { curl -fsS --max-time 3 -H "Host: 127.0.0.1:$1" "http://127.0.0.1:$1/health" 2> /dev/null; }
if [[ -f "$UI_STATE/session.json" ]]; then
  url=$(sed -n 's/.*"url": *"\([^"]*\)".*/\1/p' "$UI_STATE/session.json")
  port=$(sed -n 's/.*"port": *\([0-9]*\).*/\1/p' "$UI_STATE/session.json")
  pid=$(sed -n 's/.*"pid": *\([0-9]*\).*/\1/p' "$UI_STATE/session.json")
  running=$(health "$port")
  if [[ -n "$running" ]]; then
    if [[ -z "$SUITE" || "$running" == *"/$SUITE\""* ]]; then
      [[ -n "$OPEN_ARG" ]] || "$NODE" -e 'const {spawn}=require("child_process");const u=process.argv[1];const [c,a]=process.platform==="darwin"?["open",[u]]:["xdg-open",[u]];spawn(c,a,{detached:true,stdio:"ignore"}).on("error",()=>{}).unref()' "$url"
      finish 0 "OPEN $url"
    fi
    kill "$pid" 2> /dev/null; sleep 1
  fi
fi

# --- start the helper in the background, and wait for its link
mkdir -p "$UI_STATE"
log=$UI_STATE/server.log
nohup "$NODE" "$HERE/server.mjs" ${ARGS[@]+"${ARGS[@]}"} > "$log" 2>&1 < /dev/null &
pid=$!
disown "$pid" 2> /dev/null || true
for _ in $(seq 1 60); do
  if line=$(grep -m1 '^OPEN ' "$log" 2> /dev/null); then finish 0 "$line"; fi
  if ! kill -0 "$pid" 2> /dev/null; then
    # The helper is no longer our child, so its exit code is gone: its last words say why.
    if line=$(grep -m1 '^NO_SUITE' "$log"); then finish 4 "$line"; fi
    if line=$(grep -m1 '^PORT_IN_USE' "$log"); then finish 5 "$line"; fi
    if line=$(grep -m1 '^CHANGED' "$log"); then finish 10 "$line"; fi
    tail -5 "$log"
    finish 9 "START_FAILED: the helper stopped while starting. Log: $log"
  fi
  sleep 0.25
done
tail -5 "$log"
finish 9 "START_FAILED: the helper did not answer within 15 seconds. Log: $log"

#!/bin/sh
set -eu
if [ "$#" -lt 1 ]; then
  echo 'Close the game, then run: sh install.sh /path/to/kinkydungeon [--uninstall]' >&2
  exit 1
fi
kt_game=$1
shift
kt_script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ELECTRON_RUN_AS_NODE=1 "$kt_game" "$kt_script_dir/install.cjs" "$kt_game" "$@"

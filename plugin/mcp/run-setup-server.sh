#!/bin/sh
set -eu

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

find_node() {
  if command -v node >/dev/null 2>&1; then
    command -v node
    return 0
  fi

  for candidate in \
    /opt/homebrew/bin/node \
    /usr/local/bin/node \
    "$HOME/.volta/bin/node" \
    "$HOME/.fnm/current/bin/node" \
    "$HOME/.asdf/shims/node" \
    "$HOME/.local/share/mise/shims/node"
  do
    if [ -x "$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done

  if [ -d "$HOME/.nvm/versions/node" ]; then
    nvm_node=""
    for dir in $(ls -1d "$HOME/.nvm/versions/node"/* 2>/dev/null | sort -t. -k1,1n -k2,2n -k3,3n 2>/dev/null || ls -1d "$HOME/.nvm/versions/node"/* 2>/dev/null); do
      if [ -x "$dir/bin/node" ]; then
        nvm_node="$dir/bin/node"
      fi
    done
    if [ -n "$nvm_node" ]; then
      printf '%s\n' "$nvm_node"
      return 0
    fi
  fi

  return 1
}

NODE_BIN="$(find_node || true)"
if [ -z "$NODE_BIN" ]; then
  echo "fullstack-mvp-kit setup-wizard: could not locate Node.js (>= 22) in PATH or standard install locations." >&2
  exit 127
fi

exec "$NODE_BIN" "$SCRIPT_DIR/setup-server.mjs" "$@"

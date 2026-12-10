#!/bin/sh
# Reach a private TCP tunnel (SSH, database) on @@DOMAIN@@ from this machine.
# Usage: curl -fsSL @@ORIGIN@@/admin/connect.sh | sh -s -- <TOKEN> <TUNNEL_ID> <LOCAL_PORT>
# Then connect to 127.0.0.1:<LOCAL_PORT>, for example: ssh -p 2222 user@127.0.0.1
set -eu
FRPV="@@FRPV@@"; ORIGIN="@@ORIGIN@@"
TOKEN="${1:-}"; TID="${2:-}"; LPORT="${3:-}"
[ -n "$TOKEN" ] && [ -n "$TID" ] && [ -n "$LPORT" ] || { echo "Usage: ... | sh -s -- <TOKEN> <TUNNEL_ID> <LOCAL_PORT>"; exit 1; }
case "$LPORT" in *[!0-9]*) echo "Local port must be a number (1024-65535)"; exit 1;; esac
case "$TID" in t[a-f0-9][a-f0-9][a-f0-9][a-f0-9][a-f0-9][a-f0-9][a-f0-9][a-f0-9]) ;; *) echo "Bad tunnel id"; exit 1;; esac
OS=$(uname -s); ARCH=$(uname -m)
case "$ARCH" in x86_64|amd64) A=amd64;; aarch64|arm64) A=arm64;; *) echo "Unsupported CPU: $ARCH"; exit 1;; esac
case "$OS" in Linux) P=linux;; Darwin) P=darwin;; *) echo "Unsupported OS: $OS"; exit 1;; esac
if [ "$(id -u)" = 0 ]; then BIN=/usr/local/bin; CFG=/etc/frp; else BIN="$HOME/.local/bin"; CFG="$HOME/.config/frp"; fi
mkdir -p "$BIN" "$CFG"; chmod 700 "$CFG"
CONF="$CFG/visit-$TID.toml"
if [ ! -x "$BIN/frpc" ]; then
  T=$(mktemp -d); F="frp_${FRPV}_${P}_${A}"
  curl -fsSL "https://github.com/fatedier/frp/releases/download/v${FRPV}/${F}.tar.gz" -o "$T/f.tgz"
  tar -xzf "$T/f.tgz" -C "$T"; install -m 755 "$T/$F/frpc" "$BIN/frpc"; rm -rf "$T"
fi
umask 077
curl -fsS -H "Authorization: Bearer $TOKEN" "$ORIGIN/admin/client/visit?tunnel=$TID&port=$LPORT" -o "$CONF.new" || { echo "Could not fetch the config. Check the token and tunnel id."; exit 1; }
mv "$CONF.new" "$CONF"; "$BIN/frpc" verify -c "$CONF" >/dev/null
echo "Config saved to $CONF"
echo "Start it (keep running):  $BIN/frpc -c $CONF"
echo "Then connect to 127.0.0.1:$LPORT"

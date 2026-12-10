#!/bin/sh
# Tunnel installer for @@DOMAIN@@
# Usage: curl -fsSL @@ORIGIN@@/admin/install.sh | sh -s -- <TOKEN> <LOCAL_PORT> [name] [tcp]
# Run again with another port to add more apps. Token is remembered after the first run.
set -eu
FRPV="@@FRPV@@"; ORIGIN="@@ORIGIN@@"
TOKEN="${1:-}"; PORT="${2:-}"; NAME="${3:-}"; MODE="${4:-http}"  # MODE: http (website) or tcp (private SSH/database)
# allow: sh -s -- <PORT> (token remembered)
case "$TOKEN" in ''|*[!0-9]*) ;; *) if [ -z "$PORT" ]; then PORT="$TOKEN"; TOKEN=""; fi ;; esac
[ -n "$PORT" ] || { echo "Usage: ... | sh -s -- <TOKEN> <LOCAL_PORT> [name]"; exit 1; }
case "$PORT" in *[!0-9]*) echo "Port must be a number"; exit 1;; esac

OS=$(uname -s); ARCH=$(uname -m)
case "$ARCH" in x86_64|amd64) A=amd64;; aarch64|arm64) A=arm64;; *) echo "Unsupported CPU: $ARCH"; exit 1;; esac
case "$OS" in Linux) P=linux;; Darwin) P=darwin;; *) echo "Unsupported OS: $OS (Windows: use install.ps1)"; exit 1;; esac

if [ "$(id -u)" = 0 ]; then BIN=/usr/local/bin; CFG=/etc/frp; SUDO=""; else BIN="$HOME/.local/bin"; CFG="$HOME/.config/frp"; SUDO=""; fi
mkdir -p "$BIN" "$CFG"; chmod 700 "$CFG"
CONF="$CFG/frpc.toml"

if [ -z "$TOKEN" ] && [ -f "$CONF" ]; then TOKEN=$(sed -n 's/^metadatas.token *= *"\(.*\)"/\1/p' "$CONF"); fi
[ -n "$TOKEN" ] || { echo "Token needed the first time. Copy the command from the panel."; exit 1; }

if [ ! -x "$BIN/frpc" ]; then
  echo "Downloading client..."
  T=$(mktemp -d); F="frp_${FRPV}_${P}_${A}"
  curl -fsSL "https://github.com/fatedier/frp/releases/download/v${FRPV}/${F}.tar.gz" -o "$T/f.tgz"
  tar -xzf "$T/f.tgz" -C "$T"; install -m 755 "$T/$F/frpc" "$BIN/frpc"; rm -rf "$T"
fi

echo "Registering port $PORT..."
NJ=""; [ -n "$NAME" ] && NJ=",\"name\":\"$(printf %s "$NAME" | tr -cd 'A-Za-z0-9 ._-')\""
EP=expose; [ "$MODE" = tcp ] && EP=expose-tcp
RESP=$(curl -fsS -X POST "$ORIGIN/admin/client/$EP" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "{\"port\":$PORT$NJ}") || { echo "Registration failed. Check the token."; exit 1; }
URL=$(printf %s "$RESP" | sed -n 's/.*"url":"\([^"]*\)".*/\1/p')
TID=$(printf %s "$RESP" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')

umask 077
curl -fsS -H "Authorization: Bearer $TOKEN" "$ORIGIN/admin/client/config" -o "$CONF.new" && mv "$CONF.new" "$CONF"
"$BIN/frpc" verify -c "$CONF" >/dev/null

if [ "$P" = darwin ]; then
  PL="$HOME/Library/LaunchAgents/dev.tunnel.frpc.plist"; mkdir -p "$HOME/Library/LaunchAgents"
  cat > "$PL" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>Label</key><string>dev.tunnel.frpc</string>
<key>ProgramArguments</key><array><string>$BIN/frpc</string><string>-c</string><string>$CONF</string></array>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardErrorPath</key><string>/tmp/frpc.log</string><key>StandardOutPath</key><string>/tmp/frpc.log</string></dict></plist>
PLIST
  launchctl bootout "gui/$(id -u)/dev.tunnel.frpc" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$PL"
elif [ "$(id -u)" = 0 ]; then
  cat > /etc/systemd/system/frpc.service <<UNIT
[Unit]
Description=Tunnel client (@@DOMAIN@@)
After=network-online.target
Wants=network-online.target
[Service]
ExecStart=$BIN/frpc -c $CONF
Restart=always
RestartSec=5
[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload; systemctl enable frpc >/dev/null 2>&1; systemctl restart frpc
else
  U="$HOME/.config/systemd/user"; mkdir -p "$U"
  cat > "$U/frpc.service" <<UNIT
[Unit]
Description=Tunnel client (@@DOMAIN@@)
After=network-online.target
[Service]
ExecStart=$BIN/frpc -c $CONF
Restart=always
RestartSec=5
[Install]
WantedBy=default.target
UNIT
  systemctl --user daemon-reload; systemctl --user enable frpc >/dev/null 2>&1; systemctl --user restart frpc
  loginctl enable-linger "$(id -un)" 2>/dev/null || echo "Note: run 'sudo loginctl enable-linger $(id -un)' so it starts at boot."
fi
echo ""
if [ "$MODE" = tcp ]; then echo "Done. Port $PORT is shared as private tunnel $TID. Connect from another machine with:"; echo "  curl -fsSL $ORIGIN/admin/connect.sh | sh -s -- <DEVICE_TOKEN> $TID <LOCAL_PORT>"; else echo "Done. Port $PORT is live at: $URL"; fi
echo "It runs in the background and restarts on boot."

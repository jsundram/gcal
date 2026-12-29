#!/bin/bash
# Run on the Mac mini from the repository root.
set -euo pipefail
umask 077

label=com.jsundram.gcal
support="$HOME/Library/Application Support/gcal"
agent="$HOME/Library/LaunchAgents/$label.plist"
domain="gui/$(id -u)"
node_bin="$(command -v node || true)"
node_bin="${node_bin:-/opt/homebrew/bin/node}"
tailscale_bin="$(command -v tailscale || true)"
tailscale_bin="${tailscale_bin:-/usr/local/bin/tailscale}"
[[ -x "$node_bin" && -x "$tailscale_bin" ]]
launchctl print "$domain" >/dev/null

# Confirm this port is either unused by Serve or already routes to gcal.
serve_info="$("$tailscale_bin" serve status)"
existing="$(printf '%s\n' "$serve_info" | awk '/:9443 / { match_port=1; next } match_port && /^https:\/\// { exit } match_port && NF { print }')"
if [[ -n "$existing" && "$existing" != *"proxy http://127.0.0.1:8795"* ]]; then
  printf '%s\n' 'Tailscale port 9443 already has a different route.' >&2
  exit 1
fi
if [[ -z "$existing" ]] && lsof -nP -iTCP:8795 -sTCP:LISTEN >/dev/null 2>&1 && ! launchctl print "$domain/$label" >/dev/null 2>&1; then
  printf '%s\n' 'Loopback port 8795 already has another listener.' >&2
  exit 1
fi

install -d -m 700 "$support" "$support/server"
install -d "$HOME/Library/LaunchAgents"
install -m 600 package.json calendar-model.js "$support"
install -m 600 server/{server,google}.js "$support/server"
if [[ ! -e "$support/gcal.env" ]]; then
  install -m 600 deploy/gcal.env.example "$support/gcal.env"
fi

cat > "$agent.tmp" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array>
    <string>$node_bin</string>
    <string>--env-file=$support/gcal.env</string>
    <string>$support/server/server.js</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$support/stdout.log</string>
  <key>StandardErrorPath</key><string>$support/stderr.log</string>
</dict></plist>
PLIST
plutil -lint "$agent.tmp"
mv "$agent.tmp" "$agent"
if launchctl print "$domain/$label" >/dev/null 2>&1; then
  launchctl bootout "$domain/$label"
  for _ in {1..30}; do
    if ! launchctl print "$domain/$label" >/dev/null 2>&1; then break; fi
    sleep 0.2
  done
fi
launchctl bootstrap "$domain" "$agent"
curl --retry 5 --retry-connrefused --fail --silent --show-error http://127.0.0.1:8795/health
printf '\n'
if [[ -z "$existing" ]]; then
  "$tailscale_bin" serve --bg --https=9443 http://127.0.0.1:8795
fi
"$tailscale_bin" serve status

#!/usr/bin/env bash
# Server side of scripts/testRig/rig.mjs; runs as root, arrives on stdin.
# Touches only its own user, directories, unit and one `tailscale serve` TCP port.
set -euo pipefail

NAME=turenkifight
PORT=8787
# The overrides are for the tests; ssh does not forward them.
ROOT=${TF_RIG_ROOT:-/opt/$NAME}
ETC=${TF_RIG_ETC:-/etc/$NAME}
UNIT=${TF_RIG_UNIT:-/etc/systemd/system/$NAME.service}
UPLOAD=${TF_RIG_UPLOAD:-/root/.cache/$NAME-release.tar.gz}

mask() {
  sed -E 's/[A-Za-z0-9.-]+\.ts\.net/<tailnet-name>/g; s/100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.[0-9]+\.[0-9]+/<tailnet-ip>/g; s/fd7a:[0-9a-f:]+/<tailnet-ip6>/g'
}

# Empty when the port is free in `tailscale serve`, else what it forwards to ("other" if not a TCP forward).
serve_target() {
  tailscale serve status --json | node -e '
    const config = JSON.parse(require("fs").readFileSync(0, "utf8") || "{}");
    const entry = (config.TCP || {})[process.argv[1]];
    if (entry) console.log(entry.TCPForward || "other");
  ' "$PORT"
}

new_code() {
  local code=""
  while [ ${#code} -lt 5 ]; do
    code+=$(head -c 64 /dev/urandom | tr -dc 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' || true)
  done
  install -d -m 700 "$ETC"
  (umask 077 && printf 'TF_ROOM_CODE=%s\n' "${code:0:5}" > "$ETC/room.env")
}

write_unit() {
  cat > "$UNIT" <<UNITFILE
[Unit]
Description=TurenkiFight test rig (loopback; reached through tailscale serve)
After=network.target
StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
User=$NAME
WorkingDirectory=$ROOT/current
EnvironmentFile=$ETC/room.env
ExecStart=$(command -v node) --max-old-space-size=200 server/lan/serveLan.mjs --host=127.0.0.1 --port=$PORT
Restart=always
RestartSec=5

MemoryMax=350M
MemorySwapMax=64M
CPUQuota=100%
Nice=10
OOMScoreAdjust=500
TasksMax=64

# The ready line on stdout repeats the room code; the readable log is on stderr.
StandardOutput=null
StandardError=journal
LogRateLimitIntervalSec=30
LogRateLimitBurst=200

IPAddressDeny=any
IPAddressAllow=localhost
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
NoNewPrivileges=yes
CapabilityBoundingSet=
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectProc=invisible
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
RestrictNamespaces=yes

[Install]
WantedBy=multi-user.target
UNITFILE
}

healthy() {
  for _ in $(seq 1 20); do
    curl -fsS --max-time 2 "http://127.0.0.1:$PORT/online.html" 2>/dev/null | grep -q turenkifight-match-host && return 0
    sleep 0.5
  done
  return 1
}

deploy() {
  local sha=$1
  [[ $sha =~ ^[0-9a-f]{40}$ ]] || { echo 'bad commit id' >&2; exit 2; }
  command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] ||
    { echo 'Node.js 22 or newer is required' >&2; exit 1; }

  local forward
  forward=$(serve_target)
  if [ -n "$forward" ] && [ "$forward" != "127.0.0.1:$PORT" ]; then
    echo "tailscale serve already uses port $PORT for something else; nothing changed" >&2
    exit 1
  fi
  # tailscaled listens on this port on the tailnet addresses while the forward exists; that is not a clash.
  local taken
  taken=$(ss -ltnH "sport = :$PORT" | awk '$4 ~ /^(127\.0\.0\.1|0\.0\.0\.0|\*|\[::\]):/')
  if ! systemctl is-active --quiet "$NAME" && [ -n "$taken" ]; then
    echo "port $PORT is already in use; nothing changed" >&2
    exit 1
  fi

  id "$NAME" >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin "$NAME"
  install -d -m 755 "$ROOT" "$ROOT/releases"
  local release=$ROOT/releases/$sha previous
  previous=$(readlink -e "$ROOT/current" || true)
  if [ "$release" != "$previous" ]; then
    rm -rf "$release"
    install -d -m 755 "$release"
    tar -xzf "$UPLOAD" -C "$release" --no-same-owner --no-same-permissions
    chmod -R u=rwX,go=rX "$release"
  fi
  rm -f "$UPLOAD"
  grep -qs '^TF_ROOM_CODE=.' "$ETC/room.env" || new_code
  ln -sfn "$release" "$ROOT/current"
  write_unit
  systemctl daemon-reload
  systemctl enable --quiet "$NAME"
  systemctl reset-failed "$NAME" 2>/dev/null || true
  systemctl restart "$NAME"
  if ! healthy; then
    echo 'the new release did not answer' >&2
    if [ -n "$previous" ] && [ "$previous" != "$release" ]; then
      ln -sfn "$previous" "$ROOT/current"
      systemctl restart "$NAME"
      echo 'went back to the previous release' >&2
    fi
    exit 1
  fi
  # Keep the running release and the one before it. Redeploying the running one changes neither.
  local old
  if [ "$release" != "$previous" ]; then
    for old in "$ROOT"/releases/*; do
      [ "$old" = "$release" ] || [ "$old" = "$previous" ] || rm -rf "$old"
    done
  fi
  [ -n "$forward" ] || tailscale serve --bg --tcp "$PORT" "tcp://127.0.0.1:$PORT" >/dev/null
  echo "deployed $sha"
}

status() {
  echo "release: $(cat "$ROOT/current/VERSION" 2>/dev/null || echo none)"
  systemctl show "$NAME" -p ActiveState -p UnitFileState -p MainPID -p NRestarts -p MemoryCurrent -p MemoryPeak -p CPUUsageNSec
  echo "listening:"; ss -ltnH "sport = :$PORT" | awk '{print "  " $4}' | mask
  echo "tailscale serve on port $PORT: $(serve_target | mask)"
  echo "funnel:"; tailscale funnel status 2>&1 | head -n 3 | mask
  # Never the room code.
  echo "recent log:"; journalctl -u "$NAME" -n 15 --no-pager -o cat | sed -E 's/(Room code: ).*/\1<hidden>/' | mask
}

uninstall() {
  # Assigned first: if the forward cannot be read, stop before removing anything.
  local forward
  forward=$(serve_target)
  if [ "$forward" = "127.0.0.1:$PORT" ]; then tailscale serve --tcp="$PORT" off >/dev/null; fi
  systemctl disable --now "$NAME" 2>/dev/null || true
  rm -f "$UNIT" "$UPLOAD"
  systemctl daemon-reload
  systemctl reset-failed "$NAME" 2>/dev/null || true
  rm -rf "$ROOT" "$ETC"
  if id "$NAME" >/dev/null 2>&1; then userdel "$NAME"; fi
  echo 'removed (journal entries stay until journald rotates them)'
}

case "${1:-}" in
  deploy) deploy "${2:-}" ;;
  status) status ;;
  code) sed -n 's/^TF_ROOM_CODE=//p' "$ETC/room.env" ;;
  new-code) new_code; systemctl restart "$NAME"; echo 'new code set; read it with: code' ;;
  uninstall) uninstall ;;
  *) echo 'unknown command' >&2; exit 2 ;;
esac

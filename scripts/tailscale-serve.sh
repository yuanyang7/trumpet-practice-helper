#!/bin/bash
# Publish the app over HTTPS to your own Tailscale devices (not the public internet).
# It gets its own https port so it doesn't take over one another tool uses.
#
#   scripts/tailscale-serve.sh        # start (runs in the background, survives reboots)
#   scripts/tailscale-serve.sh off    # stop
set -e
PORT="${TRUMPET_PORT:-5001}"
HTTPS_PORT="${TRUMPET_HTTPS_PORT:-5443}"
TS="$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale)"
if [ "$1" = "off" ]; then
  "$TS" serve --https="${HTTPS_PORT}" off
  echo "Stopped serving the trumpet app on the tailnet."
  exit 0
fi
"$TS" serve --bg --https="${HTTPS_PORT}" "http://127.0.0.1:${PORT}"

#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
set -eu
uuid=tailscale-gnome@diskmth.fr
driver=shell-test@diskmth.fr
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Keep the entire fixture, including the settings backend, off the user's
# session bus. Only the test driver is enabled at session startup.
export HOME="$tmp" XDG_RUNTIME_DIR="$tmp/run" XDG_CONFIG_HOME="$tmp/config"
export XDG_DATA_HOME="$tmp/data" XDG_CACHE_HOME="$tmp/cache"
export GSETTINGS_BACKEND=keyfile LIBGL_ALWAYS_SOFTWARE=1 LC_ALL=C.UTF-8 LANGUAGE=C
unset DISPLAY WAYLAND_DISPLAY G_RESOURCE_OVERLAYS
extensions="$XDG_DATA_HOME/gnome-shell/extensions"
mkdir -p "$tmp/files" "$extensions/$driver" "$XDG_RUNTIME_DIR" "$tmp/bin"
touch "$tmp/files/"{0..99}
unzip -q "$uuid.shell-extension.zip" -d "$extensions/$uuid"
glib-compile-schemas --strict "$extensions/$uuid/schemas"
cp tests/shell/extension.js "$extensions/$driver/"
cp "$extensions/$uuid/metadata.json" "$extensions/$driver/"
sed -i "s/$uuid/$driver/" "$extensions/$driver/metadata.json"
cat > "$tmp/bin/tailscale" <<'STUB'
#!/bin/sh
case "$*" in
    "status --json") echo '{"BackendState":"Running","Self":{"ID":"self","TailscaleIPs":["100.64.0.1"]}}' ;;
    "debug prefs") echo '{"WantRunning":true}' ;;
    "switch --list"|"funnel status --json") echo '{}' ;;
    *) echo "Unexpected command: $*" >> "$HOME/unexpected"; exit 1 ;;
esac
STUB
chmod +x "$tmp/bin/tailscale"
export PATH="$tmp/bin:$PATH"
gsettings set org.gnome.shell enabled-extensions "['$driver']"
gsettings set org.gnome.desktop.interface enable-animations false
if ! timeout -k 5 60 dbus-run-session -- bash -c '
    export DBUS_SYSTEM_BUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS"
    exec gnome-shell --no-x11 --headless --virtual-monitor 1440x900
' > "$tmp/log" 2>&1 || ! grep -q '^PASS shell suite' "$tmp/log" ||
    grep -Eq 'JS ERROR|Gjs-CRITICAL|^FAIL ' "$tmp/log" || test -f "$tmp/unexpected"; then
    cat "$tmp/log"
    if test -f "$tmp/unexpected"; then cat "$tmp/unexpected"; fi
    exit 1
fi
grep '^PASS ' "$tmp/log"

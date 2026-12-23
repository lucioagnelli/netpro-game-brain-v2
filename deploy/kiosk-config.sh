#!/bin/bash
# Genera la configurazione di Wayfire per il touchscreen in ~/.config/npgb-kiosk/wayfire.ini.
# Eseguito a ogni avvio di npgb-kiosk.service, così le modifiche a deploy/kiosk.env valgono al riavvio.
# Wayfire è avviato SOLO con il plugin autostart: niente desktop, barre, menu, scorciatoie o decorazioni.
set -eu
DIR="$(cd "$(dirname "$0")" && pwd)"
[ -f "$DIR/kiosk.env" ] && . "$DIR/kiosk.env"
OUT="${KIOSK_OUTPUT:-auto}"
# "auto": la prima uscita HDMI con un monitor collegato (HDMI-A-1 se non se ne trova nessuna).
if [ "$OUT" = "auto" ]; then
  OUT=""
  for f in /sys/class/drm/card*-HDMI-A-*/status; do
    [ -f "$f" ] && [ "$(cat "$f")" = "connected" ] && { OUT="$(basename "$(dirname "$f")" | sed 's/^card[0-9]*-//')"; break; }
  done
  OUT="${OUT:-HDMI-A-1}"
fi
TRANSFORM="${KIOSK_TRANSFORM:-normal}"
MODE="${KIOSK_MODE:-1920x1080@60000}"
CONF="$HOME/.config/npgb-kiosk"
mkdir -p "$CONF"

{
  cat <<INI
# Generato da deploy/kiosk-config.sh: non modificare, usare deploy/kiosk.env
[core]
plugins = autostart
xwayland = false
close_top_view = none
vwidth = 1
vheight = 1
preferred_decoration_mode = server

[autostart]
autostart_wf_shell = false
background =
panel =
dock =
browser = $DIR/kiosk-browser.sh

[output:$OUT]
mode = $MODE
position = 0,0
transform = $TRANSFORM
INI
  # Stessa rotazione sulle altre uscite HDMI: vale anche se il monitor viene spostato di porta.
  for o in HDMI-A-1 HDMI-A-2; do
    [ "$o" = "$OUT" ] && continue
    printf '\n[output:%s]\nmode = %s\nposition = 0,0\ntransform = %s\n' "$o" "$MODE" "$TRANSFORM"
  done
  cat <<INI

[input]
xkb_layout = it
INI
  # Abbinamento touchscreen -> monitor (il tocco segue la rotazione): i touch collegati ora
  # (dispositivi con coordinate assolute) e quelli già noti al desktop dell'utente.
  {
    awk '/^N: Name=/ { sub(/^N: Name="/, ""); sub(/"$/, ""); name = $0 } /^B: ABS=/ { print name }' /proc/bus/input/devices 2>/dev/null
    [ -f "$HOME/.config/wayfire.ini" ] && sed -n 's/^\[input-device:\(.*\)\]$/\1/p' "$HOME/.config/wayfire.ini"
  } | sort -u | while IFS= read -r dev; do
    [ -n "$dev" ] && printf '\n[input-device:%s]\noutput = %s\n' "$dev" "$OUT"
  done
} > "$CONF/wayfire.ini"

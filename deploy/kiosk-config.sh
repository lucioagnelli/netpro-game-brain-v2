#!/bin/bash
# Genera la configurazione di Wayfire per il touchscreen in ~/.config/npgb-kiosk/wayfire.ini.
# Eseguito a ogni avvio di npgb-kiosk.service, così le modifiche a deploy/kiosk.env valgono al riavvio.
# Wayfire è avviato SOLO con il plugin autostart: niente desktop, barre, menu, scorciatoie o decorazioni.
set -eu
DIR="$(cd "$(dirname "$0")" && pwd)"
[ -f "$DIR/kiosk.env" ] && . "$DIR/kiosk.env"
OUT="${KIOSK_OUTPUT:-HDMI-A-1}"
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

[input]
xkb_layout = it
INI
  # Abbinamento touchscreen -> monitor: le sezioni [input-device:...] del desktop dell'utente,
  # con l'uscita sostituita da quella del touchscreen.
  if [ -f "$HOME/.config/wayfire.ini" ]; then
    awk -v out="$OUT" '
      /^\[/ { inblk = ($0 ~ /^\[input-device:/) }
      inblk && /^output *=/ { print "output = " out; next }
      inblk { print }
    ' "$HOME/.config/wayfire.ini"
  fi
} > "$CONF/wayfire.ini"

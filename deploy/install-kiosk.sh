#!/bin/bash
# Configura il Raspberry per avviare NetworkPro Game Brain all'accensione:
#  - servizio npgb (server, gestionale, comunicazione con la macchina)
#  - servizio npgb-kiosk (touchscreen: Wayfire in configurazione kiosk + Chromium a schermo intero)
# Disattiva il desktop (lightdm) e il vecchio avvio automatico di NPGB/mainstart.py.
# Per tornare al desktop: deploy/restore-desktop.sh
set -euo pipefail

APPDIR="$(cd "$(dirname "$0")/.." && pwd)"
USER_NAME="${SUDO_USER:-$USER}"
USER_HOME="$(getent passwd "$USER_NAME" | cut -d: -f6)"
NODE="$(command -v node || echo "$USER_HOME/.local/bin/node")"
[ -x "$NODE" ] || { echo "Node.js non trovato"; exit 1; }
[ -f "$APPDIR/web/dist/kiosk.html" ] || { echo "Frontend non compilato: eseguire prima 'npm run build'"; exit 1; }

for bin in wayfire chromium-browser curl; do command -v "$bin" >/dev/null || { echo "Manca $bin"; exit 1; }; done

echo "== Servizi systemd"
for unit in npgb.service npgb-kiosk.service; do
  sed -e "s|@USER@|$USER_NAME|g" -e "s|@APPDIR@|$APPDIR|g" -e "s|@NODE@|$NODE|g" "$APPDIR/deploy/$unit" | sudo tee "/etc/systemd/system/$unit" >/dev/null
done
chmod +x "$APPDIR/deploy/kiosk-browser.sh" "$APPDIR/deploy/kiosk-config.sh"
sudo systemctl daemon-reload
sudo systemctl enable npgb.service npgb-kiosk.service

echo "== Desktop disattivato (lightdm)"
sudo systemctl disable lightdm.service 2>/dev/null || true
sudo systemctl set-default graphical.target

echo "== Vecchio avvio automatico NPGB/mainstart.py (usava la stessa porta seriale)"
OLD="$USER_HOME/.config/autostart/npgb.desktop"
if [ -f "$OLD" ]; then mv "$OLD" "$OLD.disabled" && echo "spostato in $OLD.disabled"; else echo "non presente"; fi

echo
echo "Fatto. Al prossimo riavvio partono il server e il touchscreen."
echo "Gestionale: http://$(hostname -I | awk '{print $1}'):$(grep -E '^PORT=' "$APPDIR/.env" 2>/dev/null | cut -d= -f2 || echo 8080)"
echo "Rotazione e indirizzo del touchscreen: $APPDIR/deploy/kiosk.env"

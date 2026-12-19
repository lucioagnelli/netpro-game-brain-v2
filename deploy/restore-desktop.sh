#!/bin/bash
# Torna al desktop di Raspberry Pi: disattiva il touchscreen in modalità kiosk e riattiva lightdm.
# Il servizio npgb (server e gestionale) resta attivo.
set -euo pipefail
sudo systemctl disable --now npgb-kiosk.service || true
sudo systemctl enable lightdm.service
echo "Desktop riattivato: riavviare il Raspberry (sudo reboot)."
echo "Per riattivare il touchscreen: deploy/install-kiosk.sh"

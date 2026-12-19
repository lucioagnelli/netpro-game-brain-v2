#!/bin/bash
# Avviato da Wayfire (autostart): attende il server e tiene aperto Chromium in modalità kiosk.
# Se Chromium si chiude per qualsiasi motivo, viene riaperto dopo 2 secondi.

DIR="$(cd "$(dirname "$0")" && pwd)"
[ -f "$DIR/kiosk.env" ] && . "$DIR/kiosk.env"
KIOSK_URL="${KIOSK_URL:-http://127.0.0.1:8080/kiosk}"
HEALTH="${KIOSK_URL%%/kiosk*}/api/health"
PROFILE="$HOME/.config/npgb-kiosk/chromium"
mkdir -p "$PROFILE"

while true; do
  # Attende il server (max 2 minuti): così non compare la pagina di errore del browser.
  for _ in $(seq 1 120); do
    curl -fsS -o /dev/null --max-time 2 "$HEALTH" && break
    sleep 1
  done
  # Dopo uno spegnimento improvviso Chromium chiederebbe di ripristinare le pagine: si segna l'uscita come regolare.
  sed -i 's/"exited_cleanly":false/"exited_cleanly":true/; s/"exit_type":"Crashed"/"exit_type":"Normal"/' "$PROFILE/Default/Preferences" 2>/dev/null

  chromium-browser \
    --ozone-platform=wayland \
    --kiosk "$KIOSK_URL" \
    --user-data-dir="$PROFILE" \
    --no-first-run \
    --noerrdialogs \
    --disable-infobars \
    --disable-session-crashed-bubble \
    --hide-crash-restore-bubble \
    --disable-translate \
    --disable-features=Translate,TranslateUI,OverscrollHistoryNavigation,PullToRefresh,TouchpadOverscrollHistoryNavigation \
    --overscroll-history-navigation=0 \
    --disable-pinch \
    --disable-component-update \
    --check-for-update-interval=31536000 \
    --autoplay-policy=no-user-gesture-required \
    --password-store=basic
  sleep 2
done

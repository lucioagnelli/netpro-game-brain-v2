#!/usr/bin/env bash
# Accesso remoto alla macchina con Tailscale (VPN WireGuard): gestionale e SSH raggiungibili da remoto
# senza aprire porte sul router (funziona anche dietro le SIM senza IP pubblico).
#
# Uso:  deploy/install-tailscale.sh [nome-dispositivo]
#   - senza nome usa "npgb-<matricola della macchina>" (letta dal database del gestionale)
#   - con TS_AUTHKEY=tskey-... nell'ambiente il collegamento all'account è automatico (chiave creata
#     nella console di Tailscale: Settings → Keys); altrimenti viene mostrato un link da aprire nel browser.
#
# Installa solo il pacchetto "tailscale" dal repository ufficiale: non aggiorna gli altri pacchetti.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
. /etc/os-release
CODENAME="${VERSION_CODENAME:-bookworm}"

name="${1:-}"
if [[ -z "$name" ]]; then
  db="$ROOT/data/npgb.sqlite"
  serial=""
  if [[ -f "$db" ]] && command -v node >/dev/null; then
    serial="$(node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1],{readOnly:true});const r=d.prepare('SELECT serial_number FROM machine LIMIT 1').get();process.stdout.write(String(r?.serial_number??''))" "$db" 2>/dev/null || true)"
  fi
  serial="$(echo "$serial" | tr -cs 'A-Za-z0-9-' '-' | sed 's/^-*//; s/-*$//' | tr 'A-Z' 'a-z')"
  name="npgb-${serial:-$(hostname)}"
fi
echo "Nome del dispositivo su Tailscale: $name"

if ! command -v tailscale >/dev/null; then
  echo "Installazione di Tailscale dal repository ufficiale ($CODENAME)…"
  curl -fsSL "https://pkgs.tailscale.com/stable/debian/${CODENAME}.noarmor.gpg" | sudo tee /usr/share/keyrings/tailscale-archive-keyring.gpg >/dev/null
  curl -fsSL "https://pkgs.tailscale.com/stable/debian/${CODENAME}.tailscale-keyring.list" | sudo tee /etc/apt/sources.list.d/tailscale.list >/dev/null
  sudo apt-get update -o Dir::Etc::sourcelist=sources.list.d/tailscale.list -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0
  sudo apt-get install -y --no-upgrade tailscale
fi
sudo systemctl enable --now tailscaled

if [[ -n "${TS_AUTHKEY:-}" ]]; then
  sudo tailscale up --hostname="$name" --authkey="$TS_AUTHKEY"
else
  echo "Apri il link che compare qui sotto e approva il dispositivo con il tuo account Tailscale."
  sudo tailscale up --hostname="$name"
fi

ip="$(tailscale ip -4 2>/dev/null | head -1)"
port="$(grep -E '^PORT=' "$ROOT/.env" 2>/dev/null | cut -d= -f2)"
echo
echo "Collegato a Tailscale."
echo "  Gestionale: http://$ip:${port:-8080}   (oppure http://$name:${port:-8080} con MagicDNS)"
echo "  SSH:        ssh $(whoami)@$ip"
echo "Nella console di Tailscale disattiva la scadenza della chiave per questo dispositivo (Disable key expiry)."

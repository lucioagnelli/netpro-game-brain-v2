# Protocollo MQTT `npgb/v1`

Comunicazione tra il gestionale della macchina (NetworkPro Game Brain, sul Raspberry) e il
monitoraggio remoto. Solo **dalla macchina al server**: il server non invia comandi.

## Collegamento

- Broker Mosquitto 2 sul server, porta **8883 con TLS** (`mqtts://`).
- Ogni macchina ha un proprio utente MQTT, creato dal monitoraggio (plugin *dynamic security*):
  l'utente è anche l'identificativo `<id>` della macchina (es. `m-7f3k2q`) e può pubblicare **solo**
  in `npgb/v1/<id>/#`. La password è generata dal monitoraggio, mostrata una sola volta nella
  "stringa di collegamento" `mqtts://<id>:<password>@<server>:8883` e non viene conservata.
- Testamento (*last will*): `npgb/v1/<id>/online` = `{"online": false}`, retained, QoS 1.
- Tutti i messaggi sono JSON UTF-8 con `v: 1`; date in ora locale `YYYY-MM-DD HH:MM:SS` (Europe/Rome).

## Topic

| Topic | Retained | QoS | Quando |
|---|---|---|---|
| `npgb/v1/<id>/online` | sì | 1 | alla connessione (`online: true`), all'uscita e come testamento (`false`) |
| `npgb/v1/<id>/status` | sì | 1 | ogni `status_interval_s` (60 s), ai cambi di stato della macchina, 10 s dopo una giocata |
| `npgb/v1/<id>/contests` | sì | 1 | se cambia l'elenco dei concorsi (controllo ogni `stats_interval_s` e dopo le giocate) |
| `npgb/v1/<id>/stats/<codice concorso>` | sì | 1 | se cambiano le statistiche di quel concorso |
| `npgb/v1/<id>/plays` | no | 1 | giocate nuove o modificate (consegna), a blocchi di 200 |
| `npgb/v1/<id>/events` | no | 1 | registro operazioni, a blocchi di 200 |

Statistiche ed elenco concorsi sono inviati solo se il contenuto è cambiato (impronta SHA-1), per
consumare pochi dati sulla SIM; dopo ogni riconnessione vengono ripubblicati una volta.

## Consegna garantita di giocate ed eventi

Sul Raspberry ogni giocata nuova o modificata riceve un numero progressivo (`plays.sync_seq`, con
trigger SQLite); gli eventi hanno un id crescente. La macchina pubblica le righe oltre l'ultimo numero
confermato e **avanza il cursore solo dopo la conferma del broker** (PUBACK). Se la rete, il broker o
il Raspberry si fermano, l'invio riprende da dove era rimasto. Il monitoraggio registra con
*upsert* su `(macchina, install, id)`: i reinvii non creano doppioni.

`install` è un identificativo casuale del database della macchina: se il database viene ricreato e
la numerazione delle giocate riparte, le nuove giocate restano distinte dalle vecchie.

Il monitoraggio si collega con sessione persistente (`clean: false`): i messaggi QoS 1 arrivati
mentre è fermo restano nel broker e vengono consegnati alla ripartenza.

## Messaggi

### `online`
```json
{ "v": 1, "online": true, "ts": "2026-12-19 10:00:00", "install": "2be96b56139b05ba" }
```

### `status`
```json
{
  "v": 1, "ts": "2026-12-19 10:00:00",
  "app": { "name": "netpro-game-brain", "version": "2.0.0", "commit": "fb1dd1a", "started_at": "..." },
  "machine": { "name": "...", "serial": "...", "model": "...", "rows": 6, "cols": 8, "slots_enabled": 48, "capacity": 480 },
  "comm": { "driver": "serial|simulator|none", "status": "connected|connecting|error|off", "error": null,
            "path": "/dev/ttyUSB0", "busy": false, "queue": 0, "last_vend": { "at": "...", "code": "23", "ok": true } },
  "kiosk": { "ready": true, "reason": null, "message": null, "last_seen": "...", "locked": 0 },
  "clock_synced": true,
  "contest": { "code": "...", "name": "...", "venue": "...", "city": "...", "status": "running",
               "start_date": "...", "end_date": "...", "prize_mode": "single|multi" },
  "today": { "plays": 120, "wins": 8, "rejected": 3, "failed": 0, "pending": 0 },
  "stock": { "stock": 210, "capacity": 480, "tracked": true, "refill_count": 2, "warnings": 0,
             "next_visit": { "at": "...", "by": "...", "urgent": false, "stock_before": 40, "quantity": 440, "prize": null } },
  "system": { "hostname": "...", "uptime_s": 3600, "load": [0.3, 0.4, 0.4], "mem_total": 0, "mem_free": 0,
              "disk_total": 0, "disk_free": 0, "cpu_temp": 52.1, "ips": ["wlan0 192.168.1.104"] },
  "sync": { "plays": 0, "events": 0 }
}
```
`kiosk.reason` (gioco fuori servizio): `NO_CONTEST`, `NO_PLAN`, `CLOCK`, `MACHINE_OFF`, `MACHINE_OFFLINE`.

### `contests`
`{ "v": 1, "ts": "...", "contests": [ { code, name, venue, city, status, start_date, end_date, prize_mode,
total_prizes, plays, wins, moments, codes, plan_generated_at } ] }`

### `stats/<codice>`
Le stesse statistiche della scheda *Statistiche* del gestionale: `contest`, `totals` (giocate,
vincite, rifiutate, consegne, % vincita, media al giorno, oggi), `plan`, `codes`, `byDay`, `byHour`,
`byWeekday`, `rejectedBy`, più `prizes` (modalità e premi con quantità e vinti) e `refill`
(scorta, refill previsti, prossimo intervento, calendario, andamento giornaliero, avvisi).

### `plays`
```json
{ "v": 1, "ts": "...", "install": "...", "plays": [
  { "id": 15, "sync_seq": 31, "contest": "NPGB-2026-9AXVF", "played_at": "...", "code": "012345",
    "result": "win|lose|rejected", "reason": "CODE_INVALID", "prize": "Buono 10€", "win_at": "...",
    "delivery": "pending|delivered|failed", "delivered_at": "...", "slot": "23", "source": "touchscreen", "note": null } ] }
```

### `events`
`{ "v": 1, "ts": "...", "install": "...", "events": [ { id, at, level: "info|warn|error", type, actor, contest, message } ] }`

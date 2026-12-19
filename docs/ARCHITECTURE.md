# Architettura

```
netpro-game-brain-v2/
├── server/                 Node.js: API, logica di gioco, database
│   ├── src/
│   │   ├── index.js        avvio (legge .env, apre il database, avvia HTTP)
│   │   ├── app.js          rotte API, export Excel, file statici del frontend
│   │   ├── db.js           SQLite, migrazioni, transazioni, registro eventi
│   │   ├── live.js         aggiornamenti in tempo reale (Server-Sent Events)
│   │   ├── migrations/     schema del database
│   │   └── services/       machine, contests, plan, codes, plays, stats
│   └── test/
├── web/                    React (Vite + Mantine)
│   └── src/pages/          Dashboard, Concorsi, scheda concorso, Macchina
├── deploy/npgb.service     servizio systemd
└── data/                   database SQLite (non versionato)
```

## Scelte

- **Un processo, un database su file.** Il Raspberry gestisce una macchina sola: SQLite in modalità
  WAL basta e avanza, non richiede un server di database ed è facile da salvare.
- **Giocate atomiche.** Ogni giocata gira in una transazione `BEGIN IMMEDIATE`: due giocate
  contemporanee non possono vincere lo stesso momento né usare lo stesso codice.
- **Ora locale.** Date e orari sono salvati come testo nell'ora del Raspberry (Europe/Rome), così il
  piano e il registro corrispondono a quello che vede il centro commerciale.
- **Frontend senza attese.** React con TanStack Query: i dati restano a schermo mentre si aggiornano.
  Il server invia via SSE solo "cosa è cambiato" e il browser ricarica le sole parti interessate.

## Piano vincite

1. Per ogni giorno del concorso si calcola l'orario effettivo (settimanale o eccezione). I giorni
   passati non ricevono momenti; per oggi si parte da adesso + 1 minuto.
2. I premi vengono ripartiti tra i giorni (resti maggiori: la somma torna sempre esatta)
   proporzionalmente ai secondi di apertura, in parti uguali, oppure come indicato a mano.
3. Nella giornata: *regolare* divide l'apertura in N fasce uguali ed estrae un secondo a caso in
   ognuna; *casuale pura* estrae N secondi distinti su tutta l'apertura.
4. Dopo la generazione sono bloccati date, orari, numero premi e regole. Il piano si può annullare
   solo se nessun premio è stato vinto; ogni generazione e annullamento resta nel registro.

**Vincita**: alla giocata vince il momento più vecchio già scaduto e non ancora assegnato.
Con "scadono a fine giornata" valgono solo i momenti del giorno stesso.

## Previsione dei refill (`services/refill.js`)

- **Domanda**: ogni momento vincente non ancora vinto è un premio che uscirà a quell'ora (quelli già
  scaduti escono alla prossima giocata, cioè subito). Senza piano generato, i premi di ogni giorno sono
  distribuiti uniformemente nell'orario di apertura.
- **Scorta di partenza**: se ci sono carichi registrati, pezzi caricati − premi erogati dopo la prima
  registrazione. Altrimenti, a concorso non iniziato, il primo intervento è il carico iniziale; a concorso
  iniziato si assume la macchina piena all'inizio (con avviso).
- **Regola**: soglia in pezzi = 0 (macchina vuota), N, oppure N × piste attive (per pista: si assume
  che le piste si svuotino in modo uniforme). Quando dopo un'erogazione la scorta è ≤ soglia e restano
  più premi della scorta, si prevede un refill che riempie fino alla capienza senza superare i premi
  ancora da erogare. "Entro" è l'istante dell'erogazione che troverebbe la macchina vuota.

## Codici

Sei cifre (000000–999999), univoci su tutta l'installazione, monouso, legati a un concorso. Sono
esclusi i codici deboli e il totale è limitato a metà dello spazio, per tenere bassa la probabilità
di indovinarne uno.

## Comunicazione con la macchina (`server/src/machine/`)

Il protocollo è quello dello script testato sulla macchina `NPGB/mainstart.py` (la giocata, in futuro,
partirà dal touchscreen con l'inserimento del codice).

- **Adimac** (porta e parametri in "Configurazione", di norma `/dev/ttyUSB0` 9600 8N2): erogazione
  `00 21 <selezione BCD>` (pista 38 → `00 21 38`); conferma attesa `aa 30 aa`. Nello script la lettura
  della conferma è commentata, quindi è configurabile: *attendi e annota* (default), *obbligatoria*,
  *non attendere*.
- `protocol.js`: codifica/decodifica dei comandi. `transports.js`: porta seriale reale (`serialport`)
  e macchina simulata. `controller.js`: connessione con riconnessione automatica ogni 5 s, coda
  (un'erogazione alla volta), scelta della pista, registro del traffico in memoria inviato al browser
  in tempo reale.
- Flusso di una vincita: `POST /api/play` → vincita → in coda: `00 21 <pista>` → conferma → consegna
  della giocata `delivered` (o `failed` con nota). Con modalità *Disattivata* la consegna resta da
  confermare a mano.
- Scelta della pista: tra le attive, quella con più pezzi stimati (capienza − erogazioni dall'ultimo
  carico/refill), a parità la usata meno di recente: le piste si svuotano in modo uniforme.
- Con Node 26 su Raspberry, `serialport` non completa la lettura finché un altro evento non risveglia
  il ciclo di Node: il trasporto tiene un timer da 20 ms mentre la porta è aperta (test con `socat`).

## Touchscreen (`web/src/kiosk/`, `server/src/services/kiosk.js`)

- Seconda applicazione React (ingresso Vite `kiosk.html`) servita su `/kiosk`, disegnata a 1080×1920
  e scalata in proporzione nei browser di prova.
- Schermate: copertina → codice → attesa (≥ 3,2 s, un cerchio che si completa: niente rulli o
  elementi da gioco d'azzardo) → vinto / non vinto / codice non valido / bloccato / errore → copertina.
  Tempi: 3 minuti senza inserimento, 7 s dopo "non hai vinto", 9 s dopo l'erogazione, 60 s dopo un errore.
- Lo stato (`GET /api/kiosk/state`) è interrogato ogni 5 s; contiene una revisione che cambia a ogni
  riavvio del server e con "Ricarica schermo": la pagina si ricarica, mai durante una giocata.
- `POST /api/kiosk/play` brucia il codice (stessa transazione della giocata) e avvia l'erogazione; il
  touchscreen segue la consegna con `GET /api/kiosk/plays/:id`. Codice inesistente, usato o annullato
  hanno la stessa risposta (`invalid`), così chi prova codici a caso non sa quali esistono.
- Accesso: solo connessioni da 127.0.0.1 (il Chromium del Raspberry) o con sessione del gestionale.

## Da completare

- Verifica sul campo della conferma `aa 30 aa` e dei tempi di erogazione.
- Strumenti per la hostess: ritentare un'erogazione non riuscita o segnarla consegnata a mano.
- Prova sul posto di rotazione e tocco del monitor (`deploy/kiosk.env`).

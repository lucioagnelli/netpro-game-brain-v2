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

## Da completare

- Servizio di comunicazione seriale con la macchina (protocollo da definire).
- Modalità di ingaggio della giocata e touchscreen.
- Associazione premi ↔ piste e scorte per singola pista.

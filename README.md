# NetworkPro Game Brain v2

Gestionale per concorsi a premi "instant win" con vending machine nei centri commerciali.
Gira su un Raspberry Pi collegato a **una** macchina; i concorsi si susseguono senza sovrapporsi.

## Funzionalità

- **Concorsi**: nome, codice univoco, centro commerciale, città e posizione, date di inizio e fine,
  numero massimo di premi (con il confronto con la capienza della macchina). Il sistema impedisce concorsi con date sovrapposte.
- **Orari**: orario settimanale del centro commerciale ed eccezioni di calendario (festività,
  chiusure, aperture serali o ridotte).
- **Piano vincite con ora, minuto e secondo vincente**:
  - ripartizione dei premi tra i giorni proporzionale alle ore di apertura, uguale per ogni giorno
    o manuale (es. più premi nel weekend);
  - distribuzione nella giornata *regolare* (un momento a caso in ogni fascia uguale della
    giornata) o *casuale pura*; generatore crittografico (`crypto.randomInt`);
  - i momenti non giocati restano in palio per le giocate successive oppure scadono a fine giornata;
  - vince la prima giocata effettuata dopo il momento vincente; export Excel del piano.
- **Previsione dei refill**: regola per concorso, a macchina vuota oppure sotto una soglia di pezzi
  (nella macchina o per pista). Calendario degli interventi con il momento consigliato, la scadenza
  (l'erogazione che troverebbe la macchina vuota) e i pezzi da caricare; grafico della scorta giorno
  per giorno. Registro di carico iniziale, refill e rettifiche: durante il concorso la previsione
  parte dalla scorta reale (caricati − erogati).
- **Refill secondo il piano** (opzione del concorso, scheda Refill): l'operatore segue il calendario
  dei refill senza registrare nulla. Il gestionale considera fatti il carico iniziale (piste piene,
  senza superare i premi del concorso) e un refill fino alla capienza ogni volta che una vincita porta
  la scorta alla soglia della regola. Scorte delle piste, scelta della pista e previsione usano questi
  carichi automatici; i carichi registrati vengono ignorati (e non se ne possono aggiungere) finché
  l'opzione è attiva. Se la macchina non è stata riempita come previsto, si disattiva l'opzione e si
  registra il conteggio reale.
- **Codici di gioco**: lotti di codici numerici a 6 cifre, casuali, univoci e monouso, con export
  Excel (colonna in formato testo: gli zeri iniziali restano). Esclusi i codici facili da indovinare
  (111111, 123456, 121212…). Annullamento dei lotti diffusi per errore e verifica di un singolo codice.
- **Registro giocate**: ogni tentativo con data, ora, codice, esito, motivo di rifiuto, momento
  vinto e consegna del premio; filtri, export Excel e giocata manuale dell'operatore.
- **Statistiche**: giocate e vincite per giorno, fascia oraria e giorno della settimana, codici usati,
  giocate rifiutate per motivo, consegne da verificare.
- **Riepilogo PDF del concorso**: dati, macchina, orari, regole del piano vincite, andamento giornaliero
  con grafico, statistiche, codici e previsione dei refill in un unico documento.
- **Macchina**: matricola, modello, ripiani × piste, numerazione delle selezioni, capienza e tipo di
  molla per singola pista (le molle non hanno tutte lo stesso passo), parametri della porta seriale.
- **Comunicazione con la macchina**: comandi di erogazione alla Adimac via seriale, simulatore per
  provare tutto senza hardware, erogazione di prova, traffico seriale in tempo reale. Le vincite
  vengono erogate automaticamente dalla pista più carica.
- **Premi**: premio unico (contenitore a sorpresa, su tutte le piste) oppure premi diversi per pista,
  ognuno con nome, quantità e piste dedicate; il piano vincite distribuisce ogni premio su tutto il
  concorso e le piste dello stesso premio si svuotano in modo uniforme.
- **Touchscreen** (`/kiosk`, schermo verticale 1080×1920): copertina video in loop caricata dal
  gestionale per ogni concorso, inserimento del codice con tasti grandi, attesa dell'esito,
  "Hai vinto" (con il nome del premio nella modalità a premi diversi) ed erogazione, "Non hai vinto,
  ritenta", errore di erogazione con rinvio al personale. Blocco di 60 s dopo 5 codici non validi.
- **Prove di gioco** (scheda *Prove* del concorso): lotti di codici di servizio riutilizzabili
  (vince sempre / non vince mai / alterna) e *modalità prova* a tempo del touchscreen, anche prima
  dell'inizio del concorso. Le prove sono registrate a parte: non bruciano codici dei clienti, non
  usano i momenti vincenti e non toccano scorte, statistiche e report.
- **Erogazione omogenea e casuale**: il premio esce sempre da una delle piste con più pezzi (le piste si
  svuotano allo stesso ritmo); fra queste la pista è scelta a caso, evitando le piste vicine all'ultima
  erogata e quelle usate più di recente, così le erogazioni non seguono l'ordine delle piste.
- **Sistema**: riavvio del touchscreen, del gestionale o del Raspberry dalla pagina web.
- **Operazioni straordinarie** (Riepilogo del concorso), anche a concorso iniziato, confermate con un
  codice di controllo monouso (5 minuti, 3 tentativi) e precedute da una copia di sicurezza del database:
  *ripianifica* i premi non vinti da adesso alla fine, *azzera* il concorso (prove e demo),
  *elimina* il concorso.
- **Monitoraggio remoto** (MQTT): stato periodico, statistiche dei concorsi, tutte le giocate e il
  registro operazioni inviati al server di monitoraggio (progetto `netpro-game-brain-monitor`);
  se la rete manca, giocate ed eventi partono appena torna. Protocollo: [docs/MQTT.md](docs/MQTT.md).
- **Tempo reale**: dashboard, giocate e statistiche si aggiornano da sole (Server-Sent Events).
- **Accesso con utente e password** e registro di tutte le operazioni.

Ancora da sviluppare: strumenti per la hostess (erogazioni non riuscite da ritentare o consegnare a
mano). Da verificare sulla macchina: la conferma di erogazione `aa 30 aa`; sul posto: rotazione e
tocco del monitor.

## Tecnologie

- **Server**: Node.js (≥ 24), Express 5, SQLite integrato in Node (`node:sqlite`, nessun server di
  database da installare), ExcelJS, pdfkit, serialport.
- **Frontend**: React 19 a pagina singola, Vite, Mantine (componenti, date, grafici), TanStack Query.

## Installazione sul Raspberry

```bash
git clone git@github.com:lucioagnelli/netpro-game-brain-v2.git
cd netpro-game-brain-v2
npm install
npm run build              # compila il frontend in web/dist
npm run user -- admin      # crea l'utente (chiede la password)
npm start                  # http://<ip-del-raspberry>:8080
```

Al primo avvio viene creato `.env` con segreti casuali (porta, file del database, chiave API).
Il database è il file `data/npgb.sqlite`: per il backup basta copiarlo (meglio a server fermo, o con
`sqlite3 data/npgb.sqlite ".backup backup.sqlite"`).

### Avvio automatico e touchscreen

```bash
./deploy/install-kiosk.sh    # una volta sola, poi riavviare
```

All'accensione partono due servizi:

- `npgb`: server, gestionale e comunicazione con la macchina (riparte da solo se si chiude);
- `npgb-kiosk`: il touchscreen. Wayfire viene avviato con una configurazione kiosk (solo Chromium a
  schermo intero sulla pagina `/kiosk`: nessun desktop, barra, menu, finestra o scorciatoia da tastiera).
  Se Chromium si chiude viene riaperto; se si chiude Wayfire, systemd lo riavvia.

Il desktop (lightdm) viene disattivato e il vecchio avvio di `NPGB/mainstart.py` spostato in
`~/.config/autostart/npgb.desktop.disabled`. Il gestionale si usa da un altro dispositivo in rete:
`http://<ip-del-raspberry>:8080`.

Rotazione, risoluzione e uscita video del touchscreen: `deploy/kiosk.env` (valgono al riavvio).

Comandi utili via SSH:

```bash
sudo systemctl restart npgb-kiosk     # riavvia lo schermo
journalctl -u npgb -u npgb-kiosk -f   # log
./deploy/restore-desktop.sh          # torna al desktop di Raspberry Pi
```

Per usare le porte seriali l'utente deve appartenere al gruppo `dialout` (`sudo usermod -aG dialout netpro`,
poi nuovo accesso).

## Sviluppo

```bash
npm run dev    # server con riavvio automatico su :8080 + Vite su :5173 (aprire :5173)
npm test       # test del server (usano database in memoria, mai quello reale)
```

## Touchscreen

Il touchscreen è la pagina `/kiosk`, aperta da Chromium a schermo intero sul Raspberry (vedi
"Avvio automatico"). Le sue API (`/api/kiosk/...`) rispondono solo alle connessioni locali del
Raspberry oppure, per le prove da un altro computer, a chi ha fatto l'accesso al gestionale: in quel
caso le giocate sono registrate con origine `touchscreen-prova`.

Lo schermo è fuori servizio (e lo dice) se: non c'è un concorso in corso oggi, il piano vincite non è
generato, l'orologio non è sincronizzato (NTP) o la macchina non è collegata.

Copertina: scheda **Touchscreen** del concorso (MP4 H.264 verticale consigliato, massimo 500 MB);
i file sono salvati in `data/media/`.

Schermate **HAI VINTO** e **NON HAI VINTO**: per ogni concorso, generate dal touchscreen oppure video
caricato (MP4 H.264 o WebM, al massimo 60 secondi, con audio). Con il video:
- *non vinto*: a fine video si torna alla copertina;
- *vinto*: sopra il video compaiono lo stato dell'erogazione e, con premi diversi per pista, il nome
  del premio; si torna alla copertina a fine video e solo a premio erogato. Se l'erogazione fallisce
  compare la schermata di errore.
Se il video non si riesce a riprodurre, il touchscreen usa la schermata generata.

Pagina attuale: il touchscreen del Raspberry segnala la pagina che sta mostrando (mai il codice
digitato); la vedi nella scheda Touchscreen e, in tempo reale, nel monitoraggio remoto.

## Avvio della giocata: con codice o con un tocco

Nei dati del concorso (Riepilogo) scegli **Avvio della giocata**:
- *Con codice di gioco*: il cliente inserisce un codice a 6 cifre (scheda Codici), valido una volta sola.
- *Con un tocco dello schermo*: il cliente tocca la copertina e la giocata parte subito; i codici non
  servono (la scheda Codici sparisce e non se ne possono generare). Facoltativa una **pausa minima tra
  due giocate**: per quei secondi il touchscreen chiede di attendere.
Le vincite seguono sempre il piano (ora, minuto e secondo vincente). Il modo di avvio si può cambiare
finché il concorso non ha giocate (dopo, bisogna azzerarlo). In modalità prova il touchscreen chiede
sempre un codice di servizio, anche nei concorsi senza codici.

## Simulatore del concorso

Scheda **Simulazione** del concorso: ripercorre il concorso dal primo all'ultimo giorno sul piano
vincite generato, con piste, capienze e regola di refill del concorso, senza toccare nulla (nessuna
giocata, nessun codice, nessuna erogazione). Le piste vengono scelte come fa la macchina vera.

Ipotesi da indicare (non fanno parte del concorso):
- **Affluenza**: ogni momento vinto appena scatta, oppure N giocate al giorno a orari casuali
  (un momento è vinto dalla prima giocata successiva; vale la regola dei momenti non giocati);
- **Refill dell'operatore**: nel momento previsto, con un ritardo in minuti, oppure una volta al
  giorno all'apertura;
- **Nuova estrazione**: ripete la simulazione con un'altra sequenza casuale.

Risultato: premi erogati, refill e pezzi caricati, vincite a macchina vuota, momenti non giocati,
codici necessari; linea del tempo (solo ore di apertura) con la scorta, i refill, i vuoti e (con le
giocate al giorno) l'istogramma delle giocate non vincenti e vincenti, da
riprodurre con Play o da scorrere; la macchina con le piste in ogni momento; tabella giorno per giorno.

## Modalità manutenzione

Si attiva dalla pagina **Macchina** (solo un **amministratore**), per un tempo scelto o senza scadenza,
anche con un concorso in corso. Il gioco è sospeso (touchscreen e API di gioco rifiutano le giocate)
e il concorso non viene toccato: nessuna giocata, codici e scorte invariati. Il touchscreen mostra:

1. **Test delle piste**: erogazione in sequenza delle piste scelte sul disegno della macchina;
2. **Impostazione piste**: capienza e attivazione di più piste insieme, selezionate sul disegno
   (tocco o trascinamento); codici e molle restano al gestionale;
3. **Giacenze**: premi rimasti / posti di ogni pista del concorso in corso;
4. **Selezione manuale**: tastierino per scegliere una pista ed erogarla.

Le erogazioni di manutenzione non sono giocate e non cambiano le giacenze: i premi vanno rimessi
nelle piste. Dal touchscreen si esce con «Esci» (il gioco riprende); attivazioni e uscite restano
nel registro operazioni. Il monitoraggio remoto mostra l'avviso «Macchina in manutenzione».

## Utenti e ruoli

- **Amministratore**: tutte le funzioni, più modalità manutenzione e pagina **Utenti** (creazione,
  ruolo, reimpostazione della password, eliminazione; resta sempre almeno un amministratore).
- **Operatore**: tutte le altre funzioni del gestionale.

Gli utenti già esistenti sono amministratori. Da terminale:
`npm run user -- <nome> --operatore` (oppure `--amministratore`).

## Test delle piste (laboratorio)

Nella pagina **Macchina**: eroga le piste una dopo l'altra, in ordine (tutte le attive o quelle
scelte), con pausa e numero di erogazioni per pista impostabili, e mostra per ogni pista se la
macchina ha confermato. Si può avviare solo se non ci sono concorsi in corso, la modalità prova è
spenta e la macchina è collegata; si ferma da solo se un concorso inizia. Le erogazioni del test non
toccano scorte né statistiche: i prodotti vanno rimessi nelle piste.

## API per servizio macchina / dispositivi esterni

Autenticazione con header `X-Api-Key: <PLAY_API_KEY di .env>`.

- `POST /api/play` `{ "code": "123456" }` → `{ result: "win" | "lose" | "rejected", reason, playId, ... }`
- `POST /api/plays/:id/delivery` `{ "status": "delivered" | "failed", "slot": "23" }`


Struttura e scelte tecniche: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Copie di sicurezza e ripristino

Prima di ogni operazione straordinaria il gestionale salva una copia completa del database in
`data/backups/` (ultime 10), per esempio `npgb-20261219-233835-prima-delete-NPGB-2026-9AXVF.sqlite`.
Per tornare alla situazione precedente:

```bash
sudo systemctl stop npgb
cd ~/netpro-game-brain-v2/data
cp npgb.sqlite npgb.sqlite.prima-del-ripristino     # per sicurezza
rm -f npgb.sqlite-wal npgb.sqlite-shm
cp backups/<nome-della-copia>.sqlite npgb.sqlite
sudo systemctl start npgb
```

Il ripristino riporta tutto il database a quel momento: le giocate fatte dopo la copia vanno perse.

## Manuale operativo

Il manuale illustrato è in `docs/manuale/MANUALE.md` (immagini in `docs/manuale/img/`). Il PDF
`docs/manuale/manuale.pdf` si apre dall'applicazione (menu utente → **Manuale**, indirizzo `/manuale.pdf`).
Dopo aver modificato il testo o le immagini si rigenera con `npm run manuale` (serve Chromium o Chrome;
percorso diverso con `CHROME_PATH`).

---
title: Manuale operativo
subtitle: NetworkPro Game Brain · gestionale della macchina e touchscreen
version: Versione 2.0 · dicembre 2026
---

# Prima di iniziare

## A cosa serve

NetworkPro Game Brain gestisce un **concorso a premi con una vending machine** in un centro commerciale.
Il cliente gioca sul **touchscreen** della macchina: se vince, la macchina **eroga il premio**.
Chi vince e quando lo decide il **piano vincite**, preparato prima dell'inizio con il sistema
"ora, minuto e secondo vincente".

Ogni vending machine ha un suo **Raspberry**, un piccolo computer montato dentro la macchina.
Sul Raspberry gira tutto quello che serve: il **gestionale**, che si usa dal browser, il gioco
sul touchscreen e la comunicazione con la macchina.

![Come sono collegate le parti del sistema](img/schema.svg)

Il gestionale funziona **anche senza internet**: internet serve solo per l'ora esatta e per
inviare i dati al **monitoraggio remoto**, che ha un suo manuale.

## Le parole da conoscere

| Parola | Cosa vuol dire |
|---|---|
| **Concorso** | Il gioco a premi, con nome, centro commerciale, date, orari e premi. |
| **Piano vincite** | L'elenco dei **momenti vincenti**, cioè data, ora, minuto e secondo di ogni premio. Vince la prima giocata fatta dopo un momento vincente. |
| **Pista** | Una delle molle della vending machine, identificata da un numero (11, 12, … 68). Ogni pista contiene un certo numero di premi: la sua **capienza**. |
| **Carico** e **refill** | Il carico iniziale riempie la macchina all'inizio del concorso; i refill la riempiono di nuovo durante il concorso. |
| **Codice di gioco** | Il codice di 6 cifre che il cliente digita sul touchscreen. Vale una sola volta. |
| **Codice di servizio** | Un codice per le prove dei tecnici. Non tocca il concorso e non viene "bruciato". |
| **Manutenzione** | Uno stato della macchina in cui il gioco è sospeso e il touchscreen mostra le funzioni per il tecnico. |

## Chi fa cosa

- **Amministratore**: prepara i concorsi, gestisce gli utenti, può attivare la manutenzione.
- **Operatore** (per esempio la hostess o il tecnico del refill): usa tutto il resto del
  gestionale, per esempio registra i refill, controlla le giocate, verifica i codici.

Nel manuale, le parti riservate all'amministratore sono indicate.

# Il gestionale

## Come si apre

1. Collega il tablet o il PC alla **stessa rete** del Raspberry (il Wi-Fi del router della macchina).
2. Apri il browser (Chrome, Edge, Safari, Firefox) e scrivi l'indirizzo del Raspberry seguito da
   `:8080`, per esempio `http://192.168.1.104:8080`.
3. Inserisci **nome utente** e **password** e premi **Accedi**.

![Pagina di accesso](img/login.jpg)

> **Consiglio:** salva l'indirizzo tra i preferiti del browser. Se non lo conosci, lo trovi nella
> pagina **Sistema** del gestionale oppure nel monitoraggio remoto (scheda Stato → Raspberry → Rete).

Per **cambiare la tua password** clicca sul tuo nome in alto a destra e scegli **Cambia password**.
Dallo stesso menu esci con **Esci**.

## Come è fatta la pagina

- **A sinistra** c'è il menu: Dashboard, Concorsi, Macchina, Monitoraggio remoto, Sistema e,
  per gli amministratori, Utenti.
- **In alto** ci sono il nome e la matricola della macchina e la scritta **Live**: quando è verde,
  la pagina si aggiorna da sola in tempo reale, senza bisogno di ricaricarla.
- **Banda colorata in cima**: appare quando la macchina è in **modalità prova** (arancione) o in
  **manutenzione**, così è sempre chiaro che il gioco normale è sospeso.

## La dashboard

È la prima pagina e mostra il concorso in corso in un colpo d'occhio.

![Dashboard con il concorso in corso](img/dashboard.jpg)

- **Avvisi** (riquadro giallo o rosso): per esempio premi vinti ma non consegnati, refill da fare
  oggi, macchina vuota.
- **Riquadri in alto**: giocate e vincite di oggi, premi ancora da assegnare, codici disponibili,
  premi nella macchina e prossimo refill.
- **Macchina**: il disegno della macchina vista di fronte. Ogni casella è una pista con
  **premi rimasti / posti** (per esempio 9/10) e il colore va **dal verde (piena) al rosso (vuota)**.
  Sotto ogni casella c'è il numero della pista. Nel riquadro del touchscreen c'è la pagina che
  lo schermo sta mostrando in quel momento (Copertina, Inserimento del codice, HAI VINTO…).
  La pista da cui è uscito **l'ultimo premio lampeggia** con un bordo blu.
- **Giocate di oggi per ora** e **Ultime giocate**, che si aggiornano da sole. Per ogni vincita
  le ultime giocate indicano anche la **pista** da cui è stato erogato il premio.

# Preparare un concorso

*Questa parte è per l'amministratore.* I passaggi vanno fatti **in quest'ordine**: la scheda
**Riepilogo** del concorso ha una lista di **Preparazione** con un segno di spunta verde per ogni
passaggio completato.

## Creare il concorso

Vai in **Concorsi** e premi **Nuovo concorso**.

![Elenco dei concorsi](img/concorsi.jpg)

![Nuovo concorso](img/concorso-nuovo.jpg)

Compila:

- **Nome del concorso** e **Centro commerciale** (obbligatori), **Città** e **Indirizzo / posizione
  della macchina**.
- **Codice univoco**: lascialo vuoto, il gestionale lo crea da solo (per esempio `NPGB-2026-2MZYU`).
- **Periodo del concorso**: data di inizio e di fine.
- **Numero massimo di premi del concorso**. Sotto il campo il gestionale lo confronta con la
  capienza della macchina e ti dice quanti refill serviranno almeno.
- **Avvio della giocata**:
  - **Con codice di gioco**: il cliente digita un codice di 6 cifre ricevuto, per esempio, da
    un'app del centro commerciale.
  - **Con un tocco dello schermo, senza codice**: il cliente tocca lo schermo e gioca subito.
    Puoi impostare una **pausa minima tra due giocate** (in secondi).
- **Note**: per esempio la data di deposito del regolamento.

> **Attenzione:** il modo di avvio della giocata si può cambiare **solo finché il concorso non ha
> giocate**. Senza codici chiunque può giocare più volte: conviene che la macchina sia presidiata.

Il concorso si apre con le sue **schede**: Riepilogo, Orari, Premi, Piano vincite, Refill,
Simulazione, Codici, Touchscreen, Prove, Giocate, Statistiche.

![Scheda Riepilogo](img/c-riepilogo.jpg)

In alto a destra, in ogni scheda, il pulsante **Riepilogo PDF** scarica un documento con tutti i
dati del concorso: utile per il cliente, per il notaio o per l'archivio.

## Orari di apertura

Nella scheda **Orari** imposti:

- l'**orario settimanale** del centro commerciale, giorno per giorno (oppure **Chiuso**);
- le **eccezioni di calendario**: festività, chiusure, aperture serali. Per esempio
  24 dicembre 9:00–18:00, 25 dicembre chiuso.

![Orari del concorso](img/c-orari.jpg)

I premi vengono distribuiti **solo negli orari di apertura**: per questo gli orari vanno impostati
prima del piano vincite.

## Premi e piste

Nella scheda **Premi** scegli la **modalità premi**:

- **Premio unico (contenitore a sorpresa)**: tutte le piste contengono lo stesso premio, per
  esempio una pallina che contiene una sorpresa. Il touchscreen dice solo "HAI VINTO".
- **Premi diversi per pista**: definisci i **tipi di premio** (nome e numero di pezzi) e assegni
  a ognuno le sue piste. Il touchscreen annuncia "CONGRATULAZIONI · HAI VINTO" con il **nome del
  premio**, ed esce dalla pista giusta.

![Premi diversi per pista](img/c-premi.jpg)

**Come si assegnano le piste:**

1. Nel disegno **Piste dei premi** seleziona le piste: clic su una pista, oppure **trascina** sopra
   più piste, oppure clic su **R1, R2…** (un ripiano intero) o sul **numero di colonna**.
2. A destra scegli il premio e conferma. Le piste prendono il colore del premio.

> **Ogni pista contiene un solo tipo di premio.** I pezzi di un premio possono essere più della
> capienza delle sue piste: la differenza si copre con i refill. La tabella **Tipi di premio**
> mostra per ognuno capienza e **refill minimi**.

## Piano vincite

Nella scheda **Piano vincite** decidi come distribuire i premi nel tempo e poi generi il piano.

![Piano vincite generato](img/c-piano.jpg)

Le scelte:

- **Tra i giorni**: in proporzione alle ore di apertura (consigliato), uguale ogni giorno, oppure
  a mano (per esempio più premi nel fine settimana).
- **Nella giornata**: *regolare* (premi spalmati su tutto l'orario ma imprevedibili, consigliato)
  oppure *casuale puro*.
- **Momenti non giocati**: se a un momento vincente nessuno gioca, il premio **resta in palio**
  per le giocate successive, oppure **scade** a fine giornata.

Premi **Genera piano**. Da quel momento **date, orari e numero di premi sono bloccati**, perché il
piano dipende da loro. Puoi:

- **Esporta Excel**: l'elenco completo dei momenti vincenti, da conservare o consegnare al notaio;
- **Annulla piano**: solo se il concorso non ha ancora giocate;
- **Ripianifica**: a concorso iniziato, ridistribuisce i premi non ancora vinti (vedi
  *Operazioni straordinarie*).

La tabella **Premi per giorno** mostra, giorno per giorno, i premi previsti, quelli già vinti e
quelli **in attesa** (momento passato, ma nessuno ha ancora giocato). L'elenco **Momenti vincenti**
mostra ogni momento con premio, stato, codice vincente e consegna.

## Refill: quando riempire la macchina

Nella scheda **Refill** il gestionale calcola **quando** la macchina andrà riempita e **quanti
pezzi** caricare.

![Scheda Refill](img/c-refill.jpg)

**Quando fare il refill** (la regola):

- **A macchina vuota**, oppure
- **Sotto una soglia**: quando restano N premi **nella macchina** o N premi **per pista**.
  Per esempio "2 per pista": appena le piste di un premio scendono a 2 pezzi, è ora del refill.

**Refill secondo il piano, senza registrare i carichi**: se lo attivi, l'operatore non deve
registrare nulla. Il gestionale considera fatti il carico iniziale e ogni refill del calendario
nel momento previsto. È comodo quando l'operatore è istruito in anticipo con il calendario.

> **Attenzione:** con questa opzione il gestionale non può sapere se il refill è stato fatto davvero.
> La macchina sa solo che la molla ha girato, non vede il premio: se un refill viene saltato,
> il cliente vede "HAI VINTO" ma non esce nulla. Il controllo resta all'operatore.

Il **Calendario dei refill** indica per ogni intervento:

- **Quando**: il momento in cui la scorta scende alla soglia (conviene intervenire da lì);
- **Entro**: l'ora della vincita che troverebbe le piste vuote (non oltre);
- la **scorta** in quel momento e i **pezzi da caricare**.

![Calendario dei refill](img/c-refill-calendario.jpg)

Il grafico **Andamento della scorta** mostra giorno per giorno premi erogati, pezzi caricati e
scorta a fine giornata.

## Simulazione

La scheda **Simulazione** ripercorre il concorso **dal primo all'ultimo giorno senza toccare
nulla**: nessuna giocata, nessun codice usato, nessuna erogazione. Serve a vedere, prima di
iniziare, come si svuoterà la macchina e quando andrà riempita.

![Simulazione del concorso](img/c-simulazione.jpg)

**Le ipotesi da scegliere** (non fanno parte del concorso):

- **Affluenza**:
  - *Ogni momento vinto subito*: è il caso in cui la macchina si svuota più in fretta;
  - *Giocate previste al giorno*: indichi quante persone giocano al giorno. Così vedi anche le
    giocate non vincenti, l'attesa dei momenti vincenti e quanti codici servono.
- **Refill dell'operatore**: nel momento previsto, con un ritardo in minuti, oppure una volta al
  giorno all'apertura. Le ultime due servono a vedere se la macchina rischia di restare vuota.
- **Nuova estrazione**: ripete la simulazione con altri orari e piste casuali.

Premi **Simula il concorso**. Poi:

- **Linea del tempo**: mostra solo le ore di apertura. L'area verde è la scorta della macchina;
  le linee **arancioni** con il triangolo sono i refill; i segni **rossi** sono vincite trovate
  a macchina vuota. Con le giocate al giorno, sotto c'è l'istogramma delle giocate (grigio non
  vincenti, verde vincenti).
- **Play / Pausa** e velocità (1 ora, 4 ore o 1 giorno al secondo); i pulsanti accanto saltano
  all'evento o al **refill precedente o successivo**. Puoi anche trascinare il cursore blu.
- **La macchina** mostra le piste in quel momento, con l'ultima pista erogata evidenziata.
  Accanto ci sono data e ora simulate, scorta, prossimo refill e ultimi eventi.
- **Giorno per giorno**: cliccando un giorno la simulazione si sposta alla sua apertura.

> La simulazione usa il piano vincite: va generato prima.

## Codici di gioco

Solo per i concorsi **con codice di gioco**. Nella scheda **Codici**:

![Codici di gioco](img/c-codici.jpg)

1. In **Genera codici** indica la **quantità** e, se vuoi, un **nome del lotto** (per esempio
   "Lotto dicembre"), poi premi **Genera**. I codici sono di 6 cifre, casuali, tutti diversi e
   validi una volta sola. Quelli facili da indovinare (111111, 123456…) sono esclusi.
2. Premi **Excel** sul lotto per scaricarlo e consegnarlo a chi distribuisce i codici (per esempio
   l'app del centro). Gli zeri iniziali restano (004219 non diventa 4219). La colonna **Esportato**
   ricorda quando lo hai scaricato.
3. Con il menu **⋯** di un lotto puoi **annullarlo** (i suoi codici non ancora usati non sono più
   validi) oppure **eliminarlo**, se non è mai stato esportato né usato.

**Verifica un codice**: scrivi un codice per sapere se esiste, se è già stato usato, quando e con
quale esito. Serve quando un cliente chiede informazioni.

> **Quanti codici generare:** quelli che servono, con un margine. Più codici validi esistono,
> più è facile indovinarne uno a caso: tienili ben sotto i 50.000 per concorso.

## Touchscreen: copertina e schermate

Nella scheda **Touchscreen** prepari quello che vede il cliente.

![Scheda Touchscreen](img/c-touchscreen.jpg)

- **Copertina**: il video (o l'immagine) che gira quando nessuno gioca. Premi **Sostituisci** per
  caricarla. Formato consigliato: **video MP4 (H.264), verticale 1080 × 1920, senza audio**.
  Si possono usare anche WebM, JPG, PNG o WebP, fino a 500 MB.
- **Mostra la scritta "Tocca lo schermo per giocare"**: disattivala se l'invito è già nel video.
- **Schermata HAI VINTO** e **Schermata NON HAI VINTO**: *Generata dal touchscreen* (pronta, con
  animazioni sobrie) oppure *Video caricato* (MP4 verticale, massimo 60 secondi).
- **Schermo**: dice se il touchscreen del Raspberry è pronto e quale pagina mostra. Il pulsante
  **Ricarica schermo** lo riapre; **Apri il touchscreen** lo apre nel tuo browser per provarlo.

> **Attenzione:** le giocate fatte con **Apri il touchscreen** sono **vere**: consumano i codici,
> erogano i premi e compaiono nel registro con origine "touchscreen-prova". Per le prove usa la
> scheda **Prove**.

## Prove prima della partenza

Prima dell'inizio (o anche a concorso iniziato) i tecnici provano il gioco e l'erogazione **senza
toccare il concorso**: nella scheda **Prove**. La prova segue lo stesso modo di gioco del concorso:
**con i codici di servizio** se il concorso usa i codici, **con un tocco dello schermo** se non li usa.

![Prove con i codici di servizio](img/c-prove.jpg)

**Concorso con i codici:**

1. **Crea un lotto di codici di servizio**: nome, quanti codici (pochi bastano), **esito della
   giocata** (*vince sempre*, *non vince mai*, *alterna*) e, con premi diversi per pista, quale premio
   erogare. I codici di servizio si possono usare **più volte**.
2. **Attiva la modalità prova** per 15 minuti, 30 minuti, 1 ora o 2 ore. Sul touchscreen compare la
   fascia gialla **MODALITÀ PROVA**. La modalità si chiude da sola alla scadenza.
3. Gioca dal touchscreen con i codici di servizio.

**Concorso senza codici:** i lotti di servizio non servono e non compaiono.

1. Nella **Modalità prova del touchscreen** scegli l'**esito della giocata** (*vince sempre*,
   *non vince mai*, *alterna*) e, con premi diversi per pista, quale premio erogare.
2. **Attiva la modalità prova**: come per i clienti, basta **toccare lo schermo** per giocare.

**Cosa non cambia con le prove:** codici dei clienti, piano vincite, scorte delle piste,
statistiche, report PDF e dati del monitoraggio. Le prove hanno un loro registro (**Giocate di
prova**), che indica anche **da quale pista** è uscito il premio.

> **Il premio erogato durante una prova va rimesso nella sua pista.** Fuori dalla modalità prova
> i codici di servizio vengono rifiutati, così non fanno vincere nessuno se finiscono a un cliente.
> Durante la prova i clienti non possono giocare: i loro codici vengono rifiutati **senza essere bruciati**.

## Lista di controllo prima dell'apertura

- [ ] Riepilogo: tutti i passaggi di **Preparazione** con la spunta verde.
- [ ] **Simulazione** fatta: refill sostenibili per l'operatore.
- [ ] Macchina: comunicazione su **Porta seriale**, stato **Connessa** (vedi *La macchina*).
- [ ] **Carico iniziale** fatto e registrato (oppure "Refill secondo il piano" attivo).
- [ ] Copertina caricata e **prova** riuscita su tutte le piste (con i codici di servizio, o con un
  tocco se il concorso non usa codici).
- [ ] Modalità prova **chiusa** e premi di prova **rimessi nelle piste**.
- [ ] Codici esportati e consegnati a chi li distribuisce.
- [ ] Monitoraggio remoto **Collegato**.

# Durante il concorso

## Come gioca il cliente

<table class="phones">
<tr>
<td><img src="img/k-copertina.jpg" alt="Copertina"></td>
<td><img src="img/k-codice.jpg" alt="Inserimento del codice"></td>
<td><img src="img/k-verifica.jpg" alt="Verifica della giocata"></td>
</tr>
<tr>
<td><b>1. Copertina</b><br>Il video del concorso gira in continuazione. Il cliente tocca lo schermo.</td>
<td><b>2. Codice</b><br>Digita le 6 cifre. <i>Cancella</i> toglie l'ultima, <i>Annulla</i> torna alla copertina. Poi preme <b>GIOCA</b>.</td>
<td><b>3. Attesa</b><br>Qualche secondo di attesa prima dell'esito.</td>
</tr>
<tr>
<td><img src="img/k-vinto.jpg" alt="HAI VINTO"></td>
<td><img src="img/k-perso.jpg" alt="NON HAI VINTO"></td>
<td><img src="img/k-non-valido.jpg" alt="Codice non valido"></td>
</tr>
<tr>
<td><b>4a. HAI VINTO</b><br>Con premi diversi per pista c'è il nome del premio. La macchina eroga e lo schermo dice "Ritira il tuo premio".</td>
<td><b>4b. NON HAI VINTO · RITENTA</b><br>Dopo qualche secondo torna la copertina.</td>
<td><b>Codice non valido</b><br>Inesistente o già usato: il cliente rilegge il codice e preme <b>RIPROVA</b>.</td>
</tr>
</table>

Da sapere:

- Il codice usato viene **"bruciato"**: non si può più usare, che abbia vinto o no.
- Il messaggio è lo stesso per un codice **inesistente** e per uno **già usato**: così chi prova
  codici a caso non capisce quali esistono. Nel registro giocate trovi il motivo esatto.
- Dopo **5 codici non validi di seguito** il gioco si blocca per **60 secondi**.
- Se il cliente non completa il codice entro **3 minuti**, torna la copertina.
- Se la macchina **non riesce a erogare**, lo schermo dice *"Si è verificato un problema di
  erogazione, rivolgersi al personale"* con il **numero della giocata**, e dopo 60 secondi torna
  la copertina. Vedi *Se un premio non esce*.

**Quando il touchscreen dice "Gioco momentaneamente non disponibile"**, sotto c'è il motivo:

| Motivo | Cosa fare |
|---|---|
| Nessun concorso in corso oggi | Normale fuori dalle date del concorso. |
| Il piano vincite non è stato generato | Generare il piano (amministratore). |
| L'orologio non è sincronizzato | Il Raspberry non ha internet: controllare il router con la SIM. |
| La comunicazione con la macchina è disattivata | Pagina Macchina → Comunicazione → Porta seriale. |
| La macchina non è collegata | Controllare il cavo seriale e l'alimentazione della vending, poi **Riconnetti**. |
| La macchina è in manutenzione | Un tecnico sta lavorando: si esce dalla manutenzione. |

## Registrare il carico iniziale e i refill

*Non serve se nel concorso è attivo "Refill secondo il piano".*

Ogni volta che carichi la macchina, registralo nella scheda **Refill → Registra carico**:

1. Con premi diversi per pista, scegli il **premio caricato**.
2. Scegli il tipo: **Carico iniziale**, **Refill** o **Rettifica** (correzione dopo un conteggio).
3. Il gestionale **propone i pezzi** per riempire le piste: correggi se ne hai caricati di meno.
4. Premi **Registra**.

I pezzi si considerano distribuiti in modo uniforme tra le piste del premio, partendo dalle più
vuote. Da lì in avanti ogni vincita toglie un pezzo dalla pista da cui è uscito.

> Finché non c'è nessun carico registrato, le piste compaiono **grigie con "?"** e la scritta
> "Scorta da registrare".

**Come escono i premi:** il gestionale sceglie la pista **tra quelle più piene**, a caso, evitando
le piste vicine all'ultima. Così le piste si svuotano tutte insieme e l'uscita non è mai in
sequenza (11, 12, 13…).

## Se un premio non esce

1. Dai il premio al cliente a mano, se è il caso.
2. Nella scheda **Giocate** del concorso trova la giocata (il numero era sullo schermo) e dal menu
   **⋯** scegli **Consegnato**. Gli stati possibili sono *Consegnato*, *In attesa* e *Non riuscito*.
3. Se succede di nuovo sulla stessa pista, controlla la pista e la comunicazione nella pagina
   **Macchina**.

La dashboard avvisa quando ci sono **premi vinti non consegnati**.

## Giocate e statistiche

La scheda **Giocate** è il **registro completo**: ogni tentativo con data, ora, codice, esito,
motivo dei rifiuti, premio, pista e consegna. Si può filtrare per esito e giorno, cercare un
codice ed esportare in **Excel**.

![Registro giocate](img/c-giocate.jpg)

La **giocata manuale (reale)**, in fondo alla scheda, serve solo per verifiche sul posto con un
codice vero: è una giocata a tutti gli effetti.

La scheda **Statistiche** mostra l'andamento giornaliero rispetto al piano, le giocate per fascia
oraria e giorno della settimana, i codici usati e le giocate rifiutate per motivo.

![Statistiche](img/c-statistiche.jpg)

# La macchina

## Pagina Macchina

Nella pagina **Macchina** trovi i dati fisici della vending machine.

**Premi nelle piste**: lo stesso disegno della dashboard, con le scorte del concorso in corso.

![Premi nelle piste](img/macchina-giacenze.jpg)

**Piste**: per impostare **capienza**, **tipo di molla**, **codice di selezione** e piste
**attive o disattivate**.

![Impostazione delle piste](img/macchina-piste.jpg)

1. Seleziona le piste: clic (un secondo clic toglie la pista), **trascinamento**, **R1, R2…** per un
   ripiano, il **numero di colonna** per una colonna. I pulsanti rapidi selezionano *Tutte*,
   *Solo attive*, *Inverti*, oppure le piste di una certa capienza ("da 8 pz", "da 10 pz").
2. Nel pannello a destra inserisci i nuovi valori e premi **Applica a N piste**. Lasciando un campo
   vuoto, quel valore non cambia.

> Non tutte le molle hanno lo stesso passo: la capienza va impostata pista per pista (o a gruppi).
> Le previsioni dei refill si aggiornano da sole.

**Dati e layout** e **Connessione seriale**: nome, matricola, modello, ripiani e piste per ripiano,
numerazione, porta seriale (di solito `/dev/ttyUSB0`, 9600 baud, 8N2). Premi **Salva configurazione**.

![Dati e connessione seriale](img/macchina-dati.jpg)

## Comunicazione con la macchina

![Comunicazione con la macchina](img/macchina-comunicazione.jpg)

- **Modalità**: *Disattivata* (nessuna erogazione), *Simulatore* (per le prove senza macchina)
  oppure **Porta seriale** (la macchina vera).
- **Conferma di erogazione (aa 30 aa)**: dopo il comando di erogazione la macchina risponde con una
  conferma. *Attendi e annota* è il consigliato; *Obbligatoria* considera fallita l'erogazione senza
  conferma; *Non attendere* la ignora. **Attesa conferma** è quanto aspettare, in millesimi di secondo.
- **Stato macchina**: *Connessa* o l'errore. **Riconnetti** riapre la porta.
- **Erogazione di prova**: scegli una pista e la macchina la eroga subito.
- **Traffico seriale in tempo reale**: i byte inviati e ricevuti, utili al tecnico.

> La macchina sa solo che la **molla ha girato**: non ha sensori che vedono il premio. La conferma
> dice che la molla ha funzionato, non che il premio è caduto.

## Test delle piste (laboratorio)

Eroga le piste **una dopo l'altra, in ordine**, per controllare la macchina in laboratorio.

![Test delle piste](img/macchina-test.jpg)

Scegli **Tutte le attive** o **Scegli**, la **pausa tra due erogazioni** e quante **erogazioni per
pista**, poi premi **Avvia test**. Una pista **gialla** non ha ricevuto conferma: c'è un problema su
quella pista o nella comunicazione.

> Il test si può avviare **solo se non c'è un concorso in corso**, oppure con la macchina in
> **manutenzione**. Ogni pista eroga davvero un prodotto.

## Modalità manutenzione

*Attivarla è riservato all'amministratore.*

La manutenzione **sospende il gioco** e trasforma il touchscreen in un pannello per il tecnico.
Si può attivare **anche durante un concorso**: il concorso non viene toccato e riprende all'uscita.

1. Nella pagina **Macchina**, sezione **Modalità manutenzione**, scegli la **durata** (da 30 minuti a
   8 ore, oppure senza scadenza) e premi **Attiva la manutenzione**.
2. Il gestionale mostra una banda di avviso su tutte le pagine; il touchscreen passa alla schermata
   **MANUTENZIONE**.

![Manutenzione attiva nel gestionale](img/macchina-manutenzione.jpg)

Sul touchscreen ci sono quattro funzioni:

<table class="phones">
<tr>
<td><img src="img/k-man-test.jpg" alt="Test delle piste"></td>
<td><img src="img/k-man-piste.jpg" alt="Impostazione piste"></td>
</tr>
<tr>
<td><b>Test delle piste</b><br>Tocca o trascina sul disegno per scegliere le piste, imposta pausa ed erogazioni per pista, poi <b>AVVIA IL TEST</b>. Vedi in diretta la pista in erogazione e l'esito.</td>
<td><b>Impostazione piste</b><br>Seleziona una o più piste sul disegno, imposta la capienza con − e + o con i valori rapidi, scegli se attive o disattivate e conferma.</td>
</tr>
<tr>
<td><img src="img/k-man-giacenze.jpg" alt="Giacenze"></td>
<td><img src="img/k-man-manuale.jpg" alt="Selezione manuale"></td>
</tr>
<tr>
<td><b>Giacenze</b><br>Il disegno della macchina con premi rimasti / posti di ogni pista del concorso.</td>
<td><b>Selezione manuale</b><br>Digita il numero della pista (o toccala sul disegno) e premi <b>EROGA PISTA</b>.</td>
</tr>
</table>

- Le erogazioni di manutenzione **non sono giocate** e **non cambiano le giacenze** del concorso:
  i premi erogati vanno **rimessi nelle piste**.
- Per uscire: **Esci** sul touchscreen (chiede conferma) oppure **Termina** nel gestionale. Alla
  scadenza la manutenzione si chiude da sola.

# Altre pagine

## Monitoraggio remoto

Qui si collega la macchina al **monitoraggio remoto**, che riceve stato, statistiche, giocate e
registro operazioni.

![Monitoraggio remoto](img/monitoraggio.jpg)

1. Nel monitoraggio crea la macchina con **Nuova macchina**: ricevi una **stringa di collegamento**.
2. Incollala in **Stringa di collegamento**: i campi sotto si compilano da soli.
3. Attiva **Invia i dati al monitoraggio remoto** e premi **Salva**.

Il riquadro **Stato** deve diventare **Collegato**. Se la rete manca, giocate ed eventi restano in
coda (**Giocate da inviare**, **Eventi da inviare**) e partono appena torna. **Reinvia tutto** manda
di nuovo tutti i dati, per esempio dopo aver cambiato monitoraggio.

## Sistema

![Pagina Sistema](img/sistema.jpg)

Tre riavvii, dal più leggero al più pesante:

- **Riavvia touchscreen**: riapre lo schermo di gioco, se è bloccato o mostra una schermata sbagliata.
- **Riavvia gestionale**: riavvia il programma (gestionale, gioco e comunicazione con la macchina).
  La pagina si ricollega da sola dopo qualche secondo.
- **Riavvia Raspberry**: riavvia tutto il computer. Da usare solo se gli altri non bastano.

> Prima di riavviare controlla che **nessuno stia giocando**: la pagina avvisa se c'è stata una
> giocata negli ultimi minuti.

## Utenti

*Riservata all'amministratore.*

![Utenti](img/utenti.jpg)

Con **Nuovo utente** crei un accesso con nome, password (almeno 8 caratteri) e ruolo
(**Amministratore** o **Operatore**). Per ogni utente puoi cambiare ruolo o password, o eliminarlo.
Non puoi eliminare te stesso né l'ultimo amministratore.

# Operazioni straordinarie

Nella scheda **Riepilogo** del concorso, in fondo, ci sono tre operazioni **irreversibili**:

| Operazione | Quando usarla | Cosa fa |
|---|---|---|
| **Ripianifica i premi non vinti** | A concorso iniziato, se cambia qualcosa (orari, premi) | Giocate e premi già vinti restano; i premi non ancora vinti vengono ridistribuiti da adesso alla fine. |
| **Azzera il concorso** | Concorsi di prova o demo | Elimina giocate e piano vincite; i codici usati tornano validi. Il concorso torna modificabile. |
| **Elimina il concorso** | Concorsi da togliere del tutto | Elimina concorso, giocate, piano, codici, premi, carichi e copertina. |

**Come si conferma:**

1. Premi il pulsante dell'operazione: la finestra dice **cosa succederà**, con i numeri reali.
2. Premi **Continua**: compare un **codice di controllo** di 6 caratteri.
3. Riscrivi il codice nelle caselle e conferma.

![Conferma con il codice di controllo](img/c-pericolo.jpg)

- Il codice vale **5 minuti**, **una sola volta**, con **3 tentativi**.
- Se nel frattempo arriva una giocata o la macchina sta erogando, l'operazione viene fermata: richiedi
  un nuovo codice e ricontrolla.
- **Prima di ogni operazione il gestionale salva una copia di sicurezza** del database (le ultime 10
  restano in `data/backups/`). Il nome della copia compare a operazione finita. Per ripristinarla
  serve il tecnico (vedi l'appendice).
- Nell'azzeramento puoi scegliere se eliminare anche i **carichi registrati**: in quel caso le piste
  andranno registrate di nuovo con un carico iniziale.

# Problemi frequenti

**La pagina non si apre.**
Controlla di essere sulla stessa rete del Raspberry e l'indirizzo con `:8080`. Se la macchina è
accesa ma la pagina non risponde, spegni e riaccendi la macchina: il gestionale e il touchscreen
partono da soli.

**La scritta "Live" in alto non è verde.**
La pagina ha perso il collegamento: si ricollega da sola. Se resta grigia, ricarica la pagina.

**Il touchscreen mostra una schermata sbagliata o non risponde al tocco.**
Pagina **Sistema → Riavvia touchscreen**, oppure scheda **Touchscreen → Ricarica schermo**.

**Le piste mostrano "?".**
Non c'è nessun carico registrato: registra il **carico iniziale** nella scheda Refill.

**I numeri delle piste non corrispondono alla scorta reale.**
Conta i pezzi e registra una **Rettifica** nella scheda Refill.

**Un cliente dice che il suo codice non funziona.**
Scheda **Codici → Verifica un codice**: vedi se è stato usato, quando e con quale esito. Il motivo
di ogni rifiuto è anche nella scheda **Giocate**.

**Arriva un avviso su Telegram.**
Gli avvisi li manda il monitoraggio remoto: vedi il suo manuale. Ogni messaggio ha il link
**Apri nel monitoraggio** con il dettaglio.

# Accesso remoto alla macchina

La macchina è collegata a internet con un router a SIM: per gestirla **senza andare sul posto**
si usa **Tailscale**, una rete privata (VPN) che collega i tuoi dispositivi al Raspberry. Funziona
anche con le SIM senza indirizzo pubblico, non richiede di aprire porte sul router e consuma
pochissimi dati. Il gestionale resta **invisibile da internet**: lo raggiunge solo chi è nella tua
rete Tailscale.

## Cosa serve

1. Un **account Tailscale** (gratuito per un uso come questo), creato su tailscale.com con un
   account Google, Microsoft o GitHub. Attiva la **verifica in due passaggi** dell'account.
2. L'app **Tailscale** sui dispositivi da cui vuoi collegarti: PC Windows, Mac, telefono o tablet.
   Si accede con lo **stesso account**.
3. Su ogni Raspberry, Tailscale installato e collegato all'account (vedi sotto).

## Collegarsi a una macchina

1. Sul tuo dispositivo apri l'app Tailscale e verifica che sia **collegata** (Connected).
2. Apri il gestionale della macchina nel browser:
   - dal **monitoraggio**, nella pagina della macchina, con il pulsante **Apri gestionale**
     (compare quando la macchina è collegata a Tailscale);
   - oppure direttamente con l'indirizzo Tailscale, per esempio `http://100.101.102.103:8080`, o
     con il nome del dispositivo, per esempio `http://npgb-13147087:8080`.
3. Accedi con utente e password del gestionale, come sul posto.

Da remoto si può fare tutto: concorsi, giocate, refill, prove, manutenzione, riavvio dalla pagina
**Sistema**. Il tecnico può collegarsi anche via **SSH** (`ssh netpro@100.101.102.103`).

> **Attenzione:** aprire il touchscreen (`/kiosk`) da remoto non mostra lo schermo della macchina:
> è un **browser di prova** e le giocate fatte da lì sono **vere**.

## Aggiungere Tailscale a una macchina

Sul Raspberry, da terminale:

```
cd ~/netpro-game-brain-v2
deploy/install-tailscale.sh
```

Lo script installa Tailscale (solo quel pacchetto) e dà al Raspberry il nome `npgb-<matricola>`.
Mostra un **link**: aprilo nel browser, accedi con l'account Tailscale e **approva** il
dispositivo. Poi, nella console di Tailscale (**Machines**), apri il menu del dispositivo e scegli
**Disable key expiry**: altrimenti dopo alcuni mesi la macchina chiede un nuovo accesso.

Per installare più macchine senza aprire il link ogni volta, crea nella console una **chiave di
accesso** (Settings → Keys) e lancia `TS_AUTHKEY=tskey-… deploy/install-tailscale.sh`.

## Buone regole

- **Un account per persona.** Invita i tecnici nella rete Tailscale con il loro account: quando uno
  smette di collaborare, lo togli senza toccare gli altri.
- Se serve, nella console (**Access controls**) limiti chi può raggiungere quali macchine.
- Per l'SSH usa le **chiavi** invece delle password.
- Se una macchina viene dismessa o rubata, **rimuovila** dalla console di Tailscale: perde subito
  l'accesso alla rete.

# Appendice tecnica

*Per il tecnico che installa o aggiorna il Raspberry.* I comandi si danno da un terminale sul
Raspberry o collegandosi via SSH.

**Avvio automatico.** All'accensione partono da soli due servizi: `npgb` (gestionale, gioco e
comunicazione con la macchina, porta 8080) e `npgb-kiosk` (il touchscreen a schermo intero, senza
barre né pulsanti per chiuderlo). Se il touchscreen si chiude, riparte da solo in pochi secondi.

**Aggiornare il gestionale**, con la macchina non in uso:

```bash
cd ~/netpro-game-brain-v2
git pull
npm ci
npm run build
sudo systemctl restart npgb
```

Il database si aggiorna da solo al riavvio. Prima di aggiornare durante un concorso, conviene fare una
copia del database (`data/npgb.sqlite`).

**Controllare i servizi:** `systemctl status npgb npgb-kiosk` e, per i messaggi recenti,
`journalctl -u npgb -n 50 --no-pager`.

**Ripristinare una copia di sicurezza:** la procedura (5 comandi) è nel file `README.md` del
progetto. Il ripristino riporta **tutto il database** al momento della copia: le giocate fatte dopo
vanno perse.

**Rotazione dello schermo e del tocco:** si impostano in `deploy/kiosk.env`. `KIOSK_TRANSFORM=90`
ruota lo schermo in verticale; se l'immagine risulta capovolta usa `270`. `KIOSK_OUTPUT=auto` usa
la porta HDMI a cui è collegato il monitor. Il tocco segue la rotazione. Dopo la modifica:
`sudo systemctl restart npgb-kiosk`.

**Tornare al desktop normale del Raspberry:** `~/netpro-game-brain-v2/deploy/restore-desktop.sh`,
poi riavviare.

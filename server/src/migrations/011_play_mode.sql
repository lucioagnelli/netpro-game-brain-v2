-- Avvio della giocata: con codice di gioco a 6 cifre (1) oppure con un tocco dello schermo (0).
ALTER TABLE contests ADD COLUMN use_codes INTEGER NOT NULL DEFAULT 1 CHECK (use_codes IN (0, 1));
-- Solo senza codici: pausa minima tra due giocate (secondi, 0 = nessuna).
ALTER TABLE contests ADD COLUMN play_pause_s INTEGER NOT NULL DEFAULT 0 CHECK (play_pause_s BETWEEN 0 AND 3600);

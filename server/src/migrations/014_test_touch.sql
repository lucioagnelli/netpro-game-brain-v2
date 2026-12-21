-- Modalità prova per i concorsi senza codici: la giocata parte con un tocco, l'esito si sceglie
-- all'attivazione (vince sempre / non vince mai / alterna) con l'eventuale premio da erogare.
ALTER TABLE test_mode ADD COLUMN outcome TEXT;
ALTER TABLE test_mode ADD COLUMN prize_id INTEGER;
ALTER TABLE test_mode ADD COLUMN uses INTEGER NOT NULL DEFAULT 0;

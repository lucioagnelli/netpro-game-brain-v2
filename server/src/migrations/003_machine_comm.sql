-- Comunicazione con la macchina Adimac (protocollo di NPGB/mainstart.py).

-- driver: 'none' = nessuna comunicazione (consegne manuali), 'simulator' = macchina simulata, 'serial' = porta reale.
ALTER TABLE machine ADD COLUMN driver TEXT NOT NULL DEFAULT 'none' CHECK (driver IN ('none', 'simulator', 'serial'));
-- ack_mode: conferma 'aa 30 aa' dopo il comando di erogazione (in mainstart.py la lettura è commentata, da verificare).
--   none = non attesa; log = attesa e annotata ma non vincolante; required = senza conferma l'erogazione è fallita.
ALTER TABLE machine ADD COLUMN ack_mode TEXT NOT NULL DEFAULT 'log' CHECK (ack_mode IN ('none', 'log', 'required'));
ALTER TABLE machine ADD COLUMN ack_timeout_ms INTEGER NOT NULL DEFAULT 5000 CHECK (ack_timeout_ms BETWEEN 200 AND 60000);

ALTER TABLE machine_slots ADD COLUMN last_vend_at TEXT;
